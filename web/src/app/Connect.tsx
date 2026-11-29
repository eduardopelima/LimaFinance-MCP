import { useEffect, useState } from "react";

function Copy({ text, label = "Copiar" }: { text: string; label?: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      className="copy"
      onClick={() => navigator.clipboard.writeText(text).then(() => { setDone(true); setTimeout(() => setDone(false), 1500); })}
    >
      {done ? "Copiado ✓" : label}
    </button>
  );
}

function Code({ text }: { text: string }) {
  return (
    <div className="code"><pre>{text}</pre><Copy text={text} /></div>
  );
}

const EXAMPLES = [
  "gastei 45,90 no mercado hoje",
  "recebi meu salário de 8.500",
  "quanto gastei com alimentação este mês?",
  "como fechou outubro? compare com setembro",
  "aluguel de 1.800 todo dia 5, a partir de janeiro",
  "a fatura do cartão de dezembro deu 2.340, paguei dia 10/01",
];

export function Connect({ email }: { email: string }) {
  const [mcpUrl, setMcpUrl] = useState<string | null>(null);
  useEffect(() => {
    document.title = "Conectar sua IA · limafinance";
    fetch("/config.json").then((r) => r.json()).then((c: { mcpUrl: string }) => setMcpUrl(c.mcpUrl)).catch(() => setMcpUrl(null));
  }, []);
  const url = mcpUrl ?? "…";
  const gemini = JSON.stringify({ mcpServers: { limafinance: { httpUrl: url } } }, null, 2);

  return (
    <>
      <div className="page-head"><h1>Conectar sua IA</h1></div>
      <section className="card">
        <p>
          O limafinance funciona dentro da sua IA: você conversa normalmente e ela registra e consulta seus gastos.
          O endereço é o mesmo para todo mundo; quem decide de quem são os dados é o login. Ao conectar, entre com a
          mesma conta Google deste site (<strong>{email}</strong>).
        </p>
        <div className="url-box">
          <span className="muted">Endereço do conector (MCP)</span>
          <code>{url}</code>
          {mcpUrl && <Copy text={mcpUrl} label="Copiar endereço" />}
        </div>
        <p className="muted small">
          Na tela de permissão você escolhe se a IA pode só ler ou também registrar e editar. Dá para desconectar a
          qualquer momento nas configurações da própria IA.
        </p>
      </section>

      <section className="card">
        <h2>Claude (site, app de computador ou celular)</h2>
        <ol>
          <li>Abra <strong>Configurações → Conectores</strong> e escolha <strong>Adicionar conector personalizado</strong>.</li>
          <li>Dê o nome <strong>limafinance</strong> e cole o endereço acima.</li>
          <li>Clique em <strong>Conectar</strong>, entre com o Google e permita o acesso.</li>
          <li>Numa conversa, ative o limafinance no menu de ferramentas e pergunte: <em>"quais são minhas categorias?"</em></li>
        </ol>
      </section>

      <section className="card">
        <h2>ChatGPT</h2>
        <ol>
          <li>Abra <strong>Configurações → Apps e conectores → Configurações avançadas</strong> e ative o <strong>modo desenvolvedor</strong>.</li>
          <li>Em <strong>Apps e conectores</strong>, clique em <strong>Criar</strong>: nome <strong>limafinance</strong>, cole o endereço acima e escolha autenticação <strong>OAuth</strong>.</li>
          <li>Entre com o Google e permita o acesso.</li>
          <li>Numa conversa, escolha o limafinance em <strong>+ → Modo desenvolvedor</strong> e comece a usar.</li>
        </ol>
      </section>

      <section className="card">
        <h2>Gemini CLI</h2>
        <ol>
          <li>No arquivo <code>~/.gemini/settings.json</code>, acrescente:</li>
        </ol>
        <Code text={gemini} />
        <ol start={2}>
          <li>Abra o Gemini CLI e rode <code>/mcp auth limafinance</code>. O navegador abre para você entrar com o Google.</li>
          <li>Confira com <code>/mcp</code>: o limafinance deve aparecer conectado.</li>
        </ol>
      </section>

      <section className="card">
        <h2>Claude Code</h2>
        <ol><li>No terminal:</li></ol>
        <Code text={`claude mcp add --transport http limafinance ${url}`} />
        <ol start={2}>
          <li>Dentro do Claude Code, rode <code>/mcp</code>, escolha o limafinance e <strong>Autenticar</strong>.</li>
        </ol>
      </section>

      <section className="card">
        <h2>O que pedir</h2>
        <ul className="examples">{EXAMPLES.map((e) => <li key={e}>"{e}"</li>)}</ul>
        <p className="muted small">Lançar, editar e excluir é sempre pela IA. Este site só mostra seus dados.</p>
      </section>
    </>
  );
}
