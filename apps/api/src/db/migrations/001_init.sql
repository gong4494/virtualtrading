-- StockSprout schema v1
-- Money: NUMERIC(20,4) cash, NUMERIC(20,6) share quantities, NUMERIC(20,6) prices.
-- The ledger is append-only and is the audit trail for every cash/share movement.

CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE families (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name         TEXT NOT NULL,
  -- Short code kids type at login (no email needed for children).
  family_code  TEXT NOT NULL UNIQUE,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE users (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  family_id        UUID NOT NULL REFERENCES families(id) ON DELETE CASCADE,
  role             TEXT NOT NULL CHECK (role IN ('parent', 'child')),
  -- Parents: their email (lower-cased). Children: a username unique within the family.
  username         TEXT NOT NULL,
  email            TEXT,                       -- parents only; never collected for children
  display_name     TEXT NOT NULL,              -- nickname; kids are told not to use their real full name
  avatar           TEXT NOT NULL DEFAULT '🦊',
  auth_subject     TEXT UNIQUE,                -- Cognito username/sub, or local id
  password_hash    TEXT,                       -- only for AUTH_DRIVER=local
  disabled         BOOLEAN NOT NULL DEFAULT false,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT child_has_no_email CHECK (role = 'parent' OR email IS NULL),
  UNIQUE (family_id, username)
);
CREATE UNIQUE INDEX users_parent_email ON users (email) WHERE role = 'parent';

-- Verifiable parental consent record (COPPA) captured when a parent creates the family
-- and each time a parent creates a child profile.
CREATE TABLE parental_consents (
  id              BIGSERIAL PRIMARY KEY,
  parent_user_id  UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  child_user_id   UUID REFERENCES users(id) ON DELETE CASCADE,
  consent_version TEXT NOT NULL,
  statement       TEXT NOT NULL,
  ip_hash         TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Parent-configured controls for each child.
CREATE TABLE child_settings (
  user_id            UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  starting_balance   NUMERIC(20,4) NOT NULL DEFAULT 100000 CHECK (starting_balance > 0 AND starting_balance <= 10000000),
  max_order_value    NUMERIC(20,4) CHECK (max_order_value IS NULL OR max_order_value > 0),
  daily_trade_limit  INTEGER NOT NULL DEFAULT 25 CHECK (daily_trade_limit BETWEEN 1 AND 500),
  leaderboard_opt_in BOOLEAN NOT NULL DEFAULT false,   -- global leaderboard is opt-in
  trading_enabled    BOOLEAN NOT NULL DEFAULT true,
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE accounts (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id          UUID NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  cash             NUMERIC(20,4) NOT NULL CHECK (cash >= 0),
  reserved_cash    NUMERIC(20,4) NOT NULL DEFAULT 0 CHECK (reserved_cash >= 0),
  starting_balance NUMERIC(20,4) NOT NULL,
  -- Bumped on every reset; ledger/snapshots before it are history.
  epoch            INTEGER NOT NULL DEFAULT 1,
  epoch_started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT reserved_le_cash CHECK (reserved_cash <= cash)
);

CREATE TABLE positions (
  account_id    UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  symbol        TEXT NOT NULL,
  quantity      NUMERIC(20,6) NOT NULL CHECK (quantity > 0),
  reserved_qty  NUMERIC(20,6) NOT NULL DEFAULT 0 CHECK (reserved_qty >= 0),
  cost_basis    NUMERIC(20,4) NOT NULL CHECK (cost_basis >= 0),
  opened_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (account_id, symbol),
  CONSTRAINT reserved_le_qty CHECK (reserved_qty <= quantity)
);

CREATE TABLE orders (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id        UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  epoch             INTEGER NOT NULL,
  client_order_id   TEXT NOT NULL,
  symbol            TEXT NOT NULL,
  side              TEXT NOT NULL CHECK (side IN ('buy', 'sell')),
  type              TEXT NOT NULL CHECK (type IN ('market', 'limit')),
  time_in_force     TEXT NOT NULL DEFAULT 'day' CHECK (time_in_force IN ('day', 'gtc')),
  quantity          NUMERIC(20,6),
  notional          NUMERIC(20,4),
  limit_price       NUMERIC(20,6),
  status            TEXT NOT NULL CHECK (status IN ('open', 'filled', 'cancelled', 'rejected', 'expired')),
  reject_reason     TEXT,
  reserved_amount   NUMERIC(20,6) NOT NULL DEFAULT 0, -- cash (buy) or shares (sell) held for an open limit order
  filled_qty        NUMERIC(20,6) NOT NULL DEFAULT 0,
  filled_avg_price  NUMERIC(20,6),
  filled_at         TIMESTAMPTZ,
  expires_at        TIMESTAMPTZ,
  -- Snapshot of the market quote used for execution (audit).
  quote_snapshot    JSONB,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (account_id, client_order_id),
  CONSTRAINT qty_or_notional CHECK (quantity IS NOT NULL OR notional IS NOT NULL),
  CONSTRAINT limit_has_price CHECK (type = 'market' OR limit_price IS NOT NULL)
);
CREATE INDEX orders_open ON orders (status, symbol) WHERE status = 'open';
CREATE INDEX orders_account_created ON orders (account_id, created_at DESC);

-- Append-only ledger. amount = signed change to cash.
CREATE TABLE ledger_entries (
  id           BIGSERIAL PRIMARY KEY,
  account_id   UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  epoch        INTEGER NOT NULL,
  order_id     UUID REFERENCES orders(id),
  kind         TEXT NOT NULL CHECK (kind IN ('deposit', 'buy', 'sell', 'reset')),
  symbol       TEXT,
  quantity     NUMERIC(20,6),
  price        NUMERIC(20,6),
  amount       NUMERIC(20,4) NOT NULL,
  cash_after   NUMERIC(20,4) NOT NULL,
  realized_pl  NUMERIC(20,4),
  memo         TEXT,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX ledger_account_created ON ledger_entries (account_id, created_at);

CREATE OR REPLACE FUNCTION ledger_immutable() RETURNS trigger AS $$
BEGIN
  -- Rows may only be removed as part of a parent-requested data deletion
  -- (COPPA right to delete), which sets app.allow_ledger_delete in its transaction.
  IF TG_OP = 'DELETE' AND current_setting('app.allow_ledger_delete', true) = 'on' THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'ledger_entries is append-only';
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER ledger_no_update BEFORE UPDATE OR DELETE ON ledger_entries
  FOR EACH ROW EXECUTE FUNCTION ledger_immutable();

-- End-of-day portfolio values for the performance chart and weekly competitions.
CREATE TABLE portfolio_snapshots (
  account_id   UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  epoch        INTEGER NOT NULL,
  trade_date   DATE NOT NULL,
  total_value  NUMERIC(20,4) NOT NULL,
  cash         NUMERIC(20,4) NOT NULL,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (account_id, epoch, trade_date)
);

CREATE TABLE watchlist (
  user_id    UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  symbol     TEXT NOT NULL,
  added_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, symbol)
);

CREATE TABLE achievements (
  user_id    UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  code       TEXT NOT NULL,
  earned_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, code)
);

CREATE TABLE lesson_progress (
  user_id      UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  lesson_slug  TEXT NOT NULL,
  quiz_score   INTEGER,
  completed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, lesson_slug)
);

CREATE TABLE challenge_completions (
  user_id        UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  challenge_date DATE NOT NULL,
  code           TEXT NOT NULL,
  completed_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, challenge_date)
);

CREATE TABLE audit_log (
  id              BIGSERIAL PRIMARY KEY,
  actor_user_id   UUID REFERENCES users(id) ON DELETE SET NULL,
  target_user_id  UUID REFERENCES users(id) ON DELETE SET NULL,
  action          TEXT NOT NULL,
  details         JSONB,
  ip_hash         TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX audit_log_target ON audit_log (target_user_id, created_at DESC);
