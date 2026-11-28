# Deployment (AWS)

Everything is defined in `infra/` (AWS CDK, TypeScript) and deploys to **us-east-1**. CloudFront's WAF and ACM certificates must live there.

## What you need

| Dependency | Why | Where |
|---|---|---|
| AWS account + credentials (admin or CDK deploy permissions) | Create the stack | `aws configure` / SSO |
| Node 22 + pnpm 10 | Build | `corepack enable` |
| Market data keys | Real prices | [MARKET_DATA.md](MARKET_DATA.md) |
| *(optional)* Route 53 hosted zone | Custom domain + ACM certificate | Route 53 |
| *(optional)* Cognito email via SES | Cognito's built-in email sender is limited to ~50 emails/day; configure SES for production volume | SES |

Without a custom domain the site is served at `https://<id>.cloudfront.net` with CloudFront's HTTPS certificate.

## New AWS accounts: verification first

Brand-new accounts can be restricted until AWS verifies them. Deploys then fail with
*"Your account must be verified before you can add new CloudFront resources"* or
*"This account is currently blocked and not recognized as a valid account"* (EC2/RDS).
Open a case at **AWS Support → Account and billing → Account verification**, quoting the message.
Once the case is resolved, deploy normally. If only CloudFront is still pending, use `-c cdn=false` as an interim.

## One-command deploy

```bash
pnpm install
scripts/deploy.sh                                   # default CloudFront URL
# or with a domain + alarm emails:
scripts/deploy.sh -c domainName=invest.example.com -c hostedZoneName=example.com -c alertEmail=ops@example.com
```

The script type-checks, runs the tests, builds the static site, bootstraps CDK and deploys. Outputs are written to `cdk-outputs.json` (git-ignored): `SiteUrl`, `MarketDataSecretName`, `ClusterName`, `ServiceName`, `UserPoolId`, `ApiLogGroup`.

### CDK context options

| Option | Default | |
|---|---|---|
| `domainName` / `hostedZoneName` | – | Custom domain (creates ACM cert + Route 53 alias records) |
| `alertEmail` | – | SNS email for CloudWatch alarms |
| `marketDataProvider` | `alpaca` | `alpaca` or `massive` |
| `alpacaFeed` | `sip` | Requested Alpaca feed (verified at runtime) |
| `cdn` | `true` | `false` = interim mode without CloudFront/WAF/S3 (the API Lambda serves the site; for accounts not yet verified for CloudFront) |
| `azs` | first 2 AZs | AZs for the VPC |
| `protectData` | `true` | `false` for throwaway stacks (lets the DB, Cognito pool and secrets be destroyed) |
| `stackName` | `StockSprout` | Stack name; the secret is `<stackName>/market-data` |

## Store the market data keys (after the first deploy)

The stack creates the secret `StockSprout/market-data` with `REPLACE_ME` placeholders. The API treats placeholders as "not configured" and shows **Market data unavailable**.

```bash
aws secretsmanager put-secret-value --region us-east-1 --secret-id StockSprout/market-data \
  --secret-string '{"ALPACA_API_KEY_ID":"AK…","ALPACA_API_SECRET_KEY":"…","MASSIVE_API_KEY":"REPLACE_ME"}'
scripts/restart-api.sh       # Lambdas read secrets at cold start; this recycles them
```

## Verify the deployment

```bash
scripts/smoke-test.sh "$(node -e "console.log(Object.values(require('./cdk-outputs.json'))[0].SiteUrl)")"
```

This checks the home page, `/api/health` (API + database), `/api/market/status` (fails if the market data entitlement isn't verified) and the security headers. Then do the acceptance walk-through in a browser:

1. Open the site → **Parents: get started** → sign up, confirm the emailed code.
2. **+ Add a kid** (twice) → each starts with $100,000.
3. Sign out; sign in as a kid with the family code + username.
4. Explore → AAPL: the header badge should read *Real-time · All US exchanges (SIP)* (or an honest alternative), and the price should tick during market hours.
5. Buy, sell and place a limit order; the portfolio value and P/L move with the market.

## Operations

- **Logs:** CloudWatch log group in the `ApiLogGroup` output (30-day retention). RDS PostgreSQL logs are exported too.
- **Alarms (SNS → `alertEmail`):** API 5xx, unhealthy task, DB CPU, DB free storage, market stream errors.
- **Backups:** RDS automated backups (7 days, point-in-time restore); a final snapshot is taken if the stack is deleted with `protectData=true`.
- **Updating:** re-run `scripts/deploy.sh`. Database migrations run automatically on Lambda cold start under an advisory lock.
- **Rotating market keys:** `put-secret-value`, then `scripts/restart-api.sh`.
- **Scaling:** Lambda scales automatically; watch RDS connections (each container holds ≤3) and add RDS Proxy if concurrency grows into the hundreds.
- **Tear down:** `pnpm --filter @stocksprout/infra exec cdk destroy`. With `protectData=true` the DB snapshot, user pool and secret are retained.

## Local development

```bash
# Postgres (any local install or: docker run -p 5432:5432 -e POSTGRES_USER=kid -e POSTGRES_PASSWORD=kid -e POSTGRES_DB=kidtrade postgres:16)
cp .env.example apps/api/.env      # add your Alpaca keys
pnpm install
pnpm dev:api                       # http://localhost:4000
NEXT_PUBLIC_WS_URL=ws://localhost:4000/ws pnpm dev:web   # http://localhost:3000
```

## Tests

```bash
pnpm test                                   # 56 unit + integration tests (needs Postgres: TEST_DATABASE_URL)
pnpm --filter @stocksprout/web build && pnpm test:e2e   # Playwright e2e, desktop + mobile
ALPACA_API_KEY_ID=… ALPACA_API_SECRET_KEY=… pnpm --filter @stocksprout/api test:live   # real provider
```
