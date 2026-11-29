"""API JSON de leitura (`/api/*`) para o site. Só GET, só leitura.

Mesmo caminho de segurança das tools MCP: Bearer → `LimaTokenVerifier` (OAuth via RPC ou PAT) → `actor_from_token`
→ funções de `domain/` (que filtram por user_id; `db.check_scope` e os triggers garantem o resto).
O site (Worker `web`) chama estas rotas via Service Binding com o token da sessão; o navegador nunca vê o token.
"""

import traceback
from typing import Any, Awaitable, Callable

from starlette.applications import Starlette
from starlette.requests import Request
from starlette.responses import JSONResponse
from starlette.routing import Route

from .auth import LimaTokenVerifier, actor_from_token
from .db import DB
from .domain import categories, recurrences, summary, transactions
from .domain.context import SCOPE_READ, Actor
from .lib.dates import month_of, today_in
from .lib.errors import DomainError

_STATUS = {"unauthenticated": 401, "forbidden": 403, "not_found": 404, "category_not_found": 404}
_NO_STORE = {"cache-control": "no-store"}  # dado pessoal: nenhum cache intermediário guarda


class _BadRequest(DomainError):
    def __init__(self, message: str):
        super().__init__("bad_request", message)


def _error(code: str, message: str, status: int, details: dict | None = None) -> JSONResponse:
    return JSONResponse({"error": code, "message": message, **(details or {})}, status_code=status, headers=_NO_STORE)


def _int(req: Request, name: str, default: int) -> int:
    raw = req.query_params.get(name)
    if raw is None or raw == "":
        return default
    try:
        return int(raw)
    except ValueError:
        raise _BadRequest(f"{name} precisa ser um número inteiro.") from None


def _opt(req: Request, name: str) -> str | None:
    v = (req.query_params.get(name) or "").strip()
    return v or None


Handler = Callable[[Request, DB, Actor], Awaitable[Any]]


def http_api(env: Any) -> Starlette:
    db = DB(env.DB)
    resource = env.MCP_RESOURCE
    verifier = LimaTokenVerifier(env, resource)

    async def authenticate(req: Request) -> Actor:
        auth = req.headers.get("authorization", "")
        scheme, _, token = auth.partition(" ")
        if scheme.lower() != "bearer" or not token.strip():
            raise DomainError("unauthenticated", "Envie Authorization: Bearer <token>.")
        tok = await verifier.verify_token(token.strip())
        # Mesmo critério do /mcp (validate_token_resource): token preso a OUTRO resource não serve aqui.
        if tok is None or (tok.resource and tok.resource != resource):
            raise DomainError("unauthenticated", "Token inválido ou expirado.")
        actor = actor_from_token(tok)
        if SCOPE_READ not in actor.scopes:
            raise DomainError("forbidden", "Este token não tem o escopo mcp:read.")
        return actor

    def endpoint(fn: Handler):
        async def run(req: Request) -> JSONResponse:
            try:
                actor = await authenticate(req)
                return JSONResponse(await fn(req, db, actor), headers=_NO_STORE)
            except _BadRequest as e:
                return _error(e.code, e.message, 400)
            except DomainError as e:
                return _error(e.code, e.message, _STATUS.get(e.code, 400), e.details)
            except Exception:
                traceback.print_exc()
                return _error("internal", "Erro interno no servidor.", 500)
        return run

    async def me(req: Request, db: DB, a: Actor) -> dict:
        today = today_in(a.timezone)
        return {
            "email": a.email, "timezone": a.timezone, "today": today, "current_month": month_of(today), "currency": "BRL",
            "categories": categories.category_tree(await categories.load_categories(db, a.user_id)),
        }

    async def month(req: Request, db: DB, a: Actor) -> dict:
        return await summary.month_summary(db, a, _opt(req, "month"))

    async def trend(req: Request, db: DB, a: Actor) -> dict:
        return await summary.monthly_totals(db, a, months=_int(req, "months", 12), until=_opt(req, "until"))

    async def list_txns(req: Request, db: DB, a: Actor) -> dict:
        kind = _opt(req, "kind")
        if kind not in (None, "income", "expense"):
            raise _BadRequest('kind precisa ser "income" ou "expense".')
        return await transactions.list_transactions(
            db, a, month=_opt(req, "month"), date_from=_opt(req, "date_from"), date_to=_opt(req, "date_to"),
            kind=kind, category=_opt(req, "category"), search=_opt(req, "search"),
            limit=_int(req, "limit", 50), offset=_int(req, "offset", 0), order=_opt(req, "order") or "-date",
        )

    async def list_recs(req: Request, db: DB, a: Actor) -> dict:
        include_ended = (_opt(req, "include_ended") or "").lower() in ("1", "true")
        return {"items": await recurrences.list_recurrences(db, a, include_ended=include_ended)}

    async def not_found(req: Request, exc: Exception) -> JSONResponse:
        return _error("not_found", "Rota inexistente.", 404)

    async def method_not_allowed(req: Request, exc: Exception) -> JSONResponse:
        return _error("method_not_allowed", "A API é só leitura (GET).", 405)

    routes = [
        Route("/api/me", endpoint(me), methods=["GET"]),
        Route("/api/summary", endpoint(month), methods=["GET"]),
        Route("/api/trend", endpoint(trend), methods=["GET"]),
        Route("/api/transactions", endpoint(list_txns), methods=["GET"]),
        Route("/api/recurrences", endpoint(list_recs), methods=["GET"]),
    ]
    return Starlette(routes=routes, exception_handlers={404: not_found, 405: method_not_allowed})
