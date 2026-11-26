# Market data: provider evaluation and setup

## Requirements recap

Actual NYSE/Nasdaq prices, live streaming over WebSockets, consolidated (SIP) data preferred, honest labelling of delayed/partial data, keys server-side only, swappable provider.

## Evaluation (checked November 2026; confirm current pricing on the vendors' sites)

| | **Alpaca Market Data** | **Massive (formerly Polygon.io)** |
|---|---|---|
| Free tier | **Basic ($0):** real-time **IEX** only (single exchange, roughly 2–3% of volume); historical SIP if the end time is >15 min old; WebSocket limited to a small number of symbols (30 at last check). | **Basic ($0):** end-of-day data only, 5 calls/min. No usable intraday data. |
| Real-time consolidated SIP | **Algo Trader Plus — $99/month**: full SIP real-time, unlimited WebSocket symbols, high API limits. | **Stocks Advanced — $199/month**: real-time, all US exchanges. *(Starter $29 and Developer $79 are 15-minute delayed.)* |
| Streaming | `wss://stream.data.alpaca.markets/v2/{sip,iex,delayed_sip}`: trades, quotes, minute and daily bars | `wss://socket.massive.com/stocks` (real-time) / `wss://delayed.massive.com/stocks` |
| Extras used by the app | Asset list (search), trading calendar, company logos | Ticker search, company details including market cap and description |
| Concurrent stream connections | 1 per account on most plans | Plan-dependent |

**Choice: Alpaca as the primary provider** (`MARKET_DATA_PROVIDER=alpaca`, `ALPACA_FEED=sip`). It's the cheapest path to real-time consolidated SIP data ($99/mo vs $199/mo), and its free tier lets you develop and demo with real (IEX) prices. Massive is fully implemented as a second adapter. Switching is one environment variable.

### Licensing: read this before a public launch

Individual market data subscriptions (Alpaca Algo Trader Plus, Massive's individual plans) are licensed for the **subscriber's own use**. Showing real-time exchange data to *other people* (the families using your public site) is **redistribution / display**. That usually requires:

- a **business / redistribution agreement** with the vendor (Massive "Business" plans, Alpaca Broker API / enterprise data), and
- **exchange display fees** (CTA/UTP for SIP, per-user or enterprise), plus reporting.

Business plans are typically priced by quote, often in the four figures per month before exchange fees. **Talk to the vendor's sales team about your use case (a free educational site for minors) before going public.** For a private family deployment or a pilot, the individual plan plus delayed or IEX data is the lowest-risk option. The app labels whatever feed is actually in use.

### Entitlement verification ("don't claim real-time until verified")

At startup and every few hours the API makes an authenticated snapshot request for the configured feed:

- Success with `feed=sip` → label **"Real-time · All US exchanges (SIP)"**.
- HTTP 403 for SIP (not in plan) → with `ALLOW_FEED_FALLBACK=true`, try `iex`, then `delayed_sip`. The result is labelled **"Real-time · IEX exchange only"** or **"Delayed 15 min · All US exchanges"**, and a notice says the requested feed isn't included.
- HTTP 401 → "Market data unavailable: keys rejected". No prices are shown.
- Massive: responses with `status: "DELAYED"` are labelled delayed.

Check it any time: `GET /api/market/status` (public) → `feed.verified`, `feed.feed`, `feed.label`, `feed.streaming`.

## Setup: Alpaca

1. Create an account at https://alpaca.markets. A paper-trading account is enough; **the app never places brokerage orders**.
2. In the dashboard, generate API keys (Key ID + Secret).
3. (For real-time SIP) subscribe to **Algo Trader Plus** under *Market Data*.
4. Store the keys:
   - **AWS:** `aws secretsmanager put-secret-value --region us-east-1 --secret-id StockSprout/market-data --secret-string '{"ALPACA_API_KEY_ID":"…","ALPACA_API_SECRET_KEY":"…","MASSIVE_API_KEY":"REPLACE_ME"}'`, then `scripts/restart-api.sh`.
   - **Local:** put them in `apps/api/.env` (git-ignored).
5. Verify: `scripts/smoke-test.sh https://<site>` or `curl https://<site>/api/market/status`.
6. Optional live tests: `ALPACA_API_KEY_ID=… ALPACA_API_SECRET_KEY=… pnpm --filter @stocksprout/api test:live`.

| Variable | Default | Meaning |
|---|---|---|
| `ALPACA_FEED` | `sip` | Requested feed: `sip`, `iex` or `delayed_sip` |
| `ALPACA_DATA_URL` | `https://data.alpaca.markets` | Market data REST |
| `ALPACA_TRADING_URL` | `https://paper-api.alpaca.markets` | Used **only** for the asset list and trading calendar (read-only) |
| `ALPACA_STREAM_URL` | `wss://stream.data.alpaca.markets` | Streaming base |

## Setup: Massive

1. Sign up at https://massive.com, choose **Stocks Advanced** for real-time (or Starter/Developer for delayed).
2. Set `MARKET_DATA_PROVIDER=massive` (CDK: `-c marketDataProvider=massive`) and store `MASSIVE_API_KEY` in the same secret.
3. `MASSIVE_FEED=realtime|delayed`.

## Adding another provider

Implement `MarketDataProvider` in `apps/api/src/market/<name>.ts` (`verify`, `getSnapshots`, `getBars`, `listAssets` or `searchAssets`, `createStream`, plus optional `getCompanyInfo`, `getLogo`, `getCalendar`), then register it in `market/factory.ts`. Nothing else in the app talks to vendors.

## Estimated market data costs

| Scenario | Monthly |
|---|---|
| Development / demo: Alpaca Basic (IEX real-time, labelled) | **$0** |
| Personal or family use with real-time SIP: Alpaca Algo Trader Plus | **$99** |
| Same with Massive Stocks Advanced | **$199** |
| Public site for many families (redistribution licence + exchange display fees) | **Quote from vendor**; typically $1,000+ |
