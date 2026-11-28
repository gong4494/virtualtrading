# Security review & children's privacy assessment

## Security controls

| Area | Control |
|---|---|
| Authentication | Amazon Cognito (password policy, hashing, token issuance, revocation). Access token (1 h) and refresh token (parents 30 d, kids 7 d) are kept in **httpOnly, Secure, SameSite=Lax** cookies, never readable by JavaScript. The API verifies Cognito JWT signatures (`aws-jwt-verify`) on every request. |
| Authorization | Roles: `parent`, `child`. Kid endpoints require `child`; family endpoints require `parent` **and** the target child's `family_id` to equal the parent's. Cross-family IDs return 404. Kids can only reach their own account (no child IDs in kid routes). Covered by integration tests. |
| CSRF | State-changing requests need the custom `x-stocksprout: 1` header (cross-site requests can't add it without CORS, which is not enabled) and, in production, a matching `Origin`. WebSocket upgrades also check `Origin`. |
| Input validation | zod schemas on every route; ticker regex; numeric strings only (no exponents); max 6 decimal places; bounded sizes; 64 KB body limit. DynamoDB expressions with bound values only (no string-built queries). |
| Trade integrity | Server-side validation and pricing only; version-conditioned DynamoDB transactions per account; balance checks (no negative cash or over-reservation); conditional order state changes; idempotent `clientOrderId`; create-only ledger; quote snapshot stored with each order. |
| Rate limiting | API Gateway stage throttling (100 req/s, burst 200). App: per-IP limits, 10/min on login/register, 30/min order placement per session (per Lambda container). No CDN or WAF in the current deployment; consider adding CloudFront + AWS WAF before a large public launch. |
| Transport & headers | HTTPS only via API Gateway; HSTS, CSP, frame-ancestors none, nosniff and Referrer-Policy set by the app (helmet). Lambdas have least-privilege IAM (the table, the market-data secret, three Cognito admin actions). |
| Secrets | Secrets Manager, read by Lambdas at cold start. Placeholders until set by the operator. Nothing in git, the image, or the browser bundle. Logs redact cookies and auth headers. |
| Data protection | DynamoDB encryption at rest (AWS-owned keys), TLS in transit, point-in-time recovery (35 days), deletion protection, table retained on stack deletion. |
| Audit | Family audit log (`AUDIT#` items) for logins and every parent action (with hashed IP); create-only trade ledger. |
| Supply chain | Locked dependencies (`pnpm-lock.yaml`), minimal production image (`pnpm deploy --prod`), non-root container user. |

Known follow-ups before a large public launch: add parent MFA (Cognito supports it), configure SES for Cognito email, add a self-service "forgot password" flow for parents, and arrange an external penetration test.

## COPPA & children's privacy assessment

StockSprout is directed at children aged 9–14, so **COPPA applies** to users under 13 (as do state laws such as CCPA/CPRA for minors, the age-appropriate design codes, and GDPR-K for EU users). The design follows data minimisation:

| COPPA requirement | How the app addresses it | Status |
|---|---|---|
| Direct notice to parents & privacy policy | `/privacy` page with a children's privacy notice; parents must agree at sign-up | Draft: **needs legal review** |
| Verifiable parental consent before collecting a child's data | Only a parent (18+ attestation, verified email via Cognito) can create child profiles; consent is captured and stored (`CONSENT#` items) for the family and for each child | Email-plus style consent. **Confirm with counsel which VPC method you need** (the FTC's 2025 rule amendments tightened requirements; activity-only data may qualify for lighter methods, but for public launch consider a stronger method such as a card check or ID verification) |
| Collect only what's reasonably necessary | Children: nickname, username, avatar emoji, in-app activity. **No** child email, phone, full name, birthdate, photos, location, contacts, or free-text chat | ✅ |
| No behavioural advertising / third-party tracking | No ads, analytics, trackers or third-party scripts; CSP blocks external scripts | ✅ |
| Parental review & deletion | Parents see all activity and can permanently delete a child (cascades through the ledger, lessons and badges) | ✅ |
| Revoke consent | Delete profile, or pause trading | ✅ |
| Data security & retention | See controls above; data kept while the account is active, backups ≤ 7 days | ✅ |
| Public disclosure of children's info | Global leaderboard is **opt-in by the parent** and shows only nickname + avatar; there is no messaging | ✅ |

**Before launch:** have counsel review the privacy policy, terms and consent mechanism; designate a privacy contact; decide on data retention for inactive accounts; and, if serving the EU/UK, run a DPIA and check the Age Appropriate Design Code.

## Responsible design (gamification)

- Badges reward learning, research, diversification and holding for the long term. **No badges for trading volume or big single bets.**
- The leaderboard ranks by percentage return, breaks ties in favour of diversification, and includes reminders about risk.
- Parents set a daily order limit (default 25) and a per-order cap.
- Every page says the money is virtual and that no real orders are placed.
