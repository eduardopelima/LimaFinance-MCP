"""Triggers da migration 0004: o próprio banco recusa referência a dado de outro usuário e troca de dono.

SQL direto na conexão SQLite (sem passar pelo db.py nem pelo domínio): prova a barreira do banco sozinha.
"""

import asyncio
import sqlite3

import pytest

from limafinance.domain import categories, recurrences


@pytest.fixture
def world(two_users):
    t = two_users
    cat_a = asyncio.run(categories.create_category(t.db, t.a, "Moradia", None, "expense"))["id"]
    cat_b = asyncio.run(categories.create_category(t.db, t.b, "Lazer", None, "expense"))["id"]
    rec_b = asyncio.run(recurrences.create_recurrence(
        t.db, t.b, kind="expense", amount="50", category=cat_b, description="Streaming", day_of_month=5, end_month=None,
    ))["id"]
    return t, cat_a, cat_b, rec_b


def _txn(conn, user_id, category_id, recurrence_id=None, txn_id="txn_x"):
    conn.execute(
        """INSERT INTO transactions (id, user_id, kind, amount_cents, occurred_on, competence_month, category_id,
             description, recurrence_id, source) VALUES (?, ?, 'expense', 100, '2026-12-01', '2026-12', ?, 'x', ?, 'mcp')""",
        (txn_id, user_id, category_id, recurrence_id),
    )


def test_transaction_with_other_users_category_is_rejected(world):
    t, cat_a, cat_b, _ = world
    with pytest.raises(sqlite3.IntegrityError, match="cross_tenant_reference"):
        _txn(t.d1.conn, t.a.user_id, cat_b)
    _txn(t.d1.conn, t.a.user_id, cat_a)  # a própria categoria passa


def test_transaction_with_other_users_recurrence_is_rejected(world):
    t, cat_a, _, rec_b = world
    with pytest.raises(sqlite3.IntegrityError, match="cross_tenant_reference"):
        _txn(t.d1.conn, t.a.user_id, cat_a, recurrence_id=rec_b)


def test_moving_transaction_to_other_users_category_is_rejected(world):
    t, cat_a, cat_b, _ = world
    _txn(t.d1.conn, t.a.user_id, cat_a)
    with pytest.raises(sqlite3.IntegrityError, match="cross_tenant_reference"):
        t.d1.conn.execute("UPDATE transactions SET category_id = ? WHERE id = 'txn_x'", (cat_b,))


def test_recurrence_budget_and_subcategory_with_other_users_category_are_rejected(world):
    t, _, cat_b, rec_b = world
    conn = t.d1.conn
    with pytest.raises(sqlite3.IntegrityError, match="cross_tenant_reference"):
        conn.execute(
            """INSERT INTO recurrences (id, user_id, kind, amount_cents, category_id, description, day_of_month, start_month)
               VALUES ('rec_x', ?, 'expense', 100, ?, 'x', 1, '2026-12')""", (t.a.user_id, cat_b))
    with pytest.raises(sqlite3.IntegrityError, match="cross_tenant_reference"):
        conn.execute("INSERT INTO budgets (id, user_id, month, category_id, category_key, amount_cents) VALUES ('bud_x', ?, '2026-12', ?, ?, 100)",
                     (t.a.user_id, cat_b, cat_b))
    with pytest.raises(sqlite3.IntegrityError, match="cross_tenant_reference"):
        conn.execute("INSERT INTO categories (id, user_id, parent_id, parent_key, name, name_key, kind) VALUES ('cat_x', ?, ?, ?, 'Sub', 'sub', 'expense')",
                     (t.a.user_id, cat_b, cat_b))
    # teto global (category_id NULL) continua permitido
    conn.execute("INSERT INTO budgets (id, user_id, month, amount_cents) VALUES ('bud_g', ?, '2026-12', 100)", (t.a.user_id,))


@pytest.mark.parametrize("table", ["categories", "recurrences", "transactions", "budgets", "api_tokens", "audit_log"])
def test_owner_is_immutable(world, table):
    t, cat_a, _, _ = world
    conn = t.d1.conn
    _txn(conn, t.a.user_id, cat_a)
    conn.execute("INSERT INTO api_tokens (id, user_id, name, token_hash) VALUES ('tok_x', ?, 'x', 'h')", (t.a.user_id,))
    conn.execute("INSERT INTO budgets (id, user_id, month, amount_cents) VALUES ('bud_x', ?, '2026-12', 100)", (t.a.user_id,))
    conn.execute("INSERT INTO audit_log (user_id, actor, action, entity_id) VALUES (?, 'x', 'x', 'x')", (t.a.user_id,))
    row = conn.execute(f"SELECT rowid, user_id FROM {table} LIMIT 1").fetchone()
    assert row is not None
    other = t.b.user_id if row[1] == t.a.user_id else t.a.user_id
    with pytest.raises(sqlite3.IntegrityError, match="owner_immutable"):
        conn.execute(f"UPDATE {table} SET user_id = ? WHERE rowid = ?", (other, row[0]))


def test_batch_with_one_cross_tenant_item_writes_nothing(world):
    t, cat_a, cat_b, _ = world
    ins = """INSERT INTO transactions (id, user_id, kind, amount_cents, occurred_on, competence_month, category_id,
               description, source) VALUES (?, ?, 'expense', 100, '2026-12-01', '2026-12', ?, 'x', 'mcp')"""
    with pytest.raises(Exception, match="cross_tenant_reference"):
        asyncio.run(t.db.batch([
            t.db.stmt(ins, "txn_ok", t.a.user_id, cat_a),
            t.db.stmt(ins, "txn_bad", t.a.user_id, cat_b),
        ]))
    n = t.d1.conn.execute("SELECT COUNT(*) FROM transactions WHERE user_id = ?", (t.a.user_id,)).fetchone()[0]
    assert n == 0
