# Database schema (PostgreSQL 16)

Source of truth: [`apps/api/src/db/migrations/001_init.sql`](../apps/api/src/db/migrations/001_init.sql). Migrations run automatically at API start, guarded by an advisory lock.

```mermaid
erDiagram
  families ||--o{ users : has
  users ||--o| child_settings : "child controls"
  users ||--o| accounts : "child account"
  users ||--o{ parental_consents : gives
  accounts ||--o{ positions : holds
  accounts ||--o{ orders : places
  accounts ||--o{ ledger_entries : records
  accounts ||--o{ portfolio_snapshots : "daily value"
  orders ||--o{ ledger_entries : fills
  users ||--o{ watchlist : watches
  users ||--o{ achievements : earns
  users ||--o{ lesson_progress : learns
  users ||--o{ challenge_completions : completes
  users ||--o{ audit_log : "actor/target"
```

| Table | Purpose / key columns |
|---|---|
| `families` | `family_code` (e.g. `OTTER482`) that kids type to sign in |
| `users` | `role` parent/child, `username` (unique per family), `email` (**parents only**, enforced by a CHECK), `display_name` (nickname), `avatar`, `auth_subject` (Cognito username), `password_hash` (local driver only) |
| `parental_consents` | Consent version, statement text, hashed IP, timestamp; one row at family sign-up and one per child created |
| `child_settings` | Parent controls: `starting_balance`, `max_order_value`, `daily_trade_limit`, `leaderboard_opt_in` (default **off**), `trading_enabled` |
| `accounts` | `cash`, `reserved_cash` (held for open limit buys), `starting_balance`, `epoch` (bumped on reset). CHECKs: `cash ≥ 0`, `reserved_cash ≤ cash` |
| `positions` | `quantity NUMERIC(20,6)` (fractional), `reserved_qty` (held for open limit sells), `cost_basis` (average-cost method). CHECKs: `quantity > 0`, `reserved_qty ≤ quantity` |
| `orders` | `client_order_id` UNIQUE per account (idempotency), side/type/TIF, `quantity` or `notional`, `limit_price`, `status`, `reject_reason`, `reserved_amount`, fill fields, `quote_snapshot` JSONB (the exact quote used) |
| `ledger_entries` | **Append-only** (trigger blocks UPDATE/DELETE, except a parent-requested data deletion): `kind` deposit/buy/sell/reset, `amount` (signed cash delta), `cash_after`, `realized_pl` |
| `portfolio_snapshots` | End-of-day total value per account/epoch (performance chart, weekly competition) |
| `watchlist`, `achievements`, `lesson_progress`, `challenge_completions` | Kid activity |
| `audit_log` | Logins, child creation/settings/reset/password/delete, with actor/target and hashed IP |

Money is stored as `NUMERIC` (never floating point) and handled with `decimal.js`. Cash is settled to the cent; share quantities keep 6 decimals.

**Integrity guarantees:** the CHECK constraints above, account-row locking per trade, unique client order IDs, an immutable ledger, and an invariant covered by tests: Σ ledger amounts = cash.
