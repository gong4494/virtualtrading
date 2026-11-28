# 🌱 StockSprout

A kid-friendly virtual stock market. Children (ages 9–14) get **$100,000 in virtual cash** and trade **real US stocks at real market prices** while parents manage profiles, limits and progress. It is an educational simulation: no real money and no real brokerage orders, ever.

- **Real market data** through a swappable provider layer (Alpaca or Massive). The site verifies the data entitlement at runtime and always labels it: real-time SIP, IEX-only, delayed, or unavailable. No mock or generated prices.
- **Live updates:** prices, portfolio values and P/L refresh every few seconds without reloading (HTTP polling on Lambda; WebSocket push in container mode).
- **Paper-trading engine:** market and limit orders, fractional shares and dollar amounts, realistic spread and slippage, market-hours and holiday handling, idempotent orders, version-checked balances, an append-only audit ledger.
- **Families:** parent sign-up with consent, kid profiles without email, per-child limits, account resets, full history, learning progress, and data deletion.
- **Learn and play:** 8 lessons with quizzes, a 30-term glossary, daily challenges, badges that reward good habits (not risk-taking), and family and weekly leaderboards.
- **Responsive design** for desktop, tablet and phone, with light and dark themes.

## Stack

Next.js 15 · React 19 · TypeScript · Tailwind · TradingView Lightweight Charts | Fastify 5 · decimal.js | AWS CDK: API Gateway + Lambda (website and API), EventBridge, DynamoDB, Cognito, Secrets Manager, CloudWatch, Route 53/ACM (optional). No VPC, CloudFront or WAF.

## Docs

| | |
|---|---|
| [Architecture & AWS diagram](docs/ARCHITECTURE.md) | Components, data flow, trading engine design |
| [Deployment](docs/DEPLOYMENT.md) | One-command deploy, keys, verification, operations, local dev |
| [Market data](docs/MARKET_DATA.md) | Provider evaluation, licensing, entitlement verification, setup |
| [Environment variables](docs/ENVIRONMENT.md) | Every setting the API reads |
| [Data model](docs/DATABASE.md) | DynamoDB single-table design, access patterns, integrity |
| [Costs](docs/COSTS.md) | AWS + market data monthly estimates |
| [Security & children's privacy](docs/SECURITY_PRIVACY.md) | Controls, COPPA assessment, responsible design |

## Quick start (local)

```bash
pnpm install
cp .env.example apps/api/.env        # add Alpaca keys (free plan works, labelled IEX)
docker run -d -p 8000:8000 amazon/dynamodb-local
pnpm dev:api                         # API on :4000
NEXT_PUBLIC_WS_URL=ws://localhost:4000/ws pnpm dev:web   # web on :3000
```

## Tests

```bash
pnpm test        # 56 unit/integration tests: auth, permissions, trading, limit orders, concurrency, portfolio math, market data
pnpm test:e2e    # Playwright: parent → kid → live prices → buy/sell/limit, on desktop + mobile
pnpm --filter @stocksprout/api test:live   # against the real provider (needs keys)
```

## Deploy

```bash
scripts/deploy.sh            # then store market data keys, see docs/DEPLOYMENT.md
```
