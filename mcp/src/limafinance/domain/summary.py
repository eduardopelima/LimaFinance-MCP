from ..db import DB
from ..lib.dates import add_months, days_in_month, month_of, parse_month, today_in
from ..lib.errors import DomainError
from ..lib.money import format_brl
from .context import Actor

MAX_TREND_MONTHS = 36


def _line(category_id: str, name: str, spent: int, budget: int | None) -> dict:
    return {
        "category_id": category_id,
        "name": name,
        "spent_cents": spent,
        "budget_cents": budget,
        "remaining_cents": None if budget is None else budget - spent,
        "pct_used": round(spent / budget * 100, 1) if budget else None,
        "gasto": format_brl(spent),
        "meta": None if budget is None else format_brl(budget),
        "restante": None if budget is None else format_brl(budget - spent),
    }


async def month_summary(db: DB, actor: Actor, month: str | None = None) -> dict:
    """Resumo do mês de competência: entradas, saídas por categoria vs. meta, saldo e teto global."""
    today = today_in(actor.timezone)
    m = parse_month(month, today) if month else month_of(today)

    aggs, budgets, pending = await db.batch_all([
        db.stmt(
            """SELECT t.kind, t.category_id, c.name, c.parent_id, p.name AS parent_name, SUM(t.amount_cents) AS total
               FROM transactions t JOIN categories c ON c.id = t.category_id AND c.user_id = t.user_id
               LEFT JOIN categories p ON p.id = c.parent_id AND p.user_id = c.user_id
               WHERE t.user_id = ? AND t.competence_month = ? AND t.deleted_at IS NULL
               GROUP BY t.kind, t.category_id""",
            actor.user_id, m,
        ),
        db.stmt(
            """SELECT b.category_id, b.amount_cents, c.name, c.parent_id FROM budgets b
               LEFT JOIN categories c ON c.id = b.category_id AND c.user_id = b.user_id WHERE b.user_id = ? AND b.month = ?""",
            actor.user_id, m,
        ),
        db.stmt(
            """SELECT kind, COUNT(*) AS n, SUM(amount_cents) AS total FROM transactions
               WHERE user_id = ? AND competence_month = ? AND deleted_at IS NULL AND occurred_on > ? GROUP BY kind""",
            actor.user_id, m, today,
        ),
    ])
    budget_of = {(b["category_id"] or "*"): int(b["amount_cents"]) for b in budgets}
    income = sum(int(a["total"]) for a in aggs if a["kind"] == "income")
    expense = sum(int(a["total"]) for a in aggs if a["kind"] == "expense")

    # Saídas agrupadas por categoria raiz, com quebra por subcategoria.
    roots: dict[str, dict] = {}
    for a in (x for x in aggs if x["kind"] == "expense"):
        root_id = a["parent_id"] or a["category_id"]
        r = roots.setdefault(root_id, {"name": a["parent_name"] or a["name"], "spent": 0, "subs": {}})
        r["spent"] += int(a["total"])
        if a["parent_id"]:
            r["subs"][a["category_id"]] = {"name": a["name"], "spent": int(a["total"])}
    for b in budgets:  # categorias com meta e sem gasto também aparecem
        if not b["category_id"]:
            continue
        root_id = b["parent_id"] or b["category_id"]
        r = roots.setdefault(root_id, {"name": b["name"] if not b["parent_id"] else "(categoria)", "spent": 0, "subs": {}})
        if b["parent_id"]:
            r["subs"].setdefault(b["category_id"], {"name": b["name"], "spent": 0})

    categories = sorted(
        (
            {
                **_line(rid, r["name"], r["spent"], budget_of.get(rid)),
                "subcategories": [_line(sid, s["name"], s["spent"], budget_of.get(sid)) for sid, s in r["subs"].items()],
            }
            for rid, r in roots.items()
        ),
        key=lambda c: -c["spent_cents"],
    )

    global_budget = budget_of.get("*")
    y, mo = map(int, m.split("-"))
    days_left = days_in_month(y, mo) - int(today[8:10]) + 1 if m == month_of(today) else None
    gb = None
    if global_budget is not None:
        left = global_budget - expense
        gb = {
            **_line("*", "Teto global", expense, global_budget),
            "per_day_left": format_brl(left // days_left) if days_left and left > 0 else None,
        }
    fut = {r["kind"]: (int(r["n"]), int(r["total"])) for r in pending}
    fut_inc, fut_exp = fut.get("income", (0, 0)), fut.get("expense", (0, 0))
    return {
        "month": m,
        "today": today,
        "income_cents": income,
        "expense_cents": expense,
        "net_cents": income - expense,
        "entradas": format_brl(income),
        "saidas": format_brl(expense),
        "saldo_do_mes": format_brl(income - expense),
        "global_budget": gb,
        "days_left_in_month": days_left,
        # entradas/saidas INCLUEM os previstos (data real > hoje, ex.: recorrências futuras); aqui vai a separação.
        "previsto": {
            "count": fut_inc[0] + fut_exp[0],
            "income_cents": fut_inc[1], "expense_cents": fut_exp[1],
            "entradas": format_brl(fut_inc[1]), "saidas": format_brl(fut_exp[1]),
        },
        "realizado": {
            "income_cents": income - fut_inc[1], "expense_cents": expense - fut_exp[1],
            "entradas": format_brl(income - fut_inc[1]), "saidas": format_brl(expense - fut_exp[1]),
        },
        "categories": categories,
    }


async def monthly_totals(db: DB, actor: Actor, months: int = 12, until: str | None = None) -> dict:
    """Entradas e saídas por mês de competência, dos `months` meses que terminam em `until` (padrão: mês corrente).
    Meses sem lançamento aparecem zerados, para o gráfico não ter buracos. Inclui os previstos (data futura)."""
    if not 1 <= months <= MAX_TREND_MONTHS:
        raise DomainError("invalid_range", f"months precisa estar entre 1 e {MAX_TREND_MONTHS}.")
    today = today_in(actor.timezone)
    end = parse_month(until, today) if until else month_of(today)
    start = add_months(end, -(months - 1))
    rows = await db.all(
        """SELECT competence_month AS month, kind, SUM(amount_cents) AS total FROM transactions
           WHERE user_id = ? AND deleted_at IS NULL AND competence_month BETWEEN ? AND ?
           GROUP BY competence_month, kind""",
        actor.user_id, start, end,
    )
    by = {(r["month"], r["kind"]): int(r["total"]) for r in rows}
    out = []
    m = start
    while m <= end:
        inc, exp = by.get((m, "income"), 0), by.get((m, "expense"), 0)
        out.append({
            "month": m, "income_cents": inc, "expense_cents": exp, "net_cents": inc - exp,
            "entradas": format_brl(inc), "saidas": format_brl(exp), "saldo": format_brl(inc - exp),
        })
        m = add_months(m, 1)
    return {"from": start, "to": end, "months": out}
