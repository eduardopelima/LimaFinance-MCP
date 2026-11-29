import { beforeEach, describe, expect, it } from "vitest";
import { SESSION_COOKIE, STATE_COOKIE, readCookie } from "../src/worker/http";
import { handle } from "../src/worker/index";
import type { WebEnv } from "../src/worker/session";

const ORIGIN = "https://site.example.com";

class FakeKV {
  data = new Map<string, string>();
  async get(k: string) {
    return this.data.get(k) ?? null;
  }
  async put(k: string, v: string) {
    this.data.set(k, v);
  }
  async delete(k: string) {
    this.data.delete(k);
  }
}

/** Auth falso: emite tokens numerados; `expiresIn` controla a validade; registra o que recebeu. */
class FakeAuth {
  calls: URLSearchParams[] = [];
  issued = 0;
  expiresIn = 3600;
  revoked = new Set<string>();
  failRefresh = false;
  async webClientId() {
    return "client_web";
  }
  async fetch(req: Request) {
    const form = new URLSearchParams(await req.text());
    this.calls.push(form);
    if (form.get("token")) {
      this.revoked.add(form.get("token")!);
      return new Response("", { status: 200 });
    }
    if (form.get("grant_type") === "refresh_token" && this.failRefresh) return new Response("{}", { status: 400 });
    if (form.get("grant_type") === "authorization_code" && form.get("code") !== "good") return new Response("{}", { status: 400 });
    this.issued++;
    return Response.json({ access_token: `at${this.issued}`, refresh_token: `rt${this.issued}`, expires_in: this.expiresIn });
  }
}

/** API Python falsa: aceita só os access tokens "válidos". */
class FakeMcp {
  valid = new Set<string>();
  seen: Request[] = [];
  async fetch(req: Request) {
    this.seen.push(req);
    const tok = (req.headers.get("authorization") ?? "").replace("Bearer ", "");
    if (!this.valid.has(tok)) return Response.json({ error: "unauthenticated" }, { status: 401 });
    return Response.json({ path: new URL(req.url).pathname, search: new URL(req.url).search });
  }
}

let env: WebEnv & { SESSIONS: FakeKV; AUTH: FakeAuth; MCP: FakeMcp };

beforeEach(() => {
  env = {
    WEB_ORIGIN: ORIGIN,
    AUTH_ISSUER: "https://auth.example.com",
    MCP_RESOURCE: "https://mcp.example.com/mcp",
    ASSETS: { fetch: async () => new Response("<html>spa</html>", { headers: { "content-type": "text/html" } }) },
    AUTH: new FakeAuth(),
    MCP: new FakeMcp(),
    SESSIONS: new FakeKV(),
  };
});

const get = (path: string, cookie?: string) =>
  handle(new Request(`${ORIGIN}${path}`, { headers: cookie ? { cookie } : {} }), env);

function setCookies(r: Response): Record<string, string> {
  const out: Record<string, string> = {};
  for (const c of r.headers.getSetCookie()) {
    const [kv] = c.split(";");
    const [k, ...v] = kv!.split("=");
    out[k!] = v.join("=");
  }
  return out;
}

async function loginFlow(): Promise<string> {
  const start = await get("/auth/login");
  expect(start.status).toBe(302);
  const target = new URL(start.headers.get("location")!);
  const state = target.searchParams.get("state")!;
  const stateCookie = setCookies(start)[STATE_COOKIE]!;
  const cb = await get(`/auth/callback?code=good&state=${state}`, `${STATE_COOKIE}=${stateCookie}`);
  expect(cb.status).toBe(302);
  expect(cb.headers.get("location")).toBe("/");
  const sid = setCookies(cb)[SESSION_COOKIE]!;
  expect(sid.length).toBeGreaterThan(20);
  return `${SESSION_COOKIE}=${sid}`;
}

describe("login", () => {
  it("redireciona ao auth como cliente da casa, só leitura, com PKCE e resource", async () => {
    const r = await get("/auth/login");
    const u = new URL(r.headers.get("location")!);
    expect(`${u.origin}${u.pathname}`).toBe("https://auth.example.com/authorize");
    expect(u.searchParams.get("client_id")).toBe("client_web");
    expect(u.searchParams.get("scope")).toBe("mcp:read offline_access");
    expect(u.searchParams.get("code_challenge_method")).toBe("S256");
    expect(u.searchParams.get("redirect_uri")).toBe(`${ORIGIN}/auth/callback`);
    expect(u.searchParams.get("resource")).toBe("https://mcp.example.com/mcp");
    const c = r.headers.getSetCookie()[0]!;
    expect(c).toContain("HttpOnly");
    expect(c).toContain("Secure");
    expect(c).toContain("SameSite=Lax");
  });

  it("troca o código com o verifier e cria sessão; o token não vai para o navegador", async () => {
    const cookie = await loginFlow();
    const exchange = env.AUTH.calls.find((c) => c.get("grant_type") === "authorization_code")!;
    expect(exchange.get("code_verifier")).toBeTruthy();
    expect(exchange.get("resource")).toBe("https://mcp.example.com/mcp");
    expect(cookie).not.toContain("at1");
    // no KV a chave é o hash do ID do cookie, nunca o ID em si
    const sid = readCookie(new Request(ORIGIN, { headers: { cookie } }), SESSION_COOKIE)!;
    expect([...env.SESSIONS.data.keys()].some((k) => k.includes(sid))).toBe(false);
  });

  it("recusa callback sem o cookie de state (login CSRF), com state reutilizado ou código ruim", async () => {
    const start = await get("/auth/login");
    const state = new URL(start.headers.get("location")!).searchParams.get("state")!;
    const stateCookie = `${STATE_COOKIE}=${setCookies(start)[STATE_COOKIE]}`;
    expect((await get(`/auth/callback?code=good&state=${state}`)).headers.get("location")).toBe("/?login=invalido");
    expect((await get(`/auth/callback?code=bad&state=${state}`, stateCookie)).headers.get("location")).toBe("/?login=falhou");
    // o state é de uso único: já foi consumido pela tentativa acima
    expect((await get(`/auth/callback?code=good&state=${state}`, stateCookie)).headers.get("location")).toBe("/?login=expirado");
    expect((await get(`/auth/callback?error=access_denied&state=${state}`, stateCookie)).headers.get("location")).toBe("/?login=cancelado");
  });
});

describe("api", () => {
  it("sem sessão → 401; com sessão → repassa ao MCP com o Bearer e a query", async () => {
    expect((await get("/api/me")).status).toBe(401);
    const cookie = await loginFlow();
    env.MCP.valid.add("at1");
    const r = await get("/api/transactions?month=2026-12&kind=expense", cookie);
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ path: "/api/transactions", search: "?month=2026-12&kind=expense" });
    expect(env.MCP.seen.at(-1)!.headers.get("authorization")).toBe("Bearer at1");
    expect(r.headers.get("cache-control")).toBe("no-store");
    expect(r.headers.get("x-frame-options")).toBe("DENY");
  });

  it("só GET e só rotas conhecidas", async () => {
    const cookie = await loginFlow();
    env.MCP.valid.add("at1");
    const post = await handle(new Request(`${ORIGIN}/api/me`, { method: "POST", headers: { cookie } }), env);
    expect(post.status).toBe(405);
    expect((await get("/api/me%2F..%2F..%2Fmcp", cookie)).status).toBe(404);
    expect((await get("/api/tokens", cookie)).status).toBe(404);
    expect(env.MCP.seen).toHaveLength(0);
  });

  it("renova o token perto de expirar e guarda o novo", async () => {
    env.AUTH.expiresIn = 30; // expira em 30 s: abaixo da margem de 60 s
    const cookie = await loginFlow();
    env.MCP.valid.add("at2");
    const r = await get("/api/me", cookie);
    expect(r.status).toBe(200);
    expect(env.AUTH.calls.at(-1)!.get("grant_type")).toBe("refresh_token");
    expect(env.AUTH.calls.at(-1)!.get("refresh_token")).toBe("rt1");
  });

  it("token recusado pela API → renova uma vez; se a renovação falhar, a sessão acaba", async () => {
    const cookie = await loginFlow();
    env.MCP.valid.add("at2"); // at1 foi revogado
    expect((await get("/api/me", cookie)).status).toBe(200);
    env.MCP.valid.clear();
    env.AUTH.failRefresh = true;
    expect((await get("/api/me", cookie)).status).toBe(401);
    expect(env.SESSIONS.data.size).toBe(0);
  });
});

describe("logout", () => {
  it("exige POST da mesma origem, revoga o grant e apaga a sessão", async () => {
    const cookie = await loginFlow();
    const noOrigin = await handle(new Request(`${ORIGIN}/auth/logout`, { method: "POST", headers: { cookie } }), env);
    expect(noOrigin.status).toBe(403);
    const other = await handle(
      new Request(`${ORIGIN}/auth/logout`, { method: "POST", headers: { cookie, origin: "https://evil.example.com" } }),
      env,
    );
    expect(other.status).toBe(403);
    const ok = await handle(new Request(`${ORIGIN}/auth/logout`, { method: "POST", headers: { cookie, origin: ORIGIN } }), env);
    expect(ok.status).toBe(204);
    expect(env.AUTH.revoked.has("rt1")).toBe(true);
    expect(ok.headers.getSetCookie()[0]).toContain("Max-Age=0");
    env.MCP.valid.add("at1");
    expect((await get("/api/me", cookie)).status).toBe(401);
  });
});

describe("outros", () => {
  it("config.json expõe só a URL pública do MCP", async () => {
    expect(await (await get("/config.json")).json()).toEqual({ mcpUrl: "https://mcp.example.com/mcp" });
  });

  it("o resto vai para os arquivos estáticos", async () => {
    expect(await (await get("/lancamentos")).text()).toContain("spa");
  });
});
