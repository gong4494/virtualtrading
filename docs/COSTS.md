# Estimated monthly costs

## AWS infrastructure — API Gateway + Lambda + DynamoDB (us-east-1, small load)

| Service | Configuration | ≈ USD / month |
|---|---|---|
| Lambda (api) | 1 GB ARM; ~1–3 M requests/month incl. 3 s price polling | 0–8 (free tier: 1 M req + 400k GB-s) |
| Lambda (jobs) | 512 MB, every minute, ~50 s during market hours | 2–3 |
| API Gateway HTTP API | $1.00 per million requests | 1–3 |
| DynamoDB | on-demand; ~1–5 M reads/writes + < 1 GB storage + PITR | 1–3 |
| Secrets Manager | 1 secret (market data keys) | 0.40 |
| Cognito | Essentials, first 10k MAU free | 0 |
| CloudWatch | logs + 5 alarms | 1–3 |
| **Total** | | **≈ $5–18 / month** at pilot scale |

There are no always-on resources (no database instance, NAT, CDN or WAF), so costs scale with usage and are close to zero when idle. Page loads (website files are served by Lambda, cached by browsers) and price polling are the variable costs: each kid with the app open makes ~20 requests/min. 100 kids × 1 h/day ≈ 3.6 M requests/month ≈ $4 API Gateway + ~$5 Lambda + ~$2 DynamoDB.

## Market data

| Plan | ≈ USD / month | Notes |
|---|---|---|
| Alpaca Basic | 0 | Real-time IEX only (labelled), 15-min-delayed SIP history |
| Alpaca Algo Trader Plus | 99 | **Real-time consolidated SIP**, unlimited stream symbols |
| Massive Stocks Advanced | 199 | Real-time, all US exchanges |
| Business / redistribution licence + exchange fees | quote | Required to show real-time data to the public; see [MARKET_DATA.md](MARKET_DATA.md#licensing-read-this-before-a-public-launch) |

## Total

- **Pilot / family deployment:** AWS ≈ $5–18 + Alpaca $0–99 → **≈ $5–117/month**.
- **Public launch:** add the vendor's redistribution licence and exchange display fees.
