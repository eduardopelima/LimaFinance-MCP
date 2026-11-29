import type { CategoryNode } from "./api";

/**
 * Cor de cada categoria (identidade), para as etiquetas. A cor pertence à CATEGORIA RAIZ e segue a ordem fixa da
 * árvore do /api/me: não muda com filtro, página ou ordenação. Subcategoria herda a cor da raiz.
 * São 8 cores (paleta categórica validada), só para as categorias de SAÍDA (o que se quer distinguir de relance);
 * da 9ª raiz em diante e nas de entrada, tom neutro: nunca se repete uma cor.
 */
export const SLOTS = 8;

export interface CategoryColors {
  byId(id: string): number;
  /** Pelo caminho "Raiz > Sub" (recorrências só trazem o nome). */
  byPath(path: string): number;
}

export function categoryColors(categories: CategoryNode[]): CategoryColors {
  const ids = new Map<string, number>();
  const names = new Map<string, number>();
  let next = 1;
  categories.forEach((root) => {
    const slot = root.kind === "expense" && next <= SLOTS ? next++ : 0;
    ids.set(root.id, slot);
    names.set(root.name.toLowerCase(), slot);
    for (const s of root.subcategories) ids.set(s.id, slot);
  });
  return {
    byId: (id) => ids.get(id) ?? 0,
    byPath: (path) => names.get(path.split(">")[0]!.trim().toLowerCase()) ?? 0,
  };
}
