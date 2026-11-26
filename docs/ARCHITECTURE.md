# Architecture

## AWS architecture diagram

```mermaid
flowchart LR
  subgraph Users
    P[Parent browser]
    K[Kid browser / tablet / phone]
  end

  subgraph Edge["AWS edge (global)"]
    R53[Route 53<br/>optional custom domain]
    ACM[ACM certificate<br/>us-east-1]
    WAF[AWS WAF<br/>rate limits + managed rules]
    CF[CloudFront<br/>HTTPS, HTTP/2+3, WebSockets]
  end

  subgraph Region["us-east-1"]
    S3[(S3 bucket<br/>static Next.js export<br/>private, OAC)]
    subgraph VPC["VPC (2 AZs, no NAT)"]
      ALB[Internal ALB<br/>private subnets<br/>reached only via CloudFront VPC origin]
      ECS[ECS Fargate task<br/>Node.js API + /ws gateway<br/>market data stream<br/>limit-order matcher]
      RDS[(RDS PostgreSQL 16<br/>encrypted, 7-day backups)]
    end
    COG[Amazon Cognito<br/>user pool]
    SM[Secrets Manager<br/>DB creds + market data keys]
    CW[CloudWatch<br/>logs, alarms → SNS]
  end

  MD[(Market data provider<br/>Alpaca or Massive<br/>REST + WebSocket)]

  P & K --> R53 --> CF
  CF -. TLS cert .- ACM
  WAF --- CF
  CF -- "/*" --> S3
  CF -- "/api/*, /ws" --> ALB --> ECS
  ECS --> RDS
  ECS --> COG
  SM -. injected at task start .-> ECS
  ECS -- "single upstream WebSocket + batched REST" --> MD
  ECS --> CW
```

### Why this shape

| Decision | Reason |
|---|---|
| **Static Next.js export on S3 + CloudFront** | Cheapest and fastest way to serve the UI; no server rendering needed (all data is per-user and fetched client-side). |
| **One Fargate service instead of Lambda** | The market data provider allows a limited number of streaming connections per key, so one long-lived process must own the upstream WebSocket and fan it out to browsers. Lambda/API Gateway WebSockets can't hold that connection. The same process runs the limit-order matcher and end-of-day snapshots, so no extra Lambdas or schedulers are needed. |
| **CloudFront VPC origin + internal ALB** | The load balancer has no public endpoint at all; only CloudFront can reach it. Browser, API and WebSocket share one origin, so cookies are first-party and there is no CORS. |
| **No NAT gateway** | Saves ~$33/month. Tasks run in public subnets with a public IP *for outbound calls only*; the security group only admits the ALB. |
| **PostgreSQL** | The trading ledger needs multi-row ACID transactions and row locks (`SELECT … FOR UPDATE`) to make balances race-free; relational queries power leaderboards and audits. |
| **Cognito** | Managed password storage, policies, email verification and token issuance. Children get Cognito identities with **no email or phone**. |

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
