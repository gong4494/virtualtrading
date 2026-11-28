import { GetSecretValueCommand, SecretsManagerClient } from '@aws-sdk/client-secrets-manager';

/**
 * On Lambda, secrets are read from Secrets Manager at cold start (not baked
 * into environment variables or the deployment package).
 *  - MARKET_SECRET_ARN: {ALPACA_API_KEY_ID, ALPACA_API_SECRET_KEY, MASSIVE_API_KEY}
 *  - APP_SECRET_ARN: {ORIGIN_VERIFY_SECRET}
 */
export async function loadSecretsIntoEnv(env: NodeJS.ProcessEnv = process.env): Promise<void> {
  const client = new SecretsManagerClient({});
  const read = async (arn?: string) => {
    if (!arn) return {} as Record<string, string>;
    const r = await client.send(new GetSecretValueCommand({ SecretId: arn }));
    return JSON.parse(r.SecretString ?? '{}') as Record<string, string>;
  };
  const [market, app] = await Promise.all([read(env.MARKET_SECRET_ARN), read(env.APP_SECRET_ARN)]);
  for (const k of ['ALPACA_API_KEY_ID', 'ALPACA_API_SECRET_KEY', 'MASSIVE_API_KEY'] as const) if (market[k]) env[k] = market[k];
  if (app.ORIGIN_VERIFY_SECRET) env.ORIGIN_VERIFY_SECRET = app.ORIGIN_VERIFY_SECRET;
}
