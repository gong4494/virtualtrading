import { z } from 'zod';

const bool = (def: boolean) =>
  z
    .string()
    .optional()
    .transform((v) => (v === undefined || v === '' ? def : ['1', 'true', 'yes', 'on'].includes(v.toLowerCase())));

/** Secrets created by CDK start as this placeholder until the operator sets them. */
export const PLACEHOLDER = 'REPLACE_ME';
const secret = z
  .string()
  .optional()
  .transform((v) => (!v || v === PLACEHOLDER ? undefined : v));

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().default(4000),
  HOST: z.string().default('0.0.0.0'),
  LOG_LEVEL: z.string().default('info'),
  /** Public origin of the website, e.g. https://d123.cloudfront.net. Used for cookies & origin checks. */
  PUBLIC_ORIGIN: z.string().default('http://localhost:3000'),
  /** Skip the Origin header comparison (CSRF header check still applies). */
  SKIP_ORIGIN_CHECK: bool(false),
  /** Number of proxies in front of the app (CloudFront + ALB = 2). Used to derive the real client IP safely. */
  TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(5).default(0),
  /** Force Secure cookies (set when behind HTTPS but PUBLIC_ORIGIN is unknown, e.g. Lambda behind CloudFront). */
  COOKIE_SECURE: bool(false),
  /** If set, every /api request must carry header x-origin-verify with this value (only CloudFront adds it). */
  ORIGIN_VERIFY_SECRET: secret,
  /** Requests per minute per client IP across the API (WAF adds an edge limit too). */
  RATE_LIMIT_MAX: z.coerce.number().default(300),
  /** If set, the API also serves the statically exported web app from this directory. */
  SERVE_WEB_DIR: z.string().optional(),

  DATABASE_URL: z.string().optional(),
  DB_HOST: z.string().optional(),
  DB_PORT: z.coerce.number().default(5432),
  DB_USER: z.string().optional(),
  DB_PASSWORD: z.string().optional(),
  DB_NAME: z.string().default('stocksprout'),
  DB_SSL: bool(false),
  DB_POOL_MAX: z.coerce.number().default(10),

  AUTH_DRIVER: z.enum(['local', 'cognito']).default('local'),
  SESSION_SECRET: secret,
  COGNITO_USER_POOL_ID: z.string().optional(),
  COGNITO_CLIENT_ID: z.string().optional(),
  AWS_REGION: z.string().default('us-east-1'),

  MARKET_DATA_PROVIDER: z.enum(['alpaca', 'massive', 'none', 'test']).default('alpaca'),
  ALPACA_API_KEY_ID: secret,
  ALPACA_API_SECRET_KEY: secret,
  /** Requested feed. The entitlement actually granted is verified at startup. */
  ALPACA_FEED: z.enum(['sip', 'iex', 'delayed_sip']).default('sip'),
  ALPACA_DATA_URL: z.string().default('https://data.alpaca.markets'),
  ALPACA_TRADING_URL: z.string().default('https://paper-api.alpaca.markets'),
  ALPACA_STREAM_URL: z.string().default('wss://stream.data.alpaca.markets'),
  MASSIVE_API_KEY: secret,
  MASSIVE_FEED: z.enum(['realtime', 'delayed']).default('realtime'),
  MASSIVE_REST_URL: z.string().default('https://api.massive.com'),
  MASSIVE_STREAM_URL: z.string().default('wss://socket.massive.com/stocks'),
  MASSIVE_DELAYED_STREAM_URL: z.string().default('wss://delayed.massive.com/stocks'),
  /**
   * When the requested real-time SIP entitlement is not available, fall back to
   * the best feed the key IS entitled to (IEX real-time or 15-min delayed SIP).
   * The fallback is always labelled in the UI — it is never silent.
   */
  ALLOW_FEED_FALLBACK: bool(true),
  STREAM_MAX_SYMBOLS: z.coerce.number().default(30),
  POLL_INTERVAL_MS: z.coerce.number().default(3000),
  /** Max age of a quote (seconds) that may be used to execute a market order during market hours. */
  MAX_QUOTE_AGE_SECONDS: z.coerce.number().default(120),

  EXEC_SLIPPAGE_BPS: z.coerce.number().min(0).max(500).default(5),
  /** Spread assumed when the provider has no usable bid/ask (basis points of price). */
  EXEC_DEFAULT_SPREAD_BPS: z.coerce.number().min(0).max(1000).default(10),
  /** Ignore bid/ask when the quoted spread is wider than this % of price (stale/odd quotes). */
  EXEC_MAX_SPREAD_PCT: z.coerce.number().default(2),
  MATCHER_INTERVAL_MS: z.coerce.number().default(2000),
  DEFAULT_STARTING_BALANCE: z.coerce.number().default(100_000),
  GTC_MAX_DAYS: z.coerce.number().default(90),
});

export type Config = z.infer<typeof schema>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const cfg = schema.parse(env);
  if (cfg.MARKET_DATA_PROVIDER === 'test' && cfg.NODE_ENV !== 'test') {
    throw new Error('MARKET_DATA_PROVIDER=test is only allowed when NODE_ENV=test');
  }
  if (cfg.AUTH_DRIVER === 'local' && !cfg.SESSION_SECRET) {
    if (cfg.NODE_ENV === 'production') throw new Error('SESSION_SECRET is required for AUTH_DRIVER=local in production');
    cfg.SESSION_SECRET = 'dev-only-insecure-session-secret-change-me';
  }
  if (cfg.AUTH_DRIVER === 'cognito' && (!cfg.COGNITO_USER_POOL_ID || !cfg.COGNITO_CLIENT_ID)) {
    throw new Error('COGNITO_USER_POOL_ID and COGNITO_CLIENT_ID are required for AUTH_DRIVER=cognito');
  }
  return cfg;
}

export function databaseUrl(cfg: Config): string {
  if (cfg.DATABASE_URL) return cfg.DATABASE_URL;
  if (!cfg.DB_HOST || !cfg.DB_USER) throw new Error('Set DATABASE_URL or DB_HOST/DB_USER/DB_PASSWORD');
  const pw = encodeURIComponent(cfg.DB_PASSWORD ?? '');
  return `postgres://${encodeURIComponent(cfg.DB_USER)}:${pw}@${cfg.DB_HOST}:${cfg.DB_PORT}/${cfg.DB_NAME}`;
}
