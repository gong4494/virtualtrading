#!/usr/bin/env bash
# Build and deploy StockSprout to AWS (us-east-1).
# Prereqs: AWS credentials for the target account, Node 22, pnpm. (No Docker needed: Lambdas are bundled locally with esbuild.)
# Usage: scripts/deploy.sh [extra cdk args, e.g. -c domainName=app.example.com -c hostedZoneName=example.com -c alertEmail=you@example.com]
set -euo pipefail
cd "$(dirname "$0")/.."

echo "==> Installing dependencies"
pnpm install --frozen-lockfile

echo "==> Type-checking and running API tests (needs Postgres; set TEST_DATABASE_URL or SKIP_TESTS=1)"
pnpm -r typecheck
if [[ "${SKIP_TESTS:-0}" != "1" ]]; then pnpm test; fi

echo "==> Building static web app"
NODE_ENV=production NEXT_PUBLIC_LIVE_MODE=poll pnpm --filter @stocksprout/web build

echo "==> Bootstrapping CDK (idempotent)"
ACCOUNT=$(aws sts get-caller-identity --query Account --output text)
pnpm --filter @stocksprout/infra exec cdk bootstrap "aws://${ACCOUNT}/us-east-1"

echo "==> Deploying stack"
pnpm --filter @stocksprout/infra exec cdk deploy --require-approval never --outputs-file ../cdk-outputs.json "$@"

SECRET=$(node -e "const o=require('./cdk-outputs.json');console.log(Object.values(o)[0].MarketDataSecretName)")
URL=$(node -e "const o=require('./cdk-outputs.json');console.log(Object.values(o)[0].SiteUrl)")
cat <<MSG

Deployed: ${URL}

If you have not stored market data keys yet:
  aws secretsmanager put-secret-value --region us-east-1 --secret-id "${SECRET}" \\
    --secret-string '{"ALPACA_API_KEY_ID":"<key>","ALPACA_API_SECRET_KEY":"<secret>","MASSIVE_API_KEY":"REPLACE_ME"}'
  scripts/restart-api.sh
MSG
