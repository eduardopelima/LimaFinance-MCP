/**
 * Dados fictícios para navegar no site localmente (`npm run mock`). Nada aqui vai para o build de produção:
 * só o servidor de desenvolvimento do Vite carrega este arquivo (ver mock/plugin.ts e vite.config.ts).
 * Gera ~1 ano de lançamentos determinísticos (mesma semente = mesmos dados) e responde como a /api real.
 */

type Kind = "income" | "expense";
interface Cat { id: string; name: string; kind: Kind; parent?: string }
interface Txn {
  id: string; kind: Kind; amount_cents: number; occurred_on: string; competence_month: string;
  category_id: string; description: string; note: string | null; recurrence_id: string | null;
}
interface Rec { id: string; kind: Kind; amount_cents: number; category_id: string; description: string; day_of_month: number; start_month: string; end_month: string | null }

const brlFmt = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
const brl = (c: number) => brlFmt.format(c / 100).replace(/ /g, " ");

function today(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date());
}
const monthOf = (d: string) => d.slice(0, 7);
function addMonths(ym: string, n: number): string {
  const [y, m] = ym.split("-").map(Number);
  const idx = y! * 12 + (m! - 1) + n;
  return `${Math.floor(idx / 12)}-${String((idx % 12) + 1).padStart(2, "0")}`;
}
const daysIn = (ym: string) => { const [y, m] = ym.split("-").map(Number); return new Date(y!, m!, 0).getDate(); };
const day = (ym: string, d: number) => `${ym}-${String(Math.min(d, daysIn(ym))).padStart(2, "0")}`;

// gerador pseudoaleatório com semente (mulberry32)
function rng(seed: number) {
  return () => {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const CATS: Cat[] = [
  { id: "cat_moradia", name: "Moradia", kind: "expense" },
  { id: "cat_aluguel", name: "Aluguel", kind: "expense", parent: "cat_moradia" },
  { id: "cat_condominio", name: "Condomínio", kind: "expense", parent: "cat_moradia" },
  { id: "cat_contas", name: "Contas", kind: "expense", parent: "cat_moradia" },
  { id: "cat_mercado", name: "Mercado", kind: "expense" },
  { id: "cat_transporte", name: "Transporte", kind: "expense" },
  { id: "cat_combustivel", name: "Combustível", kind: "expense", parent: "cat_transporte" },
  { id: "cat_app", name: "Aplicativo", kind: "expense", parent: "cat_transporte" },
  { id: "cat_lazer", name: "Lazer", kind: "expense" },
  { id: "cat_saude", name: "Saúde", kind: "expense" },
  { id: "cat_assinaturas", name: "Assinaturas", kind: "expense" },
  { id: "cat_compras", name: "Compras", kind: "expense" },
  { id: "cat_salario", name: "Salário", kind: "income" },
  { id: "cat_freela", name: "Freelas", kind: "income" },
];
const byId = new Map(CATS.map((c) => [c.id, c]));
const path = (id: string) => { const c = byId.get(id)!; return c.parent ? `${byId.get(c.parent)!.name} > ${c.name}` : c.name; };
const rootOf = (id: string) => byId.get(id)!.parent ?? id;

const TODAY = today();
const CUR = monthOf(TODAY);
const FIRST = addMonths(CUR, -12);

const RECS: Rec[] = [
  { id: "rec_salario", kind: "income", amount_cents: 820_000, category_id: "cat_salario", description: "Salário", day_of_month: 5, start_month: FIRST, end_month: null },
  { id: "rec_aluguel", kind: "expense", amount_cents: 180_000, category_id: "cat_aluguel", description: "Aluguel", day_of_month: 10, start_month: FIRST, end_month: null },
  { id: "rec_condominio", kind: "expense", amount_cents: 51_000, category_id: "cat_condominio", description: "Condomínio", day_of_month: 10, start_month: FIRST, end_month: null },
  { id: "rec_internet", kind: "expense", amount_cents: 17_000, category_id: "cat_contas", description: "Internet + celular", day_of_month: 15, start_month: FIRST, end_month: null },
  { id: "rec_spotify", kind: "expense", amount_cents: 2_390, category_id: "cat_assinaturas", description: "Spotify", day_of_month: 20, start_month: FIRST, end_month: null },
  { id: "rec_academia", kind: "expense", amount_cents: 14_000, category_id: "cat_saude", description: "Academia", day_of_month: 1, start_month: FIRST, end_month: null },
  { id: "rec_celular", kind: "expense", amount_cents: 18_000, category_id: "cat_compras", description: "Parcelas do celular (21x)", day_of_month: 1, start_month: addMonths(CUR, -3), end_month: addMonths(CUR, 17) },
];

function buildTxns(): Txn[] {
  const r = rng(42);
  const out: Txn[] = [];
  let n = 0;
  const add = (t: Omit<Txn, "id" | "competence_month"> & { competence_month?: string }) =>
    out.push({ id: `txn_mock${String(++n).padStart(5, "0")}`, competence_month: monthOf(t.occurred_on), ...t });
  const lastGen = addMonths(CUR, 2);
  for (let m = FIRST; m <= lastGen; m = addMonths(m, 1)) {
    for (const rec of RECS) {
      if (m < rec.start_month || (rec.end_month && m > rec.end_month)) continue;
      add({ kind: rec.kind, amount_cents: rec.amount_cents, occurred_on: day(m, rec.day_of_month), category_id: rec.category_id,
        description: rec.description, note: null, recurrence_id: rec.id });
    }
    if (m > CUR) continue; // depois do mês corrente só há recorrências (previstos)
    const lastDay = m === CUR ? Number(TODAY.slice(8, 10)) : daysIn(m);
    const randDay = () => day(m, 1 + Math.floor(r() * lastDay));
    const cents = (min: number, max: number) => Math.round((min + r() * (max - min)) * 100);
    add({ kind: "expense", amount_cents: cents(160, 260), occurred_on: randDay(), category_id: "cat_contas", description: "Conta de luz", note: null, recurrence_id: null });
    for (let i = 0; i < 4 + Math.floor(r() * 3); i++)
      add({ kind: "expense", amount_cents: cents(60, 420), occurred_on: randDay(), category_id: "cat_mercado",
        description: ["Mercado", "Feira", "Padaria", "Hortifruti"][i % 4]!, note: i === 0 ? "compra do mês" : null, recurrence_id: null });
    for (let i = 0; i < 2 + Math.floor(r() * 2); i++)
      add({ kind: "expense", amount_cents: cents(150, 280), occurred_on: randDay(), category_id: "cat_combustivel", description: "Posto", note: null, recurrence_id: null });
    for (let i = 0; i < 3 + Math.floor(r() * 5); i++)
      add({ kind: "expense", amount_cents: cents(12, 48), occurred_on: randDay(), category_id: "cat_app", description: "Uber", note: null, recurrence_id: null });
    for (let i = 0; i < 2 + Math.floor(r() * 3); i++)
      add({ kind: "expense", amount_cents: cents(35, 260), occurred_on: randDay(), category_id: "cat_lazer",
        description: ["Restaurante", "Cinema", "Show", "Bar com amigos"][Math.floor(r() * 4)]!, note: null, recurrence_id: null });
    if (r() < 0.5) add({ kind: "expense", amount_cents: cents(80, 600), occurred_on: randDay(), category_id: "cat_saude", description: "Farmácia", note: null, recurrence_id: null });
    if (r() < 0.4) add({ kind: "income", amount_cents: cents(800, 3500), occurred_on: randDay(), category_id: "cat_freela", description: "Projeto freela", note: "pix", recurrence_id: null });
    if (r() < 0.3) add({ kind: "expense", amount_cents: cents(150, 900), occurred_on: randDay(), category_id: "cat_compras", description: "Compra online", note: null, recurrence_id: null });
  }
  return out.sort((a, b) => (a.occurred_on < b.occurred_on ? 1 : -1));
}

const TXNS = buildTxns();
// metas (budgets): por categoria raiz em todos os meses + teto global
const BUDGETS: Record<string, number> = { cat_mercado: 150_000, cat_lazer: 60_000, cat_transporte: 90_000, cat_moradia: 280_000 };
const GLOBAL_BUDGET = 650_000;

function line(id: string, name: string, spent: number, budget: number | null) {
  return {
    category_id: id, name, spent_cents: spent, budget_cents: budget,
    remaining_cents: budget === null ? null : budget - spent,
    pct_used: budget ? Math.round((spent / budget) * 1000) / 10 : null,
    gasto: brl(spent), meta: budget === null ? null : brl(budget), restante: budget === null ? null : brl(budget - spent),
  };
}

export function me() {
  const roots = CATS.filter((c) => !c.parent);
  return {
    email: "voce@exemplo.com", timezone: "America/Sao_Paulo", today: TODAY, current_month: CUR, currency: "BRL",
    categories: roots.map((c) => ({ id: c.id, name: c.name, kind: c.kind,
      subcategories: CATS.filter((s) => s.parent === c.id).map((s) => ({ id: s.id, name: s.name })) })),
  };
}

export function summary(month = CUR) {
  const txns = TXNS.filter((t) => t.competence_month === month);
  const sum = (k: Kind, f: (t: Txn) => boolean = () => true) => txns.filter((t) => t.kind === k && f(t)).reduce((s, t) => s + t.amount_cents, 0);
  const income = sum("income"), expense = sum("expense");
  const future = (t: Txn) => t.occurred_on > TODAY;
  const roots = new Map<string, { spent: number; subs: Map<string, number> }>();
  for (const t of txns.filter((x) => x.kind === "expense")) {
    const root = rootOf(t.category_id);
    const r = roots.get(root) ?? { spent: 0, subs: new Map() };
    r.spent += t.amount_cents;
    if (root !== t.category_id) r.subs.set(t.category_id, (r.subs.get(t.category_id) ?? 0) + t.amount_cents);
    roots.set(root, r);
  }
  const categories = [...roots.entries()].map(([id, r]) => ({
    ...line(id, byId.get(id)!.name, r.spent, BUDGETS[id] ?? null),
    subcategories: [...r.subs.entries()].map(([sid, v]) => line(sid, byId.get(sid)!.name, v, null)),
  })).sort((a, b) => b.spent_cents - a.spent_cents);
  const daysLeft = month === CUR ? daysIn(month) - Number(TODAY.slice(8, 10)) + 1 : null;
  const left = GLOBAL_BUDGET - expense;
  const fi = sum("income", future), fe = sum("expense", future);
  return {
    month, today: TODAY, income_cents: income, expense_cents: expense, net_cents: income - expense,
    entradas: brl(income), saidas: brl(expense), saldo_do_mes: brl(income - expense),
    global_budget: { ...line("*", "Teto global", expense, GLOBAL_BUDGET), per_day_left: daysLeft && left > 0 ? brl(Math.floor(left / daysLeft)) : null },
    days_left_in_month: daysLeft,
    previsto: { count: txns.filter(future).length, income_cents: fi, expense_cents: fe, entradas: brl(fi), saidas: brl(fe) },
    realizado: { income_cents: income - fi, expense_cents: expense - fe, entradas: brl(income - fi), saidas: brl(expense - fe) },
    categories,
  };
}

export function trend(months = 12, until = CUR) {
  const start = addMonths(until, -(months - 1));
  const out = [];
  for (let m = start; m <= until; m = addMonths(m, 1)) {
    const inc = TXNS.filter((t) => t.competence_month === m && t.kind === "income").reduce((s, t) => s + t.amount_cents, 0);
    const exp = TXNS.filter((t) => t.competence_month === m && t.kind === "expense").reduce((s, t) => s + t.amount_cents, 0);
    out.push({ month: m, income_cents: inc, expense_cents: exp, net_cents: inc - exp, entradas: brl(inc), saidas: brl(exp), saldo: brl(inc - exp) });
  }
  return { from: start, to: until, months: out };
}

export function transactions(q: URLSearchParams) {
  const month = q.get("month"), kind = q.get("kind"), category = q.get("category");
  const search = (q.get("search") ?? "").toLowerCase();
  const limit = Math.min(Math.max(Number(q.get("limit") ?? 50), 1), 200), offset = Math.max(Number(q.get("offset") ?? 0), 0);
  const rows = TXNS.filter((t) =>
    (!month || t.competence_month === month) && (!kind || t.kind === kind) &&
    (!category || t.category_id === category || byId.get(t.category_id)!.parent === category) &&
    (!search || t.description.toLowerCase().includes(search) || (t.note ?? "").toLowerCase().includes(search)));
  // mesma regra do servidor: critérios em sequência, como um ORDER BY ("date,category", "-amount")
  const keys = (q.get("order") || "-date").split(",").map((p) => ({ key: p.replace(/^-/, ""), dir: p.startsWith("-") ? -1 : 1 }));
  if (!keys.some((k) => k.key === "date")) keys.push({ key: "date", dir: -1 });
  const val = (t: Txn, key: string): string | number =>
    key === "amount" ? t.amount_cents : key === "description" ? t.description.toLowerCase() : key === "category" ? path(t.category_id).toLowerCase() : t.occurred_on;
  rows.sort((a, b) => {
    for (const { key, dir } of keys) {
      const va = val(a, key), vb = val(b, key);
      if (va !== vb) return (va < vb ? -1 : 1) * dir;
    }
    return a.id < b.id ? -1 : 1;
  });
  const total = (k: Kind) => rows.filter((t) => t.kind === k).reduce((s, t) => s + t.amount_cents, 0);
  const items = rows.slice(offset, offset + limit).map((t) => ({
    ...t, category: path(t.category_id), recurrence_override: 0, source: t.recurrence_id ? "recurrence" : "mcp",
    deleted_at: null, valor: brl(t.amount_cents), previsto: t.occurred_on > TODAY,
  }));
  return {
    items, count: rows.length, has_more: offset + items.length < rows.length,
    totals: { income_cents: total("income"), expense_cents: total("expense"), entradas: brl(total("income")), saidas: brl(total("expense")) },
  };
}

export function recurrences() {
  const paid = (id: string) => TXNS.filter((t) => t.recurrence_id === id && t.occurred_on <= TODAY);
  return {
    items: RECS.map((r) => ({
      paid_cents: paid(r.id).reduce((s, t) => s + t.amount_cents, 0),
      paid_count: paid(r.id).length,
      pago_ate_hoje: brl(paid(r.id).reduce((s, t) => s + t.amount_cents, 0)),
      id: r.id, kind: r.kind, amount_cents: r.amount_cents, description: r.description, note: null, day_of_month: r.day_of_month,
      start_month: r.start_month, end_month: r.end_month, category: path(r.category_id),
      generated_until: r.end_month && r.end_month < addMonths(CUR, 2) ? r.end_month : addMonths(CUR, 2), valor: brl(r.amount_cents),
    })),
  };
}
