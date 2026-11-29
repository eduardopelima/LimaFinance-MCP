const MONTHS = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];
const MONTHS_LONG = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];

/** "2026-11" → "nov/26" */
export function monthShort(ym: string): string {
  const [y, m] = ym.split("-");
  return `${MONTHS[Number(m) - 1]}/${y!.slice(2)}`;
}

/** "2026-11" → "novembro de 2026" */
export function monthLong(ym: string): string {
  const [y, m] = ym.split("-");
  return `${MONTHS_LONG[Number(m) - 1]} de ${y}`;
}

export function addMonths(ym: string, n: number): string {
  const [y, m] = ym.split("-").map(Number);
  const idx = y! * 12 + (m! - 1) + n;
  return `${Math.floor(idx / 12)}-${String((idx % 12) + 1).padStart(2, "0")}`;
}

/** "2026-11-05" → "05/11" */
export function dayMonth(iso: string): string {
  return `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
}

const compact = new Intl.NumberFormat("pt-BR", { notation: "compact", maximumFractionDigits: 1 });
/** Eixo do gráfico: 1234500 centavos → "12,3 mil" */
export function axisBRL(cents: number): string {
  return compact.format(cents / 100);
}
