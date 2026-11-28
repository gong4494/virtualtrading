#!/usr/bin/env node
import * as cdk from 'aws-cdk-lib';
import { StockSproutStack } from '../lib/stocksprout-stack';

const app = new cdk.App();
const ctx = (k: string) => app.node.tryGetContext(k) as string | undefined;

const stackName = ctx('stackName') ?? 'StockSprout';
new StockSproutStack(app, stackName, {
  // CloudFront-scoped WAF and ACM certificates for CloudFront must live in us-east-1.
  env: { account: process.env.CDK_DEFAULT_ACCOUNT, region: 'us-east-1' },
  domainName: ctx('domainName'),
  hostedZoneName: ctx('hostedZoneName'),
  alertEmail: ctx('alertEmail'),
  marketDataProvider: (ctx('marketDataProvider') as 'alpaca' | 'massive') ?? 'alpaca',
  alpacaFeed: (ctx('alpacaFeed') as 'sip' | 'iex' | 'delayed_sip') ?? 'sip',
  protectData: ctx('protectData') !== 'false',
  cdn: ctx('cdn') !== 'false',
  availabilityZones: ctx('azs')?.split(','),
  description: 'StockSprout - kid-friendly virtual stock market (static site on CloudFront/S3, API on Lambda, RDS, Cognito, WAF)',
});
cdk.Tags.of(app).add('app', 'stocksprout');
