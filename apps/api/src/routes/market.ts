import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { CHART_RANGES, POPULAR_STOCKS, SYMBOL_RE } from '@stocksprout/shared';
import type { AppContext } from '../context.js';
import { AppError } from '../lib/errors.js';
import { MarketDataUnavailableError } from '../market/service.js';

const symbolParam = z.object({ symbol: z.string().trim().toUpperCase().regex(SYMBOL_RE, 'Invalid ticker symbol') });

function unavailable(e: unknown): never {
  if (e instanceof MarketDataUnavailableError) throw new AppError(503, 'MARKET_DATA_UNAVAILABLE', e.message);
  throw new AppError(502, 'MARKET_DATA_ERROR', 'The market data provider did not respond. Please try again.');
}

export function registerMarketRoutes(app: FastifyInstance, ctx: AppContext) {
  const { market, sessions, events } = ctx;
  const auth = { preHandler: sessions.require() };

  /** Public: market session + data entitlement label. */
  app.get('/api/market/status', async () => ({ market: market.marketStatus(), feed: market.feed }));

  app.get('/api/stocks/popular', auth, async () => {
    const quotes = await market.getQuotes(POPULAR_STOCKS.map((s) => s.symbol)).catch(unavailable);
    const infos = await Promise.all(POPULAR_STOCKS.map((s) => market.getCompanyInfo(s.symbol).catch(() => null)));
    return {
      stocks: POPULAR_STOCKS.map((s, i) => ({
        symbol: s.symbol, name: s.name, sector: s.sector, color: s.color,
        marketCap: infos[i]?.marketCap ?? null, marketCapEstimated: infos[i]?.marketCapEstimated ?? false,
        quote: quotes.get(s.symbol) ?? null,
      })),
      feed: market.feed,
    };
  });

  app.get('/api/stocks/search', { ...auth, config: { rateLimit: { max: 60, timeWindow: '1 minute' } } }, async (req) => {
    const { q } = z.object({ q: z.string().trim().min(1).max(40) }).parse(req.query);
    return { results: await market.search(q).catch(unavailable) };
  });

  app.get('/api/stocks/quotes', auth, async (req) => {
    const { symbols } = z.object({ symbols: z.string().max(600) }).parse(req.query);
    const list = [...new Set(symbols.split(',').map((s) => s.trim().toUpperCase()).filter(Boolean))].slice(0, 60);
    if (list.some((s) => !SYMBOL_RE.test(s))) throw new AppError(400, 'BAD_SYMBOL', 'Invalid ticker symbol');
    const quotes = await market.getQuotes(list).catch(unavailable);
    return { quotes: list.map((s) => quotes.get(s)).filter(Boolean), feed: market.feed };
  });

  app.get('/api/stocks/:symbol', auth, async (req) => {
    const { symbol } = symbolParam.parse(req.params);
    const quote = await market.getQuote(symbol).catch(unavailable);
    const info = await market.getCompanyInfo(symbol);
    if (!quote && !info.tradable) throw new AppError(404, 'NOT_FOUND', `We could not find ${symbol}.`);
    if (req.user!.role === 'child') events.emit('activity', { userId: req.user!.id, event: 'view_stock' });
    return { info, quote, feed: market.feed, market: market.marketStatus() };
  });

  app.get('/api/stocks/:symbol/bars', auth, async (req) => {
    const { symbol } = symbolParam.parse(req.params);
    const { range } = z.object({ range: z.enum(CHART_RANGES as [string, ...string[]]).default('1D') }).parse(req.query);
    const bars = await market.getBars(symbol, range as (typeof CHART_RANGES)[number]).catch(unavailable);
    return { symbol, range, bars };
  });

  app.get('/api/stocks/:symbol/logo', auth, async (req, reply) => {
    const { symbol } = symbolParam.parse(req.params);
    const logo = await market.getLogo(symbol);
    if (!logo) return reply.code(404).send({ error: 'NO_LOGO' });
    return reply.header('content-type', logo.contentType).header('cache-control', 'private, max-age=86400').send(logo.body);
  });
}
