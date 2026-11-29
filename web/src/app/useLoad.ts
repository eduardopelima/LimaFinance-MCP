import { type DependencyList, useEffect, useState } from "react";
import { Unauthenticated } from "./api";

export interface Loaded<T> {
  data: T | null;
  error: string | null;
  loading: boolean;
}

/** Carrega dados da API; sessão expirada recarrega a página (que cai na tela de login). */
export function useLoad<T>(fn: () => Promise<T>, deps: DependencyList): Loaded<T> {
  const [state, setState] = useState<Loaded<T>>({ data: null, error: null, loading: true });
  useEffect(() => {
    let alive = true;
    setState((s) => ({ ...s, loading: true, error: null }));
    fn()
      .then((data) => alive && setState({ data, error: null, loading: false }))
      .catch((e: unknown) => {
        if (e instanceof Unauthenticated) return window.location.reload();
        if (alive) setState({ data: null, error: e instanceof Error ? e.message : "Erro ao carregar.", loading: false });
      });
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  return state;
}
