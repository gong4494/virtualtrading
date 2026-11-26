# Estimated monthly costs

## AWS infrastructure (us-east-1, on-demand prices, small production load)

| Service | Configuration | ≈ USD / month |
|---|---|---|
| ECS Fargate | 1 task, 0.5 vCPU / 1 GB, ARM64 (Graviton), 24×7 | 14 |
| Public IPv4 | 1 address for the task's outbound traffic | 4 |
| Application Load Balancer | internal; hourly + ~1 LCU | 18–22 |
| RDS PostgreSQL | db.t4g.micro single-AZ, 20 GB gp3, 7-day backups | 14 |
| CloudFront | free tier covers 1 TB + 10M requests | 0–2 |
| S3 | static site < 50 MB | < 1 |
| AWS WAF | 1 web ACL + 5 rules + requests | 10–11 |
| Secrets Manager | 2 secrets | 1 |
| Cognito | Essentials tier, first 10,000 MAU free | 0 |
| CloudWatch | logs (30 days), 5 alarms, 1 metric filter | 2–4 |
| ECR | image storage | < 1 |
| Route 53 *(optional)* | hosted zone ($0.50) + domain (~$14/year) | ~2 |
| **Total** | | **≈ $65–80 / month** |

Deliberately avoided: NAT gateway (~$33/mo), Multi-AZ RDS (doubles DB cost; enable when uptime requirements justify it), API Gateway + Lambda for WebSockets (can't hold the provider's persistent stream).

Scaling notes: Fargate and RDS sizes are the main levers. db.t4g.small (~$25/mo) and a 1 vCPU task (~$28/mo) handle a much larger user base. CloudFront/WAF request charges grow linearly but stay small for an education site.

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
