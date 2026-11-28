# Architecture

## AWS architecture diagram (serverless / Lambda — the deployed configuration)

```mermaid
flowchart LR
  U[Parent & kid browsers]
  subgraph Edge["Edge (cdn=true)"]
    WAF[AWS WAF] --- CF[CloudFront HTTPS]
  end
  S3[(S3: static Next.js export)]
  APIGW[API Gateway HTTP API<br/>HTTPS, throttling]
  subgraph VPC["VPC (2 AZs)"]
    API[Lambda: api<br/>Fastify app]
    JOBS[Lambda: jobs<br/>every 1 min]
    NAT[NAT instance t4g.nano]
    RDS[(RDS PostgreSQL 16)]
  end
  EB[EventBridge schedule]
  COG[Cognito]
  SM[Secrets Manager]
  MD[(Market data provider<br/>Alpaca / Massive REST)]

  U --> CF
  CF -- "/*" --> S3
  CF -- "/api/* + origin secret" --> APIGW --> API
  EB --> JOBS
  API & JOBS --> RDS
  API & JOBS --> SM
  API --> COG
  API & JOBS -- via NAT --> MD
```

**Interim mode (`-c cdn=false`)**: new AWS accounts may be blocked from creating CloudFront distributions until AWS Support verifies them. In that mode the `api` Lambda also serves the static site, and the public URL is the API Gateway HTTPS endpoint (no WAF). Redeploy with the default `cdn=true` once CloudFront is enabled.

### Live prices on Lambda

Lambda cannot hold the provider's streaming WebSocket, so the serverless deployment delivers live prices by **polling**: browsers request `/api/stocks/quotes` every 3 s for the symbols on screen; the API fetches **batched real-time REST snapshots** from the provider (cached ~2–5 s per container). Prices are the same real-time data (when the plan is entitled), with up to a few seconds of polling latency. The container-based variant (Fargate + `/ws` push from the upstream stream) remains supported by the code (`NEXT_PUBLIC_LIVE_MODE=ws`, `pnpm --filter @stocksprout/api start`) for a later move to true streaming.

### Background work on Lambda

`jobs` runs every minute (reserved concurrency 1, so runs never overlap). During the regular session it loops for ~50 s, checking open limit orders against live quotes every 5 s; it also expires day orders after the close and stores end-of-day portfolio snapshots.

| Decision | Reason |
|---|---|
| Lambda + HTTP API | Requested; pay-per-request, no servers to manage. |
| NAT **instance** instead of NAT gateway | Lambdas in the VPC need outbound internet for the market data provider; t4g.nano ≈ $3/mo vs ≈ $33/mo. |
| PostgreSQL on RDS | ACID transactions and row locks keep virtual balances race-free; small pool (3) per Lambda container. |
| Origin secret header | API Gateway's URL is public; the API rejects requests that didn't come through CloudFront (cdn mode). |
| Cognito | Managed identities; children have no email/phone. |

## Application components

```
apps/web          Next.js 15 + React 19 + Tailwind + TradingView Lightweight Charts (static export)
apps/api          Fastify 5 (TypeScript) REST API + WebSocket gateway
  src/market/     Market data abstraction layer
    types.ts        MarketDataProvider interface (the only vendor-facing contract)
    alpaca.ts       Alpaca adapter (REST snapshots/bars/assets/calendar/logos + WebSocket)
    massive.ts      Massive (Polygon) adapter (REST snapshots/aggs/search/details + WebSocket)
    service.ts      Entitlement verification, caching, batching, stream fan-out, honest feed labels
    calendar.ts     NYSE calendar: sessions, holidays, early closes (overridden by provider calendar)
  src/trading/    Paper-trading engine (pricing, market & limit orders, matcher, resets)
  src/portfolio/  Valuation from ledger + live quotes, day P/L, snapshots
  src/gamification/ Achievements, daily challenges, leaderboards
  src/auth/       Cognito driver (prod) / local bcrypt+JWT driver (dev & tests), cookie sessions
packages/shared   Types and reference data shared by API and web
infra             AWS CDK (TypeScript) stack
e2e               Playwright end-to-end tests
```

### Market data flow

1. On startup the service calls `provider.verify()`, which makes an **authenticated request for the requested feed** (e.g. Alpaca `feed=sip`). The result becomes the `FeedInfo` shown in every page header: *"Real-time · All US exchanges (SIP)"*, *"Real-time · IEX exchange only"*, *"Delayed 15 min"*, or *"Market data unavailable"*. If SIP isn't entitled and `ALLOW_FEED_FALLBACK=true`, the next-best feed is used **and labelled**; with `false`, the app refuses instead. Entitlement is re-verified periodically.
2. Browsers open `/ws` and subscribe to the symbols on screen. The server ref-counts interest, subscribes the upstream stream (capped by `STREAM_MAX_SYMBOLS`), merges trades/quotes/daily bars into a per-symbol record and pushes throttled (~3/s) updates to subscribers.
3. Symbols not on the stream are refreshed with **batched REST snapshots** (one request for many symbols, every `POLL_INTERVAL_MS` during extended hours, every 60 s when closed).
4. When markets are closed, the latest available trade price and its timestamp are shown with the session label (Closed / Pre-market / After-hours).
5. No code path generates or hard-codes prices. If the provider is down, endpoints return `503 MARKET_DATA_UNAVAILABLE` and the UI says so.

### Trading engine

- Every order runs in one Postgres transaction that first locks the child's `accounts` row, so concurrent requests are serialised per account (other accounts trade in parallel).
- **Idempotency:** each order carries a client-generated `clientOrderId` (unique per account). Retries or double-clicks return the original order.
- **Market orders** execute only in the regular session, on a quote no older than `MAX_QUOTE_AGE_SECONDS`. Buys pay the ask (or last + half the assumed spread when no usable bid/ask), sells receive the bid (or last − half spread), then `EXEC_SLIPPAGE_BPS` is applied against the trader. The quote used is stored on the order (`quote_snapshot`) for audit.
- **Limit orders** reserve cash (buy) or shares (sell) when placed, so they can't be spent twice. The matcher checks open orders every `MATCHER_INTERVAL_MS` during the regular session; a buy fills when the marketable price ≤ limit and never above the limit (sells: ≥ limit, never below). Day orders expire at the close; GTC after `GTC_MAX_DAYS`.
- **Fractional shares** up to 6 decimals, and dollar-amount ("notional") market orders.
- Rejections (insufficient cash/shares, market closed, stale quote, parental limits) are **committed** as `rejected` orders so the history is complete.
- The append-only `ledger_entries` table (enforced by a trigger) records every cash/share movement with `cash_after` and realized P/L.

### Portfolio math (server-side)

- Market value = Σ quantity × live price; total = cash + market value; total P/L = total − starting balance (since last reset).
- **Day P/L** is reconstructed exactly from the ledger: holdings and cash at the start of the session are derived by reversing today's fills, valued at the previous close, and compared with the current total.
- The browser re-values holdings between server refreshes using streamed prices *for display only*; every trade is validated by the server.
