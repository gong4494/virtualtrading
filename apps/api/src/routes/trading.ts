import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { LESSON_SLUGS, SYMBOL_RE, type LedgerEntry } from '@stocksprout/shared';
import type { AppContext } from '../context.js';
import { AppError } from '../lib/errors.js';
import { toOrder } from '../trading/engine.js';
import { ID_RE } from '../db/dynamo.js';
import { K, type LedgerRec, type OrderRec } from '../db/model.js';

const num = (v: string | null | undefined) => (v === null || v === undefined ? null : Number(v));

export function ledgerRow(r: LedgerRec): LedgerEntry {
  return {
    id: r.id, kind: r.kind, symbol: r.symbol, quantity: num(r.quantity), price: num(r.price), amount: Number(r.amount),
    cashAfter: Number(r.cashAfter), realizedPl: num(r.realizedPl), orderId: r.orderId, createdAt: r.createdAt, memo: r.memo,
  };
}

const symbolSchema = z.string().trim().toUpperCase().regex(SYMBOL_RE, 'Invalid ticker symbol');

export function registerTradingRoutes(app: FastifyInstance, ctx: AppContext) {
  const { ddb, sessions, engine, portfolio, games, events } = ctx;
  const child = { preHandler: sessions.require('child') };
  const anyUser = { preHandler: sessions.require() };

  app.get('/api/portfolio', child, async (req) => {
    const summary = await portfolio.summary(req.user!.id);
    void games.evaluate(req.user!.id).catch(() => undefined);
    return { portfolio: summary };
  });

  app.get('/api/portfolio/performance', child, async (req) => ({ points: await portfolio.performance(req.user!.id) }));

  app.get('/api/orders', child, async (req) => {
    const q = z.object({ status: z.enum(['open', 'filled', 'cancelled', 'rejected', 'expired']).optional() }).parse(req.query);
    const rows = await ddb.queryPrefix<OrderRec>(`ACCT#${req.user!.id}`, 'ORD#', {
      forward: false, limit: 200,
      ...(q.status ? { filter: '#s = :s', names: { '#s': 'status' }, values: { ':s': q.status } } : {}),
    });
    return { orders: rows.map(toOrder) };
  });

  app.post('/api/orders', { ...child, config: { rateLimit: { max: 30, timeWindow: '1 minute', keyGenerator: (r) => r.cookies?.ss_at ?? r.ip } } }, async (req, reply) => {
    const body = z.object({
      symbol: symbolSchema,
      side: z.enum(['buy', 'sell']),
      type: z.enum(['market', 'limit']),
      quantity: z.union([z.number(), z.string()]).nullable().optional(),
      notional: z.union([z.number(), z.string()]).nullable().optional(),
      limitPrice: z.union([z.number(), z.string()]).nullable().optional(),
      timeInForce: z.enum(['day', 'gtc']).optional(),
      clientOrderId: z.string().trim().min(8).max(64).regex(/^[A-Za-z0-9-_]+$/),
    }).parse(req.body);
    const numeric = (v: unknown) => v === null || v === undefined || v === '' || /^\d+(\.\d+)?$/.test(String(v));
    if (!numeric(body.quantity) || !numeric(body.notional) || !numeric(body.limitPrice)) {
      throw new AppError(400, 'BAD_NUMBER', 'Please enter numbers only.');
    }
    const res = await engine.placeOrder(req.user!.id, body);
    return reply.code(res.duplicate ? 200 : 201).send(res);
  });

  app.delete('/api/orders/:id', child, async (req) => {
    const { id } = z.object({ id: z.string().regex(ID_RE, 'Invalid order id') }).parse(req.params);
    return { order: await engine.cancelOrder(req.user!.id, id) };
  });

  app.get('/api/ledger', child, async (req) => {
    const rows = await ddb.queryPrefix<LedgerRec>(`ACCT#${req.user!.id}`, 'LED#', { forward: false, limit: 300 });
    return { ledger: rows.map(ledgerRow) };
  });

  // ---- watchlist
  app.get('/api/watchlist', child, async (req) => {
    const rows = await ddb.queryPrefix<{ symbol: string; addedAt: string }>(`USER#${req.user!.id}`, 'WATCH#');
    return { symbols: rows.sort((a, b) => a.addedAt.localeCompare(b.addedAt)).map((r) => r.symbol) };
  });

  app.post('/api/watchlist', child, async (req) => {
    const { symbol } = z.object({ symbol: symbolSchema }).parse(req.body);
    const count = (await ddb.queryPrefix(`USER#${req.user!.id}`, 'WATCH#')).length;
    if (count >= 50) throw new AppError(400, 'WATCHLIST_FULL', 'Your watchlist can hold up to 50 stocks.');
    const added = await ddb.put({ ...K.watch(req.user!.id, symbol), symbol, addedAt: new Date(ctx.now()).toISOString() }, 'attribute_not_exists(PK)')
      .then(() => true, () => false);
    if (added) events.emit('activity', { userId: req.user!.id, event: 'watchlist_add' });
    return { ok: true };
  });

  app.delete('/api/watchlist/:symbol', child, async (req) => {
    const { symbol } = z.object({ symbol: symbolSchema }).parse(req.params);
    await ddb.delete(K.watch(req.user!.id, symbol).PK, K.watch(req.user!.id, symbol).SK);
    return { ok: true };
  });

  // ---- learning & gamification
  app.get('/api/achievements', child, async (req) => {
    await games.evaluate(req.user!.id).catch(() => undefined);
    return { achievements: await games.list(req.user!.id) };
  });

  app.get('/api/challenges/today', child, async (req) => ({ challenge: await games.today(req.user!.id) }));

  app.post('/api/activity', { ...child, config: { rateLimit: { max: 60, timeWindow: '1 minute' } } }, async (req) => {
    const { event } = z.object({ event: z.enum(['view_stock', 'view_portfolio', 'glossary_quiz', 'view_sector']) }).parse(req.body);
    const earned = await games.onActivity(req.user!.id, event);
    return { earned, challenge: await games.today(req.user!.id) };
  });

  app.get('/api/lessons/progress', child, async (req) => ({ progress: await games.lessonProgress(req.user!.id) }));

  app.post('/api/lessons/:slug/complete', child, async (req) => {
    const { slug } = z.object({ slug: z.enum(LESSON_SLUGS as [string, ...string[]]) }).parse(req.params);
    const { score } = z.object({ score: z.number().int().min(0).max(100).nullable().optional() }).parse(req.body ?? {});
    await games.completeLesson(req.user!.id, slug, score ?? null);
    const earned = await games.onActivity(req.user!.id, 'lesson_complete');
    return { ok: true, earned };
  });

  app.get('/api/leaderboard', anyUser, async (req) => {
    const q = z.object({ scope: z.enum(['family', 'global']).default('family'), period: z.enum(['all', 'week']).default('all') }).parse(req.query);
    return { rows: await games.leaderboard({ id: req.user!.id, familyId: req.user!.familyId }, q.scope, q.period) };
  });
}
