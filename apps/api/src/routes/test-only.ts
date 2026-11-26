import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AppContext } from '../context.js';
import { clock } from '../lib/clock.js';
import { TestProvider } from '../market/test-provider.js';

/** Registered ONLY when NODE_ENV=test and MARKET_DATA_PROVIDER=test (see app.ts). */
export function registerTestRoutes(app: FastifyInstance, ctx: AppContext) {
  const provider = ctx.market.provider;
  if (!(provider instanceof TestProvider) || process.env.NODE_ENV !== 'test') return;

  app.post('/api/test/prices', async (req) => {
    const body = z.array(z.object({ symbol: z.string(), price: z.number(), prevClose: z.number().optional(), bid: z.number().optional(), ask: z.number().optional() })).parse(req.body);
    for (const p of body) provider.set(p.symbol, p.price, p.prevClose ?? p.price, { bid: p.bid, ask: p.ask });
    ctx.market.forget(body.map((p) => p.symbol));
    await ctx.market.getQuotes(body.map((p) => p.symbol), 0);
    for (const p of body) ctx.market.emit('quote', ctx.market.peekQuote(p.symbol));
    return { ok: true };
  });

  app.post('/api/test/clock', async (req) => {
    const { iso } = z.object({ iso: z.string().nullable() }).parse(req.body);
    clock.set(iso ? Date.parse(iso) : null);
    return { ok: true };
  });

  app.post('/api/test/match', async () => ({ fills: await ctx.engine.matchOpenOrders() }));
}
