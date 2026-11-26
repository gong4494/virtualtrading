# Security review & children's privacy assessment

## Security controls

| Area | Control |
|---|---|
| Authentication | Amazon Cognito (password policy, hashing, token issuance, revocation). Access token (1 h) and refresh token (parents 30 d, kids 7 d) are kept in **httpOnly, Secure, SameSite=Lax** cookies, never readable by JavaScript. The API verifies Cognito JWT signatures (`aws-jwt-verify`) on every request. |
| Authorization | Roles: `parent`, `child`. Kid endpoints require `child`; family endpoints require `parent` **and** the target child's `family_id` to equal the parent's. Cross-family IDs return 404. Kids can only reach their own account (no child IDs in kid routes). Covered by integration tests. |
| CSRF | State-changing requests need the custom `x-stocksprout: 1` header (cross-site requests can't add it without CORS, which is not enabled) and, in production, a matching `Origin`. WebSocket upgrades also check `Origin`. |
| Input validation | zod schemas on every route; ticker regex; numeric strings only (no exponents); max 6 decimal places; bounded sizes; 64 KB body limit. Parameterised SQL everywhere. |
| Trade integrity | Server-side validation and pricing only; account row locks; DB CHECK constraints (no negative cash or over-reservation); idempotent `clientOrderId`; append-only ledger; quote snapshot stored with each order. |
| Rate limiting | WAF: 2,000 requests per 5 min per IP, plus 100 per 5 min on `/api/auth/*`. App: 300/min per IP, 10/min on login/register, 30/min order placement per session. |
| Edge security | WAF managed rules (Common, Known Bad Inputs, IP reputation); HTTPS only (HSTS); CSP, X-Frame-Options DENY, nosniff, Referrer-Policy; ALB not internet-facing (CloudFront VPC origin); RDS in isolated subnets. |
| Secrets | Secrets Manager → ECS task secrets. Placeholders until set by the operator. Nothing in git, the image, or the browser bundle. Logs redact cookies and auth headers. |
| Data protection | RDS encryption at rest, TLS in transit, automated backups (7 days, PITR), deletion protection, final snapshot on stack deletion. |
| Audit | `audit_log` for logins and every parent action (with hashed IP); immutable trade ledger. |
| Supply chain | Locked dependencies (`pnpm-lock.yaml`), minimal production image (`pnpm deploy --prod`), non-root container user. |

Known follow-ups before a large public launch: add parent MFA (Cognito supports it), configure SES for Cognito email, bundle the RDS CA certificate for strict TLS verification (currently encrypted but without CA pinning), add a self-service "forgot password" flow for parents, and arrange an external penetration test.

## COPPA & children's privacy assessment

StockSprout is directed at children aged 9–14, so **COPPA applies** to users under 13 (as do state laws such as CCPA/CPRA for minors, the age-appropriate design codes, and GDPR-K for EU users). The design follows data minimisation:

| COPPA requirement | How the app addresses it | Status |
|---|---|---|
| Direct notice to parents & privacy policy | `/privacy` page with a children's privacy notice; parents must agree at sign-up | Draft: **needs legal review** |
| Verifiable parental consent before collecting a child's data | Only a parent (18+ attestation, verified email via Cognito) can create child profiles; consent is captured and stored (`parental_consents`) for the family and for each child | Email-plus style consent. **Confirm with counsel which VPC method you need** (the FTC's 2025 rule amendments tightened requirements; activity-only data may qualify for lighter methods, but for public launch consider a stronger method such as a card check or ID verification) |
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
