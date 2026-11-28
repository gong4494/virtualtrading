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

/**
 * While market data is not verified (e.g. keys not stored yet, or just updated),
 * re-read the market-data secret at most once a minute and re-verify, so new keys
 * take effect without restarting the Lambda.
 */
let lastRefresh = 0;
export async function refreshMarketKeysIfNeeded(ctx: {
  cfg: { ALPACA_API_KEY_ID?: string; ALPACA_API_SECRET_KEY?: string; MASSIVE_API_KEY?: string };
  market: { feed: { verified: boolean }; verify: () => Promise<unknown>; loadAssets: () => Promise<void> };
}, env: NodeJS.ProcessEnv = process.env): Promise<void> {
  if (ctx.market.feed.verified || !env.MARKET_SECRET_ARN || Date.now() - lastRefresh < 60_000) return;
  lastRefresh = Date.now();
  try {
    await loadSecretsIntoEnv(env);
    const clean = (v?: string) => (v && v !== 'REPLACE_ME' ? v : undefined);
    ctx.cfg.ALPACA_API_KEY_ID = clean(env.ALPACA_API_KEY_ID);
    ctx.cfg.ALPACA_API_SECRET_KEY = clean(env.ALPACA_API_SECRET_KEY);
    ctx.cfg.MASSIVE_API_KEY = clean(env.MASSIVE_API_KEY);
    await ctx.market.verify();
    if (ctx.market.feed.verified) await ctx.market.loadAssets();
  } catch (e) {
    console.warn('market key refresh failed', (e as Error).message);
  }
}
