# Data model (Amazon DynamoDB)

One table (`<stack>-data`, on-demand billing, point-in-time recovery enabled, deletion protection) with two sparse global secondary indexes. The code is in [`apps/api/src/db/model.ts`](../apps/api/src/db/model.ts) (key layout) and [`dynamo.ts`](../apps/api/src/db/dynamo.ts) (client and helpers).

| Entity | PK | SK | GSI1 (PK / SK) | GSI2 (PK / SK) |
|---|---|---|---|---|
| Family | `FAM#<familyId>` | `META` | | |
| Audit entry | `FAM#<familyId>` | `AUDIT#<id>` | | |
| User (parents & kids; kids carry parental controls) | `USER#<userId>` | `META` | `FAM#<familyId>` / `USER#<createdAt>#<id>` | `LBOPT` / `<id>` *(only when opted in to the global leaderboard)* |
| Parental consent | `USER#<parentId>` | `CONSENT#<id>` | | |
| Watchlist | `USER#<userId>` | `WATCH#<symbol>` | | |
| Achievement | `USER#<userId>` | `ACH#<code>` | | |
| Lesson progress | `USER#<userId>` | `LESSON#<slug>` | | |
| Daily challenge | `USER#<userId>` | `CHAL#<yyyy-mm-dd>` | | |
| Account (cash, reservations, version) | `ACCT#<userId>` | `META` | | `ACCOUNTS` / `<userId>` |
| Position | `ACCT#<userId>` | `POS#<symbol>` | | |
| Order | `ACCT#<userId>` | `ORD#<orderId>` | `OPENORD` / `<orderId>` *(only while open)* | |
| Idempotency key | `ACCT#<userId>` | `COID#<clientOrderId>` | | |
| Ledger entry | `ACCT#<userId>` | `LED#<id>` | | |
| Daily snapshot | `ACCT#<userId>` | `SNAP#<epoch>#<date>` | | |
| Unique email / auth subject / family username / family code | `UNIQ#EMAIL#…`, `UNIQ#SUBJ#…`, `UNIQ#FAMUSER#…`, `UNIQ#FCODE#…` | `META` | | |

Ids are **time-sortable** (21 base-36 characters: milliseconds followed by random characters). Sorting order, ledger and audit keys therefore sorts them chronologically, and "today's orders" is a simple key-range query.

## Access patterns

| Need | How |
|---|---|
| Sign in (kid) | `UNIQ#FCODE` → family, `UNIQ#FAMUSER` → user |
| Sign in (parent) / session | `UNIQ#EMAIL` / `UNIQ#SUBJ` → user |
| Family's kids | GSI1 `FAM#<id>` |
| Portfolio | `ACCT#<id>` with `META` + `POS#` |
| Order history / ledger | `ACCT#<id>`, `ORD#` / `LED#`, newest first |
| Limit-order matcher | GSI1 `OPENORD` (sparse: only open orders) |
| End-of-day snapshots | GSI2 `ACCOUNTS` |
| Global leaderboard | GSI2 `LBOPT` (sparse: parent opt-in only) |
| Family audit log | `FAM#<id>`, `AUDIT#`, newest first |

## Integrity guarantees (replacing SQL constraints and row locks)

- **Optimistic concurrency per account.** Every change to a kid's money or holdings is one `TransactWriteItems` call whose first item rewrites the account with `version + 1`, conditional on the version that was read. Concurrent requests for the same account conflict; the loser re-reads and retries (up to 25 times with jitter). Covered by tests: 12 parallel orders against $100k never overspend, and parallel sells never sell the same shares twice.
- **Validated before writing.** Balances are checked in code (cash ≥ 0, reserved cash ≤ cash, reserved shares ≤ shares). Because of the version condition, the check and the write are atomic.
- **Idempotency.** The `COID#<clientOrderId>` item is created with `attribute_not_exists` in the same transaction as the order, so a retried request returns the original order.
- **Order state changes** (fill, cancel, expire) are conditional on `status = 'open'`, so an order can't be filled twice or filled after being cancelled.
- **Uniqueness** (emails, usernames per family, family codes, auth subjects) uses `UNIQ#` items created with `attribute_not_exists`.
- **Ledger** entries are only ever created (`attribute_not_exists`), never updated. The app has no update path for them. Point-in-time recovery provides 35 days of restorable history. Invariant covered by tests: Σ ledger amounts = cash.
- **Money** is stored as exact decimal strings and handled with `decimal.js` (never floating point).

## Deleting a child (parental right to delete)

All `USER#<id>` and `ACCT#<id>` items plus the child's `UNIQ#` items are removed with batch deletes, and the action is recorded in the family's audit log.

## Local development & tests

[DynamoDB Local](https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/DynamoDBLocal.html): `docker run -p 8000:8000 amazon/dynamodb-local`, then set `DYNAMODB_ENDPOINT=http://localhost:8000 DYNAMODB_CREATE_TABLE=true`. Each test creates its own table.
