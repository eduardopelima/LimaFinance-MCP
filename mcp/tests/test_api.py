"""API JSON de leitura (/api/*): autenticação, escopo, isolamento entre usuários e formato das respostas."""

import asyncio
import hashlib

import pytest
from fakes import FakeD1
from starlette.testclient import TestClient

from limafinance.api import http_api
from limafinance.auth import upsert_user
from limafinance.db import DB
from limafinance.domain import categories, recurrences, summary, transactions
from limafinance.domain.context import Actor
from limafinance.domain.transactions import NewTransaction
from limafinance.lib.dates import add_months, month_of, today_in

RESOURCE = "https://mcp.example.com/mcp"
CUR = month_of(today_in())


def run(coro):
    return asyncio.run(coro)


class FakeAuth:
    """Imita o RPC `validateToken` do Worker de auth: token → identidade, preso a um resource."""

    def __init__(self):
        self.tokens: dict[str, dict] = {}

    def issue(self, token: str, email: str, scope=("mcp:read",), audience: str = RESOURCE) -> str:
        self.tokens[token] = {"email": email, "name": None, "googleSub": None, "scope": list(scope),
                              "clientId": "web", "expiresAt": None, "audience": audience}
        return token

    async def validateToken(self, resource: str, token: str):  # noqa: N802 (nome do RPC)
        v = self.tokens.get(token)
        return v if v and v["audience"] == resource else None


class Env:
    def __init__(self):
        self.DB = FakeD1()
        self.AUTH = FakeAuth()
        self.MCP_RESOURCE = RESOURCE


def _actor(db: DB, email: str) -> Actor:
    u = run(upsert_user(db, email))
    return Actor(user_id=u["id"], email=u["email"], timezone="America/Sao_Paulo", actor="test", scopes=("mcp:read", "mcp:write"))


@pytest.fixture
def api():
    env = Env()
    db = DB(env.DB)
    a, b = _actor(db, "ana@example.com"), _actor(db, "beto@example.com")
    run(categories.create_category(db, a, "Moradia", None, "expense"))
    run(categories.create_category(db, a, "Salário", None, "income"))
    run(categories.create_category(db, b, "Lazer", None, "expense"))
    run(transactions.add_transactions(db, a, [
        NewTransaction(kind="expense", amount="1500", category="Moradia", description="Aluguel de A"),
        NewTransaction(kind="income", amount="5000", category="Salário", description="Salário de A"),
        NewTransaction(kind="expense", amount="300", category="Moradia", description="Luz de A"),
    ]))
    run(recurrences.create_recurrence(db, a, kind="expense", amount="100", category="Moradia", description="Condomínio de A",
                                      day_of_month=1, start_month=add_months(CUR, 1), end_month=add_months(CUR, 2)))
    run(transactions.add_transactions(db, b, [
        NewTransaction(kind="expense", amount="42", category="Lazer", description="Cinema de B"),
    ]))
    env.AUTH.issue("tok_a", "ana@example.com")
    env.AUTH.issue("tok_b", "beto@example.com")
    return TestClient(http_api(env)), env, a, b


def get(client, path, token=None, **params):
    headers = {"Authorization": f"Bearer {token}"} if token else {}
    return client.get(path, headers=headers, params=params)


ROUTES = ["/api/me", "/api/summary", "/api/trend", "/api/transactions", "/api/recurrences"]


@pytest.mark.parametrize("path", ROUTES)
def test_requires_valid_token(api, path):
    client, env, _, _ = api
    assert get(client, path).status_code == 401
    assert get(client, path, "nao-existe").status_code == 401
    env.AUTH.issue("tok_outro_resource", "ana@example.com", audience="https://outro.example.com/mcp")
    assert get(client, path, "tok_outro_resource").status_code == 401
    r = get(client, path, "tok_a")
    assert r.status_code == 200 and r.headers["cache-control"] == "no-store"


def test_token_without_read_scope_is_forbidden(api):
    client, env, _, _ = api
    env.AUTH.issue("tok_sem_escopo", "ana@example.com", scope=("offline_access",))
    r = get(client, "/api/me", "tok_sem_escopo")
    assert r.status_code == 403 and r.json()["error"] == "forbidden"


def test_read_only_routes(api):
    client, _, _, _ = api
    r = client.post("/api/transactions", headers={"Authorization": "Bearer tok_a"}, json={})
    assert r.status_code == 405
    assert get(client, "/api/nada", "tok_a").status_code == 404


def test_me(api):
    client, _, _, _ = api
    me = get(client, "/api/me", "tok_a").json()
    assert me["email"] == "ana@example.com" and me["current_month"] == CUR
    assert {c["name"] for c in me["categories"]} == {"Moradia", "Salário"}


def test_each_user_sees_only_own_data(api):
    client, _, _, _ = api
    ta = get(client, "/api/transactions", "tok_a", month=CUR).json()
    tb = get(client, "/api/transactions", "tok_b", month=CUR).json()
    assert all("de A" in i["description"] for i in ta["items"]) and ta["count"] == 3
    assert [i["description"] for i in tb["items"]] == ["Cinema de B"]
    sb = get(client, "/api/summary", "tok_b", month=CUR).json()
    assert sb["expense_cents"] == 4200 and sb["income_cents"] == 0
    assert get(client, "/api/recurrences", "tok_b").json()["items"] == []
    assert sum(m["expense_cents"] for m in get(client, "/api/trend", "tok_b").json()["months"]) == 4200
    me_b = get(client, "/api/me", "tok_b").json()
    assert [c["name"] for c in me_b["categories"]] == ["Lazer"]


def test_b_cannot_filter_by_a_category(api):
    client, env, a, _ = api
    cat_a = run(categories.load_categories(DB(env.DB), a.user_id))[0].id
    r = get(client, "/api/transactions", "tok_b", category=cat_a)
    assert r.status_code == 404 and r.json()["error"] == "category_not_found"


def test_summary_and_trend(api):
    client, _, _, _ = api
    s = get(client, "/api/summary", "tok_a", month=CUR).json()
    assert s["income_cents"] == 500000 and s["expense_cents"] == 180000 and s["saldo_do_mes"] == "R$ 3.200,00"
    t = get(client, "/api/trend", "tok_a").json()
    assert len(t["months"]) == 12 and t["to"] == CUR and t["from"] == add_months(CUR, -11)
    assert t["months"][-1]["net_cents"] == 320000 and t["months"][0]["net_cents"] == 0
    future = get(client, "/api/trend", "tok_a", months=3, until=add_months(CUR, 2)).json()
    assert [m["expense_cents"] for m in future["months"]] == [180000, 10000, 10000]  # previstos entram


def test_transactions_filters_and_pagination(api):
    client, _, _, _ = api
    exp = get(client, "/api/transactions", "tok_a", month=CUR, kind="expense", limit=1).json()
    assert exp["count"] == 2 and len(exp["items"]) == 1 and exp["has_more"] is True
    assert get(client, "/api/transactions", "tok_a", search="salário").json()["count"] == 1


@pytest.mark.parametrize("params,code", [
    ({"kind": "outro"}, "bad_request"),
    ({"limit": "abc"}, "bad_request"),
    ({"month": "13/2026"}, "invalid_month"),
])
def test_bad_input_is_400(api, params, code):
    client, _, _, _ = api
    r = get(client, "/api/transactions", "tok_a", **params)
    assert r.status_code == 400 and r.json()["error"] == code


def test_trend_range_is_limited(api):
    client, _, _, _ = api
    assert get(client, "/api/trend", "tok_a", months=0).status_code == 400
    assert get(client, "/api/trend", "tok_a", months=summary.MAX_TREND_MONTHS + 1).status_code == 400


def test_pat_works_and_is_scoped_to_its_owner(api):
    client, env, _, b = api
    token = "lf_pat_teste"
    env.DB.conn.execute(
        "INSERT INTO api_tokens (id, user_id, name, token_hash, scopes) VALUES ('tok_1', ?, 'cli', ?, 'mcp:read')",
        (b.user_id, hashlib.sha256(token.encode()).hexdigest()),
    )
    env.DB.conn.commit()
    r = get(client, "/api/transactions", token)
    assert r.status_code == 200 and [i["description"] for i in r.json()["items"]] == ["Cinema de B"]


def test_transactions_order(api):
    client, _, _, _ = api
    desc = [i["amount_cents"] for i in get(client, "/api/transactions", "tok_a", order="-amount").json()["items"]]
    asc = [i["amount_cents"] for i in get(client, "/api/transactions", "tok_a", order="amount").json()["items"]]
    assert desc == sorted(desc, reverse=True) and asc == sorted(asc) and desc[0] == 500000
    names = [i["description"] for i in get(client, "/api/transactions", "tok_a", order="description").json()["items"]]
    assert names == sorted(names, key=str.lower)
    dates = [i["occurred_on"] for i in get(client, "/api/transactions", "tok_a").json()["items"]]
    assert dates == sorted(dates, reverse=True)  # padrão: mais recentes primeiro


def test_transactions_order_is_whitelisted(api):
    client, _, _, _ = api
    r = get(client, "/api/transactions", "tok_a", order="amount_cents; DROP TABLE transactions")
    assert r.status_code == 400 and r.json()["error"] == "invalid_order"


def test_transactions_multi_key_order(api):
    client, _, _, _ = api
    items = get(client, "/api/transactions", "tok_a", order="category,-amount").json()["items"]
    keys = [(i["category"].lower(), -i["amount_cents"]) for i in items]
    assert keys == sorted(keys)  # categoria crescente; dentro dela, maior valor primeiro


@pytest.mark.parametrize("order", ["date,date", "date,-date", "date,amount,description,category,date", "valor", "date;", ""])
def test_transactions_bad_orders(api, order):
    client, _, _, _ = api
    r = get(client, "/api/transactions", "tok_a", order=order)
    # "" cai no padrão (parâmetro vazio é ignorado); o resto é recusado
    assert (r.status_code == 200) if order == "" else (r.status_code == 400 and r.json()["error"] == "invalid_order")
