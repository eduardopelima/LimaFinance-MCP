/**
 * Etiqueta de categoria: ponto colorido (identidade da raiz) + texto na cor do texto, nunca na cor da série.
 * Com `onClick`, vira botão (filtra a lista por essa categoria).
 */
export function CategoryTag({ path, slot, onClick }: { path: string; slot: number; onClick?: () => void }) {
  const [root, sub] = path.split(">").map((s) => s.trim());
  const content = (
    <>
      <i aria-hidden="true" />
      {root}
      {sub && <span className="tag-sub">› {sub}</span>}
    </>
  );
  return onClick ? (
    <button className={`tag clickable c${slot}`} onClick={onClick} title={`Filtrar por ${path.replace(" > ", " › ")}`}>
      {content}
    </button>
  ) : (
    <span className={`tag c${slot}`}>{content}</span>
  );
}
