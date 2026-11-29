import { useEffect, useState } from "react";
import { type Me, Unauthenticated, getJSON, logout } from "./api";
import { Connect } from "./Connect";
import { Dashboard } from "./Dashboard";
import { Recurrences } from "./Recurrences";
import { Transactions } from "./Transactions";

const ROUTES = [
  { path: "/", label: "Painel" },
  { path: "/lancamentos", label: "Lançamentos" },
  { path: "/recorrencias", label: "Recorrências" },
  { path: "/conectar", label: "Conectar sua IA" },
] as const;

const LOGIN_ERRORS: Record<string, string> = {
  cancelado: "Login cancelado.",
  invalido: "Não foi possível confirmar o login. Tente de novo.",
  expirado: "O login demorou demais. Tente de novo.",
  falhou: "Não foi possível concluir o login. Tente de novo.",
};

function usePath(): [string, (p: string) => void] {
  const [path, setPath] = useState(window.location.pathname);
  useEffect(() => {
    const on = () => setPath(window.location.pathname);
    window.addEventListener("popstate", on);
    return () => window.removeEventListener("popstate", on);
  }, []);
  const go = (p: string) => {
    window.history.pushState(null, "", p);
    setPath(p);
    window.scrollTo(0, 0);
  };
  return [path, go];
}

function Landing() {
  const reason = new URLSearchParams(window.location.search).get("login");
  return (
    <main className="landing">
      <h1>limafinance</h1>
      <p>Seu controle financeiro dentro da IA. Aqui você acompanha os gastos e aprende a conectar o Claude, o ChatGPT
        ou o Gemini.</p>
      {reason && LOGIN_ERRORS[reason] && <p className="error">{LOGIN_ERRORS[reason]}</p>}
      <a className="button primary" href="/auth/login">Entrar com Google</a>
      <p className="muted small">O acesso é liberado por convite.</p>
    </main>
  );
}

export function App() {
  const [me, setMe] = useState<Me | null>(null);
  const [state, setState] = useState<"loading" | "anon" | "in" | "error">("loading");
  const [path, go] = usePath();
  const [demo, setDemo] = useState(false);
  useEffect(() => {
    fetch("/config.json").then((r) => r.json()).then((c: { demo?: boolean }) => setDemo(!!c.demo)).catch(() => undefined);
  }, []);

  useEffect(() => {
    getJSON<Me>("/api/me")
      .then((m) => { setMe(m); setState("in"); })
      .catch((e) => setState(e instanceof Unauthenticated ? "anon" : "error"));
  }, []);

  if (state === "loading") return <main className="center muted">Carregando…</main>;
  if (state === "anon") return <Landing />;
  if (state === "error" || !me) return <main className="center error">Não foi possível carregar. Recarregue a página.</main>;

  const route = ROUTES.find((r) => r.path === path) ?? ROUTES[0];
  return (
    <>
      {demo && <div className="demo-banner">Modo demonstração · dados fictícios (npm run mock)</div>}
      <header className="top">
        <a className="brand" href="/" onClick={(e) => { e.preventDefault(); go("/"); }} aria-label="limafinance: ir para o painel">
          limafinance
        </a>
        <nav>
          {ROUTES.map((r) => (
            <a key={r.path} href={r.path} aria-current={route.path === r.path ? "page" : undefined}
              onClick={(e) => { e.preventDefault(); go(r.path); }}>{r.label}</a>
          ))}
        </nav>
        <span className="muted small">{me.email}</span>
        <button className="link" onClick={() => logout().then(() => window.location.assign("/"))}>Sair</button>
      </header>
      <main className="content">
        {route.path === "/" && <Dashboard currentMonth={me.current_month} />}
        {route.path === "/lancamentos" && <Transactions currentMonth={me.current_month} categories={me.categories} />}
        {route.path === "/recorrencias" && <Recurrences categories={me.categories} />}
        {route.path === "/conectar" && <Connect email={me.email} />}
      </main>
    </>
  );
}
