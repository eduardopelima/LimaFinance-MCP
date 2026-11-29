import type { Plugin } from "vite";
import * as data from "./data";

/**
 * `npm run mock`: o servidor do Vite responde às rotas do Worker com dados fictícios. Sem login Google, sem Workers.
 * "Sair" leva à tela de entrada; "Entrar com Google" volta direto (sessão fictícia em memória).
 */
export function mockApi(): Plugin {
  let loggedIn = true;
  return {
    name: "limafinance-mock-api",
    apply: "serve",
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const url = new URL(req.url ?? "/", "http://mock");
        const send = (status: number, body?: unknown, headers: Record<string, string> = {}) => {
          res.writeHead(status, { "content-type": "application/json; charset=utf-8", ...headers });
          res.end(body === undefined ? "" : JSON.stringify(body));
        };
        const p = url.pathname;
        // demo: true faz o site mostrar a faixa "modo demonstração" (endereço e dados fictícios)
        if (p === "/config.json") return send(200, { mcpUrl: "https://limafinance.exemplo.workers.dev/mcp", demo: true });
        if (p === "/auth/login") { loggedIn = true; return send(302, undefined, { location: "/" }); }
        if (p === "/auth/logout") { loggedIn = false; return send(204); }
        if (!p.startsWith("/api/")) return next();
        if (req.method !== "GET") return send(405, { error: "method_not_allowed", message: "O site é só leitura." });
        if (!loggedIn) return send(401, { error: "unauthenticated", message: "Faça login." });
        const q = url.searchParams;
        switch (p) {
          case "/api/me": return send(200, data.me());
          case "/api/summary": return send(200, data.summary(q.get("month") || undefined));
          case "/api/trend": return send(200, data.trend(Number(q.get("months") ?? 12), q.get("until") || undefined));
          case "/api/transactions": return send(200, data.transactions(q));
          case "/api/recurrences": return send(200, data.recurrences());
          default: return send(404, { error: "not_found", message: "Rota inexistente." });
        }
      });
    },
  };
}
