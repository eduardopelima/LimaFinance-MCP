import { type ReactNode, useEffect, useState } from "react";

/** Botão de copiar com confirmação curta. */
function CopyButton({ text }: { text: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      className="copy"
      onClick={() => navigator.clipboard.writeText(text).then(() => { setDone(true); setTimeout(() => setDone(false), 1500); })}
      aria-label={`Copiar ${text}`}
    >
      {done ? "Copiado ✓" : "Copiar"}
    </button>
  );
}

/** Um valor para a pessoa colar em algum lugar: rótulo + valor + copiar, dentro do passo onde é usado. */
function Field({ label, value, mono = true }: { label: string; value: string; mono?: boolean }) {
  return (
    <div className="field">
      <span className="field-label">{label}</span>
      <code className={mono ? "" : "plain"}>{value}</code>
      <CopyButton text={value} />
    </div>
  );
}

function Block({ value }: { value: string }) {
  return <div className="code"><pre>{value}</pre><CopyButton text={value} /></div>;
}

function Steps({ children }: { children: ReactNode }) {
  return <ol className="steps">{children}</ol>;
}

function Step({ title, children }: { title: ReactNode; children?: ReactNode }) {
  return (
    <li className="step">
      <div className="step-title">{title}</div>
      {children && <div className="step-body">{children}</div>}
    </li>
  );
}

const NAME = "limafinance";

/**
 * Link oficial do Claude que abre "Adicionar conector personalizado" já preenchido (claude.com/docs/connectors/
 * building/directory-vs-custom, "Custom connector install link"). Só preenche: a pessoa confere e confirma.
 */
function claudeInstallLink(url: string): string {
  const q = new URLSearchParams({ modal: "add-custom-connector", connectorName: NAME, connectorUrl: url });
  return `https://claude.ai/customize/connectors?${q}`;
}
const TEST = "quais são minhas categorias?";

type Client = "claude" | "chatgpt" | "gemini" | "claude-code";
const CLIENTS: { id: Client; label: string; hint: string }[] = [
  { id: "claude", label: "Claude", hint: "site, computador e celular" },
  { id: "chatgpt", label: "ChatGPT", hint: "site e computador" },
  { id: "gemini", label: "Gemini CLI", hint: "terminal" },
  { id: "claude-code", label: "Claude Code", hint: "terminal" },
];

function Login({ email }: { email: string }) {
  return (
    <Step title={<>Entre com o Google usando <strong className="email">{email}</strong></>}>
      <p>Na tela do limafinance, use a <strong>mesma conta</strong> deste site; com outra conta o acesso é recusado.
        Depois escolha se a IA pode <strong>registrar e editar</strong> ou <strong>só ler</strong> e confirme.</p>
    </Step>
  );
}

function ClaudeSteps({ url, email }: { url: string; email: string }) {
  return (
    <Steps>
      <Step title="Abra o Claude com o conector já preenchido">
        <p>
          <a className="button primary" href={claudeInstallLink(url)} target="_blank" rel="noreferrer">Adicionar ao Claude</a>
        </p>
        <p>Abre o Claude na tela <strong>Adicionar conector personalizado</strong> com nome e endereço preenchidos (o Claude
          avisa que vieram de um link). Confira, clique em <strong>Adicionar</strong> e depois em <strong>Conectar</strong>.</p>
        <details className="manual">
          <summary>Prefere preencher à mão?</summary>
          <p>Em <a href="https://claude.ai/customize/connectors" target="_blank" rel="noreferrer">Configurações → Conectores</a>,
            clique em <strong>Adicionar → Adicionar conector personalizado</strong> e preencha:</p>
          <Field label="Nome" value={NAME} />
          <Field label="URL do servidor" value={url} />
        </details>
      </Step>
      <Login email={email} />
      <Step title="Teste numa conversa nova">
        <p>No botão de ferramentas da conversa, confira se o <strong>limafinance</strong> está ativado e pergunte:</p>
        <Field label="Mensagem" value={TEST} mono={false} />
        <p className="muted small">No celular, o conector aparece sozinho depois de adicionado no site ou no computador.</p>
      </Step>
    </Steps>
  );
}

function ChatGPTSteps({ url, email }: { url: string; email: string }) {
  return (
    <Steps>
      <Step title={<>Ative o <strong>modo desenvolvedor</strong></>}>
        <p><strong>Configurações → Apps e conectores → Configurações avançadas</strong> → ative <strong>Modo desenvolvedor</strong>.
          É o que permite adicionar conectores próprios.</p>
      </Step>
      <Step title={<>Em <strong>Apps e conectores</strong>, clique em <strong>Criar</strong> e preencha</>}>
        <Field label="Nome" value={NAME} />
        <Field label="Descrição" value="Meu controle financeiro" mono={false} />
        <Field label="URL do servidor MCP" value={url} />
        <p>Em <strong>Autenticação</strong>, escolha <strong>OAuth</strong>. Marque que confia no aplicativo e clique em <strong>Criar</strong>.</p>
      </Step>
      <Login email={email} />
      <Step title="Teste numa conversa nova">
        <p>Clique em <strong>+ → Mais → Modo desenvolvedor</strong>, escolha o <strong>limafinance</strong> e pergunte:</p>
        <Field label="Mensagem" value={TEST} mono={false} />
      </Step>
    </Steps>
  );
}

function GeminiSteps({ url, email }: { url: string; email: string }) {
  const json = JSON.stringify({ mcpServers: { [NAME]: { httpUrl: url } } }, null, 2);
  return (
    <Steps>
      <Step title="Adicione o servidor no terminal">
        <Field label="Comando" value={`gemini mcp add --transport http -s user ${NAME} ${url}`} />
        <p className="muted small"><code>-s user</code> vale para todos os projetos. Sem ele, vale só na pasta atual.</p>
        <details className="manual">
          <summary>Seu Gemini CLI não tem o comando <code>gemini mcp add</code>?</summary>
          <p>Edite o arquivo de configuração e cole o trecho abaixo. Se ele já tiver um <code>"mcpServers"</code>, acrescente só o
            item <code>"limafinance"</code> dentro dele.</p>
          <Field label="macOS / Linux" value="~/.gemini/settings.json" />
          <Field label="Windows" value="%USERPROFILE%\.gemini\settings.json" />
          <Block value={json} />
        </details>
      </Step>
      <Step title="Faça o login pelo Gemini CLI">
        <p>Abra o Gemini CLI e rode:</p>
        <Field label="Comando" value={`/mcp auth ${NAME}`} />
        <p>O navegador abre na tela do limafinance.</p>
      </Step>
      <Login email={email} />
      <Step title="Teste">
        <p>Rode <code>/mcp</code> para ver o limafinance conectado e pergunte:</p>
        <Field label="Mensagem" value={TEST} mono={false} />
      </Step>
    </Steps>
  );
}

function ClaudeCodeSteps({ url, email }: { url: string; email: string }) {
  return (
    <Steps>
      <Step title="Adicione o servidor no terminal">
        <Field label="Comando" value={`claude mcp add --transport http --scope user ${NAME} ${url}`} />
        <p className="muted small"><code>--scope user</code> vale para todos os projetos. Sem ele, vale só no projeto atual.</p>
      </Step>
      <Step title="Faça o login pelo Claude Code">
        <p>Dentro do Claude Code, rode o comando abaixo, escolha o <strong>limafinance</strong> e <strong>Authenticate</strong>:</p>
        <Field label="Comando" value="/mcp" />
      </Step>
      <Login email={email} />
      <Step title="Teste">
        <Field label="Mensagem" value={TEST} mono={false} />
      </Step>
    </Steps>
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
  const [demo, setDemo] = useState(false);
  const [client, setClient] = useState<Client>(() => {
    const h = window.location.hash.slice(1) as Client;
    return CLIENTS.some((c) => c.id === h) ? h : "claude";
  });
  useEffect(() => {
    document.title = "Conectar sua IA · limafinance";
    fetch("/config.json").then((r) => r.json())
      .then((c: { mcpUrl: string; demo?: boolean }) => { setMcpUrl(c.mcpUrl); setDemo(!!c.demo); })
      .catch(() => setMcpUrl(null));
  }, []);
  const choose = (c: Client) => {
    setClient(c);
    window.history.replaceState(null, "", `#${c}`); // link direto para a aba: /conectar#chatgpt
  };

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Conectar sua IA</h1>
          <p className="muted">Leva cerca de um minuto. Depois é só conversar: a IA registra e consulta seus gastos.</p>
        </div>
      </div>

      <div className="tabs" role="tablist" aria-label="Onde você usa IA">
        {CLIENTS.map((c) => (
          <button key={c.id} role="tab" aria-selected={client === c.id} className="tab" onClick={() => choose(c.id)}>
            <strong>{c.label}</strong><span>{c.hint}</span>
          </button>
        ))}
      </div>

      {demo && (
        <p className="demo-note">
          Modo demonstração: o endereço abaixo é fictício. No site publicado aparece o endereço real do seu servidor.
        </p>
      )}

      <section className="card" role="tabpanel">
        {!mcpUrl ? <p className="muted">Carregando…</p> : (
          <>
            {client === "claude" && <ClaudeSteps url={mcpUrl} email={email} />}
            {client === "chatgpt" && <ChatGPTSteps url={mcpUrl} email={email} />}
            {client === "gemini" && <GeminiSteps url={mcpUrl} email={email} />}
            {client === "claude-code" && <ClaudeCodeSteps url={mcpUrl} email={email} />}
          </>
        )}
      </section>

      <section className="card">
        <h2>Depois de conectado, peça por exemplo</h2>
        <ul className="chips">
          {EXAMPLES.map((e) => (
            <li key={e}><span>{e}</span><CopyButton text={e} /></li>
          ))}
        </ul>
        <p className="muted small">Lançar, editar e excluir é sempre pela IA. Este site só mostra seus dados.</p>
      </section>

      <section className="card">
        <h2>Deu algum problema?</h2>
        <dl className="faq">
          <dt>Apareceu "Acesso não liberado"</dt>
          <dd>Você entrou com uma conta Google diferente de <strong>{email}</strong>, ou essa conta ainda não foi liberada.
            Desconecte e conecte de novo escolhendo a conta certa.</dd>
          <dt>A IA não usa o limafinance</dt>
          <dd>Confira se o conector está ativado na conversa e peça de forma direta: "use o limafinance para…".</dd>
          <dt>Quero que a IA só consulte, sem registrar</dt>
          <dd>Desconecte e conecte de novo; na tela de permissão, desmarque "registrar, editar e excluir".</dd>
        </dl>
      </section>
    </>
  );
}
