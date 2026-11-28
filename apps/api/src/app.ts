import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import Fastify, { type FastifyInstance } from 'fastify';
import cookie from '@fastify/cookie';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import websocket from '@fastify/websocket';
import fastifyStatic from '@fastify/static';
import { ZodError } from 'zod';
import { databaseUrl, type Config } from './config.js';
import { createPool, type Db } from './db/pool.js';
import { migrate } from './db/migrate.js';
import { createAuthDriver, type AuthDriver } from './auth/drivers.js';
import { Sessions } from './auth/session.js';
import { AppEvents } from './lib/events.js';
import { AppError } from './lib/errors.js';
import { MarketCalendar } from './market/calendar.js';
import { createProvider } from './market/factory.js';
import { MarketDataService } from './market/service.js';
import type { MarketDataProvider } from './market/types.js';
import { TestProvider } from './market/test-provider.js';
import { TradingEngine } from './trading/engine.js';
import { PortfolioService } from './portfolio/service.js';
import { GamificationService } from './gamification/service.js';
import type { AppContext } from './context.js';
import { registerAuthRoutes } from './routes/auth.js';
import { registerFamilyRoutes } from './routes/family.js';
import { registerTradingRoutes } from './routes/trading.js';
import { registerMarketRoutes } from './routes/market.js';
import { registerWebSocket } from './routes/ws.js';

export interface BuildOptions {
  db?: Db;
  provider?: MarketDataProvider;
  auth?: AuthDriver;
  now?: () => number;
  /** Start background loops (stream, polling, matcher, snapshots). */
  background?: boolean;
  /** Register the /ws gateway (not available on Lambda). */
  websocket?: boolean;
}

export async function buildApp(cfg: Config, opts: BuildOptions = {}): Promise<{ app: FastifyInstance; ctx: AppContext }> {
  const app = Fastify({
    logger: cfg.NODE_ENV === 'test' ? false : {
      level: cfg.LOG_LEVEL,
      redact: ['req.headers.cookie', 'req.headers.authorization', 'res.headers["set-cookie"]'],
    },
    // Trust exactly N proxy hops (e.g. ALB + CloudFront) so X-Forwarded-For cannot be spoofed by clients.
    trustProxy: (_addr: string, hop: number) => hop < cfg.TRUST_PROXY_HOPS,
    bodyLimit: 64 * 1024,
  });

  const db = opts.db ?? createPool(databaseUrl(cfg), { ssl: cfg.DB_SSL, max: cfg.DB_POOL_MAX });
  await migrate(db, (m) => app.log.info(m));

  const now = opts.now ?? Date.now;
  const events = new AppEvents();
  const auth = opts.auth ?? createAuthDriver(cfg, db);
  const sessions = new Sessions(cfg, db, auth);
  const provider = opts.provider ?? createProvider(cfg);
  if (provider instanceof TestProvider && cfg.NODE_ENV === 'test') provider.now = now;
  const market = new MarketDataService(provider, new MarketCalendar(), cfg, app.log, now);
  const engine = new TradingEngine(db, market, cfg, events, now);
  const portfolio = new PortfolioService(db, market, now);
  const games = new GamificationService(db, portfolio, now);
  games.attach(events);
  const ctx: AppContext = { cfg, db, auth, sessions, events, market, engine, portfolio, games, now };

  await app.register(helmet, {
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'", "'unsafe-inline'"],
        styleSrc: ["'self'", "'unsafe-inline'"],
        imgSrc: ["'self'", 'data:', 'blob:'],
        connectSrc: ["'self'", 'wss:', 'ws:'],
        fontSrc: ["'self'", 'data:'],
        frameAncestors: ["'none'"],
      },
    },
    crossOriginEmbedderPolicy: false,
  });
  await app.register(cookie);
  await app.register(rateLimit, { global: true, max: cfg.RATE_LIMIT_MAX, timeWindow: '1 minute' });
  await app.register(websocket, { options: { maxPayload: 16 * 1024 } });

  // CSRF protection: state-changing requests must come from our own origin and
  // carry a custom header (which cross-site forms/requests cannot set without CORS).
  if (cfg.ORIGIN_VERIFY_SECRET) {
    // Lambda/API Gateway is only reachable through CloudFront, which adds this secret header.
    app.addHook('onRequest', async (req) => {
      if (req.headers['x-origin-verify'] !== cfg.ORIGIN_VERIFY_SECRET) throw new AppError(403, 'FORBIDDEN', 'Direct access not allowed.');
    });
  }
  app.addHook('onRequest', async (req) => {
    if (['GET', 'HEAD', 'OPTIONS'].includes(req.method) || !req.url.startsWith('/api/')) return;
    const origin = req.headers.origin;
    if (cfg.NODE_ENV === 'production' && !cfg.SKIP_ORIGIN_CHECK && origin && origin !== cfg.PUBLIC_ORIGIN) {
      throw new AppError(403, 'BAD_ORIGIN', 'Request origin not allowed.');
    }
    if (req.headers['x-stocksprout'] !== '1') throw new AppError(403, 'CSRF', 'Missing request header.');
  });

  app.setErrorHandler((err, req, reply) => {
    if (err instanceof ZodError) {
      const first = err.issues[0];
      return reply.code(400).send({ error: 'VALIDATION', message: first?.message ?? 'Invalid input', issues: err.issues.map((i) => ({ path: i.path, message: i.message })) });
    }
    if (err instanceof AppError) {
      const body: Record<string, unknown> = { error: err.code, message: err.message };
      if ('order' in err && (err as { order?: unknown }).order) body.order = (err as { order?: unknown }).order;
      return reply.code(err.status).send(body);
    }
    const status = (err as { statusCode?: number }).statusCode;
    if (status === 429) return reply.code(429).send({ error: 'RATE_LIMITED', message: 'Slow down a little! Too many requests.' });
    if (status && status < 500) return reply.code(status).send({ error: 'BAD_REQUEST', message: (err as Error).message });
    req.log.error({ err }, 'unhandled error');
    if (cfg.NODE_ENV === 'test') console.error(err);
    return reply.code(500).send({ error: 'INTERNAL', message: 'Something went wrong on our side. Please try again.' });
  });

  app.get('/api/health', async () => {
    await db.query('SELECT 1');
    return { ok: true, feed: { provider: market.feed.provider, feed: market.feed.feed, verified: market.feed.verified, streaming: market.feed.streaming } };
  });

  registerAuthRoutes(app, ctx);
  registerFamilyRoutes(app, ctx);
  registerTradingRoutes(app, ctx);
  registerMarketRoutes(app, ctx);
  if (opts.websocket !== false) registerWebSocket(app, ctx);

  if (cfg.MARKET_DATA_PROVIDER === 'test' && cfg.NODE_ENV === 'test') {
    // Test-only hooks for e2e tests (never registered outside NODE_ENV=test).
    const { registerTestRoutes } = await import('./routes/test-only.js');
    registerTestRoutes(app, ctx);
  }

  if (cfg.SERVE_WEB_DIR) {
    const root = resolve(cfg.SERVE_WEB_DIR);
    if (existsSync(root)) {
      await app.register(fastifyStatic, {
        root, extensions: ['html'], index: ['index.html'], redirect: true, wildcard: true,
        // Hashed Next.js assets are immutable; HTML must always be revalidated.
        setHeaders: (res, path) => {
          res.setHeader('cache-control', path.includes('/_next/static/') ? 'public, max-age=31536000, immutable' : 'public, max-age=0, must-revalidate');
        },
      });
      app.setNotFoundHandler((req, reply) => {
        if (req.url.startsWith('/api/')) return reply.code(404).send({ error: 'NOT_FOUND', message: 'Not found' });
        return reply.code(404).type('text/html').sendFile('404.html');
      });
    }
  }

  const timers: NodeJS.Timeout[] = [];
  if (opts.background !== false) {
    await market.start();
    let matching = false;
    timers.push(setInterval(async () => {
      if (matching) return;
      matching = true;
      try {
        await engine.matchOpenOrders();
      } catch (e) {
        app.log.warn({ err: (e as Error).message }, 'matcher tick failed');
      } finally {
        matching = false;
      }
    }, cfg.MATCHER_INTERVAL_MS));
    timers.push(setInterval(() => void portfolio.maybeSnapshot().catch((e) => app.log.warn({ err: e.message }, 'snapshot failed')), 5 * 60_000));
  } else {
    await market.verify();
    await market.loadCalendar();
  }
  app.addHook('onClose', async () => {
    timers.forEach(clearInterval);
    market.stop();
    if (!opts.db) await db.end();
  });

  return { app, ctx };
}
