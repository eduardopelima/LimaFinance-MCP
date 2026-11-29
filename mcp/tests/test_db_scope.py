"""Guarda de escopo do db.py: SQL em tabela de usuário sem filtro por user_id nunca chega ao banco."""

import pytest

from limafinance.db import TENANT_TABLES, TenantScopeError, check_scope


@pytest.mark.parametrize("sql", [
    "SELECT * FROM transactions WHERE competence_month = ?",
    "SELECT id FROM transactions WHERE recurrence_id = ?",
    "UPDATE transactions SET deleted_at = ? WHERE id = ?",
    "DELETE FROM budgets WHERE month = ?",
    "SELECT name FROM categories",
    "SELECT user_id FROM recurrences WHERE id = ?",          # user_id só no SELECT não é filtro
    "  /* comentário */ select * from audit_log",
    "UPDATE api_tokens SET revoked_at = ? WHERE id = ?",
    "INSERT INTO transactions (id, kind) VALUES (?, ?)",      # INSERT sem a coluna user_id
])
def test_rejects_unscoped_sql(sql):
    with pytest.raises(TenantScopeError):
        check_scope(sql)


@pytest.mark.parametrize("sql", [
    "SELECT * FROM transactions WHERE user_id = ? AND id = ?",
    "SELECT t.id FROM transactions t JOIN categories c ON c.id = t.category_id AND c.user_id = t.user_id WHERE t.user_id = ?",
    "UPDATE recurrences SET end_month = ? WHERE user_id = ? AND id = ?",
    "DELETE FROM budgets WHERE user_id IN (?)",
    "INSERT INTO audit_log (user_id, actor, action, entity_id) VALUES (?, ?, ?, ?)",
    "SELECT id FROM users WHERE email = ?",                   # users não é tabela de dados de usuário
    "SELECT 1",
    "/* tenant:global fan-out do cron */ SELECT DISTINCT user_id FROM recurrences",
])
def test_accepts_scoped_or_marked_sql(sql):
    check_scope(sql)


def test_every_tenant_table_is_guarded():
    for table in TENANT_TABLES:
        with pytest.raises(TenantScopeError):
            check_scope(f"SELECT * FROM {table}")


def test_guard_runs_before_the_database(two_users):
    # Passa pelo DB de verdade: a query é recusada antes de chegar ao SQLite.
    with pytest.raises(TenantScopeError):
        two_users.db.stmt("SELECT * FROM transactions")
