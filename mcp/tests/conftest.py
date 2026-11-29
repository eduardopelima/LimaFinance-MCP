"""Fixtures compartilhadas. `two_users`: dois usuários no mesmo banco, para testar isolamento."""

import asyncio
from dataclasses import dataclass

import pytest
from fakes import FakeD1

from limafinance.auth import upsert_user
from limafinance.db import DB
from limafinance.domain.context import Actor


@dataclass
class TwoUsers:
    db: DB
    d1: FakeD1
    a: Actor
    b: Actor


def _actor(db: DB, email: str) -> Actor:
    u = asyncio.run(upsert_user(db, email))
    return Actor(user_id=u["id"], email=u["email"], timezone="America/Sao_Paulo", actor="test",
                 scopes=("mcp:read", "mcp:write"))


@pytest.fixture
def two_users() -> TwoUsers:
    d1 = FakeD1()
    db = DB(d1)
    return TwoUsers(db=db, d1=d1, a=_actor(db, "ana@example.com"), b=_actor(db, "beto@example.com"))
