# Environment variables (API)

Validated at startup by `apps/api/src/config.ts` (zod). In AWS, the CDK stack sets these on the ECS task. **Secrets** come from Secrets Manager and are never in the template, the image or git. The web app is static and has no secrets. Its only optional build/dev variable is `NEXT_PUBLIC_WS_URL`, needed for local dev when the API runs on another port.

## Core

| Variable | Default | Prod value (CDK) | Description |
|---|---|---|---|
| `NODE_ENV` | `development` | `production` | `test` enables test-only routes/provider (never in prod) |
| `PORT` / `HOST` | `4000` / `0.0.0.0` | `4000` | Listen address |
| `PUBLIC_ORIGIN` | `http://localhost:3000` | `https://<custom domain>` (else `SKIP_ORIGIN_CHECK=true`) | Origin checks for CSRF/WebSocket; `https://` turns on `Secure` cookies |
| `TRUST_PROXY_HOPS` | `0` | `0` | Proxies to trust for the client IP (API Gateway already supplies the real source IP) |
| `RATE_LIMIT_MAX` | `300` | `600` | Requests/minute per client IP (per Lambda container; API Gateway throttling also applies) |
| `LOG_LEVEL` | `info` | `info` | pino level; cookies and auth headers are redacted |
| `SERVE_WEB_DIR` | – | `/var/task/web` | Serve the static website from the API (production on Lambda, local, e2e) |

## Database (DynamoDB)

| Variable | Default | Description |
|---|---|---|
| `DYNAMODB_TABLE` | `stocksprout` | Table name (set by CDK to `<stack>-data`) |
| `DYNAMODB_ENDPOINT` | – | Local endpoint, e.g. `http://localhost:8000` (DynamoDB Local) |
| `DYNAMODB_CREATE_TABLE` | `false` | Create the table at startup if missing (local/tests only) |

On Lambda, `MARKET_SECRET_ARN` points to the Secrets Manager secret read at cold start.

## Authentication

| Variable | Default | Description |
|---|---|---|
| `AUTH_DRIVER` | `local` | `cognito` in prod; `local` = bcrypt + signed JWT for dev/tests |
| `SESSION_SECRET` | dev placeholder | **Secret**, required for `local` in production |
| `COGNITO_USER_POOL_ID`, `COGNITO_CLIENT_ID` | – | Set by CDK |
| `AWS_REGION` | `us-east-1` | |

## Market data

| Variable | Default | Description |
|---|---|---|
| `MARKET_DATA_PROVIDER` | `alpaca` | `alpaca`, `massive`, `none` (`test` only with NODE_ENV=test) |
| `ALPACA_API_KEY_ID`, `ALPACA_API_SECRET_KEY` | – | **Secret**. `REPLACE_ME` is treated as unset |
| `ALPACA_FEED` | `sip` | Requested feed; the actual entitlement is verified and labelled |
| `ALPACA_DATA_URL`, `ALPACA_TRADING_URL`, `ALPACA_STREAM_URL` | Alpaca defaults | Endpoints |
| `MASSIVE_API_KEY` | – | **Secret** |
| `MASSIVE_FEED` | `realtime` | `realtime` or `delayed` |
| `MASSIVE_REST_URL`, `MASSIVE_STREAM_URL`, `MASSIVE_DELAYED_STREAM_URL` | Massive defaults | Endpoints |
| `ALLOW_FEED_FALLBACK` | `true` | Use the best entitled feed (labelled) if the requested one isn't entitled; `false` = show "unavailable" instead |
| `STREAM_MAX_SYMBOLS` | `30` | Max symbols on the upstream stream (raise to e.g. 500 on paid plans); others are polled via batched REST |
| `POLL_INTERVAL_MS` | `3000` | REST refresh cadence for non-streamed symbols during extended hours |
| `MAX_QUOTE_AGE_SECONDS` | `120` | Oldest quote allowed for executing an order (beyond the feed's declared delay) |

## Simulated execution

| Variable | Default | Description |
|---|---|---|
| `EXEC_SLIPPAGE_BPS` | `5` | Adverse slippage applied to every fill (0.05%) |
| `EXEC_DEFAULT_SPREAD_BPS` | `10` | Full spread assumed when no usable bid/ask |
| `EXEC_MAX_SPREAD_PCT` | `2` | Quoted spreads wider than this are ignored (stale/odd quotes) |
| `MATCHER_INTERVAL_MS` | `2000` | Limit-order matching cadence |
| `DEFAULT_STARTING_BALANCE` | `100000` | Virtual cash for new kid profiles (parents can change per child) |
| `GTC_MAX_DAYS` | `90` | Expiry for good-til-cancelled limit orders |
