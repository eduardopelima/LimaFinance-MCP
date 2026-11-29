import type { OAuthHelpers } from "@cloudflare/workers-oauth-provider";
import { SCOPE_READ } from "./scopes";

/**
 * O site (Worker `web`) é um cliente OAuth "da casa": criado aqui, via RPC por Service Binding, nunca por DCR.
 * - público (PKCE, sem segredo): o token fica no servidor do site, então não há segredo a proteger no navegador;
 * - não expira (clientes de createClient não seguem o TTL do DCR);
 * - só recebe leitura: o site nunca grava, então nem pede nem ganha mcp:write (ver `scopesFor`).
 */
const KV_KEY = "firstparty:web:client_id";
export const WEB_CLIENT_NAME = "limafinance (site)";

export function webCallback(env: Env): string {
  if (!env.WEB_ORIGIN) throw new Error("WEB_ORIGIN não configurado no Worker de auth");
  return `${env.WEB_ORIGIN.replace(/\/+$/, "")}/auth/callback`;
}

/** Idempotente: devolve o mesmo client_id sempre; corrige a redirect URI se o endereço do site mudou. */
export async function ensureWebClient(env: Env, oauth: OAuthHelpers): Promise<string> {
  const redirect = webCallback(env);
  const existing = await env.OAUTH_KV.get(KV_KEY);
  if (existing) {
    const client = await oauth.lookupClient(existing);
    if (client) {
      if (client.redirectUris.length !== 1 || client.redirectUris[0] !== redirect) {
        await oauth.updateClient(existing, { redirectUris: [redirect], clientUri: env.WEB_ORIGIN });
      }
      return existing;
    }
  }
  const created = await oauth.createClient({
    clientName: WEB_CLIENT_NAME,
    clientUri: env.WEB_ORIGIN,
    redirectUris: [redirect],
    tokenEndpointAuthMethod: "none",
    grantTypes: ["authorization_code", "refresh_token"],
    responseTypes: ["code"],
  });
  await env.OAUTH_KV.put(KV_KEY, created.clientId);
  return created.clientId;
}

export async function isWebClient(env: Env, clientId: string): Promise<boolean> {
  return !!clientId && (await env.OAUTH_KV.get(KV_KEY)) === clientId;
}

/** Escopos concedidos: o site recebe só leitura, mesmo que o formulário de consentimento seja adulterado. */
export function scopesFor(webClient: boolean, tickedWrite: string[]): string[] {
  return webClient ? [SCOPE_READ, "offline_access"] : [SCOPE_READ, ...tickedWrite, "offline_access"];
}
