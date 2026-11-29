import { useEffect, useMemo, useState } from "react";
import { type CategoryNode, type Recurrence, getJSON } from "./api";
import { CategoryFilter, locate } from "./CategoryFilter";
import { categoryColors } from "./categoryColors";
import { monthShort } from "./format";
import { CategoryTag } from "./Tag";
import { useLoad } from "./useLoad";

const brl = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });

/** A recorrência só traz o caminho ("Raiz > Sub"): o filtro compara pelo nome da raiz e da subcategoria. */
function matches(r: Recurrence, categories: CategoryNode[], id: string): boolean {
  if (!id) return true;
  const found = locate(categories, id);
  if (!found) return true;
  const [root, sub] = r.category.split(">").map((s) => s.trim().toLowerCase());
  if (root !== found.root.name.toLowerCase()) return false;
  return found.subName === null || sub === found.subName.toLowerCase();
}

export function Recurrences({ categories }: { categories: CategoryNode[] }) {
  const [kind, setKind] = useState("");
  const [category, setCategory] = useState("");
  const [includeEnded, setIncludeEnded] = useState(false);
  const colors = useMemo(() => categoryColors(categories), [categories]);
  const recs = useLoad(
    () => getJSON<{ items: Recurrence[] }>("/api/recurrences", { include_ended: includeEnded ? 1 : undefined }),
    [includeEnded],
  );
  useEffect(() => { document.title = "Recorrências · limafinance"; }, []);

  const items = (recs.data?.items ?? [])
    .filter((r) => (!kind || r.kind === kind) && matches(r, categories, category))
    .sort((a, b) => a.day_of_month - b.day_of_month || a.description.localeCompare(b.description));
  const perMonth = (k: string) => items.filter((r) => r.kind === k).reduce((s, r) => s + r.amount_cents, 0);

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Recorrências</h1>
          <p className="muted">Lançamentos que se repetem todo mês. Para criar, reajustar ou encerrar, peça à sua IA.</p>
        </div>
      </div>
      <div className="filters">
        <select value={kind} onChange={(e) => { setKind(e.target.value); setCategory(""); }} aria-label="Tipo">
          <option value="">Entradas e saídas</option>
          <option value="income">Só entradas</option>
          <option value="expense">Só saídas</option>
        </select>
        <label className="check">
          <input type="checkbox" checked={includeEnded} onChange={(e) => setIncludeEnded(e.target.checked)} /> Mostrar encerradas
        </label>
      </div>
      <CategoryFilter categories={categories} colors={colors} kind={kind} value={category} onChange={setCategory} />

      {recs.error && <p className="error">{recs.error}</p>}
      {recs.data && (
        <section className="card">
          <div className="card-head">
            <h2>{items.length} recorrência{items.length === 1 ? "" : "s"}</h2>
            <span className="legend">
              <span><i className="swatch s-income" /> entradas {brl.format(perMonth("income") / 100)}/mês</span>
              <span><i className="swatch s-expense" /> saídas {brl.format(perMonth("expense") / 100)}/mês</span>
            </span>
          </div>
          {items.length === 0 ? (
            <p className="muted">{recs.data.items.length === 0
              ? 'Nenhuma recorrência. Peça à sua IA: "aluguel de 1.800 todo dia 5".'
              : "Nenhuma recorrência com esses filtros."}</p>
          ) : (
            <table className="table">
              <thead><tr><th>Dia</th><th>Descrição</th><th>Categoria</th><th>Período</th><th className="num">Valor</th></tr></thead>
              <tbody>
                {items.map((r) => (
                  <tr key={r.id}>
                    <td className="date">{String(r.day_of_month).padStart(2, "0")}</td>
                    <td>{r.description}</td>
                    <td>
                      <CategoryTag path={r.category} slot={colors.byPath(r.category)}
                        onClick={() => {
                          const [root, sub] = r.category.split(">").map((s) => s.trim().toLowerCase());
                          const node = categories.find((c) => c.name.toLowerCase() === root);
                          const subNode = node?.subcategories.find((s) => s.name.toLowerCase() === sub);
                          if (node) setCategory(subNode?.id ?? node.id);
                        }} />
                    </td>
                    <td>
                      {monthShort(r.start_month)} {r.end_month ? `a ${monthShort(r.end_month)}` : "· sem fim"}
                    </td>
                    <td className="num">
                      <div className={r.kind === "income" ? "pos" : ""}>{r.kind === "income" ? "+" : "−"} {r.valor}<span className="muted small">/mês</span></div>
                      {r.paid_count > 0 && (
                        <div className="paid" title={`Soma das ${r.paid_count} vezes em que esta recorrência já aconteceu (sem contar as previstas)`}>
                          {r.kind === "income" ? "recebido" : "gasto"} até hoje: <strong>{r.pago_ate_hoje}</strong> · {r.paid_count}×
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
      )}
    </>
  );
}
