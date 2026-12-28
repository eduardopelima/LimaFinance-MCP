"""Conciliação banco × livro-razão: funções puras, sem I/O e sem saber de onde vieram os dados.

Agnóstico de fornecedor: a IA do usuário traz as transações (de um MCP de open finance, extrato colado, CSV...) num
formato normalizado (`BankTxn`) e aqui só se decide o que é CERTO:
- já importado: o lançamento tem `idempotency_key = "bank:<id>"`;
- conferido: mesmo tipo e mesmo valor, data dentro da tolerância (cada lado casa uma vez só);
- interno: par de movimentos entre contas do próprio usuário (transferência, pagamento de fatura).
O resto vai com CANDIDATOS para a IA propor e o usuário decidir (parcela × recorrência, estorno, fatura sem par...).
Nada aqui escreve no livro-razão.
"""

import re
from dataclasses import dataclass, field
from datetime import date

from .text import normalize_key

PAIR_DAYS = 2  # transferência entre contas próprias: as duas pernas em até 2 dias
BILL_PAIR_DAYS = 5  # pagamento de fatura: débito na conta × crédito no cartão
CANDIDATE_DAYS = 40  # candidato de valor igual mais longe (data da compra × data da fatura, parcela do mês)
MAX_CANDIDATES = 3

_BILL_RE = re.compile(r"\b(pagamento|pgto|pag|pagto)\b.*\b(fatura|cartao)\b|\bpagamento recebido\b|\bfatura\b")
_STOP = {"de", "da", "do", "das", "dos", "e", "em", "no", "na", "com", "pix", "compra", "pagamento", "pag", "ltda", "sa"}


def bank_key(bank_id: str) -> str:
    """idempotency_key de um lançamento importado do banco: reconhecido nas próximas conciliações."""
    return f"bank:{bank_id}"


@dataclass(frozen=True)
class BankTxn:
    id: str
    date: str  # YYYY-MM-DD
    amount_cents: int  # > 0
    kind: str  # income | expense (do ponto de vista do usuário)
    description: str
    account: str | None = None
    account_type: str = "bank"  # bank | credit
    installment: int | None = None
    installments: int | None = None


@dataclass
class Ledger:
    id: str
    date: str
    amount_cents: int
    kind: str
    description: str
    category: str | None = None
    idempotency_key: str | None = None
    recurrence_id: str | None = None


@dataclass
class Result:
    imported: list[tuple[BankTxn, Ledger]] = field(default_factory=list)
    matched: list[tuple[BankTxn, Ledger]] = field(default_factory=list)
    internal: list[tuple[BankTxn, BankTxn | None, str]] = field(default_factory=list)
    to_review: list[tuple[BankTxn, str]] = field(default_factory=list)
    bank_only: list[BankTxn] = field(default_factory=list)
    ledger_only: list[Ledger] = field(default_factory=list)
    candidates: dict[str, list[tuple[Ledger, str]]] = field(default_factory=dict)


def days_between(a: str, b: str) -> int:
    return abs((date.fromisoformat(a) - date.fromisoformat(b)).days)


def words(s: str) -> set[str]:
    return {w for w in re.split(r"[^a-z0-9]+", normalize_key(s)) if len(w) >= 3 and w not in _STOP and not w.isdigit()}


def overlap(a: str, b: str) -> int:
    return len(words(a) & words(b))


def looks_like_bill_payment(description: str) -> bool:
    return bool(_BILL_RE.search(normalize_key(description)))


def _internal(bank: list[BankTxn]) -> tuple[list[tuple[BankTxn, BankTxn | None, str]], list[tuple[BankTxn, str]]]:
    """Pares entre contas do próprio usuário. Só vira "interno" o que tem as duas pernas (ou o crédito explícito de
    pagamento no cartão); a perna solta com cara de fatura vai para revisão, nunca é ignorada em silêncio."""
    internal: list[tuple[BankTxn, BankTxn | None, str]] = []
    review: list[tuple[BankTxn, str]] = []
    used: set[str] = set()

    # 1) Pagamento de fatura: crédito no cartão (pagamento recebido) × débito de mesmo valor numa conta.
    card_payments = [t for t in bank if t.account_type == "credit" and t.kind == "income" and looks_like_bill_payment(t.description)]
    for pay in card_payments:
        legs = [t for t in bank if t.id not in used and t.id != pay.id and t.account_type == "bank" and t.kind == "expense"
                and t.amount_cents == pay.amount_cents and days_between(t.date, pay.date) <= BILL_PAIR_DAYS]
        leg = min(legs, key=lambda t: days_between(t.date, pay.date), default=None)
        used.add(pay.id)
        if leg:
            used.add(leg.id)
        internal.append((pay, leg, "pagamento de fatura do cartão"))

    # 2) Transferência entre contas próprias: saída numa conta e entrada de mesmo valor em OUTRA conta.
    outs = sorted((t for t in bank if t.id not in used and t.kind == "expense" and t.account), key=lambda t: t.date)
    for out in outs:
        ins = [t for t in bank if t.id not in used and t.id != out.id and t.kind == "income" and t.account
               and t.account != out.account and t.amount_cents == out.amount_cents and days_between(t.date, out.date) <= PAIR_DAYS]
        leg = min(ins, key=lambda t: days_between(t.date, out.date), default=None)
        if leg and out.id not in used:
            used.update((out.id, leg.id))
            internal.append((out, leg, "transferência entre contas próprias"))

    # 3) Perna solta com cara de pagamento de fatura (o cartão não veio no lote): a IA confirma.
    for t in bank:
        if t.id not in used and t.account_type == "bank" and t.kind == "expense" and looks_like_bill_payment(t.description):
            used.add(t.id)
            review.append((t, "parece pagamento de fatura; se as compras do cartão já estão lançadas, ignore"))
    return internal, review


def reconcile(bank: list[BankTxn], ledger: list[Ledger], tolerance_days: int, period: tuple[str, str]) -> Result:
    res = Result()
    free = {r.id: r for r in ledger}

    # Já importado: chave bank:<id>, independente de valor/data (o usuário pode ter ajustado o lançamento).
    by_key = {r.idempotency_key: r for r in ledger if r.idempotency_key}
    rest: list[BankTxn] = []
    for t in bank:
        r = by_key.get(bank_key(t.id))
        if r and r.id in free:
            res.imported.append((t, free.pop(r.id)))
        else:
            rest.append(t)

    res.internal, res.to_review = _internal(rest)
    taken = {a.id for a, _, _ in res.internal} | {b.id for _, b, _ in res.internal if b} | {t.id for t, _ in res.to_review}
    rest = [t for t in rest if t.id not in taken]

    # Casamento exato, guloso pelo melhor par global: menor distância de data, depois descrição mais parecida.
    pairs = sorted(
        ((days_between(t.date, r.date), -overlap(t.description, r.description), i, r.id)
         for i, t in enumerate(rest) for r in free.values()
         if r.kind == t.kind and r.amount_cents == t.amount_cents and days_between(t.date, r.date) <= tolerance_days),
    )
    done: set[int] = set()
    for _, _, i, rid in pairs:
        if i in done or rid not in free:
            continue
        done.add(i)
        res.matched.append((rest[i], free.pop(rid)))

    lo, hi = period
    for i, t in enumerate(rest):
        if i in done:
            continue
        res.bank_only.append(t)
        cands: list[tuple[int, Ledger, str]] = []
        for r in free.values():
            if r.kind != t.kind:
                continue
            d = days_between(t.date, r.date)
            same_value = r.amount_cents == t.amount_cents
            if same_value and d <= CANDIDATE_DAYS:
                why = f"mesmo valor, {d} dias de diferença" + (" (recorrência)" if r.recurrence_id else "")
                cands.append((0, r, why))
            elif d <= tolerance_days and overlap(t.description, r.description) and abs(r.amount_cents - t.amount_cents) * 10 <= t.amount_cents:
                cands.append((1, r, f"descrição parecida, valor diferente em até 10%, {d} dias de diferença"))
        cands.sort(key=lambda c: (c[0], days_between(t.date, c[1].date)))
        if cands:
            res.candidates[t.id] = [(r, why) for _, r, why in cands[:MAX_CANDIDATES]]

    res.ledger_only = sorted((r for r in free.values() if lo <= r.date <= hi), key=lambda r: (r.date, r.id))
    return res


def suggest_category(description: str, kind: str, history: list[tuple[str, str, str]]) -> str | None:
    """history = [(descrição, kind, categoria)] do mais recente para o mais antigo. Vence a maior sobreposição de
    palavras; empate fica com o mais recente. Sem nenhuma palavra em comum, não sugere."""
    best, best_score = None, 0
    target = words(description)
    if not target:
        return None
    for desc, k, cat in history:
        if k != kind:
            continue
        score = len(target & words(desc))
        if score > best_score:
            best, best_score = cat, score
    return best
