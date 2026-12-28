"""Conciliação banco × livro-razão: a parte pura (lib/bank) e o domínio contra o SQLite com as migrations reais."""

import asyncio

import pytest

from limafinance.domain import categories, reconcile, transactions
from limafinance.domain.reconcile import BankItem
from limafinance.domain.transactions import NewTransaction
from limafinance.lib.bank import BankTxn, Ledger, reconcile as match, suggest_category
from limafinance.lib.errors import DomainError

P = ("2026-12-01", "2026-12-31")


def run(coro):
    return asyncio.run(coro)


def b(id, date, cents, kind="expense", desc="Mercado", account="conta", account_type="bank"):
    return BankTxn(id=id, date=date, amount_cents=cents, kind=kind, description=desc, account=account, account_type=account_type)


def l(id, date, cents, kind="expense", desc="Mercado", key=None, rec=None):
    return Ledger(id=id, date=date, amount_cents=cents, kind=kind, description=desc, category="Alimentação",
                  idempotency_key=key, recurrence_id=rec)


# ---------------- parte pura ----------------

def test_exact_match_within_tolerance():
    r = match([b("1", "2026-12-10", 4590)], [l("t1", "2026-12-08", 4590)], 3, P)
    assert [(x.id, y.id) for x, y in r.matched] == [("1", "t1")]
    assert not r.bank_only and not r.ledger_only


def test_outside_tolerance_becomes_candidate():
    r = match([b("1", "2026-12-20", 4590)], [l("t1", "2026-12-08", 4590)], 3, P)
    assert [t.id for t in r.bank_only] == ["1"]
    assert r.candidates["1"][0][0].id == "t1" and "mesmo valor" in r.candidates["1"][0][1]
    assert [x.id for x in r.ledger_only] == ["t1"]


def test_each_side_matches_once_closest_date_and_description_win():
    bank = [b("1", "2026-12-10", 1000, desc="Uber"), b("2", "2026-12-10", 1000, desc="Padaria")]
    ledger = [l("t1", "2026-12-10", 1000, desc="Padaria Real"), l("t2", "2026-12-11", 1000, desc="Uber viagem")]
    r = match(bank, ledger, 3, P)
    assert sorted((x.id, y.id) for x, y in r.matched) == [("1", "t2"), ("2", "t1")]


def test_kind_must_match():
    r = match([b("1", "2026-12-10", 1000, kind="income")], [l("t1", "2026-12-10", 1000)], 3, P)
    assert not r.matched and [t.id for t in r.bank_only] == ["1"]


def test_already_imported_by_key_even_if_edited():
    r = match([b("abc", "2026-12-10", 1000)], [l("t1", "2026-12-15", 1250, key="bank:abc")], 3, P)
    assert [(x.id, y.id) for x, y in r.imported] == [("abc", "t1")]
    assert not r.bank_only and not r.ledger_only


def test_bill_payment_pair_is_internal():
    card = b("c1", "2026-12-10", 234000, kind="income", desc="Pagamento recebido", account="cartão", account_type="credit")
    leg = b("k1", "2026-12-09", 234000, desc="PAG FATURA NUBANK", account="conta")
    r = match([card, leg], [], 3, P)
    assert [(a.id, x.id if x else None) for a, x, _ in r.internal] == [("c1", "k1")]
    assert not r.bank_only and not r.to_review


def test_lone_bill_payment_goes_to_review_not_ignored():
    leg = b("k1", "2026-12-09", 234000, desc="Pagamento de fatura cartao", account="conta")
    r = match([leg], [], 3, P)
    assert [t.id for t, _ in r.to_review] == ["k1"] and not r.internal


def test_transfer_between_own_accounts():
    out = b("o", "2026-12-05", 50000, desc="TED enviada", account="Itaú")
    inn = b("i", "2026-12-06", 50000, kind="income", desc="TED recebida", account="Nubank")
    r = match([out, inn], [l("t1", "2026-12-05", 50000)], 3, P)
    assert [(a.id, x.id) for a, x, _ in r.internal] == [("o", "i")]
    assert [x.id for x in r.ledger_only] == ["t1"]  # o lançamento de 500 não foi "consumido" pela transferência


def test_same_account_is_not_a_transfer():
    out = b("o", "2026-12-05", 50000, account="Itaú")
    inn = b("i", "2026-12-05", 50000, kind="income", account="Itaú")
    assert not match([out, inn], [], 3, P).internal


def test_ledger_only_limited_to_period():
    r = match([b("1", "2026-12-10", 1)], [l("t1", "2026-11-20", 999), l("t2", "2026-12-12", 999)], 3, ("2026-12-10", "2026-12-12"))
    assert [x.id for x in r.ledger_only] == ["t2"]


def test_suggest_category_by_history():
    hist = [("Posto Shell Av Paulista", "expense", "Transporte > Combustível"), ("Shell Box", "expense", "Lazer"),
            ("Mercado Extra", "expense", "Alimentação")]
    assert suggest_category("POSTO SHELL 123", "expense", hist) == "Transporte > Combustível"
    assert suggest_category("Netflix", "expense", hist) is None
    assert suggest_category("Mercado Extra", "income", hist) is None


# ---------------- domínio (SQLite real) ----------------

@pytest.fixture
def setup(two_users):
    t = two_users
    run(categories.create_category(t.db, t.a, "Alimentação", None, "expense"))
    run(transactions.add_transactions(t.db, t.a, [
        NewTransaction(kind="expense", amount="45,90", category="Alimentação", description="Mercado Extra", date="2026-12-10"),
    ]))
    return t


def item(**kw):
    base = {"id": "x1", "date": "2026-12-10", "amount": "45,90", "kind": "expense", "description": "EXTRA HIPER"}
    return BankItem(**{**base, **kw})


def test_domain_match_and_import_cycle(setup):
    t = setup
    res = run(reconcile.reconcile_bank(t.db, t.a, [item(), item(id="x2", amount="12,00", description="Mercado Extra")]))
    assert res["conferidos"]["quantidade"] == 1
    falta = res["so_no_banco"]["itens"]
    assert [i["bank_id"] for i in falta] == ["x2"]
    assert falta[0]["idempotency_key"] == "bank:x2" and falta[0]["categoria_sugerida"] == "Alimentação"
    # importa com a chave devolvida → na próxima conciliação aparece como já importado
    run(transactions.add_transactions(t.db, t.a, [NewTransaction(
        kind="expense", amount="12,00", category="Alimentação", description="Mercado Extra", date="2026-12-10",
        idempotency_key=falta[0]["idempotency_key"])]))
    again = run(reconcile.reconcile_bank(t.db, t.a, [item(), item(id="x2", amount="12,00")]))
    assert again["ja_importados"]["quantidade"] == 1 and again["so_no_banco"]["quantidade"] == 0
    assert again["conferidos"]["total"] == "R$ 45,90"


def test_domain_duplicate_id_rejected_without_echoing_data(setup):
    with pytest.raises(DomainError) as e:
        run(reconcile.reconcile_bank(setup.db, setup.a, [item(), item(description="SEGREDO")]))
    assert e.value.code == "duplicate_item" and "Item 2" in e.value.message and "SEGREDO" not in e.value.message


def test_domain_range_too_wide(setup):
    with pytest.raises(DomainError) as e:
        run(reconcile.reconcile_bank(setup.db, setup.a, [item(date="2025-01-01"), item(id="x2", date="2026-12-10")]))
    assert e.value.code == "range_too_wide"


def test_domain_isolation_other_user_sees_nothing(setup):
    t = setup
    res = run(reconcile.reconcile_bank(t.db, t.b, [item()]))
    assert res["conferidos"]["quantidade"] == 0 and res["so_no_limafinance"]["quantidade"] == 0
    assert res["so_no_banco"]["itens"][0]["categoria_sugerida"] is None  # histórico de A não vaza para B


def test_domain_writes_and_logs_nothing(setup, capsys):
    t = setup
    before = t.d1.conn.execute("SELECT (SELECT COUNT(*) FROM transactions), (SELECT COUNT(*) FROM audit_log)").fetchone()
    run(reconcile.reconcile_bank(t.db, t.a, [item(description="LOJA SIGILOSA 999")]))
    after = t.d1.conn.execute("SELECT (SELECT COUNT(*) FROM transactions), (SELECT COUNT(*) FROM audit_log)").fetchone()
    assert tuple(before) == tuple(after)
    out = capsys.readouterr()
    assert "SIGILOSA" not in out.out + out.err
