import { join } from 'node:path';
import * as cdk from 'aws-cdk-lib';
import { Construct } from 'constructs';
import * as acm from 'aws-cdk-lib/aws-certificatemanager';
import * as apigw from 'aws-cdk-lib/aws-apigatewayv2';
import * as apigwInt from 'aws-cdk-lib/aws-apigatewayv2-integrations';
import * as cloudfront from 'aws-cdk-lib/aws-cloudfront';
import * as origins from 'aws-cdk-lib/aws-cloudfront-origins';
import * as cloudwatch from 'aws-cdk-lib/aws-cloudwatch';
import * as cwActions from 'aws-cdk-lib/aws-cloudwatch-actions';
import * as cognito from 'aws-cdk-lib/aws-cognito';
import * as ec2 from 'aws-cdk-lib/aws-ec2';
import * as events from 'aws-cdk-lib/aws-events';
import * as eventTargets from 'aws-cdk-lib/aws-events-targets';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as lambda from 'aws-cdk-lib/aws-lambda';
import * as nodejs from 'aws-cdk-lib/aws-lambda-nodejs';
import * as logs from 'aws-cdk-lib/aws-logs';
import * as rds from 'aws-cdk-lib/aws-rds';
import * as route53 from 'aws-cdk-lib/aws-route53';
import * as targets from 'aws-cdk-lib/aws-route53-targets';
import * as s3 from 'aws-cdk-lib/aws-s3';
import * as s3deploy from 'aws-cdk-lib/aws-s3-deployment';
import * as secretsmanager from 'aws-cdk-lib/aws-secretsmanager';
import * as sns from 'aws-cdk-lib/aws-sns';
import * as subs from 'aws-cdk-lib/aws-sns-subscriptions';
import * as wafv2 from 'aws-cdk-lib/aws-wafv2';

export interface StockSproutProps extends cdk.StackProps {
  domainName?: string;
  hostedZoneName?: string;
  alertEmail?: string;
  marketDataProvider: 'alpaca' | 'massive';
  alpacaFeed: 'sip' | 'iex' | 'delayed_sip';
  protectData: boolean;
  availabilityZones?: string[];
  /**
   * true: CloudFront + WAF + S3 in front (recommended).
   * false: interim mode for accounts where CloudFront is not yet enabled — the API
   * Lambda also serves the static site, directly behind API Gateway's HTTPS endpoint.
   */
  cdn: boolean;
}

const ROOT = join(__dirname, '..', '..');

/**
 * StockSprout — serverless deployment (us-east-1):
 *
 *   Browser ─HTTPS─► CloudFront (+WAF) ─► S3            (static Next.js export)
 *                        │ /api/*  (+ secret origin header)
 *                        ▼
 *                  API Gateway HTTP API ─► Lambda "api"   (Fastify app)
 *                                               │
 *   EventBridge (1 min) ─► Lambda "jobs"        │   (limit-order matcher, expiries, EOD snapshots)
 *                                               ▼
 *                     VPC: RDS PostgreSQL (isolated) · NAT instance for outbound market-data calls
 *                     Cognito (auth) · Secrets Manager (DB, market data, origin secret)
 */
export class StockSproutStack extends cdk.Stack {
  constructor(scope: Construct, id: string, props: StockSproutProps) {
    super(scope, id, props);
    const removal = props.protectData ? cdk.RemovalPolicy.RETAIN : cdk.RemovalPolicy.DESTROY;

    // ------------------------------------------------------------ network
    // Lambdas run in private subnets; a t4g.nano NAT instance (~$3/mo, vs ~$33 for a
    // NAT gateway) gives them outbound access to the market data provider and AWS APIs.
    const natProvider = ec2.NatProvider.instanceV2({
      instanceType: ec2.InstanceType.of(ec2.InstanceClass.T4G, ec2.InstanceSize.NANO),
      machineImage: ec2.MachineImage.latestAmazonLinux2023({ cpuType: ec2.AmazonLinuxCpuType.ARM_64 }),
      defaultAllowedTraffic: ec2.NatTrafficDirection.OUTBOUND_ONLY,
    });
    const vpc = new ec2.Vpc(this, 'Vpc', {
      ...(props.availabilityZones ? { availabilityZones: props.availabilityZones } : { maxAzs: 2 }),
      natGateways: 1,
      natGatewayProvider: natProvider,
      subnetConfiguration: [
        { name: 'public', subnetType: ec2.SubnetType.PUBLIC, cidrMask: 24 },
        { name: 'app', subnetType: ec2.SubnetType.PRIVATE_WITH_EGRESS, cidrMask: 24 },
        { name: 'data', subnetType: ec2.SubnetType.PRIVATE_ISOLATED, cidrMask: 24 },
      ],
    });
    natProvider.connections.allowFrom(ec2.Peer.ipv4(vpc.vpcCidrBlock), ec2.Port.allTraffic(), 'NAT for private subnets');

    // ------------------------------------------------------------ database
    const dbSg = new ec2.SecurityGroup(this, 'DbSg', { vpc, description: 'PostgreSQL', allowAllOutbound: false });
    const db = new rds.DatabaseInstance(this, 'Db', {
      engine: rds.DatabaseInstanceEngine.postgres({ version: rds.PostgresEngineVersion.VER_16 }),
      instanceType: ec2.InstanceType.of(ec2.InstanceClass.T4G, ec2.InstanceSize.MICRO),
      vpc,
      vpcSubnets: { subnetType: ec2.SubnetType.PRIVATE_ISOLATED },
      securityGroups: [dbSg],
      credentials: rds.Credentials.fromGeneratedSecret('stocksprout'),
      databaseName: 'stocksprout',
      allocatedStorage: 20,
      maxAllocatedStorage: 100,
      storageType: rds.StorageType.GP3,
      storageEncrypted: true,
      multiAz: false,
      backupRetention: cdk.Duration.days(7),
      deletionProtection: props.protectData,
      removalPolicy: props.protectData ? cdk.RemovalPolicy.SNAPSHOT : cdk.RemovalPolicy.DESTROY,
      cloudwatchLogsExports: ['postgresql'],
      cloudwatchLogsRetention: logs.RetentionDays.ONE_MONTH,
      autoMinorVersionUpgrade: true,
      publiclyAccessible: false,
    });

    // ------------------------------------------------------------ secrets
    const marketSecret = new secretsmanager.Secret(this, 'MarketDataSecret', {
      secretName: `${id}/market-data`,
      description: 'Market data provider API credentials (set with put-secret-value; never committed)',
      secretObjectValue: {
        ALPACA_API_KEY_ID: cdk.SecretValue.unsafePlainText('REPLACE_ME'),
        ALPACA_API_SECRET_KEY: cdk.SecretValue.unsafePlainText('REPLACE_ME'),
        MASSIVE_API_KEY: cdk.SecretValue.unsafePlainText('REPLACE_ME'),
      },
      removalPolicy: removal,
    });
    const appSecret = new secretsmanager.Secret(this, 'AppSecret', {
      secretName: `${id}/app`,
      description: 'Shared secret CloudFront adds to API requests so the API only accepts traffic via CloudFront',
      generateSecretString: { secretStringTemplate: '{}', generateStringKey: 'ORIGIN_VERIFY_SECRET', excludePunctuation: true, passwordLength: 40 },
    });

    // ------------------------------------------------------------ auth
    const userPool = new cognito.UserPool(this, 'Users', {
      userPoolName: `${id}-users`,
      selfSignUpEnabled: true,
      signInAliases: { username: true },
      autoVerify: { email: true },
      standardAttributes: { email: { required: false, mutable: true } },
      passwordPolicy: { minLength: 8, requireLowercase: true, requireDigits: true, requireUppercase: false, requireSymbols: false },
      accountRecovery: cognito.AccountRecovery.EMAIL_ONLY,
      featurePlan: cognito.FeaturePlan.ESSENTIALS,
      deletionProtection: props.protectData,
      removalPolicy: removal,
    });
    const userPoolClient = userPool.addClient('ApiClient', {
      generateSecret: false,
      authFlows: { userPassword: true },
      accessTokenValidity: cdk.Duration.hours(1),
      idTokenValidity: cdk.Duration.hours(1),
      refreshTokenValidity: cdk.Duration.days(30),
      preventUserExistenceErrors: true,
      enableTokenRevocation: true,
    });

    // ------------------------------------------------------------ Lambda functions
    const fnSg = new ec2.SecurityGroup(this, 'FnSg', { vpc, description: 'API + jobs Lambdas' });
    dbSg.addIngressRule(fnSg, ec2.Port.tcp(5432), 'Lambdas to PostgreSQL');

    const publicOrigin = props.domainName ? `https://${props.domainName}` : undefined;
    const environment: Record<string, string> = {
      NODE_ENV: 'production',
      NODE_OPTIONS: '--enable-source-maps',
      LOG_LEVEL: 'info',
      COOKIE_SECURE: 'true',
      ...(publicOrigin ? { PUBLIC_ORIGIN: publicOrigin } : { SKIP_ORIGIN_CHECK: 'true' }),
      // Behind CloudFront: XFF = client, CloudFront. Without CDN, API Gateway's sourceIp is the client.
      TRUST_PROXY_HOPS: props.cdn ? '2' : '0',
      RATE_LIMIT_MAX: '600',
      DB_NAME: 'stocksprout',
      DB_SSL: 'true',
      DB_POOL_MAX: '3',
      DB_SECRET_ARN: db.secret!.secretArn,
      MARKET_SECRET_ARN: marketSecret.secretArn,
      ...(props.cdn ? { APP_SECRET_ARN: appSecret.secretArn } : { SERVE_WEB_DIR: '/var/task/web' }),
      AUTH_DRIVER: 'cognito',
      COGNITO_USER_POOL_ID: userPool.userPoolId,
      COGNITO_CLIENT_ID: userPoolClient.userPoolClientId,
      MARKET_DATA_PROVIDER: props.marketDataProvider,
      ALPACA_FEED: props.alpacaFeed,
      ALLOW_FEED_FALLBACK: 'true',
    };
    const bundling: nodejs.BundlingOptions = {
      format: nodejs.OutputFormat.ESM,
      target: 'node22',
      minify: true,
      sourceMap: true,
      mainFields: ['module', 'main'],
      banner: "import { createRequire } from 'module'; const require = createRequire(import.meta.url);",
      externalModules: ['@aws-sdk/*', 'pg-native', 'bufferutil', 'utf-8-validate'],
      forceDockerBundling: false,
      commandHooks: {
        beforeBundling: () => [],
        beforeInstall: () => [],
        afterBundling: (inputDir: string, outputDir: string) => [
          `cp -r "${inputDir}/apps/api/src/db/migrations" "${outputDir}/migrations"`,
          ...(props.cdn ? [] : [`cp -r "${inputDir}/apps/web/out" "${outputDir}/web"`]),
        ],
      },
    };
    const fnDefaults = {
      runtime: lambda.Runtime.NODEJS_22_X,
      architecture: lambda.Architecture.ARM_64,
      entry: '',
      projectRoot: ROOT,
      depsLockFilePath: join(ROOT, 'pnpm-lock.yaml'),
      vpc,
      vpcSubnets: { subnetType: ec2.SubnetType.PRIVATE_WITH_EGRESS },
      securityGroups: [fnSg],
      environment,
      bundling,
      tracing: lambda.Tracing.DISABLED,
    };

    const apiLogs = new logs.LogGroup(this, 'ApiFnLogs', { retention: logs.RetentionDays.ONE_MONTH, removalPolicy: cdk.RemovalPolicy.DESTROY });
    const apiFn = new nodejs.NodejsFunction(this, 'ApiFn', {
      ...fnDefaults,
      entry: join(ROOT, 'apps/api/src/lambda.ts'),
      handler: 'api',
      memorySize: 1024,
      timeout: cdk.Duration.seconds(29),
      logGroup: apiLogs,
      description: 'StockSprout REST API (Fastify)',
    });

    const jobsLogs = new logs.LogGroup(this, 'JobsFnLogs', { retention: logs.RetentionDays.ONE_MONTH, removalPolicy: cdk.RemovalPolicy.DESTROY });
    const jobsFn = new nodejs.NodejsFunction(this, 'JobsFn', {
      ...fnDefaults,
      entry: join(ROOT, 'apps/api/src/jobs.ts'),
      handler: 'tick',
      memorySize: 512,
      timeout: cdk.Duration.seconds(65),
      reservedConcurrentExecutions: 1, // never overlap matcher runs
      logGroup: jobsLogs,
      description: 'StockSprout scheduled jobs: limit-order matching, expiries, end-of-day snapshots',
    });
    new events.Rule(this, 'JobsSchedule', {
      schedule: events.Schedule.rate(cdk.Duration.minutes(1)),
      targets: [new eventTargets.LambdaFunction(jobsFn, { retryAttempts: 0 })],
    });

    for (const fn of [apiFn, jobsFn]) {
      db.secret!.grantRead(fn);
      marketSecret.grantRead(fn);
      appSecret.grantRead(fn);
      fn.addToRolePolicy(new iam.PolicyStatement({
        actions: ['cognito-idp:AdminCreateUser', 'cognito-idp:AdminSetUserPassword', 'cognito-idp:AdminDeleteUser'],
        resources: [userPool.userPoolArn],
      }));
    }

    const httpApi = new apigw.HttpApi(this, 'HttpApi', {
      apiName: `${id}-api`,
      description: 'StockSprout API (only reachable usefully via CloudFront; requests without the origin secret are rejected)',
      defaultIntegration: new apigwInt.HttpLambdaIntegration('ApiIntegration', apiFn, { payloadFormatVersion: apigw.PayloadFormatVersion.VERSION_2_0 }),
      createDefaultStage: true,
    });
    const stage = httpApi.defaultStage!.node.defaultChild as apigw.CfnStage;
    stage.defaultRouteSettings = { throttlingBurstLimit: 200, throttlingRateLimit: 100 };

    let siteUrl = httpApi.apiEndpoint;
    if (props.cdn) {
      // ------------------------------------------------------------ static site + CDN
      const siteBucket = new s3.Bucket(this, 'Site', {
        blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
        encryption: s3.BucketEncryption.S3_MANAGED,
        enforceSSL: true,
        removalPolicy: cdk.RemovalPolicy.DESTROY,
        autoDeleteObjects: true,
      });

      let zone: route53.IHostedZone | undefined;
      let certificate: acm.ICertificate | undefined;
      if (props.domainName) {
        zone = route53.HostedZone.fromLookup(this, 'Zone', { domainName: props.hostedZoneName ?? props.domainName });
        certificate = new acm.Certificate(this, 'Cert', { domainName: props.domainName, validation: acm.CertificateValidation.fromDns(zone) });
      }

      const managed = (name: string, priority: number, ruleName: string): wafv2.CfnWebACL.RuleProperty => ({
        name, priority, overrideAction: { none: {} },
        statement: { managedRuleGroupStatement: { vendorName: 'AWS', name: ruleName } },
        visibilityConfig: { cloudWatchMetricsEnabled: true, metricName: name, sampledRequestsEnabled: true },
      });
      const waf = new wafv2.CfnWebACL(this, 'Waf', {
        scope: 'CLOUDFRONT',
        defaultAction: { allow: {} },
        visibilityConfig: { cloudWatchMetricsEnabled: true, metricName: 'stocksprout-waf', sampledRequestsEnabled: true },
        rules: [
          {
            name: 'RateLimitPerIp', priority: 0, action: { block: {} },
            statement: { rateBasedStatement: { limit: 3000, aggregateKeyType: 'IP' } },
            visibilityConfig: { cloudWatchMetricsEnabled: true, metricName: 'RateLimitPerIp', sampledRequestsEnabled: true },
          },
          {
            name: 'RateLimitAuth', priority: 1, action: { block: {} },
            statement: { rateBasedStatement: { limit: 100, aggregateKeyType: 'IP', scopeDownStatement: {
              byteMatchStatement: { fieldToMatch: { uriPath: {} }, positionalConstraint: 'STARTS_WITH', searchString: '/api/auth/', textTransformations: [{ priority: 0, type: 'NONE' }] },
            } } },
            visibilityConfig: { cloudWatchMetricsEnabled: true, metricName: 'RateLimitAuth', sampledRequestsEnabled: true },
          },
          managed('IpReputation', 2, 'AWSManagedRulesAmazonIpReputationList'),
          managed('CommonRules', 3, 'AWSManagedRulesCommonRuleSet'),
          managed('KnownBadInputs', 4, 'AWSManagedRulesKnownBadInputsRuleSet'),
        ],
      });

      const rewrite = new cloudfront.Function(this, 'PrettyUrls', {
        runtime: cloudfront.FunctionRuntime.JS_2_0,
        code: cloudfront.FunctionCode.fromInline(
          "function handler(event){var r=event.request;var u=r.uri;if(u.endsWith('/')){r.uri=u+'index.html';}else if(u.lastIndexOf('.')<u.lastIndexOf('/')){r.uri=u+'/index.html';}return r;}",
        ),
      });
      const securityHeaders = new cloudfront.ResponseHeadersPolicy(this, 'SecurityHeaders', {
        securityHeadersBehavior: {
          contentSecurityPolicy: {
            override: true,
            contentSecurityPolicy: "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'",
          },
          strictTransportSecurity: { override: true, accessControlMaxAge: cdk.Duration.days(365), includeSubdomains: true },
          contentTypeOptions: { override: true },
          frameOptions: { override: true, frameOption: cloudfront.HeadersFrameOption.DENY },
          referrerPolicy: { override: true, referrerPolicy: cloudfront.HeadersReferrerPolicy.STRICT_ORIGIN_WHEN_CROSS_ORIGIN },
        },
      });
      const apiOrigin = new origins.HttpOrigin(`${httpApi.apiId}.execute-api.${this.region}.amazonaws.com`, {
        protocolPolicy: cloudfront.OriginProtocolPolicy.HTTPS_ONLY,
        customHeaders: { 'x-origin-verify': appSecret.secretValueFromJson('ORIGIN_VERIFY_SECRET').unsafeUnwrap() },
        readTimeout: cdk.Duration.seconds(30),
      });
      const distribution = new cloudfront.Distribution(this, 'Cdn', {
        comment: 'StockSprout',
        defaultRootObject: 'index.html',
        domainNames: props.domainName ? [props.domainName] : undefined,
        certificate,
        minimumProtocolVersion: certificate ? cloudfront.SecurityPolicyProtocol.TLS_V1_2_2021 : undefined,
        httpVersion: cloudfront.HttpVersion.HTTP2_AND_3,
        priceClass: cloudfront.PriceClass.PRICE_CLASS_100,
        webAclId: waf.attrArn,
        defaultBehavior: {
          origin: origins.S3BucketOrigin.withOriginAccessControl(siteBucket),
          viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
          cachePolicy: cloudfront.CachePolicy.CACHING_OPTIMIZED,
          responseHeadersPolicy: securityHeaders,
          functionAssociations: [{ function: rewrite, eventType: cloudfront.FunctionEventType.VIEWER_REQUEST }],
        },
        additionalBehaviors: {
          '/api/*': {
            origin: apiOrigin,
            viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.HTTPS_ONLY,
            allowedMethods: cloudfront.AllowedMethods.ALLOW_ALL,
            cachePolicy: cloudfront.CachePolicy.CACHING_DISABLED,
            originRequestPolicy: cloudfront.OriginRequestPolicy.ALL_VIEWER_EXCEPT_HOST_HEADER,
            responseHeadersPolicy: securityHeaders,
          },
        },
        errorResponses: [{ httpStatus: 403, responseHttpStatus: 404, responsePagePath: '/404.html', ttl: cdk.Duration.minutes(1) }],
      });
      siteUrl = publicOrigin ?? `https://${distribution.distributionDomainName}`;
      new cdk.CfnOutput(this, 'CloudFrontDomain', { value: distribution.distributionDomainName });

      if (zone && props.domainName) {
        new route53.ARecord(this, 'AliasA', { zone, recordName: props.domainName, target: route53.RecordTarget.fromAlias(new targets.CloudFrontTarget(distribution)) });
        new route53.AaaaRecord(this, 'AliasAAAA', { zone, recordName: props.domainName, target: route53.RecordTarget.fromAlias(new targets.CloudFrontTarget(distribution)) });
      }

      new s3deploy.BucketDeployment(this, 'DeploySite', {
        sources: [s3deploy.Source.asset(join(ROOT, 'apps', 'web', 'out'))],
        destinationBucket: siteBucket,
        distribution,
        distributionPaths: ['/*'],
        memoryLimit: 512,
      });

    }

    // ------------------------------------------------------------ monitoring
    const topic = new sns.Topic(this, 'Alerts');
    if (props.alertEmail) topic.addSubscription(new subs.EmailSubscription(props.alertEmail));
    const alarm = (aid: string, metric: cloudwatch.IMetric, threshold: number, desc: string, op = cloudwatch.ComparisonOperator.GREATER_THAN_OR_EQUAL_TO_THRESHOLD) =>
      new cloudwatch.Alarm(this, aid, { metric, threshold, evaluationPeriods: 2, comparisonOperator: op, alarmDescription: desc, treatMissingData: cloudwatch.TreatMissingData.NOT_BREACHING })
        .addAlarmAction(new cwActions.SnsAction(topic));
    alarm('ApiErrors', apiFn.metricErrors({ period: cdk.Duration.minutes(5) }), 5, 'API Lambda errors');
    alarm('Api5xx', httpApi.metricServerError({ period: cdk.Duration.minutes(5) }), 10, 'API 5xx responses');
    alarm('JobsErrors', jobsFn.metricErrors({ period: cdk.Duration.minutes(5) }), 3, 'Jobs Lambda errors');
    alarm('DbCpu', db.metricCPUUtilization({ period: cdk.Duration.minutes(5) }), 80, 'Database CPU high');
    alarm('DbStorage', db.metricFreeStorageSpace({ period: cdk.Duration.minutes(5) }), 2 * 1024 ** 3, 'Database storage low', cloudwatch.ComparisonOperator.LESS_THAN_THRESHOLD);

    // ------------------------------------------------------------ outputs
    new cdk.CfnOutput(this, 'SiteUrl', { value: siteUrl });
    new cdk.CfnOutput(this, 'MarketDataSecretName', { value: marketSecret.secretName });
    new cdk.CfnOutput(this, 'ApiFunctionName', { value: apiFn.functionName });
    new cdk.CfnOutput(this, 'JobsFunctionName', { value: jobsFn.functionName });
    new cdk.CfnOutput(this, 'UserPoolId', { value: userPool.userPoolId });
    new cdk.CfnOutput(this, 'ApiLogGroup', { value: apiLogs.logGroupName });
  }
}
