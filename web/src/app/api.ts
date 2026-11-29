/** Cliente da API do site. Tudo é GET em /api/* (o Worker repassa ao MCP com o token da sessão). */

export class Unauthenticated extends Error {}

export class ApiError extends Error {
  constructor(public code: string, message: string) {
    super(message);
  }
}

export async function getJSON<T>(path: string, params: Record<string, string | number | undefined> = {}): Promise<T> {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== "") q.set(k, String(v));
  const r = await fetch(q.size ? `${path}?${q}` : path, { headers: { accept: "application/json" }, credentials: "same-origin" });
  if (r.status === 401) throw new Unauthenticated();
  const body = await r.json().catch(() => ({}));
  if (!r.ok) throw new ApiError(body.error ?? "erro", body.message ?? `Erro ${r.status}`);
  return body as T;
}

export async function logout(): Promise<void> {
  await fetch("/auth/logout", { method: "POST", credentials: "same-origin" });
}

// ---- tipos (o servidor já manda centavos E texto formatado em BRL) ----

export interface CategoryNode {
  id: string;
  name: string;
  kind: "income" | "expense";
  subcategories: { id: string; name: string }[];
}

export interface Me {
  email: string;
  timezone: string;
  today: string;
  current_month: string;
  categories: CategoryNode[];
}

export interface Line {
  category_id: string;
  name: string;
  spent_cents: number;
  budget_cents: number | null;
  pct_used: number | null;
  gasto: string;
  meta: string | null;
  restante: string | null;
  subcategories?: Line[];
}

export interface Summary {
  month: string;
  income_cents: number;
  expense_cents: number;
  net_cents: number;
  entradas: string;
  saidas: string;
  saldo_do_mes: string;
  global_budget: (Line & { per_day_left: string | null }) | null;
  days_left_in_month: number | null;
  previsto: { count: number; income_cents: number; expense_cents: number; entradas: string; saidas: string };
  categories: Line[];
}

export interface TrendMonth {
  month: string;
  income_cents: number;
  expense_cents: number;
  net_cents: number;
  entradas: string;
  saidas: string;
  saldo: string;
}

export interface Trend {
  from: string;
  to: string;
  months: TrendMonth[];
}

export interface Txn {
  id: string;
  kind: "income" | "expense";
  amount_cents: number;
  occurred_on: string;
  competence_month: string;
  category_id: string;
  category: string;
  description: string;
  note: string | null;
  recurrence_id: string | null;
  valor: string;
  previsto: boolean;
}

export interface TxnPage {
  items: Txn[];
  count: number;
  has_more: boolean;
  totals: { income_cents: number; expense_cents: number; entradas: string; saidas: string };
}

export interface Recurrence {
  id: string;
  kind: "income" | "expense";
  amount_cents: number;
  description: string;
  category: string;
  day_of_month: number;
  start_month: string;
  end_month: string | null;
  generated_until: string | null;
  valor: string;
  /** já movimentado até hoje (lançamentos da regra com data <= hoje, sem excluídos) */
  paid_cents: number;
  paid_count: number;
  pago_ate_hoje: string;
}
