# Arquitetura do limafinance

## Visão geral

![Arquitetura do limafinance](architecture/overview.svg)

Fluxos: [conectar (OAuth)](architecture/flows/1-conectar.svg) · [registrar um gasto](architecture/flows/2-registrar.svg) ·
[recorrências](architecture/flows/3-recorrencias.svg) · [conciliar com o banco](architecture/flows/4-conciliar.svg).
Gerados por [`architecture/draw.py`](architecture/draw.py).

O limafinance é o **livro-razão** do usuário: o que aconteceu, o que vai acontecer (previstos, recorrências, parcelas),
em que mês conta (competência) e em que categoria. O open finance é a **fonte do que o banco já registrou**. Os dois
são MCPs separados no mesmo assistente, e quem os liga é a IA: busca o extrato num (Pluggy Passport) e manda para
conciliação no outro (`reconcile_bank`). O limafinance não tem integração com banco nem credencial bancária.

Versão em texto:

```
 Pluggy Passport MCP ◀── extrato (só leitura) ──┐
 (open finance, outro servidor)                  │
                                                 │
 Claude (web/desktop/Code) ─┐                    │   ┌─────────────────────────────────────────────┐
 ChatGPT (dev mode)        ─┼── HTTPS /mcp ──────┴──▶│ Worker "limafinance" (PYTHON)               │
 Gemini CLI                ─┘  (a IA repassa o lote  │  /mcp  MCPServer (SDK mcp 2.x) stateless     │
                               para reconcile_bank)  │                                              │
        │                                            │        15 tools · Pydantic · domínio · SQL   │
        │ 401 → /.well-known/oauth-protected-resource│  auth: PAT "lf_pat_…" (D1)                   │
        │      aponta para o authorization server    │        ou OAuth ──RPC──┐                     │
        ▼                                            │  cron 03:00 UTC ─▶ Queue ─▶ consumer         │
 ┌───────────────────────────────────────┐           └───────────┬──────────┼──────────────────────┘
 │ Worker "limafinance-auth" (TS, ~250 l)│◀── Service Binding ───┘          │ D1 "DB" · Queue "JOBS"
 │  /authorize (consentimento)           │    validateToken(resource, token)
 │  /oauth/token|register, metadata      │
 │  login Google (allowlist) | dev local │── KV "OAUTH_KV" (grants/tokens com hash)
 └───────────────────────────────────────┘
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
| 15 | **Conciliação em vez de integração bancária** | O servidor não fala com banco: a IA traz o extrato de qualquer fonte (MCP do Pluggy Passport, extrato colado, CSV) num formato neutro e o `reconcile_bank` compara com o livro-razão. Sem credencial bancária no servidor, sem acoplamento a fornecedor e sem sincronização para manter. O lote é só leitura, processado em memória, nunca gravado nem logado (erro de validação cita a posição do item, não o conteúdo). |
| 16 | **O livro-razão manda, o banco confirma** | O open finance só mostra a parcela quando a fatura fecha, não sabe a competência e usa as categorias dele. Importar o banco às cegas duplicaria previstos e pagamentos de fatura. Por isso o banco não escreve nada sozinho: ele confere o que já está no limafinance, e o que falta é lançado pela IA com o OK do usuário, pela mesma `add_transactions` de sempre. |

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

## Conciliação (`reconcile_bank`)

```
Pluggy (search_transactions) ──▶ IA ──▶ reconcile_bank(lote) ──▶ grupos ──▶ IA mostra ──▶ (OK) add_transactions bank:<id>
```

Lógica pura em `mcp/src/limafinance/lib/bank.py` (testada em `tests/test_reconcile.py`); o SQL fica em
`domain/reconcile.py`. Ordem das decisões, do mais certo para o menos certo:

1. **Já importado**: lançamento com `idempotency_key = "bank:<id>"`. Vale mesmo que o usuário tenha editado valor ou data.
2. **Interno**: pagamento de fatura (crédito "pagamento recebido" no cartão × débito de mesmo valor numa conta, até 5 dias)
   e transferência entre contas próprias (saída e entrada de mesmo valor em contas diferentes, até 2 dias). Só com as
   duas pernas; a perna solta com cara de fatura vai para **a revisar**.
3. **Conferido**: mesmo `kind` e mesmo valor, data dentro de `tolerance_days` (padrão 3). Casamento guloso pelo melhor
   par global (menor distância de data, depois descrição mais parecida); cada lado casa uma vez só.
4. **Só no banco**: o resto, com `categoria_sugerida` (maior sobreposição de palavras com o histórico do usuário, empate
   para o mais recente) e até 3 `candidatos` (mesmo valor em até 40 dias, por exemplo parcela × recorrência, ou descrição
   parecida com valor até 10% diferente). A IA pergunta; o servidor não adivinha.
5. **Só no limafinance**: lançamentos do período que não casaram com nada.

A busca no D1 cobre o período do lote ±40 dias (data da compra × data da fatura). Limites: 500 itens e 400 dias por
chamada. A resposta traz centavos e valores formatados por grupo, e um `proximo_passo` para a IA.

## Custos de ter escolhido Python

- **Cold start** ~1 s em produção (snapshot de memória). Imperceptível numa conversa, mas maior que no TS.
- **Dois deploys** (auth e mcp), e o auth primeiro na primeira vez.
- **Pacotes**: só puros ou compilados para Pyodide. Toda dependência nova precisa ser testada com `pywrangler dev`.
- **Cron local**: Python Worker não tem `/__scheduled`. Usa-se a API local do wrangler (ver `CLAUDE.md`).

## Tools (15)

| Tool | Tipo | Notas |
|---|---|---|
| `get_context` | leitura | hoje (SP), mês atual, árvore de categorias. O LLM chama primeiro. |
| `list_categories` | leitura | |
| `list_transactions` | leitura | filtros: competência, intervalo de datas, kind, categoria (inclui subs), texto, excluídos; ordenação em vários critérios (`order`); paginação; totais |
| `month_summary` | leitura | entradas, saídas, saldo, por categoria vs. meta, teto global, R$/dia restante, `realizado` vs. `previsto` |
| `list_recurrences` | leitura | |
| `reconcile_bank` | leitura | concilia um lote do banco (1–500 itens, ≤ 400 dias) com o livro-razão; não grava nem loga o lote |
| `add_transactions` | escrita | lote 1–100, atômico, idempotency_key por item |
| `update_transaction` | escrita | patch parcial |
| `delete_transactions` / `restore_transactions` | escrita | soft delete reversível (`destructiveHint` na exclusão) |
| `create_category` | escrita | único caminho para criar categoria |
| `set_budget` | escrita | upsert/remove. Sem categoria = teto global |
| `create_recurrence` | escrita | gera na hora todos os meses até `end_month` (sem fim: 12 meses); `include_past_months` para backfill |
| `update_recurrence` | escrita | reajuste permanente a partir de `from_month` (sem fim: até 12 meses à frente); devolve `kept_edited` |
| `end_recurrence` | escrita | encerra e faz soft delete dos gerados depois de `last_month`; se `last_month` passa da janela, gera até ele (`destructiveHint`) |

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

- Revogar PAT por tool, renomear/arquivar categoria, alertas de meta via Queue.
- Conciliação: marcar um lançamento existente como conferido com um id do banco (hoje só o importado pela conciliação
  leva `bank:<id>`), e juntar compra parcelada do banco com a recorrência correspondente sem pergunta.
