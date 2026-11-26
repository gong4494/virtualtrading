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
  availabilityZones: (ctx('azs') ?? 'us-east-1a,us-east-1b').split(','),
  cpuArch: (ctx('cpuArch') as 'arm64' | 'x86_64') ?? 'arm64',
  description: 'StockSprout - kid-friendly virtual stock market (static site, API on Fargate, RDS, Cognito, WAF)',
});
cdk.Tags.of(app).add('app', 'stocksprout');
