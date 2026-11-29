import { useState } from "react";
import type { TrendMonth } from "./api";
import { axisBRL, monthLong, monthShort } from "./format";

/**
 * Entradas × saídas por mês (barras agrupadas). Uma escala só, com zero na base.
 * Identidade por cor + legenda; tooltip por mês (mouse e teclado); alternativa em tabela.
 */
const W = 760;
const H = 260;
const PAD = { top: 12, right: 8, bottom: 28, left: 52 };

/** Topo do eixo: 4 degraus "redondos" que cobrem o maior valor com pouca sobra (ex.: 20,5 mil → 24 mil). */
function niceMax(v: number): number {
  if (v <= 0) return 100_00;
  const exp = Math.pow(10, Math.floor(Math.log10(v / 4)));
  const step = [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10].map((s) => s * exp).find((s) => s * 4 >= v) ?? 10 * exp;
  return step * 4;
}

/** Barra com 4px arredondados só no topo, ancorada na base. */
function bar(x: number, y: number, w: number, h: number): string {
  if (h <= 0) return "";
  const r = Math.min(4, w / 2, h);
  return `M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h}Z`;
}

export function TrendChart({ months }: { months: TrendMonth[] }) {
  const [hover, setHover] = useState<number | null>(null);
  const [asTable, setAsTable] = useState(false);
  const max = niceMax(Math.max(0, ...months.flatMap((m) => [m.income_cents, m.expense_cents])));
  const plotW = W - PAD.left - PAD.right;
  const plotH = H - PAD.top - PAD.bottom;
  const col = plotW / Math.max(months.length, 1);
  const barW = Math.min(18, (col - 10) / 2);
  const y = (v: number) => PAD.top + plotH - (v / max) * plotH;
  const ticks = [0, 1, 2, 3, 4].map((i) => (max / 4) * i);
  const active = hover === null ? null : months[hover];

  return (
    <section className="card">
      <div className="card-head">
        <h2>Últimos {months.length} meses</h2>
        <div className="legend" aria-hidden={asTable}>
          <span><i className="swatch s-income" /> Entradas</span>
          <span><i className="swatch s-expense" /> Saídas</span>
        </div>
        <button className="link" onClick={() => setAsTable(!asTable)}>{asTable ? "Ver gráfico" : "Ver tabela"}</button>
      </div>

      {asTable ? (
        <table className="table compact">
          <thead><tr><th>Mês</th><th className="num">Entradas</th><th className="num">Saídas</th><th className="num">Saldo</th></tr></thead>
          <tbody>
            {months.map((m) => (
              <tr key={m.month}><td>{monthShort(m.month)}</td><td className="num">{m.entradas}</td><td className="num">{m.saidas}</td>
                <td className={`num ${m.net_cents < 0 ? "neg" : ""}`}>{m.saldo}</td></tr>
            ))}
          </tbody>
        </table>
      ) : (
        <div className="chart-wrap" onMouseLeave={() => setHover(null)}>
          <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Entradas e saídas por mês" className="chart">
            {ticks.map((t) => (
              <g key={t}>
                <line x1={PAD.left} x2={W - PAD.right} y1={y(t)} y2={y(t)} className={t === 0 ? "axis" : "grid"} />
                <text x={PAD.left - 8} y={y(t)} className="tick" textAnchor="end" dominantBaseline="middle">{axisBRL(t)}</text>
              </g>
            ))}
            {months.map((m, i) => {
              const cx = PAD.left + col * i + col / 2;
              return (
                <g key={m.month}>
                  {hover === i && <rect x={cx - col / 2} y={PAD.top} width={col} height={plotH} className="hover-col" />}
                  <path d={bar(cx - barW - 1, y(m.income_cents), barW, y(0) - y(m.income_cents))} className="s-income" />
                  <path d={bar(cx + 1, y(m.expense_cents), barW, y(0) - y(m.expense_cents))} className="s-expense" />
                  <text x={cx} y={H - 8} className="tick" textAnchor="middle">{monthShort(m.month)}</text>
                  {/* alvo de hover/foco: a coluna inteira, maior que as barras */}
                  <rect
                    x={cx - col / 2} y={PAD.top} width={col} height={plotH} className="hit" tabIndex={0}
                    aria-label={`${monthLong(m.month)}: entradas ${m.entradas}, saídas ${m.saidas}, saldo ${m.saldo}`}
                    onMouseEnter={() => setHover(i)} onFocus={() => setHover(i)} onBlur={() => setHover(null)}
                  />
                </g>
              );
            })}
          </svg>
          {active && hover !== null && (
            <div className="tooltip" style={{ left: `${((PAD.left + col * hover + col / 2) / W) * 100}%` }}>
              <strong>{monthLong(active.month)}</strong>
              <div><i className="swatch s-income" /> Entradas <b>{active.entradas}</b></div>
              <div><i className="swatch s-expense" /> Saídas <b>{active.saidas}</b></div>
              <div className="muted">Saldo <b className={active.net_cents < 0 ? "neg" : ""}>{active.saldo}</b></div>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
