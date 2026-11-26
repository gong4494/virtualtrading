#!/usr/bin/env bash
# Restart the API service so it re-reads secrets (e.g. after storing market data keys).
set -euo pipefail
cd "$(dirname "$0")/.."
CLUSTER=$(node -e "const o=require('./cdk-outputs.json');console.log(Object.values(o)[0].ClusterName)")
SERVICE=$(node -e "const o=require('./cdk-outputs.json');console.log(Object.values(o)[0].ServiceName)")
aws ecs update-service --region us-east-1 --cluster "$CLUSTER" --service "$SERVICE" --force-new-deployment --query 'service.serviceName' --output text
echo "Rolling restart started. Check: curl -s \$(node -e \"console.log(Object.values(require('./cdk-outputs.json'))[0].SiteUrl)\")/api/market/status"
