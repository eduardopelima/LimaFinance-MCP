import { useEffect, useState } from "react";
import { type Line, type Recurrence, type Summary, type Trend, getJSON } from "./api";
import { addMonths, monthLong } from "./format";
import { TrendChart } from "./TrendChart";
import { useLoad } from "./useLoad";

export function MonthPicker({ month, onChange }: { month: string; onChange: (m: string) => void }) {
  return (
    <div className="month-picker">
      <button onClick={() => onChange(addMonths(month, -1))} aria-label="Mês anterior">‹</button>
      <span>{monthLong(month)}</span>
      <button onClick={() => onChange(addMonths(month, 1))} aria-label="Próximo mês">›</button>
    </div>
  );
}

function BudgetLine({ line, sub = false }: { line: Line; sub?: boolean }) {
  const pct = line.pct_used;
  const over = pct !== null && pct > 100;
  return (
    <li className={sub ? "sub" : ""}>
      <div className="line-head">
        <span>{line.name}</span>
        <span className="num">
          {line.gasto}
          {line.meta && <span className="muted"> de {line.meta}</span>}
        </span>
      </div>
      {pct !== null && (
        <div className="meter" role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.min(pct, 100)}
          aria-label={`${line.name}: ${pct}% da meta`}>
          <div className={`meter-fill ${over ? "over" : ""}`} style={{ width: `${Math.min(pct, 100)}%` }} />
        </div>
      )}
      {over && <div className="status-critical">⚠ Passou da meta em {line.restante?.replace("-", "")}</div>}
    </li>
  );
}

export function Dashboard({ currentMonth }: { currentMonth: string }) {
  const [month, setMonth] = useState(currentMonth);
  const summary = useLoad(() => getJSON<Summary>("/api/summary", { month }), [month]);
  const trend = useLoad(() => getJSON<Trend>("/api/trend", { months: 12 }), []);
  const recs = useLoad(() => getJSON<{ items: Recurrence[] }>("/api/recurrences"), []);
  useEffect(() => { document.title = `Painel · ${monthLong(month)} · limafinance`; }, [month]);

  const s = summary.data;
  return (
    <>
      <div className="page-head">
        <h1>Painel</h1>
        <MonthPicker month={month} onChange={setMonth} />
      </div>
      {summary.error && <p className="error">{summary.error}</p>}
      {s && (
        <>
          <section className="tiles">
            <div className="tile"><span className="tile-label">Entradas</span><strong>{s.entradas}</strong></div>
            <div className="tile"><span className="tile-label">Saídas</span><strong>{s.saidas}</strong></div>
            <div className="tile"><span className="tile-label">Saldo do mês</span>
              <strong className={s.net_cents < 0 ? "neg" : ""}>{s.saldo_do_mes}</strong></div>
            <div className="tile"><span className="tile-label">Previsto (ainda não aconteceu)</span>
              <strong>{s.previsto.count} lançamento{s.previsto.count === 1 ? "" : "s"}</strong>
              <span className="muted">entradas {s.previsto.entradas} · saídas {s.previsto.saidas}</span></div>
          </section>

          <section className="card">
            <div className="card-head"><h2>Gastos por categoria</h2>
              {s.global_budget && <span className="muted">Teto do mês: {s.global_budget.gasto} de {s.global_budget.meta}
                {s.global_budget.per_day_left && ` · ${s.global_budget.per_day_left}/dia até o fim do mês`}</span>}
            </div>
            {s.categories.length === 0 ? <p className="muted">Nenhum gasto neste mês.</p> : (
              <ul className="budget-list">
                {s.categories.flatMap((c) => [
                  <BudgetLine key={c.category_id} line={c} />,
                  ...(c.subcategories ?? []).map((sc) => <BudgetLine key={sc.category_id} line={sc} sub />),
                ])}
              </ul>
            )}
          </section>
        </>
      )}

      {trend.data && <TrendChart months={trend.data.months} />}

      <section className="card">
        <div className="card-head"><h2>Recorrências ativas</h2></div>
        {recs.data && recs.data.items.length === 0 && <p className="muted">Nenhuma recorrência. Peça à sua IA: "aluguel de 1.800 todo dia 5".</p>}
        {recs.data && recs.data.items.length > 0 && (
          <table className="table">
            <thead><tr><th>Descrição</th><th>Categoria</th><th>Dia</th><th>Período</th><th className="num">Valor</th></tr></thead>
            <tbody>
              {recs.data.items.map((r) => (
                <tr key={r.id}>
                  <td>{r.description}</td><td>{r.category}</td><td>{r.day_of_month}</td>
                  <td>{r.start_month}{r.end_month ? ` a ${r.end_month}` : " · sem fim"}</td>
                  <td className={`num ${r.kind === "income" ? "pos" : ""}`}>{r.kind === "income" ? "+" : "−"} {r.valor}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </>
  );
}
