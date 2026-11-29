/**
 * Sessão do site (padrão "backend for frontend"): os tokens OAuth ficam no KV; o navegador só tem um cookie HttpOnly
 * com um ID aleatório. No KV a chave é o SHA-256 desse ID: quem lê o KV não consegue montar o cookie.
 */
import { randomToken, sha256 } from "./http";

export const SESSION_TTL = 90 * 86400; // = refresh token do auth
export const STATE_TTL = 600;
const REFRESH_MARGIN_MS = 60_000;

export interface KV {
  get(key: string): Promise<string | null>;
  put(key: string, value: string, opts?: { expirationTtl?: number }): Promise<void>;
  delete(key: string): Promise<void>;
}

export interface Fetcher {
  fetch(req: Request): Promise<Response>;
}

export interface WebEnv {
  WEB_ORIGIN: string;
  AUTH_ISSUER: string;
  MCP_RESOURCE: string;
  ASSETS: Fetcher;
  AUTH: Fetcher & { webClientId(): Promise<string> };
  MCP: Fetcher;
  SESSIONS: KV;
}

export interface Session {
  access: string;
  refresh: string | null;
  expiresAt: number; // ms epoch do access token
  clientId: string;
}

export interface LoginState {
  verifier: string;
  clientId: string;
}

interface TokenResponse {
  access_token: string;
  refresh_token?: string;
  expires_in?: number;
}

const sessKey = async (id: string) => `websess:${await sha256(id)}`;
const stateKey = (state: string) => `webstate:${state}`;

export function callbackUrl(env: WebEnv): string {
  return `${env.WEB_ORIGIN.replace(/\/+$/, "")}/auth/callback`;
}

export async function saveState(env: WebEnv, state: string, data: LoginState): Promise<void> {
  await env.SESSIONS.put(stateKey(state), JSON.stringify(data), { expirationTtl: STATE_TTL });
}

/** Uso único: lê e apaga. */
export async function takeState(env: WebEnv, state: string): Promise<LoginState | null> {
  const raw = await env.SESSIONS.get(stateKey(state));
  if (!raw) return null;
  await env.SESSIONS.delete(stateKey(state));
  return JSON.parse(raw) as LoginState;
}

export async function createSession(env: WebEnv, s: Session): Promise<string> {
  const id = randomToken(32);
  await env.SESSIONS.put(await sessKey(id), JSON.stringify(s), { expirationTtl: SESSION_TTL });
  return id;
}

export async function loadSession(env: WebEnv, id: string): Promise<Session | null> {
  const raw = await env.SESSIONS.get(await sessKey(id));
  return raw ? (JSON.parse(raw) as Session) : null;
}

export async function storeSession(env: WebEnv, id: string, s: Session): Promise<void> {
  await env.SESSIONS.put(await sessKey(id), JSON.stringify(s), { expirationTtl: SESSION_TTL });
}

export async function destroySession(env: WebEnv, id: string): Promise<void> {
  await env.SESSIONS.delete(await sessKey(id));
}

/** POST no /oauth/token do auth, pelo Service Binding (não passa pela internet). */
async function tokenEndpoint(env: WebEnv, form: Record<string, string>): Promise<Response> {
  return env.AUTH.fetch(
    new Request(`${env.AUTH_ISSUER.replace(/\/+$/, "")}/oauth/token`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams(form).toString(),
    }),
  );
}

function toSession(t: TokenResponse, clientId: string, previousRefresh: string | null): Session {
  return {
    access: t.access_token,
    refresh: t.refresh_token ?? previousRefresh,
    expiresAt: Date.now() + (t.expires_in ?? 3600) * 1000,
    clientId,
  };
}

export async function exchangeCode(env: WebEnv, code: string, st: LoginState): Promise<Session | null> {
  const r = await tokenEndpoint(env, {
    grant_type: "authorization_code",
    code,
    redirect_uri: callbackUrl(env),
    client_id: st.clientId,
    code_verifier: st.verifier,
    resource: env.MCP_RESOURCE,
  });
  if (!r.ok) return null;
  const t = (await r.json()) as TokenResponse;
  return t.access_token ? toSession(t, st.clientId, null) : null;
}

export async function refreshSession(env: WebEnv, s: Session): Promise<Session | null> {
  if (!s.refresh) return null;
  const r = await tokenEndpoint(env, {
    grant_type: "refresh_token",
    refresh_token: s.refresh,
    client_id: s.clientId,
    resource: env.MCP_RESOURCE,
  });
  if (!r.ok) return null;
  const t = (await r.json()) as TokenResponse;
  return t.access_token ? toSession(t, s.clientId, s.refresh) : null;
}

export function needsRefresh(s: Session, now = Date.now()): boolean {
  return s.expiresAt - now < REFRESH_MARGIN_MS;
}

/** Logout de verdade: revoga o grant no auth (RFC 7009 com refresh token derruba access + refresh). */
export async function revoke(env: WebEnv, s: Session): Promise<void> {
  const token = s.refresh ?? s.access;
  await tokenEndpoint(env, {
    token,
    token_type_hint: s.refresh ? "refresh_token" : "access_token",
    client_id: s.clientId,
  }).catch(() => undefined);
}
