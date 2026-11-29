import { useEffect, useMemo, useState } from "react";
import { type CategoryNode, type TxnPage, getJSON } from "./api";
import { CategoryFilter } from "./CategoryFilter";
import { type CategoryColors, categoryColors } from "./categoryColors";
import { MonthPicker } from "./Dashboard";
import { dayMonth } from "./format";
import {
  DEFAULT_SORT, MAX_SORT, SORT_LABELS, type SortItem, type SortKey, isDefault, loadSort, promote, saveSort, serialize,
} from "./sortOrder";
import { CategoryTag } from "./Tag";
import { useLoad } from "./useLoad";

const PAGE = 50;
const COLUMNS: { key: SortKey; num?: boolean }[] = [{ key: "date" }, { key: "description" }, { key: "category" }, { key: "amount", num: true }];

/** Visualização preferida, lembrada neste navegador: tudo junto ou entradas e saídas em tabelas separadas. */
type View = "mixed" | "split";
const VIEW_KEY = "limafinance.lancamentos.visualizacao";
function loadView(): View {
  try {
    return localStorage.getItem(VIEW_KEY) === "split" ? "split" : "mixed";
  } catch {
    return "mixed";
  }
}
function saveView(v: View): void {
  try {
    localStorage.setItem(VIEW_KEY, v);
  } catch {
    /* sem armazenamento: vale só nesta visita */
  }
}

/** "Ordenado por: Data ↑, então Categoria ↑" — cada critério inverte no clique, sai no ×; "+ critério" acrescenta. */
function SortBar({ sort, onChange }: { sort: SortItem[]; onChange: (s: SortItem[]) => void }) {
  const unused = (Object.keys(SORT_LABELS) as SortKey[]).filter((k) => !sort.some((s) => s.key === k));
  return (
    <div className="sort-bar" aria-label="Ordenação">
      <span className="muted small">Ordenado por:</span>
      {sort.map((s, i) => (
        <span key={s.key} className="sort-chip">
          <button
            onClick={() => onChange(sort.map((x) => (x.key === s.key ? { ...x, desc: !x.desc } : x)))}
            title={`${SORT_LABELS[s.key]}: ${s.desc ? "decrescente" : "crescente"} (clique para inverter)`}
          >
            {i > 0 && <span className="muted">então </span>}
            {SORT_LABELS[s.key]} <span aria-hidden="true">{s.desc ? "↓" : "↑"}</span>
          </button>
          {sort.length > 1 && (
            <button className="remove" aria-label={`Tirar ${SORT_LABELS[s.key]} da ordenação`}
              onClick={() => onChange(sort.filter((x) => x.key !== s.key))}>×</button>
          )}
        </span>
      ))}
      {unused.length > 0 && sort.length < MAX_SORT && (
        <select
          className="add-sort" value="" aria-label="Acrescentar critério de ordenação"
          onChange={(e) => e.target.value && onChange([...sort, { key: e.target.value as SortKey, desc: false }])}
        >
          <option value="">+ critério</option>
          {unused.map((k) => <option key={k} value={k}>{SORT_LABELS[k]}</option>)}
        </select>
      )}
      {!isDefault(sort) && <button className="link small" onClick={() => onChange(DEFAULT_SORT)}>restaurar padrão</button>}
    </div>
  );
}

interface TableProps {
  title?: string;
  month: string;
  kind: string;
  category: string;
  search: string;
  sort: SortItem[];
  onSort: (s: SortItem[]) => void;
  onCategory: (id: string) => void;
  colors: CategoryColors;
}

/** Uma tabela de lançamentos com busca e paginação próprias (no modo separado são duas, uma por tipo). */
function TxnTable({ title, month, kind, category, search, sort, onSort, onCategory, colors }: TableProps) {
  const [offset, setOffset] = useState(0);
  const order = serialize(sort);
  useEffect(() => setOffset(0), [month, kind, category, search, order]);
  const page = useLoad(
    () => getJSON<TxnPage>("/api/transactions", { month, kind, category, search, order, limit: PAGE, offset }),
    [month, kind, category, search, order, offset],
  );
  const p = page.data;
  // intensidade: barra proporcional ao valor, comparando com o maior do MESMO tipo nesta página
  const maxOf = (k: string) => Math.max(1, ...(p?.items ?? []).filter((t) => t.kind === k).map((t) => t.amount_cents));
  const max = { income: maxOf("income"), expense: maxOf("expense") };

  if (page.error) return <p className="error">{page.error}</p>;
  if (!p) return <section className="card"><p className="muted">Carregando…</p></section>;
  return (
    <section className="card">
      <div className="card-head">
        <h2>{title ? `${title} · ` : ""}{p.count} lançamento{p.count === 1 ? "" : "s"}</h2>
        <span className="legend">
          {kind !== "expense" && <span><i className="swatch s-income" /> entradas {p.totals.entradas}</span>}
          {kind !== "income" && <span><i className="swatch s-expense" /> saídas {p.totals.saidas}</span>}
        </span>
      </div>
      {p.items.length === 0 ? <p className="muted">Nada encontrado com esses filtros.</p> : (
        <table className="table txns">
          <thead>
            <tr>
              {COLUMNS.map((c) => {
                const first = sort[0]?.key === c.key;
                const inSort = sort.find((s) => s.key === c.key);
                return (
                  <th key={c.key} className={c.num ? "num" : ""}
                    aria-sort={first ? (sort[0]!.desc ? "descending" : "ascending") : "none"}>
                    <button className={`sort ${inSort ? "active" : ""}`} onClick={() => onSort(promote(sort, c.key))}
                      title={first ? "Inverter a direção" : `Ordenar primeiro por ${SORT_LABELS[c.key]}`}>
                      {SORT_LABELS[c.key]}
                      <span className="arrow" aria-hidden="true">{inSort ? (inSort.desc ? "↓" : "↑") : "↕"}</span>
                    </button>
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {p.items.map((t) => (
              <tr key={t.id}>
                <td className="date">{dayMonth(t.occurred_on)}</td>
                <td>
                  {t.description}
                  {t.previsto && <span className="badge">previsto</span>}
                  {t.recurrence_id && <span className="badge">recorrente</span>}
                  {t.note && <div className="muted small">{t.note}</div>}
                </td>
                <td><CategoryTag path={t.category} slot={colors.byId(t.category_id)} onClick={() => onCategory(t.category_id)} /></td>
                <td className="num amount">
                  <span className="amount-cell">
                    <span className="amount-track" aria-hidden="true">
                      <span className={`amount-bar ${t.kind}`} style={{ width: `${(t.amount_cents / max[t.kind]) * 100}%` }} />
                    </span>
                    <span className={t.kind === "income" ? "pos" : ""}>{t.kind === "income" ? "+" : "−"} {t.valor}</span>
                  </span>
                </td>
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
  );
}

export function Transactions({ currentMonth, categories }: { currentMonth: string; categories: CategoryNode[] }) {
  const [month, setMonth] = useState(currentMonth);
  const [kind, setKind] = useState("");
  const [category, setCategory] = useState("");
  const [typed, setTyped] = useState("");
  const [search, setSearch] = useState("");
  const [sort, setSortState] = useState<SortItem[]>(loadSort);
  const [view, setViewState] = useState<View>(loadView);
  const colors = useMemo(() => categoryColors(categories), [categories]);
  const setSort = (s: SortItem[]) => { setSortState(s); saveSort(s); };
  const setView = (v: View) => { setViewState(v); saveView(v); setKind(""); setCategory(""); };

  // busca com pequena espera: não chama a API a cada tecla
  useEffect(() => {
    const t = setTimeout(() => setSearch(typed.trim()), 300);
    return () => clearTimeout(t);
  }, [typed]);
  useEffect(() => { document.title = "Lançamentos · limafinance"; }, []);

  const common = { month, category, search, sort, onSort: setSort, onCategory: setCategory, colors };
  return (
    <>
      <div className="page-head">
        <h1>Lançamentos</h1>
        <MonthPicker month={month} onChange={setMonth} />
      </div>
      <div className="filters">
        <div className="segmented" role="group" aria-label="Visualização">
          <button aria-pressed={view === "mixed"} onClick={() => setView("mixed")}>Tudo junto</button>
          <button aria-pressed={view === "split"} onClick={() => setView("split")}>Entradas e saídas separadas</button>
        </div>
        {view === "mixed" && (
          <select value={kind} onChange={(e) => { setKind(e.target.value); setCategory(""); }} aria-label="Tipo">
            <option value="">Entradas e saídas</option>
            <option value="income">Só entradas</option>
            <option value="expense">Só saídas</option>
          </select>
        )}
        <input type="search" placeholder="Buscar na descrição ou nota" value={typed} onChange={(e) => setTyped(e.target.value)} />
      </div>
      <CategoryFilter categories={categories} colors={colors} kind={view === "mixed" ? kind : ""} value={category} onChange={setCategory} />
      <SortBar sort={sort} onChange={setSort} />

      {view === "mixed" ? (
        <TxnTable {...common} kind={kind} />
      ) : (
        <>
          <TxnTable {...common} kind="income" title="Entradas" />
          <TxnTable {...common} kind="expense" title="Saídas" />
        </>
      )}
    </>
  );
}
