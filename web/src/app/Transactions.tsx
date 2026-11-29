import { useEffect, useState } from "react";
import { type CategoryNode, type TxnPage, getJSON } from "./api";
import { MonthPicker } from "./Dashboard";
import { dayMonth } from "./format";
import { useLoad } from "./useLoad";

const PAGE = 50;

export function Transactions({ currentMonth, categories }: { currentMonth: string; categories: CategoryNode[] }) {
  const [month, setMonth] = useState(currentMonth);
  const [kind, setKind] = useState("");
  const [category, setCategory] = useState("");
  const [typed, setTyped] = useState("");
  const [search, setSearch] = useState("");
  const [offset, setOffset] = useState(0);

  // busca com pequena espera: não chama a API a cada tecla
  useEffect(() => {
    const t = setTimeout(() => setSearch(typed.trim()), 300);
    return () => clearTimeout(t);
  }, [typed]);
  useEffect(() => setOffset(0), [month, kind, category, search]);
  useEffect(() => { document.title = "Lançamentos · limafinance"; }, []);

  const page = useLoad(
    () => getJSON<TxnPage>("/api/transactions", { month, kind, category, search, limit: PAGE, offset }),
    [month, kind, category, search, offset],
  );
  const options = categories
    .filter((c) => !kind || c.kind === kind)
    .flatMap((c) => [{ id: c.id, label: c.name }, ...c.subcategories.map((s) => ({ id: s.id, label: `${c.name} › ${s.name}` }))]);

  const p = page.data;
  return (
    <>
      <div className="page-head">
        <h1>Lançamentos</h1>
        <MonthPicker month={month} onChange={setMonth} />
      </div>
      <div className="filters">
        <select value={kind} onChange={(e) => { setKind(e.target.value); setCategory(""); }} aria-label="Tipo">
          <option value="">Entradas e saídas</option>
          <option value="income">Só entradas</option>
          <option value="expense">Só saídas</option>
        </select>
        <select value={category} onChange={(e) => setCategory(e.target.value)} aria-label="Categoria">
          <option value="">Todas as categorias</option>
          {options.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
        </select>
        <input type="search" placeholder="Buscar na descrição ou nota" value={typed} onChange={(e) => setTyped(e.target.value)} />
      </div>

      {page.error && <p className="error">{page.error}</p>}
      {p && (
        <section className="card">
          <div className="card-head">
            <h2>{p.count} lançamento{p.count === 1 ? "" : "s"}</h2>
            <span className="muted">entradas {p.totals.entradas} · saídas {p.totals.saidas}</span>
          </div>
          {p.items.length === 0 ? <p className="muted">Nada encontrado com esses filtros.</p> : (
            <table className="table">
              <thead><tr><th>Data</th><th>Descrição</th><th>Categoria</th><th className="num">Valor</th></tr></thead>
              <tbody>
                {p.items.map((t) => (
                  <tr key={t.id}>
                    <td>{dayMonth(t.occurred_on)}</td>
                    <td>
                      {t.description}
                      {t.previsto && <span className="badge">previsto</span>}
                      {t.recurrence_id && <span className="badge">recorrente</span>}
                      {t.note && <div className="muted small">{t.note}</div>}
                    </td>
                    <td>{t.category.replace(" > ", " › ")}</td>
                    <td className={`num ${t.kind === "income" ? "pos" : ""}`}>{t.kind === "income" ? "+" : "−"} {t.valor}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {(offset > 0 || p.has_more) && (
            <div className="pager">
              <button disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - PAGE))}>‹ Anteriores</button>
              <span className="muted">{offset + 1}–{offset + p.items.length} de {p.count}</span>
              <button disabled={!p.has_more} onClick={() => setOffset(offset + PAGE)}>Próximos ›</button>
            </div>
          )}
        </section>
      )}
    </>
  );
}
