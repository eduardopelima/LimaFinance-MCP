"""Acesso ao D1 a partir do Python Worker.

O SDK `workers` já converte argumentos (None → null) e resultados (JS → dict/list). Este módulo só
padroniza a forma: `all` → list[dict], `first` → dict | None, `run` → nº de linhas alteradas,
`batch` → transação atômica (D1 batch = tudo ou nada).

Guarda de escopo (o "RLS" possível no D1): todo SQL passa por `check_scope` antes de ir ao banco. Statement que
toca tabela de usuário sem filtrar por `user_id` é recusado na hora (em produção e nos testes, que usam este mesmo DB).
Exceção consciente: `/* tenant:global <motivo> */` dentro do SQL (ex.: fan-out do cron, PAT pelo hash).
"""

import re
from functools import lru_cache
from typing import Any, Protocol

TENANT_TABLES = ("categories", "recurrences", "transactions", "budgets", "api_tokens", "audit_log")
GLOBAL_MARK = "/* tenant:global"

_TENANT_RE = re.compile(r"\b(?:" + "|".join(TENANT_TABLES) + r")\b", re.IGNORECASE)
_VERB_RE = re.compile(r"^\s*(?:/\*.*?\*/\s*)*(\w+)", re.DOTALL)
# SELECT/UPDATE/DELETE: user_id precisa aparecer numa comparação ("t.user_id = ?", "user_id IN", "= r.user_id").
_USER_FILTER_RE = re.compile(r"\buser_id\s*(?:=|IN\b)|=\s*[\w.]*\buser_id\b", re.IGNORECASE)
_USER_COL_RE = re.compile(r"\buser_id\b", re.IGNORECASE)


class TenantScopeError(RuntimeError):
    """SQL em tabela de usuário sem filtro por user_id: bug, nunca deve chegar ao banco."""


@lru_cache(maxsize=512)
def check_scope(sql: str) -> None:
    if GLOBAL_MARK in sql or not _TENANT_RE.search(sql):
        return
    m = _VERB_RE.match(sql)
    verb = m.group(1).upper() if m else ""
    ok = _USER_COL_RE.search(sql) if verb == "INSERT" else _USER_FILTER_RE.search(sql)
    if not ok:
        compact = " ".join(sql.split())
        raise TenantScopeError(f"SQL em tabela de usuário sem filtro por user_id: {compact[:200]}")


class Stmt(Protocol):  # D1PreparedStatement embrulhado pelo SDK
    ...


class DB:
    def __init__(self, d1: Any):
        self._d1 = d1

    def stmt(self, sql: str, *args: Any) -> Stmt:
        check_scope(sql)  # all/first/run/batch passam todos por aqui
        s = self._d1.prepare(sql)
        return s.bind(*args) if args else s

    async def all(self, sql: str, *args: Any) -> list[dict[str, Any]]:
        res = await self.stmt(sql, *args).all()
        return list(_get(res, "results") or [])

    async def first(self, sql: str, *args: Any) -> dict[str, Any] | None:
        row = await self.stmt(sql, *args).first()
        return dict(row) if row else None

    async def run(self, sql: str, *args: Any) -> int:
        res = await self.stmt(sql, *args).run()
        return int(_get(_get(res, "meta") or {}, "changes") or 0)

    async def batch(self, stmts: list[Stmt]) -> list[dict[str, Any]]:
        if not stmts:
            return []
        return list(await self._d1.batch(stmts))

    async def batch_all(self, stmts: list[Stmt]) -> list[list[dict[str, Any]]]:
        """Batch de SELECTs: devolve as linhas de cada um, na ordem."""
        return [list(_get(r, "results") or []) for r in await self.batch(stmts)]


def changes(result: dict[str, Any]) -> int:
    return int(_get(_get(result, "meta") or {}, "changes") or 0)


def _get(obj: Any, key: str) -> Any:
    if obj is None:
        return None
    if isinstance(obj, dict):
        return obj.get(key)
    return getattr(obj, key, None)
