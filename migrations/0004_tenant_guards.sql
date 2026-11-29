-- Isolamento entre usuários garantido pelo próprio banco (o D1/SQLite não tem row-level security).
-- As FKs apontam só para `id`; estes triggers recusam:
--   1. referência a linha de OUTRO usuário (categoria, categoria-mãe, regra de recorrência): cross_tenant_reference;
--   2. troca de dono (UPDATE de user_id): owner_immutable.
-- Só CREATE TRIGGER: aditivo e compatível com o código já publicado (expand/contract).
-- Triggers não revalidam linhas antigas: antes de aplicar, confira em produção que não há referência cruzada.

-- transactions: categoria e regra do mesmo usuário
CREATE TRIGGER trg_transactions_tenant_insert BEFORE INSERT ON transactions
WHEN (SELECT user_id FROM categories WHERE id = NEW.category_id) IS NOT NEW.user_id
  OR (NEW.recurrence_id IS NOT NULL
      AND (SELECT user_id FROM recurrences WHERE id = NEW.recurrence_id) IS NOT NEW.user_id)
BEGIN SELECT RAISE(ABORT, 'cross_tenant_reference'); END;

CREATE TRIGGER trg_transactions_tenant_update BEFORE UPDATE OF category_id, recurrence_id ON transactions
WHEN (SELECT user_id FROM categories WHERE id = NEW.category_id) IS NOT NEW.user_id
  OR (NEW.recurrence_id IS NOT NULL
      AND (SELECT user_id FROM recurrences WHERE id = NEW.recurrence_id) IS NOT NEW.user_id)
BEGIN SELECT RAISE(ABORT, 'cross_tenant_reference'); END;

-- recurrences: categoria do mesmo usuário
CREATE TRIGGER trg_recurrences_tenant_insert BEFORE INSERT ON recurrences
WHEN (SELECT user_id FROM categories WHERE id = NEW.category_id) IS NOT NEW.user_id
BEGIN SELECT RAISE(ABORT, 'cross_tenant_reference'); END;

CREATE TRIGGER trg_recurrences_tenant_update BEFORE UPDATE OF category_id ON recurrences
WHEN (SELECT user_id FROM categories WHERE id = NEW.category_id) IS NOT NEW.user_id
BEGIN SELECT RAISE(ABORT, 'cross_tenant_reference'); END;

-- budgets: categoria (quando houver; NULL = teto global) do mesmo usuário
CREATE TRIGGER trg_budgets_tenant_insert BEFORE INSERT ON budgets
WHEN NEW.category_id IS NOT NULL
 AND (SELECT user_id FROM categories WHERE id = NEW.category_id) IS NOT NEW.user_id
BEGIN SELECT RAISE(ABORT, 'cross_tenant_reference'); END;

CREATE TRIGGER trg_budgets_tenant_update BEFORE UPDATE OF category_id ON budgets
WHEN NEW.category_id IS NOT NULL
 AND (SELECT user_id FROM categories WHERE id = NEW.category_id) IS NOT NEW.user_id
BEGIN SELECT RAISE(ABORT, 'cross_tenant_reference'); END;

-- categories: categoria-mãe do mesmo usuário
CREATE TRIGGER trg_categories_tenant_insert BEFORE INSERT ON categories
WHEN NEW.parent_id IS NOT NULL
 AND (SELECT user_id FROM categories WHERE id = NEW.parent_id) IS NOT NEW.user_id
BEGIN SELECT RAISE(ABORT, 'cross_tenant_reference'); END;

CREATE TRIGGER trg_categories_tenant_update BEFORE UPDATE OF parent_id ON categories
WHEN NEW.parent_id IS NOT NULL
 AND (SELECT user_id FROM categories WHERE id = NEW.parent_id) IS NOT NEW.user_id
BEGIN SELECT RAISE(ABORT, 'cross_tenant_reference'); END;

-- dono nunca muda
CREATE TRIGGER trg_categories_owner BEFORE UPDATE OF user_id ON categories
WHEN NEW.user_id IS NOT OLD.user_id BEGIN SELECT RAISE(ABORT, 'owner_immutable'); END;

CREATE TRIGGER trg_recurrences_owner BEFORE UPDATE OF user_id ON recurrences
WHEN NEW.user_id IS NOT OLD.user_id BEGIN SELECT RAISE(ABORT, 'owner_immutable'); END;

CREATE TRIGGER trg_transactions_owner BEFORE UPDATE OF user_id ON transactions
WHEN NEW.user_id IS NOT OLD.user_id BEGIN SELECT RAISE(ABORT, 'owner_immutable'); END;

CREATE TRIGGER trg_budgets_owner BEFORE UPDATE OF user_id ON budgets
WHEN NEW.user_id IS NOT OLD.user_id BEGIN SELECT RAISE(ABORT, 'owner_immutable'); END;

CREATE TRIGGER trg_api_tokens_owner BEFORE UPDATE OF user_id ON api_tokens
WHEN NEW.user_id IS NOT OLD.user_id BEGIN SELECT RAISE(ABORT, 'owner_immutable'); END;

CREATE TRIGGER trg_audit_log_owner BEFORE UPDATE OF user_id ON audit_log
WHEN NEW.user_id IS NOT OLD.user_id BEGIN SELECT RAISE(ABORT, 'owner_immutable'); END;
