import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { loadConfig } from '../src/config.js';
import { AlpacaProvider } from '../src/market/alpaca.js';
import { MarketCalendar } from '../src/market/calendar.js';
import { MarketDataService } from '../src/market/service.js';
import { TestProvider } from '../src/market/test-provider.js';
import { closeShared, family, makeChild, loginChild, OPEN_TIME, orderId, setup, type TestEnv } from './helpers.js';

const silent = { info: () => undefined, warn: () => undefined, error: () => undefined };

describe('portfolio calculations (integration)', () => {
  let env: TestEnv;
  beforeEach(async () => {
    env = await setup();
  });
  afterEach(async () => env.close());
  afterAll(closeShared);

  it('values holdings at live prices and updates P/L as prices move', async () => {
    env.provider.set('AAPL', 100, 100);
    env.provider.set('NVDA', 50, 50);
    env.provider.set('TSLA', 200, 200);
    const { kid } = await family(env);
    for (const [symbol, quantity] of [['AAPL', 10], ['NVDA', 20], ['TSLA', 5]] as const) {
      await kid.post('/api/orders', { symbol, side: 'buy', type: 'market', quantity, clientOrderId: orderId() });
    }
    let p = (await kid.get('/api/portfolio')).body.portfolio;
    expect(p).toMatchObject({ cash: 97000, investedCost: 3000, holdingsValue: 3000, totalValue: 100000, totalPl: 0 });

    // The market moves: values must follow the provider's prices.
    env.provider.set('AAPL', 110, 100);
    env.provider.set('NVDA', 45, 50);
    env.provider.set('TSLA', 220, 200);
    env.clock.t += 60_000;
    p = (await kid.get('/api/portfolio')).body.portfolio;
    const byS = Object.fromEntries(p.holdings.map((h: any) => [h.symbol, h]));
    expect(byS.AAPL).toMatchObject({ marketValue: 1100, unrealizedPl: 100, unrealizedPlPct: 10 });
    expect(byS.NVDA).toMatchObject({ marketValue: 900, unrealizedPl: -100 });
    expect(byS.TSLA).toMatchObject({ marketValue: 1100, unrealizedPl: 100 });
    expect(p.holdingsValue).toBe(3100);
    expect(p.totalValue).toBe(100100);
    expect(p.totalPl).toBe(100);
    expect(p.totalReturnPct).toBe(0.1);
    // Bought today at prevClose prices, so day P/L equals the change since purchase.
    expect(p.dayPl).toBe(100);
    expect(byS.AAPL.allocationPct).toBeCloseTo(1.1, 1);
  });

  it('computes day P/L against the previous close for positions held overnight', async () => {
    env.provider.set('AAPL', 100, 100);
    const { kid } = await family(env);
    await kid.post('/api/orders', { symbol: 'AAPL', side: 'buy', type: 'market', quantity: 10, clientOrderId: orderId() });
    // Next trading day: prev close 105, now 108
    env.clock.t = OPEN_TIME + 86400_000;
    env.provider.set('AAPL', 108, 105);
    const p = (await kid.get('/api/portfolio')).body.portfolio;
    expect(p.dayPl).toBe(30);
    expect(p.totalPl).toBe(80);
    expect(p.holdings[0].dayPl).toBe(30);
  });

  it('records daily snapshots for the performance chart and ranks the leaderboard', async () => {
    env.provider.set('AAPL', 100, 100);
    const { parent, kid } = await family(env);
    const c2 = await makeChild(parent.client, 'bro');
    const kid2 = await loginChild(env.app, c2.familyCode, 'bro');
    await kid.post('/api/orders', { symbol: 'AAPL', side: 'buy', type: 'market', quantity: 100, clientOrderId: orderId() });
    env.provider.set('AAPL', 120, 100);
    env.clock.t += 60_000;
    await env.ctx.market.getQuotes(['AAPL'], 0);
    await env.ctx.portfolio.recordSnapshots('2026-11-24');
    const perf = (await kid.get('/api/portfolio/performance')).body.points;
    expect(perf.at(-1).value).toBe(102000);
    const lb = (await kid2.get('/api/leaderboard?scope=family')).body.rows;
    expect(lb[0]).toMatchObject({ rank: 1, returnPct: 2 });
    expect(lb[1]).toMatchObject({ rank: 2, returnPct: 0, isMe: true });
    const global = (await kid2.get('/api/leaderboard?scope=global')).body.rows;
    expect(global).toHaveLength(0); // opt-in only
  });

  it('awards achievements for milestones but never for trading volume', async () => {
    env.provider.set('AAPL', 100, 100);
    const { kid } = await family(env);
    await kid.post('/api/orders', { symbol: 'AAPL', side: 'buy', type: 'market', quantity: 1, clientOrderId: orderId() });
    await kid.post('/api/lessons/what-is-a-stock/complete', { score: 100 });
    for (const s of ['AAPL', 'MSFT', 'TSLA', 'JPM', 'DIS']) await kid.post('/api/watchlist', { symbol: s });
    await new Promise((r) => setTimeout(r, 50));
    const a = (await kid.get('/api/achievements')).body.achievements;
    const earned = a.filter((x: any) => x.earnedAt).map((x: any) => x.code).sort();
    expect(earned).toEqual(['FIRST_LESSON', 'FIRST_PURCHASE', 'WATCHLIST_5']);
  });
});

describe('market data service', () => {
  it('merges streamed trades into quotes and emits live updates', async () => {
    const provider = new TestProvider();
    provider.now = () => OPEN_TIME;
    provider.set('AAPL', 100, 98);
    const svc = new MarketDataService(provider, new MarketCalendar(), { STREAM_MAX_SYMBOLS: 30, POLL_INTERVAL_MS: 1000, MAX_QUOTE_AGE_SECONDS: 120 }, silent, () => OPEN_TIME);
    await svc.verify();
    await svc.getQuote('AAPL');
    const seen: number[] = [];
    svc.on('quote', (q) => seen.push(q.price));
    (svc as any).onStreamEvent({ kind: 'trade', symbol: 'AAPL', price: 101.5, size: 10, time: OPEN_TIME + 1 });
    await new Promise((r) => setTimeout(r, 400));
    expect(seen).toEqual([101.5]);
    const q = svc.peekQuote('AAPL')!;
    expect(q).toMatchObject({ price: 101.5, prevClose: 98, change: 3.5, high: 101.5 });
    expect(q.changePct).toBeCloseTo(3.571, 3);
    svc.stop();
  });

  it('uses the last close as "previous close" before a new session prints', async () => {
    const provider = new TestProvider();
    // Daily bar is from Monday; it is now Tuesday 05:00 ET (pre-market).
    const tuesdayPre = Date.parse('2026-11-24T10:00:00Z');
    provider.set('AAPL', 101, 95, { time: Date.parse('2026-11-23T21:00:00Z') });
    const svc = new MarketDataService(provider, new MarketCalendar(), { STREAM_MAX_SYMBOLS: 30, POLL_INTERVAL_MS: 1000, MAX_QUOTE_AGE_SECONDS: 120 }, silent, () => tuesdayPre);
    await svc.verify();
    const q = (await svc.getQuote('AAPL'))!;
    expect(q.prevClose).toBe(101);
    expect(q.change).toBe(0);
    expect(svc.marketStatus().session).toBe('pre');
    svc.stop();
  });

  it('reports unavailable market data instead of inventing prices', async () => {
    const provider = new TestProvider();
    provider.verified = false;
    const svc = new MarketDataService(provider, new MarketCalendar(), { STREAM_MAX_SYMBOLS: 30, POLL_INTERVAL_MS: 1000, MAX_QUOTE_AGE_SECONDS: 120 }, silent);
    await svc.verify();
    await expect(svc.getQuote('AAPL')).rejects.toThrow();
  });
});

describe('Alpaca adapter entitlement verification', () => {
  const cfg = loadConfig({ NODE_ENV: 'test', ALPACA_API_KEY_ID: 'k', ALPACA_API_SECRET_KEY: 's', ALPACA_FEED: 'sip' });
  afterEach(() => vi.unstubAllGlobals());

  const respond = (fn: (url: string) => { status: number; body: unknown }) =>
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      const r = fn(url);
      return new Response(typeof r.body === 'string' ? r.body : JSON.stringify(r.body), { status: r.status });
    }));

  it('labels real-time SIP only when the SIP request succeeds', async () => {
    respond(() => ({ status: 200, body: { AAPL: { latestTrade: { p: 1, t: new Date().toISOString() } } } }));
    const info = await new AlpacaProvider(cfg).verify();
    expect(info).toMatchObject({ feed: 'sip', realtime: true, verified: true, label: 'Real-time · All US exchanges (SIP)' });
  });

  it('falls back to IEX with a clear label when SIP is not in the subscription', async () => {
    respond((url) => url.includes('feed=sip')
      ? { status: 403, body: '{"message":"subscription does not permit querying recent SIP data"}' }
      : { status: 200, body: { AAPL: { latestTrade: { p: 1 } } } });
    const info = await new AlpacaProvider(cfg).verify();
    expect(info.feed).toBe('iex');
    expect(info.label).toContain('IEX exchange only');
    expect(info.error).toContain('not included');
  });

  it('refuses to fall back when ALLOW_FEED_FALLBACK=false', async () => {
    respond(() => ({ status: 403, body: 'forbidden' }));
    const strict = loadConfig({ NODE_ENV: 'test', ALPACA_API_KEY_ID: 'k', ALPACA_API_SECRET_KEY: 's', ALLOW_FEED_FALLBACK: 'false' });
    const info = await new AlpacaProvider(strict).verify();
    expect(info).toMatchObject({ verified: false, feed: 'none' });
  });

  it('reports missing / invalid keys', async () => {
    const none = await new AlpacaProvider(loadConfig({ NODE_ENV: 'test' })).verify();
    expect(none.verified).toBe(false);
    respond(() => ({ status: 401, body: 'unauthorized' }));
    const bad = await new AlpacaProvider(cfg).verify();
    expect(bad.error).toContain('401');
  });

  it('parses snapshots into provider-neutral quotes', async () => {
    respond(() => ({ status: 200, body: { AAPL: {
      latestTrade: { t: '2026-11-24T15:00:00Z', p: 231.5, s: 100 },
      latestQuote: { t: '2026-11-24T15:00:00Z', ap: 231.52, as: 3, bp: 231.48, bs: 2 },
      dailyBar: { t: '2026-11-24T05:00:00Z', o: 229, h: 232, l: 228.5, c: 231.4, v: 12345678 },
      prevDailyBar: { t: '2026-11-21T05:00:00Z', o: 225, h: 230, l: 224, c: 228.9, v: 1 },
    } } }));
    const map = await new AlpacaProvider(cfg).getSnapshots(['AAPL']);
    expect(map.get('AAPL')).toMatchObject({ lastPrice: 231.5, bid: 231.48, ask: 231.52, dayHigh: 232, dayVolume: 12345678, prevClose: 228.9, dayDate: '2026-11-24' });
  });
});
