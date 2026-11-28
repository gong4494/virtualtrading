# Estimated monthly costs

## AWS infrastructure — serverless deployment (us-east-1, small load)

| Service | Configuration | ≈ USD / month |
|---|---|---|
| Lambda (api) | 1 GB ARM; ~1–3 M requests/month incl. 3 s price polling | 1–8 (free tier covers 1 M req + 400k GB-s) |
| Lambda (jobs) | 512 MB, every minute, ~50 s during market hours | 2–3 |
| API Gateway HTTP API | $1.00 per million requests | 1–3 |
| NAT instance | t4g.nano + public IPv4 | 7 |
| RDS PostgreSQL | db.t4g.micro single-AZ, 20 GB gp3, 7-day backups | 14 |
| CloudFront + S3 *(cdn mode)* | free tier covers typical usage | 0–2 |
| AWS WAF *(cdn mode)* | 1 ACL + 5 rules | 10–11 |
| Secrets Manager | 3 secrets | 1.2 |
| Cognito | Essentials, first 10k MAU free | 0 |
| CloudWatch | logs + 5 alarms | 2–4 |
| **Total** | | **≈ $40–55 / month** (≈ $30–40 without CloudFront/WAF) |

Polling volume is the main variable cost: each kid with the app open makes ~20 requests/min. 100 kids × 1 h/day ≈ 3.6 M requests/month ≈ $4 API Gateway + ~$5 Lambda.

## Market data

| Plan | ≈ USD / month | Notes |
|---|---|---|
| Alpaca Basic | 0 | Real-time IEX only (labelled), 15-min-delayed SIP history |
| Alpaca Algo Trader Plus | 99 | **Real-time consolidated SIP**, unlimited stream symbols |
| Massive Stocks Advanced | 199 | Real-time, all US exchanges |
| Business / redistribution licence + exchange fees | quote | Required to show real-time data to the public; see [MARKET_DATA.md](MARKET_DATA.md#licensing-read-this-before-a-public-launch) |

## Total

- **Pilot / family deployment:** AWS ≈ $70 + Alpaca $0–99 → **≈ $70–170/month**.
- **Public launch:** add the vendor's redistribution licence and exchange display fees.
