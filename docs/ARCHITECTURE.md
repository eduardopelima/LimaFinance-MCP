# Arquitetura do limafinance (v1, Python, para aprovação)

## Visão geral

![Arquitetura do limafinance](architecture/overview.svg)

Fluxos: [conectar (OAuth)](architecture/flows/1-conectar.svg) · [registrar um gasto](architecture/flows/2-registrar.svg) ·
[recorrências](architecture/flows/3-recorrencias.svg). Gerados por [`architecture/draw.py`](architecture/draw.py).

Versão em texto:

```
 Claude (web/desktop/Code) ─┐                        ┌─────────────────────────────────────────────┐
 ChatGPT (dev mode)        ─┼── HTTPS /mcp ─────────▶│ Worker "limafinance" (PYTHON)               │
 Gemini CLI                ─┘                        │  /mcp  MCPServer (SDK mcp 2.x) stateless     │
        │                                            │        14 tools · Pydantic · domínio · SQL   │
        │ 401 → /.well-known/oauth-protected-resource│  auth: PAT "lf_pat_…" (D1)                   │
        │      aponta para o authorization server    │        ou OAuth ──RPC──┐                     │
        ▼                                            │  cron 03:00 UTC ─▶ Queue ─▶ consumer         │
 ┌───────────────────────────────────────┐           └───────────┬──────────┼──────────────────────┘
 │ Worker "limafinance-auth" (TS, ~250 l)│◀── Service Binding ───┘          │ D1 "DB" · Queue "JOBS"
 │  /authorize (consentimento)           │    validateToken(resource, token)
 │  /oauth/token|register, metadata      │
 │  login Google (allowlist) | dev local │── KV "OAUTH_KV" (grants/tokens com hash)
 └───────────────────────────────────────┘
        ▲ OAuth (cliente "da casa", só mcp:read) + RPC webClientId
 ┌──────┴────────────────────────────────┐  Service Binding: /api/* (GET) com o token da sessão
 │ Worker "limafinance-web" (TS + React) │──────────────────────────────▶ Worker Python /api
 │  site estático (Static Assets, SPA)   │
 │  /auth/login|callback|logout, sessão  │── KV (mesmo namespace, prefixos websess:/webstate:)
 └───────────────────────────────────────┘◀── navegador (só cookie HttpOnly; nunca vê token)
```

## Decisões

| # | Decisão | Por quê |
|---|---|---|
| 1 | **Python para tudo que é do domínio** | Tools, regras, SQL, Queue, cron, import e testes estão em Python (Pyodide). Protótipo validado: `mcp` 2.x + pydantic rodam no Pyodide 3.14. |
| 2 | **OAuth num Worker TS separado** | `workers-oauth-provider` (DCR, CIMD, PKCE, rotação de refresh, consentimento anti-CSRF) não tem equivalente em Python. Reescrever OAuth à mão para dados financeiros seria o maior risco do projeto. O TS fica isolado, pequeno e sem acesso aos dados. |
| 3 | **Validação por RPC (Service Binding)** | O Python chama `AUTH.validateToken(resource, token)`: sem tráfego pela internet nem segredo compartilhado. É a forma "split" recomendada pela própria lib. |
| 4 | **MCP stateless** | Uma instância de `MCPServer` por requisição, `json_response`, GET/DELETE `/mcp` → 405 (não há stream nem sessão). |
| 5 | **OAuth com DCR + CIMD** | ChatGPT e Gemini CLI usam DCR. Claude usa CIMD. Ambos ligados. |
| 6 | **Login upstream = Google** | Família e amigos já têm conta Google. Allowlist por e-mail verificado. |
| 7 | **PAT para bearer fixo** | Claude Code e Gemini CLI aceitam header. O token é guardado como SHA-256 e validado no Python. Escopo só-leitura opcional. |
| 8 | **Multi-tenant desde o dia 1** | `user_id` em todas as tabelas. Vem do token, nunca de parâmetro de tool. O auth só conhece o e-mail, e o Python cria/acha o usuário. Sem RLS no D1, o isolamento tem três barreiras: triggers (`0004`) recusam referência a dado de outro usuário e troca de dono; `db.check_scope` recusa em produção SQL em tabela de usuário sem `user_id`; `tests/test_isolation.py` faz um usuário autenticado tentar alcançar os dados de outro por todas as tools. Tentativas com ID alheio respondem `not_found` e ficam no `audit_log`. Isolamento físico (banco por usuário, ex.: Durable Object com SQLite) é a evolução se houver cadastro aberto em escala. |
| 9 | **Livro-razão único** | Entrada e saída na mesma tabela, `kind` + `amount_cents > 0`. Competência separada da data real. |
| 10 | **Recorrência = regra materializada** | Gera lançamentos reais com a chave `rec:<id>:<mês>`, a partir do mês corrente: com `end_month`, todos até o fim de uma vez (máx. 420 meses); sem fim, janela de 12 meses contando o corrente, que o cron diário rola. A regra guarda o valor padrão; exceção pontual (rateio) = editar o lançamento, que vira `recurrence_override` e nunca é sobrescrito; reajuste = `update_recurrence` (regra + meses gerados ≥ `from_month`, exceto os editados). Lançamento com data futura sai como `previsto`. |
| 11 | **Queue já na v1** | O cron faz fan-out de um job por usuário. Pronto para N usuários. Jobs novos entram em `jobs.py`. |
| 12 | **Escrita segura** | Soft delete, idempotency_key, lote atômico, validação total antes de gravar, `audit_log` no mesmo batch, escopo `mcp:write`. |
| 13 | **Import por script** | `mcp/scripts/import_planilha.py` (CPython, reaproveita `limafinance.lib`): CSV pt-BR → SQL idempotente, dry-run por padrão. |
| 14 | **Config por deploy, fora do código** | Repositório público e "deploy your own": `wrangler.base.jsonc` versionado + `limafinance.env` (ou Variables do GitHub) → `ci/render_config.py` gera os `wrangler.jsonc`. Nomes derivam de um prefixo; IDs são preenchidos por `ci/deploy_your_own.py`. |

## CI/CD

```
PR ──▶ test ─┐  (checks obrigatórios:
       e2e  ─┼─  merge só libera com ─▶ (merge na main) ─▶ production: migrations → auth → mcp → verificação ─▶ fim
       bundle┘   os três verdes)                                                                │ falhou
                                                                                                └─▶ rollback (código)
```

- GitHub Actions. Um ambiente Cloudflare (production), publicado automaticamente no merge. Sem staging: o e2e do PR já
  sobe os dois Workers completos; os scripts ainda aceitam `--env staging` para quem quiser criar um.
- Ruleset na `main`: sem push direto nem force push; merge só por PR com `test`, `e2e` e `bundle` verdes.
- O e2e do CI sobe os dois Workers de verdade (wrangler dev) e faz OAuth completo + MCP + cron/Queue. A verificação
  pós-deploy é o mesmo script rodado contra a URL publicada, sem escrever dados (PAT só-leitura opcional).
- Rollback volta só o código. Por isso as migrations seguem expand/contract (ver `CLAUDE.md`).

## Custos de ter escolhido Python

- **Cold start** ~1 s em produção (snapshot de memória). Imperceptível numa conversa, mas maior que no TS.
- **Dois deploys** (auth e mcp), e o auth primeiro na primeira vez.
- **Pacotes**: só puros ou compilados para Pyodide. Toda dependência nova precisa ser testada com `pywrangler dev`.
- **Cron local**: Python Worker não tem `/__scheduled`. Usa-se a API local do wrangler (ver `CLAUDE.md`).

## Tools (14)

| Tool | Tipo | Notas |
|---|---|---|
| `get_context` | leitura | hoje (SP), mês atual, árvore de categorias. O LLM chama primeiro. |
| `list_categories` | leitura | |
| `list_transactions` | leitura | filtros: competência, intervalo de datas, kind, categoria (inclui subs), texto, excluídos; ordenação em vários critérios (`order`); paginação; totais |
| `month_summary` | leitura | entradas, saídas, saldo, por categoria vs. meta, teto global, R$/dia restante, `realizado` vs. `previsto` |
| `list_recurrences` | leitura | |
| `add_transactions` | escrita | lote 1–100, atômico, idempotency_key por item |
| `update_transaction` | escrita | patch parcial |
| `delete_transactions` / `restore_transactions` | escrita | soft delete reversível (`destructiveHint` na exclusão) |
| `create_category` | escrita | único caminho para criar categoria |
| `set_budget` | escrita | upsert/remove. Sem categoria = teto global |
| `create_recurrence` | escrita | gera na hora todos os meses até `end_month` (sem fim: 12 meses); `include_past_months` para backfill |
| `update_recurrence` | escrita | reajuste permanente a partir de `from_month` (sem fim: até 12 meses à frente); devolve `kept_edited` |
| `end_recurrence` | escrita | encerra e faz soft delete dos gerados depois de `last_month`; se `last_month` passa da janela, gera até ele (`destructiveHint`) |

## API de leitura do site (`/api/*`)

No mesmo Worker Python, em `limafinance/api.py`. Só `GET`, só leitura: lançar e editar continua sendo pelas tools.
Autenticação igual à do `/mcp` (Bearer OAuth preso ao `MCP_RESOURCE` ou PAT, escopo `mcp:read`), e o `user_id` vem
só do token. O site (Worker `web`) chama estas rotas por Service Binding; o navegador nunca vê o token.

| Rota | Parâmetros | Devolve |
|---|---|---|
| `/api/me` | | e-mail, fuso, hoje, mês corrente, árvore de categorias |
| `/api/summary` | `month` | o mesmo de `month_summary` |
| `/api/trend` | `months` (1–36, padrão 12), `until` | entradas, saídas e saldo por mês de competência, meses vazios zerados |
| `/api/transactions` | `month`, `date_from`, `date_to`, `kind`, `category`, `search`, `limit`, `offset`, `order` | o mesmo de `list_transactions`; `order` = até 4 critérios como um ORDER BY (`date,category`, `-amount`), lista fechada |
| `/api/recurrences` | `include_ended` | `{items}` como em `list_recurrences`, com `paid_cents`/`paid_count`/`pago_ate_hoje` (já movimentado até hoje) |

Erros em JSON `{error, message}`: 401 sem token ou token inválido, 403 sem `mcp:read`, 400 entrada inválida, 404 rota
ou categoria inexistente, 405 método diferente de GET. Respostas com `cache-control: no-store`.

## Site (`web/`, Worker `limafinance-web`)

Só leitura: painel do mês, gráfico de 12 meses, lançamentos e o passo a passo para conectar a IA.

- **Login**: o site é um cliente OAuth "da casa", criado pelo próprio auth (RPC `webClientId`, sem DCR, não expira),
  público com PKCE. O auth mostra uma tela "Entrar no limafinance" sem opção de escrita e força `mcp:read` no grant
  (`finish()`), mesmo com o formulário adulterado. O `state` vai também num cookie: o callback só aceita o login
  iniciado no mesmo navegador.
- **Sessão (BFF)**: tokens no KV (`websess:<sha256 do id>`, 90 dias), navegador só com `__Host-lf_session`
  HttpOnly/Secure/SameSite=Lax. O Worker renova o access token sozinho; logout é POST da mesma origem e revoga o grant.
- **Dados**: `/api/*` (lista fechada, só GET) repassado ao Worker Python por Service Binding com o Bearer da sessão.
- **Cabeçalhos**: CSP `default-src 'self'` + `frame-ancestors 'none'`, nos estáticos (`public/_headers`) e nas rotas do Worker.
- **Testes**: `web/test` (vitest: login, callback, sessão, renovação, logout) e `mcp/scripts/web_smoke.py` no E2E com
  os três Workers (inclui provar que o token do site não tem `mcp:write`).

## Mapeamento da planilha

| Coluna | Destino |
|---|---|
| Mês-Competência | `transactions.competence_month` |
| Data | `transactions.occurred_on` (vazia → dia 1 da competência) |
| Categoria / Subcategoria | `categories` (2 níveis), criadas pelo import |
| Descrição, Nota | `description`, `note` |
| Valor | `amount_cents`. `kind` = `income` se a categoria estiver em `--income-categories`, senão `expense` |
| Ocorrência = Mensal | importado como lançamento normal. O relatório lista candidatos a `create_recurrence` |
| Provento | **um valor por mês** → 1 lançamento `income` "Provento do mês" (categoria `Proventos`) |
| Meta Gasto | **um valor por mês** → `budgets` global do mês |

## Pontos que ainda precisam da sua decisão

1. **Provento/Meta Gasto** são valores mensais repetidos nas linhas? (assumido; erro se divergirem no mesmo mês)
2. **Valores negativos** na planilha: hoje geram aviso e entram como positivos. "Negativo = entrada"?
3. **Google como login** (alternativas: GitHub, magic link).
4. **Escrita no ChatGPT**: só testando no seu plano.

## Fora da v1 (já previsto no desenho)

- Webapp de cadastro: a tabela `users` já existe, e a allowlist vira status no banco (o auth consultaria via RPC).
- Revogar PAT por tool/web, renomear/arquivar categoria, alertas de meta via Queue.
