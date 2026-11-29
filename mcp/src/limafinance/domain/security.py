"""Registro de tentativas de acessar dados de outro usuário.

A resposta ao cliente não muda (`not_found` / `category_not_found`): dizer "é de outra pessoa" confirmaria que o ID existe.
Aqui só fica o rastro: log estruturado + linha no audit_log de QUEM tentou.
"""

import json

from ..db import DB
from .context import Actor

_TABLE_BY_PREFIX = {"txn_": "transactions", "rec_": "recurrences", "cat_": "categories"}


async def flag_if_foreign(db: DB, actor: Actor, entity_id: str) -> None:
    """Chamar quando um ID informado pelo cliente não foi encontrado entre os do usuário. Nunca levanta exceção."""
    table = next((t for p, t in _TABLE_BY_PREFIX.items() if entity_id.startswith(p)), None)
    if not table:
        return
    try:
        row = await db.first(
            f"/* tenant:global busca o dono de um ID que o usuário não possui */ SELECT user_id AS owner FROM {table} WHERE id = ?",
            entity_id,
        )
        if not row or row["owner"] == actor.user_id:
            return
        print(json.dumps({"event": "cross_tenant_attempt", "user": actor.user_id, "actor": actor.actor,
                          "entity": entity_id, "owner": row["owner"]}))
        await db.run(
            "INSERT INTO audit_log (user_id, actor, action, entity_id, payload) VALUES (?, ?, ?, ?, ?)",
            actor.user_id, actor.actor, "security.cross_tenant_attempt", entity_id, json.dumps({"table": table}),
        )
    except Exception as e:  # o registro é acessório: não pode derrubar a resposta "não encontrado"
        print(f"cross_tenant_flag_failed: {type(e).__name__}: {str(e)[:200]}")
