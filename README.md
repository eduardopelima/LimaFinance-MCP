# limafinance

[![pipeline](https://img.shields.io/github/actions/workflow/status/eduardopelima/LimaFinance-MCP/pipeline.yml?branch=main&label=pipeline&style=flat-square)](https://github.com/eduardopelima/LimaFinance-MCP/actions/workflows/pipeline.yml)
![Python](https://img.shields.io/badge/Python-Workers-3776AB?style=flat-square&logo=python&logoColor=white)
![Cloudflare](https://img.shields.io/badge/Cloudflare-Workers%20%C2%B7%20D1%20%C2%B7%20Queues-F38020?style=flat-square&logo=cloudflare&logoColor=white)
![MCP](https://img.shields.io/badge/MCP-stateless%20HTTP-1B2632?style=flat-square)
![OAuth](https://img.shields.io/badge/OAuth-2.1%20%2B%20PKCE-1B2632?style=flat-square)
![License](https://img.shields.io/badge/license-MIT-1B2632?style=flat-square)

**Controle financeiro pessoal por conversa, conferido com o seu banco.** Um servidor [MCP](https://modelcontextprotocol.io)
remoto que substitui a planilha de gastos: você fala com o Claude, o ChatGPT ou o Gemini CLI, e eles registram e
consultam seus lançamentos. Com um segundo MCP de open finance na mesma conversa (o
[Pluggy Passport](https://www.pluggy.ai/passport)), a IA confere o limafinance com o que o banco mostra e lança só o
que falta.

Não tem app nem site. Cada pessoa publica a própria instância na própria conta Cloudflare (o plano Free basta), e os
dados nunca passam por este repositório.

> **Você:** gastei 45,90 no mercado ontem e 120 de gasolina hoje<br>
> **Claude:** *(add_transactions)* Registrei 2 saídas: Alimentação › Mercado R$ 45,90 (23/11) e Transporte › Combustível R$ 120,00 (24/11).<br>
> **Você:** o condomínio vai ter rateio de 1.000 em janeiro, fevereiro e março<br>
> **Claude:** *(update_transaction ×3)* Pronto: esses 3 meses ficam em R$ 1.000,00; a partir de abril volta para R$ 510,00.<br>
> **Você:** quanto ainda posso gastar esse mês?<br>
> **Claude:** *(month_summary)* Você gastou R$ 3.212,40 de um teto de R$ 6.000,00. Restam R$ 2.787,60, cerca de R$ 398/dia.<br>
> **Você:** concilia dezembro com meu banco<br>
> **Claude:** *(Pluggy: search_transactions → limafinance: reconcile_bank)* 61 conferidos, 2 internos (pagamento da fatura e
> uma transferência entre suas contas) e 3 só no banco: iFood R$ 58,40, Uber R$ 23,10 e farmácia R$ 41,90, com categoria
> sugerida. Lanço os 3?

![Arquitetura do limafinance](docs/architecture/overview.svg)

## O que ele faz

- **Lançamentos em linguagem natural**, inclusive em lote ("registra esses 12 da fatura"), atômicos e idempotentes.
- **Consultas**: lista com filtros, resumo do mês por categoria comparado à meta, saldo, teto restante e R$/dia.
- **Competência é diferente de data real**: a fatura de dezembro paga em janeiro conta em dezembro.
- **Recorrências** (aluguel, assinaturas, salário) já lançadas como *previstos* (com fim: todos os meses até o fim; sem fim: os próximos 12), reajuste a
  partir de um mês e exceções pontuais (rateio, mês pulado) que nunca são sobrescritas.
- **Escrita segura**: categoria inexistente gera erro (nunca é criada sem você pedir), exclusão é reversível e toda
  escrita fica registrada na auditoria.
- **Dinheiro em centavos inteiros**, e "hoje" é calculado no seu fuso (`America/Sao_Paulo`).
- **Conciliação com o banco**: a IA traz o extrato de um MCP de open finance e o `reconcile_bank` separa o que bate, o que
  é movimento interno e o que falta lançar. Detalhes em [Limafinance + open finance](#limafinance--open-finance).
- **Importação** do histórico de uma planilha (CSV pt-BR), com dry-run e reexecução segura.

## Limafinance + open finance

São dois MCPs com papéis diferentes, conectados no mesmo assistente:

| | Pluggy Passport (open finance) | limafinance |
|---|---|---|
| Papel | **o que o banco já registrou** | **o seu livro-razão**: o que aconteceu e o que vai acontecer |
| Dados | contas, cartões, saldos e transações, direto dos bancos | lançamentos, competência, categorias, metas, recorrências, previstos |
| Escrita | só leitura | registra e edita pelas tools, com auditoria |
| Quem mantém | a Pluggy | você, na sua conta Cloudflare |

O limafinance não conversa com o Pluggy nem com banco nenhum, e não guarda credencial bancária. **Quem integra é a
IA**: busca as transações no Pluggy, manda o lote para o `reconcile_bank` e mostra o resultado. O limafinance compara
no servidor, com regras determinísticas, e devolve os grupos já somados. O LLM não faz a conta.

**Por que conciliar em vez de só importar o que o banco mostra:**

- **Compra parcelada e fatura aberta.** O open finance só mostra a parcela quando a fatura fecha. No limafinance a compra
  parcelada (uma recorrência com fim) e as contas fixas já aparecem como *previstos* nos meses certos, então o mês
  projetado fica certo antes de o banco saber. Quando a parcela aparece no banco, a conciliação a confere com o
  previsto, em vez de lançar de novo.
- **Sem gasto em dobro.** Pagamento de fatura (o débito na conta e o crédito no cartão) e transferência entre as suas
  contas vão para **internos** e nunca viram lançamento. Se só uma perna veio, vai para **a revisar**, nunca é
  ignorada em silêncio.
- **Competência e categorias continuam suas.** O banco confirma valor e data. A fatura de dezembro paga em janeiro
  segue contando em dezembro, nas suas categorias, não nas do banco.
- **Nada se perde.** O que está **só no banco** (o iFood que você esqueceu de falar) vem com categoria sugerida pelo seu
  histórico. O que está **só no limafinance** (dinheiro vivo, um previsto que não aconteceu) também aparece.
- **Rodar de novo é seguro.** O que a IA lança da conciliação leva a chave `bank:<id>`: na próxima vez aparece como
  **já importado**, mesmo que você tenha mudado a descrição ou a categoria.
- **Privacidade.** O lote do banco é processado em memória: não é gravado nem logado. Só vira dado o que você mandou
  lançar.

Como o `reconcile_bank` recebe um formato neutro (id, data, valor, tipo, conta, parcela), qualquer fonte serve: outro
MCP de open finance, um extrato colado na conversa ou um CSV.

## Como funciona

São dois Workers na sua conta Cloudflare:

- **`<prefixo>`** (Python): o endpoint `/mcp` com as 15 tools, as regras de negócio, o SQL no D1 e os jobs da fila.
  Usa [Cloudflare Python Workers](https://developers.cloudflare.com/workers/languages/python/) e o SDK oficial `mcp` 2.x.
- **`<prefixo>-auth`** (TypeScript): só o servidor OAuth 2.1, com a
  [`workers-oauth-provider`](https://github.com/cloudflare/workers-oauth-provider). Faz login pelo Google, confere a
  allowlist de e-mails e emite tokens. Não lê dados financeiros.

O Worker Python valida cada token chamando o de auth por RPC (Service Binding, sem passar pela internet). Toda query
filtra pelo `user_id` que vem do token, nunca de um parâmetro de tool.

<details>
<summary><b>Fluxo 1 · Conectar um cliente (OAuth)</b></summary>

![Fluxo de conexão OAuth](docs/architecture/flows/1-conectar.svg)

</details>

<details>
<summary><b>Fluxo 2 · Registrar um gasto</b></summary>

![Fluxo de registro de um gasto](docs/architecture/flows/2-registrar.svg)

</details>

<details>
<summary><b>Fluxo 3 · Recorrências</b></summary>

![Fluxo de recorrências](docs/architecture/flows/3-recorrencias.svg)

</details>

<details>
<summary><b>Fluxo 4 · Conciliar com o banco</b></summary>

![Fluxo de conciliação com o banco](docs/architecture/flows/4-conciliar.svg)

</details>

Decisões e trade-offs: [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) · Modelo de segurança: [`SECURITY.md`](SECURITY.md) ·
Convenções para agentes de código: [`CLAUDE.md`](CLAUDE.md). Os diagramas são gerados por
[`docs/architecture/draw.py`](docs/architecture/draw.py) (`python docs/architecture/draw.py`).

## Monte o seu

Tempo estimado: 20 a 30 minutos, quase todo gasto no console do Google.

### Antes de começar

- Uma conta [Cloudflare](https://dash.cloudflare.com/sign-up) (o plano Free serve).
- Uma conta Google (para o login).
- [Node.js](https://nodejs.org) 22+, [uv](https://docs.astral.sh/uv/getting-started/installation/) 0.13.4+ e git.
- No Windows, use o Git Bash para os comandos `.sh`.

### 1. Clone e crie o arquivo de configuração

```sh
git clone https://github.com/eduardopelima/LimaFinance-MCP limafinance && cd limafinance
git config core.hooksPath .githooks          # bloqueia commit de .env, CSV, tokens etc.
cp limafinance.env.example limafinance.env
```

No `limafinance.env`, preencha duas chaves:

| Chave | O que colocar |
|---|---|
| `LF_PREFIX` | Prefixo de todos os recursos. Com `limafinance`, os Workers se chamam `limafinance` e `limafinance-auth`. |
| `CF_WORKERS_SUBDOMAIN` | Seu subdomínio `*.workers.dev`. Está em dash.cloudflare.com → **Workers & Pages** → **Subdomain**, no canto direito. |

O `limafinance.env` fica fora do git e não guarda segredo nenhum.

### 2. Rode o instalador

```sh
uv run --no-project ci/deploy_your_own.py
```

Rode quantas vezes precisar. Ele verifica cada passo antes de agir e pula o que já está pronto: cria o D1, o KV e as
filas, grava os IDs no `limafinance.env`, aplica as migrations, publica os dois Workers e testa o deploy.

Quando precisa de algo que só você pode fazer, ele para com uma linha **`NEEDS:`** e mostra o que fazer. Faça e rode
de novo. São três paradas:

**a) Login na Cloudflare.** Rode `npx wrangler login`. Ele abre o navegador. Se você tiver mais de uma conta,
coloque o `CF_ACCOUNT_ID` no `limafinance.env` (o `npx wrangler whoami` mostra os IDs).

**b) Login com Google.** O instalador imprime a *redirect URI* exata. No
[console do Google Cloud](https://console.cloud.google.com/apis/credentials):

1. Crie um projeto (qualquer nome) ou use um que já exista.
2. Em **OAuth consent screen**, escolha **External**, preencha o nome do app e o seu e-mail e adicione o seu e-mail
   (e o de quem mais for usar) como **test user**.
3. Em **Credentials → Create credentials → OAuth client ID**, escolha **Web application** e, em
   **Authorized redirect URIs**, cole a URI impressa. Ela tem a forma
   `https://<prefixo>-auth.<subdominio>.workers.dev/oauth/google/callback`.
4. Copie o **Client ID** para `GOOGLE_CLIENT_ID` no `limafinance.env` e guarde o **Client secret** para o próximo passo.

Não marque a opção de cliente para agentes de IA: o Google aqui só identifica quem é você. Quem recebe o token é o
seu limafinance.

**c) Segredos.** Você digita os valores num prompt oculto. Eles vão direto para a Cloudflare, sem passar pelo
instalador nem pelo git:

```sh
cd auth
npx wrangler secret put GOOGLE_CLIENT_SECRET --env production
npx wrangler secret put ALLOWED_EMAILS --env production   # ex.: voce@gmail.com,outra@gmail.com
cd ..
```

O `ALLOWED_EMAILS` é a lista de quem pode entrar. Qualquer outro e-mail recebe "Acesso não liberado". Cada pessoa
da lista tem os próprios dados, isolados. A lista vale a cada requisição: tirar um e-mail corta na hora o acesso das
conexões que ele já tinha (os PATs dele você revoga à parte).

No fim, o instalador imprime o endpoint MCP, **`https://<prefixo>.<subdominio>.workers.dev/mcp`**, que é o endereço
que você cola no seu assistente.

### 3. Conecte o seu assistente

| Cliente | Como conectar |
|---|---|
| **Claude** (web, desktop, celular) | Configurações → **Conectores** → Adicionar conector personalizado → cole a URL `/mcp` → entre com o Google. |
| **ChatGPT** | Configurações → **Apps e conectores** → ative o modo desenvolvedor → crie um conector com a URL `/mcp` (OAuth). |
| **Claude Code** | `claude mcp add --transport http limafinance https://<...>/mcp` e depois `/mcp` para fazer o login. Ou use um token fixo (PAT, abaixo). |
| **Gemini CLI** | No `~/.gemini/settings.json`: `{"mcpServers":{"limafinance":{"httpUrl":"https://<...>/mcp","headers":{"Authorization":"Bearer lf_pat_..."}}}}` |

Na tela de consentimento você escolhe se o app pode só ler ou também registrar e editar. Comece a conversa com algo
como *"quais são minhas categorias?"* para o assistente chamar `get_context`.

**Conecte também o open finance** (opcional, para conciliar). No mesmo assistente, adicione o conector oficial do
Pluggy Passport: **`https://mcp.passport.pluggy.ai/mcp`**. Ele é só leitura e gratuito para uso pessoal. Crie a conta
no [Pluggy Passport](https://www.pluggy.ai/passport), conecte os seus bancos lá (só contas com CPF verificado) e faça o
login quando o assistente pedir. As credenciais ficam no Pluggy e no seu assistente, nunca no limafinance.

**Token fixo (PAT)**, para clientes que só aceitam header. O token aparece uma vez só e o banco guarda apenas o hash:

```sh
cd mcp && uv run scripts/create_token.py --email voce@gmail.com --name claude-code --env production [--read-only] [--days 365]
```

### 4. (Opcional) Importe o histórico da planilha

Exporte a planilha como CSV para `mcp/data/` (essa pasta fica fora do git). O formato esperado está em
[`mcp/scripts/exemplo-planilha.csv`](mcp/scripts/exemplo-planilha.csv), com as colunas Mês-Competência, Data,
Categoria, Subcategoria, Descrição, Ocorrência, Valor, Provento, Meta Gasto e Nota.

```sh
cd mcp
uv run scripts/import_planilha.py --file data/planilha.csv --email voce@gmail.com      # dry-run: confira import-out/report.txt
uv run scripts/import_planilha.py --file data/planilha.csv --email voce@gmail.com --apply --env production
```

Use o mesmo e-mail do login Google. Opções úteis:

| Opção | Para quê |
|---|---|
| `--income-categories "Salário,Rendimentos"` | categorias que são entrada (o resto vira saída) |
| `--skip-uncategorized` / `--default-category X` | o que fazer com linhas sem categoria (o padrão é dar erro) |
| `--until 2026-11 --recurrences-from-deferred` | não importa meses futuros; as linhas "Mensal" desses meses viram recorrências |

Rodar de novo não duplica nada.

### 5. Atualize quando sair versão nova

```sh
git pull
bash ci/deploy.sh production      # migrations → auth → mcp
cd mcp && uv run scripts/check_deploy.py --env production
```

As migrations só adicionam colunas e tabelas, então o código antigo continua funcionando durante o deploy.

<details>
<summary><b>Deploy automático pelo GitHub Actions (opcional)</b></summary>

O [`pipeline.yml`](.github/workflows/pipeline.yml) roda testes, typecheck, E2E com os dois Workers e dry-run do
bundle em todo PR. Com o deploy ligado, cada merge na `main` publica em **production**. Se a verificação pós-deploy falhar, o código volta sozinho para a versão anterior.

Para ligar no seu fork:

1. **Secrets do repositório**: `CLOUDFLARE_API_TOKEN` (template "Edit Cloudflare Workers" + D1:Edit + Queues:Edit) e
   `CLOUDFLARE_ACCOUNT_ID`.
2. **Environment** `production`, com as chaves do `limafinance.env` como *Variables* (`LF_PREFIX`,
   `CF_WORKERS_SUBDOMAIN`, `GOOGLE_CLIENT_ID`, `D1_ID_PRODUCTION`, `KV_ID_PRODUCTION`). Opcional: o secret
   `SMOKE_TOKEN`, um PAT só-leitura de produção.
3. **Variável do repositório** `DEPLOY_ENABLED=true`. Sem ela, o fork roda só o CI.
4. **Ruleset** na `main` (Settings → Rules): exigir PR, exigir os checks `testes + typecheck`,
   `e2e local (OAuth + MCP + Queue)` e `bundle Python (dry-run)`, e bloquear force push.

</details>

## No dia a dia

Fale normalmente. Alguns pedidos que funcionam bem:

| Você diz | O que acontece |
|---|---|
| "gastei 32 de uber ontem" | `add_transactions` com a data de ontem no seu fuso |
| "a fatura do cartão de dezembro deu 2.340, paguei dia 10/01" | lançamento com competência dezembro e data 10/01 |
| "aluguel de 1.800 todo dia 5, a partir de janeiro" | `create_recurrence`; sem fim, os próximos 12 meses aparecem como previstos |
| "o aluguel subiu para 1.950 desde março" | `update_recurrence` a partir de março, sem mexer nos meses que você editou à mão |
| "em julho não vou pagar a academia" | exclui só o lançamento de julho; a regra continua |
| "cancelei a Netflix em agosto" | `end_recurrence`: os meses seguintes são excluídos (dá para restaurar) |
| "meta de 6.000 para dezembro" | `set_budget` com teto global |
| "como fechou outubro?" | `month_summary`: entradas, saídas, categorias e o que está previsto |
| "comprei uma TV de 3.000 em 10x no cartão" | `create_recurrence` com fim: as 10 parcelas já entram como previstas, antes de cada fatura fechar |
| "concilia dezembro com meu banco" | a IA busca o extrato no Pluggy, chama `reconcile_bank` e propõe lançar o que falta |

<details>
<summary><b>As 15 tools</b></summary>

| Tool | Tipo | |
|---|---|---|
| `get_context` | leitura | hoje (no fuso do usuário), mês atual e árvore de categorias |
| `list_categories` | leitura | |
| `list_transactions` | leitura | competência, datas, tipo, categoria (inclui subcategorias), texto, excluídos, paginação e totais; marca `previsto` |
| `month_summary` | leitura | entradas, saídas, saldo, categoria vs. meta, teto global, R$/dia, realizado vs. previsto |
| `list_recurrences` | leitura | regras ativas e até que mês já foram geradas |
| `reconcile_bank` | leitura | concilia transações do banco (trazidas pela IA) com os lançamentos: conferidos, internos, só no banco (com categoria sugerida), só no limafinance |
| `add_transactions` | escrita | lote de 1 a 100, atômico, com `idempotency_key` por item |
| `update_transaction` | escrita | patch parcial; num lançamento de recorrência, vira exceção pontual |
| `delete_transactions` / `restore_transactions` | escrita | exclusão reversível |
| `create_category` | escrita | único caminho para criar categoria |
| `set_budget` | escrita | meta mensal por categoria ou teto global |
| `create_recurrence` | escrita | regra mensal; gera na hora todos os meses até o fim (ou 12 meses, se sem fim); backfill opcional |
| `update_recurrence` | escrita | reajuste permanente a partir de um mês (pode ser passado); preserva meses editados à mão |
| `end_recurrence` | escrita | encerra e exclui os lançamentos gerados depois do último mês |

</details>

## Conciliar com o banco

Com os dois conectores ligados, peça *"concilia dezembro com meu banco"*. A IA:

1. busca no Pluggy as transações do período, de **todas** as contas e cartões (faltando um cartão, o pagamento da
   fatura fica sem par e vai para *a revisar*);
2. chama `reconcile_bank` com o lote (até 500 transações e 400 dias por vez);
3. mostra os grupos e, com o seu OK, lança o que falta com `add_transactions`.

| Grupo | O que é | O que a IA faz |
|---|---|---|
| `ja_importados` | já lançado numa conciliação anterior (chave `bank:<id>`) | nada |
| `conferidos` | mesmo tipo e valor, data dentro da tolerância (padrão 3 dias); cada lado casa uma vez só | nada |
| `internos` | pagamento de fatura com as duas pernas, transferência entre contas próprias | nada: não é gasto |
| `a_revisar` | perna solta com cara de pagamento de fatura | pergunta |
| `so_no_banco` | não achou no limafinance; vem com `categoria_sugerida` e `candidatos` (ex.: mesmo valor em outra data, parcela × recorrência) | propõe lançar ou pergunta se já está lançado |
| `so_no_limafinance` | lançado aqui e ausente no banco no período (dinheiro vivo, previsto que não aconteceu) | mostra |

Use conectores de terceiros só depois de entender o que eles leem. Guarde credenciais na configuração de usuário do
cliente, nunca na pasta do projeto (o pre-commit bloqueia `.mcp.json`).

## Problemas comuns

| Sintoma | Causa provável |
|---|---|
| "Acesso não liberado" no login | o e-mail não está no `ALLOWED_EMAILS` (`npx wrangler secret put ALLOWED_EMAILS --env production` no `auth/`) |
| Google diz `redirect_uri_mismatch` | a redirect URI do OAuth client não é idêntica à que o instalador imprimiu |
| Google diz "app não verificado" ou bloqueia | o e-mail não foi adicionado como *test user* na OAuth consent screen |
| O assistente não vê uma tool nova | desconecte e reconecte o conector (os clientes guardam a lista de tools) |
| Conciliação com muitos itens em *a revisar* | faltou um cartão ou uma conta no lote: peça para a IA buscar todas as contas do período |
| Pluggy não mostra uma conta ou um banco | o Pluggy Passport só expõe contas e conexões com CPF verificado; confira no app do Pluggy |
| Claude ou ChatGPT não conectam, mas o `curl` funciona | Bot Fight Mode ou WAF da Cloudflare bloqueando os clientes; libere o `/mcp` |
| `wrangler` reclama de várias contas | defina `CF_ACCOUNT_ID` no `limafinance.env` |
| Script `.sh` quebra no Linux/CI | o arquivo foi salvo com CRLF; o repositório usa LF (`.gitattributes`) |

## Desenvolvimento

Para o sistema inteiro local, com login de desenvolvimento:

```sh
cd auth && npm install && cp .dev.vars.example .dev.vars && cd ..   # ALLOWED_EMAILS do login dev
cd mcp && uv sync && cp .dev.vars.example .dev.vars && cd ..
uv run --no-project ci/render_config.py                              # gera auth/ e mcp/wrangler.jsonc
(cd mcp && npx wrangler d1 migrations apply DB --local --persist-to ../.wrangler/state)

# dois terminais
cd auth && npx wrangler dev --port 8788 --persist-to ../.wrangler/state
cd mcp  && uv run pywrangler dev --port 8787 --persist-to ../.wrangler/state

cd mcp && uv run pytest        # unitários + domínio contra SQLite com as migrations reais
bash ci/e2e.sh                 # o mesmo E2E do CI (pare os wrangler dev antes: usa as portas 8787/8788)
```

Localmente, a página de consentimento oferece um **login dev** (sem Google), que só funciona em `localhost`. Para
inspecionar as tools, use o [MCP Inspector](https://github.com/modelcontextprotocol/inspector):

```sh
npx @modelcontextprotocol/inspector --cli http://localhost:8787/mcp --transport http \
  --header "Authorization: Bearer lf_pat_..." --method tools/list
```

Regras do código (dinheiro em centavos, "hoje" no fuso do usuário, `user_id` só do token, migrations só para frente)
estão no [`CLAUDE.md`](CLAUDE.md).

## Licença

[MIT](LICENSE)
