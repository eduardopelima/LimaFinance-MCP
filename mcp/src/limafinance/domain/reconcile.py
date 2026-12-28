"""Conciliação com o banco: compara um lote de transações bancárias (trazido pela IA) com o livro-razão do usuário.

Só leitura: nada é gravado nem logado (o lote é dado bancário do usuário). Importar = `add_transactions` com a
`idempotency_key` devolvida aqui ("bank:<id>").
"""

from typing import Any, Literal

from pydantic import BaseModel

from ..db import DB
from ..lib.bank import BankTxn, Ledger, bank_key, days_between, reconcile, suggest_category
from ..lib.dates import add_days, parse_date, today_in
from ..lib.errors import DomainError
from ..lib.money import format_brl, parse_amount_to_cents
from .context import Actor

HISTORY_LIMIT = 3000
MAX_SPAN_DAYS = 400


class BankItem(BaseModel):
    id: str
    date: str
    amount: str | int | float
    kind: Literal["income", "expense"]
    description: str
    account: str | None = None
    account_type: Literal["bank", "credit"] = "bank"
    installment: int | None = None
    installments: int | None = None


def _bank_view(t: BankTxn) -> dict[str, Any]:
    out = {"bank_id": t.id, "data": t.date, "kind": t.kind, "amount_cents": t.amount_cents, "valor": format_brl(t.amount_cents),
           "descricao": t.description, "conta": t.account, "tipo_conta": t.account_type}
    if t.installment:
        out["parcela"] = f"{t.installment}/{t.installments or '?'}"
    return out


def _ledger_view(r: Ledger) -> dict[str, Any]:
    return {"txn_id": r.id, "data": r.date, "kind": r.kind, "amount_cents": r.amount_cents, "valor": format_brl(r.amount_cents),
            "descricao": r.description, "categoria": r.category, "recorrencia": r.recurrence_id}


def _group(items: list[dict], cents_of) -> dict[str, Any]:
    total = sum(cents_of(i) for i in items)
    return {"quantidade": len(items), "total_cents": total, "total": format_brl(total), "itens": items}


def _validate(actor: Actor, items: list[BankItem]) -> list[BankTxn]:
    if not items:
        raise DomainError("empty_batch", "Nenhuma transação do banco informada.")
    today = today_in(actor.timezone)
    seen: set[str] = set()
    out: list[BankTxn] = []
    for index, i in enumerate(items):
        bid = i.id.strip()
        try:
            if not bid:
                raise DomainError("invalid_item", "id vazio.")
            if bid in seen:
                raise DomainError("duplicate_item", f'id "{bid}" repetido no lote.')
            seen.add(bid)
            out.append(BankTxn(
                id=bid, date=parse_date(i.date, today), amount_cents=parse_amount_to_cents(i.amount), kind=i.kind,
                description=i.description.strip(), account=(i.account or "").strip() or None, account_type=i.account_type,
                installment=i.installment, installments=i.installments,
            ))
        except DomainError as e:
            # Cita a posição, nunca o conteúdo do item (dado bancário).
            raise DomainError(e.code, f"Item {index + 1} do lote: {e.message}", e.details) from e
    return out


async def reconcile_bank(db: DB, actor: Actor, items: list[BankItem], tolerance_days: int = 3) -> dict:
    bank = _validate(actor, items)
    lo, hi = min(t.date for t in bank), max(t.date for t in bank)
    if days_between(lo, hi) > MAX_SPAN_DAYS:
        raise DomainError("range_too_wide", f"O lote cobre de {lo} a {hi}; mande no máximo {MAX_SPAN_DAYS} dias por vez (ex.: um mês).")

    keys = [bank_key(t.id) for t in bank]
    from_d, to_d = add_days(lo, -40), add_days(hi, 40)
    rows = await db.all(
        f"""SELECT t.id, t.occurred_on, t.amount_cents, t.kind, t.description, t.idempotency_key, t.recurrence_id,
                   CASE WHEN p.name IS NULL THEN c.name ELSE p.name || ' > ' || c.name END AS category
            FROM transactions t
            JOIN categories c ON c.id = t.category_id AND c.user_id = t.user_id
            LEFT JOIN categories p ON p.id = c.parent_id AND p.user_id = c.user_id
            WHERE t.user_id = ? AND t.deleted_at IS NULL
              AND (t.occurred_on BETWEEN ? AND ? OR t.idempotency_key IN ({",".join("?" for _ in keys)}))""",
        actor.user_id, from_d, to_d, *keys,
    )
    ledger = [Ledger(id=r["id"], date=r["occurred_on"], amount_cents=int(r["amount_cents"]), kind=r["kind"],
                     description=r["description"], category=r["category"], idempotency_key=r["idempotency_key"],
                     recurrence_id=r["recurrence_id"]) for r in rows]
    res = reconcile(bank, ledger, tolerance_days, (lo, hi))

    history_rows = await db.all(
        """SELECT t.description, t.kind, CASE WHEN p.name IS NULL THEN c.name ELSE p.name || ' > ' || c.name END AS category
           FROM transactions t
           JOIN categories c ON c.id = t.category_id AND c.user_id = t.user_id
           LEFT JOIN categories p ON p.id = c.parent_id AND p.user_id = c.user_id
           WHERE t.user_id = ? AND t.deleted_at IS NULL
           ORDER BY t.occurred_on DESC, t.created_at DESC LIMIT ?""",
        actor.user_id, HISTORY_LIMIT,
    )
    history = [(r["description"], r["kind"], r["category"]) for r in history_rows]

    bank_only = []
    for t in res.bank_only:
        v = _bank_view(t)
        v["categoria_sugerida"] = suggest_category(t.description, t.kind, history)
        v["idempotency_key"] = bank_key(t.id)
        v["candidatos"] = [{**_ledger_view(r), "motivo": why} for r, why in res.candidates.get(t.id, [])]
        bank_only.append(v)

    def pair(t: BankTxn, r: Ledger) -> dict:
        return {"banco": _bank_view(t), "lancamento": _ledger_view(r), "dias_de_diferenca": days_between(t.date, r.date)}

    return {
        "periodo": {"de": lo, "ate": hi},
        "ja_importados": _group([pair(t, r) for t, r in res.imported], lambda x: x["banco"]["amount_cents"]),
        "conferidos": _group([pair(t, r) for t, r in res.matched], lambda x: x["banco"]["amount_cents"]),
        "internos": _group(
            [{"banco": _bank_view(a), "par": _bank_view(b) if b else None, "motivo": why} for a, b, why in res.internal],
            lambda x: x["banco"]["amount_cents"],
        ),
        "a_revisar": _group([{**_bank_view(t), "motivo": why} for t, why in res.to_review], lambda x: x["amount_cents"]),
        "so_no_banco": _group(bank_only, lambda x: x["amount_cents"]),
        "so_no_limafinance": _group([_ledger_view(r) for r in res.ledger_only], lambda x: x["amount_cents"]),
        "proximo_passo": (
            "Mostre os grupos ao usuário. Para 'so_no_banco', proponha lançar com add_transactions usando a "
            "idempotency_key e a categoria_sugerida (confirme antes). Use os 'candidatos' para perguntar se já está "
            "lançado (ex.: parcela × recorrência). 'internos' e 'a_revisar' não viram lançamento sem o usuário pedir."
        ),
    }
