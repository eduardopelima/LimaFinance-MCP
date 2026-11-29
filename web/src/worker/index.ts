/**
 * Worker do site `limafinance-web`.
 *
 * - `/auth/login` → OAuth 2.1 (código + PKCE) no nosso servidor de auth, como o cliente "da casa" (só leitura).
 * - `/auth/callback` → troca o código por tokens (Service Binding), guarda no KV, entrega só um cookie HttpOnly.
 * - `/auth/logout` (POST, mesma origem) → revoga o grant e apaga a sessão.
 * - `/api/*` (só GET, lista fechada) → repassa ao Worker Python com o token da sessão; renova o token quando precisa.
 * - `/config.json` → URL pública do MCP, para a página "Conectar sua IA".
 * - O resto são os arquivos estáticos do Vite (SPA), servidos pelos Static Assets.
 */
import {
  SESSION_COOKIE,
  STATE_COOKIE,
  clearCookie,
  error,
  json,
  pkcePair,
  randomToken,
  readCookie,
  redirect,
  setCookie,
  withSecurity,
} from "./http";
import {
  SESSION_TTL,
  STATE_TTL,
  type Session,
  type WebEnv,
  callbackUrl,
  createSession,
  destroySession,
  exchangeCode,
  loadSession,
  needsRefresh,
  refreshSession,
  revoke,
  saveState,
  storeSession,
  takeState,
} from "./session";

const API_ROUTES = /^\/api\/(me|summary|trend|transactions|recurrences)$/;

export async function handle(req: Request, env: WebEnv): Promise<Response> {
  const url = new URL(req.url);
  const path = url.pathname;
  try {
    if (path === "/health") return await health(env, url.searchParams.get("deep") === "1");
    if (path === "/config.json") return json({ mcpUrl: env.MCP_RESOURCE });
    if (path === "/auth/login" && req.method === "GET") return await login(env);
    if (path === "/auth/callback" && req.method === "GET") return await callback(req, env, url);
    if (path === "/auth/logout") return await logout(req, env);
    if (path.startsWith("/auth/")) return error("not_found", "Rota inexistente.", 404);
    if (path.startsWith("/api/")) return await api(req, env, url);
    return env.ASSETS.fetch(req);
  } catch (e) {
    console.error("web_error", path, e instanceof Error ? e.message : String(e));
    return error("internal", "Erro interno no site.", 500);
  }
}

async function health(env: WebEnv, deep: boolean): Promise<Response> {
  if (!deep) return json({ ok: true });
  const body: Record<string, unknown> = { ok: true };
  try {
    body.auth = Boolean(await env.AUTH.webClientId());
  } catch (e) {
    body.auth = false;
    body.auth_error = String(e).slice(0, 200);
  }
  try {
    const r = await env.MCP.fetch(new Request(`${mcpOrigin(env)}/health?deep=1`));
    body.mcp = r.ok;
  } catch (e) {
    body.mcp = false;
    body.mcp_error = String(e).slice(0, 200);
  }
  body.ok = body.auth === true && body.mcp === true;
  return json(body, body.ok ? 200 : 503);
}

async function login(env: WebEnv): Promise<Response> {
  const clientId = await env.AUTH.webClientId();
  const { verifier, challenge } = await pkcePair();
  const state = randomToken(24);
  await saveState(env, state, { verifier, clientId });
  const target = new URL(`${env.AUTH_ISSUER.replace(/\/+$/, "")}/authorize`);
  target.search = new URLSearchParams({
    response_type: "code",
    client_id: clientId,
    redirect_uri: callbackUrl(env),
    scope: "mcp:read offline_access",
    state,
    code_challenge: challenge,
    code_challenge_method: "S256",
    resource: env.MCP_RESOURCE,
  }).toString();
  // O state também vai num cookie: o callback só aceita o login iniciado NESTE navegador (evita login CSRF).
  return redirect(target.toString(), [setCookie(STATE_COOKIE, state, STATE_TTL)]);
}

async function callback(req: Request, env: WebEnv, url: URL): Promise<Response> {
  const state = url.searchParams.get("state") ?? "";
  const code = url.searchParams.get("code");
  const cookieState = readCookie(req, STATE_COOKIE);
  const clear = clearCookie(STATE_COOKIE);
  if (url.searchParams.get("error")) return redirect("/?login=cancelado", [clear]);
  if (!code || !state || state !== cookieState) return redirect("/?login=invalido", [clear]);
  const st = await takeState(env, state);
  if (!st) return redirect("/?login=expirado", [clear]);
  const session = await exchangeCode(env, code, st);
  if (!session) return redirect("/?login=falhou", [clear]);
  const id = await createSession(env, session);
  return redirect("/", [clear, setCookie(SESSION_COOKIE, id, SESSION_TTL)]);
}

function sameOrigin(req: Request, env: WebEnv): boolean {
  const origin = req.headers.get("origin");
  return !!origin && origin === new URL(env.WEB_ORIGIN).origin;
}

async function logout(req: Request, env: WebEnv): Promise<Response> {
  if (req.method !== "POST") return error("method_not_allowed", "Use POST.", 405);
  if (!sameOrigin(req, env)) return error("forbidden", "Origem não permitida.", 403);
  const id = readCookie(req, SESSION_COOKIE);
  if (id) {
    const s = await loadSession(env, id);
    if (s) await revoke(env, s);
    await destroySession(env, id);
  }
  return withSecurity(new Response(null, { status: 204, headers: { "set-cookie": clearCookie(SESSION_COOKIE) } }));
}

function mcpOrigin(env: WebEnv): string {
  return env.MCP_RESOURCE.replace(/\/mcp\/?$/, "");
}

async function callApi(env: WebEnv, s: Session, url: URL): Promise<Response> {
  return env.MCP.fetch(
    new Request(`${mcpOrigin(env)}${url.pathname}${url.search}`, {
      headers: { authorization: `Bearer ${s.access}`, accept: "application/json" },
    }),
  );
}

async function api(req: Request, env: WebEnv, url: URL): Promise<Response> {
  if (req.method !== "GET") return error("method_not_allowed", "O site é só leitura.", 405);
  if (!API_ROUTES.test(url.pathname)) return error("not_found", "Rota inexistente.", 404);
  const id = readCookie(req, SESSION_COOKIE);
  const unauth = () => error("unauthenticated", "Faça login.", 401);
  if (!id) return unauth();
  let s = await loadSession(env, id);
  if (!s) return unauth();

  if (needsRefresh(s)) {
    const fresh = await refreshSession(env, s);
    if (!fresh) {
      await destroySession(env, id);
      return unauth();
    }
    s = fresh;
    await storeSession(env, id, s);
  }

  let r = await callApi(env, s, url);
  if (r.status === 401) {
    // Token revogado/expirado antes da hora: uma tentativa de renovar; se falhar, a sessão acabou.
    const fresh = await refreshSession(env, s);
    if (!fresh) {
      await destroySession(env, id);
      return unauth();
    }
    await storeSession(env, id, fresh);
    r = await callApi(env, fresh, url);
  }
  const headers = new Headers({ "content-type": r.headers.get("content-type") ?? "application/json", "cache-control": "no-store" });
  return withSecurity(new Response(r.body, { status: r.status, headers }));
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    return handle(req, env as unknown as WebEnv);
  },
};
