import type { CategoryNode } from "./api";
import type { CategoryColors } from "./categoryColors";

/** Acha a raiz e (se for o caso) a subcategoria de um id. */
export function locate(categories: CategoryNode[], id: string): { root: CategoryNode; subName: string | null } | null {
  for (const root of categories) {
    if (root.id === id) return { root, subName: null };
    const sub = root.subcategories.find((s) => s.id === id);
    if (sub) return { root, subName: sub.name };
  }
  return null;
}

/**
 * Filtro por categoria em etiquetas clicáveis (mesmas cores da tabela). "Todas" + categorias raiz do tipo escolhido;
 * escolhida uma raiz, aparecem as subcategorias dela. Clicar de novo na escolhida volta para "Todas".
 */
export function CategoryFilter({
  categories, colors, kind, value, onChange,
}: {
  categories: CategoryNode[];
  colors: CategoryColors;
  kind: string;
  value: string;
  onChange: (id: string) => void;
}) {
  const roots = categories.filter((c) => !kind || c.kind === kind);
  const found = value ? locate(categories, value) : null;
  const chip = (id: string, label: string, slot: number, active: boolean, title?: string) => (
    <button
      key={id || "all"}
      className={`tag chip c${slot} ${active ? "active" : ""}`}
      aria-pressed={active}
      title={title}
      onClick={() => onChange(active && id ? "" : id)}
    >
      {id && <i aria-hidden="true" />}
      {label}
    </button>
  );
  return (
    <div className="category-filter" role="group" aria-label="Filtrar por categoria">
      <div className="chip-row">
        {chip("", "Todas", 0, !value)}
        {roots.map((r) => chip(r.id, r.name, colors.byId(r.id), found?.root.id === r.id))}
      </div>
      {found && found.root.subcategories.length > 0 && (
        <div className="chip-row sub">
          <span className="muted small">{found.root.name}:</span>
          {chip(found.root.id, "todas", colors.byId(found.root.id), value === found.root.id, `Toda a categoria ${found.root.name}`)}
          {found.root.subcategories.map((s) => chip(s.id, s.name, colors.byId(s.id), value === s.id))}
        </div>
      )}
    </div>
  );
}
