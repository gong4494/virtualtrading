import { join } from 'node:path';
import * as cdk from 'aws-cdk-lib';
import { Construct } from 'constructs';
import * as acm from 'aws-cdk-lib/aws-certificatemanager';
import * as cloudfront from 'aws-cdk-lib/aws-cloudfront';
import * as origins from 'aws-cdk-lib/aws-cloudfront-origins';
import * as cloudwatch from 'aws-cdk-lib/aws-cloudwatch';
import * as cwActions from 'aws-cdk-lib/aws-cloudwatch-actions';
import * as cognito from 'aws-cdk-lib/aws-cognito';
import * as ec2 from 'aws-cdk-lib/aws-ec2';
import * as ecrAssets from 'aws-cdk-lib/aws-ecr-assets';
import * as ecs from 'aws-cdk-lib/aws-ecs';
import * as elbv2 from 'aws-cdk-lib/aws-elasticloadbalancingv2';
import * as iam from 'aws-cdk-lib/aws-iam';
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
  /** Optional custom domain, e.g. "app.example.com" (needs a Route 53 hosted zone). */
  domainName?: string;
  hostedZoneName?: string;
  alertEmail?: string;
  marketDataProvider: 'alpaca' | 'massive';
  alpacaFeed: 'sip' | 'iex' | 'delayed_sip';
  /** Set false for throwaway test stacks so the database can be deleted. */
  protectData: boolean;
  cpuArch: 'arm64' | 'x86_64';
  availabilityZones: string[];
}

const ROOT = join(__dirname, '..', '..');

/**
 * StockSprout production stack (single region, us-east-1):
 *
 *   Browser ──HTTPS──► CloudFront (+WAF) ──► S3 (static Next.js export)
 *                          │  /api/*, /ws
 *                          ▼  (CloudFront VPC origin – private, no public ALB)
 *                    internal ALB ──► ECS Fargate (Node API + market-data stream)
 *                                         │            │
 *                                  RDS PostgreSQL   Secrets Manager / Cognito
 */
export class StockSproutStack extends cdk.Stack {
  constructor(scope: Construct, id: string, props: StockSproutProps) {
    super(scope, id, props);
    const removal = props.protectData ? cdk.RemovalPolicy.RETAIN : cdk.RemovalPolicy.DESTROY;

    // ------------------------------------------------------------ network
    // No NAT gateway (saves ~$33/month): tasks run in public subnets with a
    // public IP for outbound calls to the market data provider; inbound traffic
    // is only allowed from the internal load balancer.
    const vpc = new ec2.Vpc(this, 'Vpc', {
      // Explicit AZs avoid a synth-time account lookup; override with -c azs=us-east-1c,us-east-1d
      availabilityZones: props.availabilityZones,
      natGateways: 0,
      subnetConfiguration: [
        { name: 'public', subnetType: ec2.SubnetType.PUBLIC, cidrMask: 24 },
        { name: 'private', subnetType: ec2.SubnetType.PRIVATE_ISOLATED, cidrMask: 24 },
      ],
    });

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
      deleteAutomatedBackups: false,
      deletionProtection: props.protectData,
      removalPolicy: props.protectData ? cdk.RemovalPolicy.SNAPSHOT : cdk.RemovalPolicy.DESTROY,
      cloudwatchLogsExports: ['postgresql'],
      cloudwatchLogsRetention: logs.RetentionDays.ONE_MONTH,
      autoMinorVersionUpgrade: true,
      publiclyAccessible: false,
    });

    // ------------------------------------------------------------ secrets
    // Created with placeholders; the operator stores the real keys with
    // `aws secretsmanager put-secret-value` (see docs/DEPLOYMENT.md). Never committed to git.
    const marketSecret = new secretsmanager.Secret(this, 'MarketDataSecret', {
      secretName: `${id}/market-data`,
      description: 'Market data provider API credentials for StockSprout',
      secretObjectValue: {
        ALPACA_API_KEY_ID: cdk.SecretValue.unsafePlainText('REPLACE_ME'),
        ALPACA_API_SECRET_KEY: cdk.SecretValue.unsafePlainText('REPLACE_ME'),
        MASSIVE_API_KEY: cdk.SecretValue.unsafePlainText('REPLACE_ME'),
      },
      removalPolicy: removal,
    });

    // ------------------------------------------------------------ auth
    const userPool = new cognito.UserPool(this, 'Users', {
      userPoolName: `${id}-users`,
      selfSignUpEnabled: true, // parents sign up (via the API); children are created by parents with AdminCreateUser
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

    // ------------------------------------------------------------ load balancer (internal)
    const albSg = new ec2.SecurityGroup(this, 'AlbSg', { vpc, description: 'Internal ALB, reachable only from CloudFront VPC origin ENIs' });
    albSg.addIngressRule(ec2.Peer.ipv4(vpc.vpcCidrBlock), ec2.Port.tcp(80), 'CloudFront VPC origin');
    const alb = new elbv2.ApplicationLoadBalancer(this, 'Alb', {
      vpc,
      internetFacing: false,
      vpcSubnets: { subnetType: ec2.SubnetType.PRIVATE_ISOLATED },
      securityGroup: albSg,
      idleTimeout: cdk.Duration.seconds(300), // long-lived WebSockets
      dropInvalidHeaderFields: true,
    });

    // ------------------------------------------------------------ static site
    const siteBucket = new s3.Bucket(this, 'Site', {
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      encryption: s3.BucketEncryption.S3_MANAGED,
      enforceSSL: true,
      removalPolicy: cdk.RemovalPolicy.DESTROY,
      autoDeleteObjects: true,
    });

    // ------------------------------------------------------------ certificate / domain
    let zone: route53.IHostedZone | undefined;
    let certificate: acm.ICertificate | undefined;
    if (props.domainName) {
      zone = route53.HostedZone.fromLookup(this, 'Zone', { domainName: props.hostedZoneName ?? props.domainName });
      certificate = new acm.Certificate(this, 'Cert', { domainName: props.domainName, validation: acm.CertificateValidation.fromDns(zone) });
    }

    // ------------------------------------------------------------ WAF (CloudFront scope ⇒ us-east-1)
    const rule = (name: string, priority: number, vendor: string, ruleName: string): wafv2.CfnWebACL.RuleProperty => ({
      name, priority, overrideAction: { none: {} },
      statement: { managedRuleGroupStatement: { vendorName: vendor, name: ruleName } },
      visibilityConfig: { cloudWatchMetricsEnabled: true, metricName: name, sampledRequestsEnabled: true },
    });
    const waf = new wafv2.CfnWebACL(this, 'Waf', {
      scope: 'CLOUDFRONT',
      defaultAction: { allow: {} },
      visibilityConfig: { cloudWatchMetricsEnabled: true, metricName: 'stocksprout-waf', sampledRequestsEnabled: true },
      rules: [
        {
          name: 'RateLimitPerIp', priority: 0, action: { block: {} },
          statement: { rateBasedStatement: { limit: 2000, aggregateKeyType: 'IP' } },
          visibilityConfig: { cloudWatchMetricsEnabled: true, metricName: 'RateLimitPerIp', sampledRequestsEnabled: true },
        },
        {
          name: 'RateLimitAuth', priority: 1, action: { block: {} },
          statement: { rateBasedStatement: { limit: 100, aggregateKeyType: 'IP', scopeDownStatement: {
            byteMatchStatement: { fieldToMatch: { uriPath: {} }, positionalConstraint: 'STARTS_WITH', searchString: '/api/auth/', textTransformations: [{ priority: 0, type: 'NONE' }] },
          } } },
          visibilityConfig: { cloudWatchMetricsEnabled: true, metricName: 'RateLimitAuth', sampledRequestsEnabled: true },
        },
        rule('IpReputation', 2, 'AWS', 'AWSManagedRulesAmazonIpReputationList'),
        rule('CommonRules', 3, 'AWS', 'AWSManagedRulesCommonRuleSet'),
        rule('KnownBadInputs', 4, 'AWS', 'AWSManagedRulesKnownBadInputsRuleSet'),
      ],
    });

    // ------------------------------------------------------------ CloudFront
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
          contentSecurityPolicy: "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self' wss:; frame-ancestors 'none'; base-uri 'self'; form-action 'self'",
        },
        strictTransportSecurity: { override: true, accessControlMaxAge: cdk.Duration.days(365), includeSubdomains: true },
        contentTypeOptions: { override: true },
        frameOptions: { override: true, frameOption: cloudfront.HeadersFrameOption.DENY },
        referrerPolicy: { override: true, referrerPolicy: cloudfront.HeadersReferrerPolicy.STRICT_ORIGIN_WHEN_CROSS_ORIGIN },
      },
    });
    const apiOrigin = origins.VpcOrigin.withApplicationLoadBalancer(alb, {
      httpPort: 80,
      protocolPolicy: cloudfront.OriginProtocolPolicy.HTTP_ONLY,
      readTimeout: cdk.Duration.seconds(60),
      keepaliveTimeout: cdk.Duration.seconds(60),
    });
    const apiBehavior: cloudfront.BehaviorOptions = {
      origin: apiOrigin,
      viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.HTTPS_ONLY,
      allowedMethods: cloudfront.AllowedMethods.ALLOW_ALL,
      cachePolicy: cloudfront.CachePolicy.CACHING_DISABLED,
      originRequestPolicy: cloudfront.OriginRequestPolicy.ALL_VIEWER_EXCEPT_HOST_HEADER,
      responseHeadersPolicy: securityHeaders,
    };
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
      additionalBehaviors: { '/api/*': apiBehavior, '/ws': apiBehavior },
      errorResponses: [{ httpStatus: 403, responseHttpStatus: 404, responsePagePath: '/404.html', ttl: cdk.Duration.minutes(1) }],
    });
    const publicOrigin = props.domainName ? `https://${props.domainName}` : `https://${distribution.distributionDomainName}`;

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

    // ------------------------------------------------------------ API service
    const cluster = new ecs.Cluster(this, 'Cluster', { vpc, containerInsightsV2: ecs.ContainerInsights.DISABLED });
    const logGroup = new logs.LogGroup(this, 'ApiLogs', { retention: logs.RetentionDays.ONE_MONTH, removalPolicy: cdk.RemovalPolicy.DESTROY });
    const arm = props.cpuArch === 'arm64';
    const task = new ecs.FargateTaskDefinition(this, 'ApiTask', {
      cpu: 512,
      memoryLimitMiB: 1024,
      runtimePlatform: { cpuArchitecture: arm ? ecs.CpuArchitecture.ARM64 : ecs.CpuArchitecture.X86_64, operatingSystemFamily: ecs.OperatingSystemFamily.LINUX },
    });
    task.addToTaskRolePolicy(new iam.PolicyStatement({
      actions: ['cognito-idp:AdminCreateUser', 'cognito-idp:AdminSetUserPassword', 'cognito-idp:AdminDeleteUser'],
      resources: [userPool.userPoolArn],
    }));
    task.addContainer('api', {
      image: ecs.ContainerImage.fromAsset(ROOT, {
        file: 'apps/api/Dockerfile',
        platform: arm ? ecrAssets.Platform.LINUX_ARM64 : ecrAssets.Platform.LINUX_AMD64,
        exclude: ['**/node_modules', '**/.next', 'apps/web/out', '**/cdk.out', '.git', 'e2e'],
      }),
      portMappings: [{ containerPort: 4000 }],
      logging: ecs.LogDrivers.awsLogs({ logGroup, streamPrefix: 'api' }),
      environment: {
        NODE_ENV: 'production',
        PORT: '4000',
        LOG_LEVEL: 'info',
        PUBLIC_ORIGIN: publicOrigin,
        TRUST_PROXY_HOPS: '2', // CloudFront + ALB
        DB_HOST: db.dbInstanceEndpointAddress,
        DB_PORT: db.dbInstanceEndpointPort,
        DB_NAME: 'stocksprout',
        DB_SSL: 'true',
        AUTH_DRIVER: 'cognito',
        COGNITO_USER_POOL_ID: userPool.userPoolId,
        COGNITO_CLIENT_ID: userPoolClient.userPoolClientId,
        AWS_REGION: this.region,
        MARKET_DATA_PROVIDER: props.marketDataProvider,
        ALPACA_FEED: props.alpacaFeed,
        ALLOW_FEED_FALLBACK: 'true',
      },
      secrets: {
        DB_USER: ecs.Secret.fromSecretsManager(db.secret!, 'username'),
        DB_PASSWORD: ecs.Secret.fromSecretsManager(db.secret!, 'password'),
        ALPACA_API_KEY_ID: ecs.Secret.fromSecretsManager(marketSecret, 'ALPACA_API_KEY_ID'),
        ALPACA_API_SECRET_KEY: ecs.Secret.fromSecretsManager(marketSecret, 'ALPACA_API_SECRET_KEY'),
        MASSIVE_API_KEY: ecs.Secret.fromSecretsManager(marketSecret, 'MASSIVE_API_KEY'),
      },
      healthCheck: {
        command: ['CMD-SHELL', "node -e \"fetch('http://127.0.0.1:4000/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))\""],
        interval: cdk.Duration.seconds(30),
        startPeriod: cdk.Duration.seconds(30),
      },
    });

    const appSg = new ec2.SecurityGroup(this, 'AppSg', { vpc, description: 'API tasks' });
    appSg.addIngressRule(albSg, ec2.Port.tcp(4000), 'from ALB only');
    dbSg.addIngressRule(appSg, ec2.Port.tcp(5432), 'API to PostgreSQL');

    // One task: it owns the single upstream market-data WebSocket (providers limit
    // concurrent connections per key). The limit-order matcher is safe to scale
    // (row locks), so more tasks can be added if the stream moves to its own service.
    const service = new ecs.FargateService(this, 'Api', {
      cluster,
      taskDefinition: task,
      desiredCount: 1,
      assignPublicIp: true,
      vpcSubnets: { subnetType: ec2.SubnetType.PUBLIC },
      securityGroups: [appSg],
      circuitBreaker: { enable: true, rollback: true },
      minHealthyPercent: 100,
      maxHealthyPercent: 200,
      enableExecuteCommand: false,
    });

    const listener = alb.addListener('Http', { port: 80, open: false });
    const tg = listener.addTargets('Api', {
      port: 4000,
      protocol: elbv2.ApplicationProtocol.HTTP,
      targets: [service],
      healthCheck: { path: '/api/health', healthyHttpCodes: '200', interval: cdk.Duration.seconds(15) },
      deregistrationDelay: cdk.Duration.seconds(20),
    });

    // ------------------------------------------------------------ monitoring
    const topic = new sns.Topic(this, 'Alerts');
    if (props.alertEmail) topic.addSubscription(new subs.EmailSubscription(props.alertEmail));
    const alarm = (id: string, metric: cloudwatch.IMetric, threshold: number, desc: string, op = cloudwatch.ComparisonOperator.GREATER_THAN_OR_EQUAL_TO_THRESHOLD) =>
      new cloudwatch.Alarm(this, id, { metric, threshold, evaluationPeriods: 2, comparisonOperator: op, alarmDescription: desc, treatMissingData: cloudwatch.TreatMissingData.NOT_BREACHING })
        .addAlarmAction(new cwActions.SnsAction(topic));
    alarm('Api5xx', alb.metrics.httpCodeTarget(elbv2.HttpCodeTarget.TARGET_5XX_COUNT, { period: cdk.Duration.minutes(5) }), 10, 'API 5xx errors');
    alarm('ApiUnhealthy', tg.metrics.unhealthyHostCount({ period: cdk.Duration.minutes(1) }), 1, 'API task unhealthy');
    alarm('DbCpu', db.metricCPUUtilization({ period: cdk.Duration.minutes(5) }), 80, 'Database CPU high');
    alarm('DbStorage', db.metricFreeStorageSpace({ period: cdk.Duration.minutes(5) }), 2 * 1024 ** 3, 'Database storage low', cloudwatch.ComparisonOperator.LESS_THAN_THRESHOLD);
    const feedDown = new logs.MetricFilter(this, 'FeedErrors', {
      logGroup, metricNamespace: 'StockSprout', metricName: 'MarketStreamErrors',
      filterPattern: logs.FilterPattern.literal('"market stream status"'), metricValue: '1',
    });
    alarm('MarketStream', feedDown.metric({ period: cdk.Duration.minutes(5), statistic: 'Sum' }), 20, 'Market data stream errors');

    // ------------------------------------------------------------ outputs
    new cdk.CfnOutput(this, 'SiteUrl', { value: publicOrigin });
    new cdk.CfnOutput(this, 'CloudFrontDomain', { value: distribution.distributionDomainName });
    new cdk.CfnOutput(this, 'MarketDataSecretName', { value: marketSecret.secretName });
    new cdk.CfnOutput(this, 'ClusterName', { value: cluster.clusterName });
    new cdk.CfnOutput(this, 'ServiceName', { value: service.serviceName });
    new cdk.CfnOutput(this, 'UserPoolId', { value: userPool.userPoolId });
    new cdk.CfnOutput(this, 'ApiLogGroup', { value: logGroup.logGroupName });
  }
}
