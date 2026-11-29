/**
 * Ordenação dos lançamentos como um ORDER BY: lista de critérios, cada um crescente ou decrescente.
 * Serializa no formato da API ("date,category", "-amount,date") e fica lembrada NESTE navegador (localStorage):
 * o site é só leitura (o token dele nem tem escrita), e preferência de tela não justifica abrir rota de gravação.
 */
export type SortKey = "date" | "description" | "category" | "amount";
export interface SortItem {
  key: SortKey;
  desc: boolean;
}

export const SORT_LABELS: Record<SortKey, string> = {
  date: "Data",
  description: "Descrição",
  category: "Categoria",
  amount: "Valor",
};
/** Direção do 1º clique: datas e valores do maior para o menor; textos de A a Z. */
export const FIRST_DESC: Record<SortKey, boolean> = { date: false, description: false, category: false, amount: true };
export const DEFAULT_SORT: SortItem[] = [
  { key: "date", desc: false },
  { key: "category", desc: false },
];
export const MAX_SORT = 4;

const STORAGE_KEY = "limafinance.lancamentos.ordenacao";

export function serialize(items: SortItem[]): string {
  return items.map((i) => (i.desc ? "-" : "") + i.key).join(",");
}

export function parse(raw: string | null): SortItem[] | null {
  if (!raw) return null;
  const items: SortItem[] = [];
  for (const part of raw.split(",")) {
    const key = part.replace(/^-/, "") as SortKey;
    if (!(key in SORT_LABELS) || items.some((i) => i.key === key)) return null;
    items.push({ key, desc: part.startsWith("-") });
  }
  return items.length > 0 && items.length <= MAX_SORT ? items : null;
}

export function loadSort(): SortItem[] {
  try {
    return parse(localStorage.getItem(STORAGE_KEY)) ?? DEFAULT_SORT;
  } catch {
    return DEFAULT_SORT; // navegação privada ou armazenamento bloqueado
  }
}

export function saveSort(items: SortItem[]): void {
  try {
    localStorage.setItem(STORAGE_KEY, serialize(items));
  } catch {
    /* sem armazenamento: vale só nesta visita */
  }
}

export function isDefault(items: SortItem[]): boolean {
  return serialize(items) === serialize(DEFAULT_SORT);
}

/** Clique no cabeçalho: a coluna vira o 1º critério (se já era o 1º, inverte a direção); os outros seguem depois. */
export function promote(items: SortItem[], key: SortKey): SortItem[] {
  const current = items.find((i) => i.key === key);
  if (items[0]?.key === key) return [{ key, desc: !items[0].desc }, ...items.slice(1)];
  const head = { key, desc: current ? current.desc : FIRST_DESC[key] };
  return [head, ...items.filter((i) => i.key !== key)].slice(0, MAX_SORT);
}
