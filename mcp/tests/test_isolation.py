"""Isolamento entre usuários pelas funções que as tools chamam.

O usuário B está autenticado e conhece os IDs reais do usuário A (pior caso). Ele tenta ver, editar, apagar,
reajustar e referenciar dados de A por todos os caminhos. Resultado esperado: "não encontrado", nada de A aparece
nem muda, e cada tentativa fica registrada no audit_log de B.
"""

import asyncio

import pytest

from limafinance.domain import budgets, categories, recurrences, summary, transactions
from limafinance.domain.transactions import NewTransaction
from limafinance.lib.dates import month_of, today_in
from limafinance.lib.errors import DomainError

CUR = month_of(today_in())


def run(coro):
    return asyncio.run(coro)


def expect(code: str, coro):
    with pytest.raises(DomainError) as e:
        run(coro)
    assert e.value.code == code, e.value.message


@pytest.fixture
def world(two_users):
    t = two_users
    db, a, b = t.db, t.a, t.b
    cat_a = run(categories.create_category(db, a, "Moradia", None, "expense"))["id"]
    sub_a = run(categories.create_category(db, a, "Condomínio", "Moradia"))["id"]
    run(categories.create_category(db, b, "Lazer", None, "expense"))
    txn_a = run(transactions.add_transactions(db, a, [NewTransaction(
        kind="expense", amount="1234,56", category=sub_a, description="Condomínio de A", idempotency_key="k1",
    )]))["created"][0]["id"]
    rec_a = run(recurrences.create_recurrence(
        db, a, kind="expense", amount="1800", category=cat_a, description="Aluguel de A", day_of_month=5,
    ))["id"]
    run(budgets.set_budget(db, a, CUR, amount="3000", category=cat_a))
    return t, {"cat": cat_a, "sub": sub_a, "txn": txn_a, "rec": rec_a}


def _snapshot_a(t) -> list:
    rows = t.d1.conn.execute(
        """SELECT id, amount_cents, category_id, description, deleted_at, competence_month FROM transactions
           WHERE user_id = ? ORDER BY id""", (t.a.user_id,)).fetchall()
    rules = t.d1.conn.execute("SELECT id, amount_cents, end_month FROM recurrences WHERE user_id = ?", (t.a.user_id,)).fetchall()
    return [tuple(r) for r in rows] + [tuple(r) for r in rules]


def _attempts(t) -> list[str]:
    rows = t.d1.conn.execute(
        "SELECT entity_id FROM audit_log WHERE user_id = ? AND action = 'security.cross_tenant_attempt'", (t.b.user_id,))
    return [r[0] for r in rows]


def test_b_sees_nothing_of_a(world):
    t, ids = world
    db, b = t.db, t.b
    assert run(transactions.list_transactions(db, b))["count"] == 0
    assert run(transactions.list_transactions(db, b, month=CUR, search="%"))["count"] == 0
    assert run(transactions.list_transactions(db, b, only_deleted=True))["count"] == 0
    s = run(summary.month_summary(db, b, CUR))
    assert s["expense_cents"] == 0 and s["categories"] == [] and s["global_budget"] is None
    assert run(recurrences.list_recurrences(db, b, include_ended=True)) == []
    names = {c.name for c in run(categories.load_categories(db, b.user_id))}
    assert names == {"Lazer"}


def test_b_cannot_touch_a_transactions_or_rules(world):
    t, ids = world
    db, b = t.db, t.b
    before = _snapshot_a(t)
    expect("not_found", transactions.update_transaction(db, b, ids["txn"], amount="1"))
    expect("not_found", transactions.set_deleted(db, b, [ids["txn"]], True))
    expect("not_found", transactions.set_deleted(db, b, [ids["txn"]], False))
    expect("not_found", recurrences.update_recurrence(db, b, ids["rec"], amount="1"))
    expect("not_found", recurrences.end_recurrence(db, b, ids["rec"], CUR))
    assert _snapshot_a(t) == before
    assert _attempts(t) == [ids["txn"]] * 3 + [ids["rec"]] * 2


def test_b_cannot_reference_a_categories(world):
    t, ids = world
    db, b = t.db, t.b
    for cat in (ids["cat"], ids["sub"]):
        expect("category_not_found", transactions.add_transactions(db, b, [NewTransaction(
            kind="expense", amount="10", category=cat, description="x")]))
        expect("category_not_found", recurrences.create_recurrence(
            db, b, kind="expense", amount="10", category=cat, description="x", day_of_month=1))
        expect("category_not_found", budgets.set_budget(db, b, CUR, amount="10", category=cat))
        expect("category_not_found", transactions.list_transactions(db, b, category=cat))
        expect("category_not_found", categories.create_category(db, b, "Sub", cat))
    # nada foi criado para B com categorias de A, e as tentativas ficaram registradas
    assert t.d1.conn.execute("SELECT COUNT(*) FROM transactions WHERE user_id = ?", (b.user_id,)).fetchone()[0] == 0
    assert len(_attempts(t)) == 10


def test_b_cannot_reach_a_by_name(world):
    t, _ = world
    # pelo NOME, B só enxerga as próprias categorias: "Moradia" não existe para ele (e não há registro: não é um ID)
    expect("category_not_found", transactions.add_transactions(t.db, t.b, [NewTransaction(
        kind="expense", amount="10", category="Moradia > Condomínio", description="x")]))
    assert _attempts(t) == []


def test_same_idempotency_key_is_per_user(world):
    t, _ = world
    run(categories.create_category(t.db, t.b, "Casa", None, "expense"))
    r = run(transactions.add_transactions(t.db, t.b, [NewTransaction(
        kind="expense", amount="10", category="Casa", description="x", idempotency_key="k1")]))
    assert len(r["created"]) == 1 and r["already_existed"] == []  # "k1" de A não conta para B


def test_cron_for_b_does_not_generate_a_rules(world):
    t, _ = world
    assert run(recurrences.materialize(t.db, t.b.user_id, CUR)) == 0
    assert t.d1.conn.execute("SELECT COUNT(*) FROM transactions WHERE user_id = ?", (t.b.user_id,)).fetchone()[0] == 0


def test_own_unknown_ids_are_not_flagged(world):
    t, _ = world
    expect("not_found", transactions.update_transaction(t.db, t.b, "txn_" + "0" * 22, amount="1"))
    assert _attempts(t) == []  # ID que não existe para ninguém não é tentativa
