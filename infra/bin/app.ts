#!/usr/bin/env node
import * as cdk from 'aws-cdk-lib';
import { StockSproutStack } from '../lib/stocksprout-stack';

const app = new cdk.App();
const ctx = (k: string) => app.node.tryGetContext(k) as string | undefined;

const stackName = ctx('stackName') ?? 'StockSprout';
new StockSproutStack(app, stackName, {
  env: { account: process.env.CDK_DEFAULT_ACCOUNT, region: 'us-east-1' },
  domainName: ctx('domainName'),
  hostedZoneName: ctx('hostedZoneName'),
  alertEmail: ctx('alertEmail'),
  marketDataProvider: (ctx('marketDataProvider') as 'alpaca' | 'massive') ?? 'alpaca',
  alpacaFeed: (ctx('alpacaFeed') as 'sip' | 'iex' | 'delayed_sip') ?? 'sip',
  protectData: ctx('protectData') !== 'false',
  description: 'StockSprout - kid-friendly virtual stock market (API Gateway + Lambda, DynamoDB, Cognito)',
});
cdk.Tags.of(app).add('app', 'stocksprout');
