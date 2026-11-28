#!/usr/bin/env bash
# Make the Lambdas pick up new secrets (e.g. market data keys): secrets are read at
# cold start, so bump an env var to recycle all warm containers.
set -euo pipefail
cd "$(dirname "$0")/.."
for KEY in ApiFunctionName JobsFunctionName; do
  FN=$(node -e "console.log(Object.values(require('./cdk-outputs.json'))[0].$KEY)")
  ENV=$(aws lambda get-function-configuration --region us-east-1 --function-name "$FN" --query 'Environment.Variables' --output json)
  NEW=$(node -e "const e=JSON.parse(process.argv[1]);e.SECRETS_VERSION=String(Date.now());console.log(JSON.stringify({Variables:e}))" "$ENV")
  aws lambda update-function-configuration --region us-east-1 --function-name "$FN" --environment "$NEW" --query 'FunctionName' --output text
done
echo "Done. New invocations will load the updated secrets."
