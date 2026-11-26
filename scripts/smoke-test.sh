#!/usr/bin/env bash
# Production smoke test: verifies the site, API, database and market data entitlement.
# Usage: scripts/smoke-test.sh https://your-site
set -euo pipefail
URL="${1:?usage: smoke-test.sh <site-url>}"
echo "-> home page";      curl -fsS -o /dev/null -w "%{http_code}\n" "$URL/"
echo "-> health";         curl -fsS "$URL/api/health"; echo
echo "-> market status";  curl -fsS "$URL/api/market/status" | node -e "
let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{const r=JSON.parse(s);
console.log('session:',r.market.label,'| feed:',r.feed.label,'| verified:',r.feed.verified,'| streaming:',r.feed.streaming);
if(!r.feed.verified){console.error('MARKET DATA NOT VERIFIED:',r.feed.error);process.exit(1);}})"
echo "-> security headers"; curl -fsSI "$URL/" | grep -iE "strict-transport-security|content-security-policy|x-frame-options"
echo "OK"
