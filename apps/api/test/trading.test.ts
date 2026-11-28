import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { accountItems, closeShared, family, HOLIDAY_TIME, loginChild, makeChild, orderId, setup, type TestEnv } from './helpers.js';

let env: TestEnv;
let kid: Awaited<ReturnType<typeof family>>['kid'];
let fam: Awaited<ReturnType<typeof family>>;

beforeEach(async () => {
  env = await setup();
  env.provider.set('AAPL', 200, 190, { bid: 199.9, ask: 200.1 });
  env.provider.set('TSLA', 400, 410);
  env.provider.set('MSFT', 500, 500);
  fam = await family(env);
  kid = fam.kid;
});
afterEach(async () => env.close());
afterAll(closeShared);

const buy = (body: Record<string, unknown>) => kid.post('/api/orders', { side: 'buy', type: 'market', clientOrderId: orderId(), ...body });
const sell = (body: Record<string, unknown>) => kid.post('/api/orders', { side: 'sell', type: 'market', clientOrderId: orderId(), ...body });
const portfolio = async () => (await kid.get('/api/portfolio')).body.portfolio;

describe('market orders', () => {
  it('buys at the real ask quote and records an auditable ledger entry', async () => {
    const r = await buy({ symbol: 'AAPL', quantity: 10 });
    expect(r.statusCode).toBe(201);
    expect(r.body.order).toMatchObject({ status: 'filled', filledQuantity: 10, filledAvgPrice: 200.1 });
    const p = await portfolio();
    expect(p.cash).toBe(100000 - 2001);
    expect(p.holdings[0]).toMatchObject({ symbol: 'AAPL', quantity: 10, costBasis: 2001, price: 200 });
    const ledger = (await kid.get('/api/ledger')).body.ledger;
    expect(ledger[0]).toMatchObject({ kind: 'buy', symbol: 'AAPL', quantity: 10, price: 200.1, amount: -2001, cashAfter: 97999 });
    const snap = await env.ddb.get<any>(`ACCT#${fam.child.id}`, `ORD#${r.body.order.id}`);
    expect(snap.quoteSnapshot).toMatchObject({ ask: 200.1, bid: 199.9, basis: 'ask', feed: 'test' });
  });

  it('applies configurable slippage', async () => {
    await env.close();
    env = await setup({ EXEC_SLIPPAGE_BPS: '50' });
    env.provider.set('AAPL', 200, 190, { bid: 199.9, ask: 200.1 });
    const f = await family(env);
    const r = await f.kid.post('/api/orders', { symbol: 'AAPL', side: 'buy', type: 'market', quantity: 1, clientOrderId: orderId() });
    expect(r.body.order.filledAvgPrice).toBeCloseTo(200.1 * 1.005, 4);
  });

  it('supports fractional shares and dollar-amount orders', async () => {
    const r1 = await buy({ symbol: 'TSLA', quantity: 0.125 });
    expect(r1.body.order).toMatchObject({ status: 'filled', filledQuantity: 0.125, filledAvgPrice: 400 });
    const r2 = await buy({ symbol: 'MSFT', notional: 50 });
    expect(r2.body.order.status).toBe('filled');
    expect(r2.body.order.filledQuantity).toBe(0.1);
    const p = await portfolio();
    expect(p.cash).toBe(100000 - 50 - 50);
    expect(p.holdings.map((h: any) => h.symbol).sort()).toEqual(['MSFT', 'TSLA']);
  });

  it('rejects orders larger than available virtual cash (and records the rejection)', async () => {
    const r = await buy({ symbol: 'AAPL', quantity: 600 });
    expect(r.statusCode).toBe(422);
    expect(r.body.error).toBe('INSUFFICIENT_CASH');
    expect(r.body.order.status).toBe('rejected');
    expect((await portfolio()).cash).toBe(100000);
  });

  it('rejects selling more shares than owned, and selling unowned stock', async () => {
    expect((await sell({ symbol: 'AAPL', quantity: 1 })).body.error).toBe('INSUFFICIENT_SHARES');
    await buy({ symbol: 'AAPL', quantity: 2 });
    const r = await sell({ symbol: 'AAPL', quantity: 2.5 });
    expect(r.statusCode).toBe(422);
    expect(r.body.message).toContain('up to 2');
  });

  it('sells at the bid, realizes profit/loss and closes the position', async () => {
    await buy({ symbol: 'AAPL', quantity: 4 }); // cost 800.40
    env.provider.set('AAPL', 210, 190, { bid: 209.9, ask: 210.1 });
    const half = await sell({ symbol: 'AAPL', quantity: 2 });
    expect(half.body.order.filledAvgPrice).toBe(209.9);
    let ledger = (await kid.get('/api/ledger')).body.ledger;
    expect(ledger[0].realizedPl).toBeCloseTo(2 * 209.9 - 400.2, 2);
    await sell({ symbol: 'AAPL', quantity: 2 });
    const p = await portfolio();
    expect(p.holdings).toHaveLength(0);
    expect(p.cash).toBeCloseTo(100000 - 800.4 + 4 * 209.9, 2);
    expect(p.realizedPl).toBeCloseTo(4 * 209.9 - 800.4, 2);
    ledger = (await kid.get('/api/ledger')).body.ledger;
    expect(ledger.filter((l: any) => l.kind === 'sell')).toHaveLength(2);
  });

  it('rejects market orders when the market is closed', async () => {
    env.clock.t = HOLIDAY_TIME;
    const r = await buy({ symbol: 'AAPL', quantity: 1 });
    expect(r.statusCode).toBe(422);
    expect(r.body.error).toBe('MARKET_CLOSED');
    expect(r.body.message).toMatch(/closed/);
  });

  it('refuses to trade on a stale quote', async () => {
    env.provider.set('AAPL', 200, 190, { time: env.clock.t - 10 * 60_000 });
    const r = await buy({ symbol: 'AAPL', quantity: 1 });
    expect(r.body.error).toBe('QUOTE_STALE');
  });

  it('handles an unavailable quote / unknown symbols safely', async () => {
    const r = await buy({ symbol: 'NVDA', quantity: 1 }); // listed asset with no price in the test feed
    expect(r.statusCode).toBe(422);
    expect(r.body.error).toBe('NO_QUOTE');
    const r2 = await buy({ symbol: 'ZZZZ', quantity: 1 });
    expect(r2.statusCode).toBe(400);
    expect(r2.body.error).toBe('NOT_TRADABLE');
  });

  it('is idempotent: re-submitting the same clientOrderId never double-executes', async () => {
    const id = orderId();
    const a = await buy({ symbol: 'AAPL', quantity: 1, clientOrderId: id });
    const b = await buy({ symbol: 'AAPL', quantity: 1, clientOrderId: id });
    expect(a.statusCode).toBe(201);
    expect(b.statusCode).toBe(200);
    expect(b.body.duplicate).toBe(true);
    expect(b.body.order.id).toBe(a.body.order.id);
    expect((await portfolio()).holdings[0].quantity).toBe(1);
  });

  it('validates input server-side', async () => {
    expect((await buy({ symbol: 'AAPL', quantity: -1 })).statusCode).toBe(400);
    expect((await buy({ symbol: 'AAPL', quantity: 0.0000001 })).statusCode).toBe(400);
    expect((await buy({ symbol: 'AAPL', quantity: '1e3' })).statusCode).toBe(400);
    expect((await buy({ symbol: 'AAPL', quantity: 1, notional: 5 })).statusCode).toBe(400);
    expect((await buy({ symbol: 'aapl; drop table', quantity: 1 })).statusCode).toBe(400);
    expect((await buy({ symbol: 'AAPL', notional: 0.5 })).statusCode).toBe(400);
  });

  it('enforces parent controls: max order value, daily limit, paused trading', async () => {
    await fam.parent.client.patch(`/api/family/children/${fam.child.id}`, { maxOrderValue: 1000, dailyTradeLimit: 2 });
    expect((await buy({ symbol: 'AAPL', quantity: 10 })).body.error).toBe('MAX_ORDER_VALUE');
    expect((await buy({ symbol: 'AAPL', quantity: 1 })).statusCode).toBe(201);
    expect((await buy({ symbol: 'AAPL', quantity: 1 })).statusCode).toBe(201);
    expect((await buy({ symbol: 'AAPL', quantity: 1 })).body.error).toBe('DAILY_LIMIT');
    await fam.parent.client.patch(`/api/family/children/${fam.child.id}`, { tradingEnabled: false, dailyTradeLimit: 100 });
    expect((await buy({ symbol: 'AAPL', quantity: 1 })).body.error).toBe('TRADING_PAUSED');
  });
});

describe('limit orders', () => {
  it('reserves cash, waits, and fills only when the price reaches the limit', async () => {
    const r = await kid.post('/api/orders', { symbol: 'AAPL', side: 'buy', type: 'limit', quantity: 10, limitPrice: 195, clientOrderId: orderId() });
    expect(r.statusCode).toBe(201);
    expect(r.body.order.status).toBe('open');
    let p = await portfolio();
    expect(p.reservedCash).toBe(1950);
    expect(p.buyingPower).toBe(100000 - 1950);

    expect(await env.ctx.engine.matchOpenOrders()).toBe(0); // ask 200.10 > 195

    env.provider.set('AAPL', 194.5, 190, { bid: 194.4, ask: 194.6 });
    await env.ctx.market.getQuotes(['AAPL'], 0);
    expect(await env.ctx.engine.matchOpenOrders()).toBe(1);
    const orders = (await kid.get('/api/orders')).body.orders;
    expect(orders[0]).toMatchObject({ status: 'filled', filledAvgPrice: 194.6 });
    p = await portfolio();
    expect(p.reservedCash).toBe(0);
    expect(p.cash).toBe(100000 - 1946);
  });

  it('never fills a buy above the limit price, even with slippage', async () => {
    await env.close();
    env = await setup({ EXEC_SLIPPAGE_BPS: '100' });
    env.provider.set('AAPL', 199.99, 190, { bid: 199.9, ask: 200.0 });
    const f = await family(env);
    await f.kid.post('/api/orders', { symbol: 'AAPL', side: 'buy', type: 'limit', quantity: 1, limitPrice: 200.5, clientOrderId: orderId() });
    const o = (await f.kid.get('/api/orders')).body.orders[0];
    expect(o.status).toBe('filled');
    expect(o.filledAvgPrice).toBe(200.5);
  });

  it('sell limit reserves shares so they cannot be sold twice', async () => {
    await buy({ symbol: 'AAPL', quantity: 5 });
    const lim = await kid.post('/api/orders', { symbol: 'AAPL', side: 'sell', type: 'limit', quantity: 4, limitPrice: 250, clientOrderId: orderId() });
    expect(lim.body.order.status).toBe('open');
    expect((await sell({ symbol: 'AAPL', quantity: 2 })).body.error).toBe('INSUFFICIENT_SHARES');
    expect((await sell({ symbol: 'AAPL', quantity: 1 })).statusCode).toBe(201);
    env.provider.set('AAPL', 251, 190, { bid: 251, ask: 251.2 });
    await env.ctx.market.getQuotes(['AAPL'], 0);
    expect(await env.ctx.engine.matchOpenOrders()).toBe(1);
    expect((await portfolio()).holdings).toHaveLength(0);
  });

  it('rejects limit orders with insufficient buying power or absurd prices', async () => {
    const big = await kid.post('/api/orders', { symbol: 'AAPL', side: 'buy', type: 'limit', quantity: 1000, limitPrice: 199, clientOrderId: orderId() });
    expect(big.body.error).toBe('INSUFFICIENT_CASH');
    const far = await kid.post('/api/orders', { symbol: 'AAPL', side: 'buy', type: 'limit', quantity: 1, limitPrice: 20, clientOrderId: orderId() });
    expect(far.body.error).toBe('LIMIT_FAR');
  });

  it('cancels and releases the reservation', async () => {
    const r = await kid.post('/api/orders', { symbol: 'AAPL', side: 'buy', type: 'limit', quantity: 10, limitPrice: 190, clientOrderId: orderId() });
    const c = await kid.del(`/api/orders/${r.body.order.id}`);
    expect(c.body.order.status).toBe('cancelled');
    expect((await portfolio()).reservedCash).toBe(0);
    expect((await kid.del(`/api/orders/${r.body.order.id}`)).statusCode).toBe(409);
  });

  it('can be placed while the market is closed, but only fills when it opens; day orders expire', async () => {
    env.clock.t = HOLIDAY_TIME;
    const r = await kid.post('/api/orders', { symbol: 'AAPL', side: 'buy', type: 'limit', quantity: 1, limitPrice: 201, clientOrderId: orderId() });
    expect(r.body.order.status).toBe('open');
    expect(await env.ctx.engine.matchOpenOrders()).toBe(0); // closed: no fills
    // Next session opens 2026-11-27 09:30 ET (early close 13:00 ET).
    env.clock.t = Date.parse('2026-11-27T15:00:00Z');
    env.provider.set('AAPL', 200, 190, { bid: 199.9, ask: 200.1 });
    expect(await env.ctx.engine.matchOpenOrders()).toBe(1);

    const r2 = await kid.post('/api/orders', { symbol: 'AAPL', side: 'buy', type: 'limit', quantity: 1, limitPrice: 150, clientOrderId: orderId() });
    expect(r2.body.order.status).toBe('open');
    env.clock.t = Date.parse('2026-11-27T18:01:00Z'); // after 1 PM early close
    await env.ctx.engine.matchOpenOrders();
    const o = (await kid.get('/api/orders?status=expired')).body.orders;
    expect(o).toHaveLength(1);
    expect((await portfolio()).reservedCash).toBe(0);
  });

  it('a parent reset cancels open orders and releases reservations', async () => {
    await kid.post('/api/orders', { symbol: 'AAPL', side: 'buy', type: 'limit', quantity: 10, limitPrice: 190, clientOrderId: orderId() });
    await fam.parent.client.post(`/api/family/children/${fam.child.id}/reset`);
    const p = await portfolio();
    expect(p).toMatchObject({ cash: 100000, reservedCash: 0 });
    expect((await kid.get('/api/orders?status=open')).body.orders).toHaveLength(0);
  });
});

describe('concurrency', () => {
  it('parallel orders on one account can never overspend', async () => {
    // Each order costs ~$20,010; only 4 can fit into $100,000.
    const results = await Promise.all(Array.from({ length: 12 }, () => buy({ symbol: 'AAPL', quantity: 100 })));
    const filled = results.filter((r) => r.statusCode === 201);
    expect(filled).toHaveLength(4);
    expect(results.filter((r) => r.body.error === 'INSUFFICIENT_CASH')).toHaveLength(8);
    const p = await portfolio();
    expect(p.cash).toBeCloseTo(100000 - 4 * 20010, 2);
    expect(p.cash).toBeGreaterThanOrEqual(0);
    const ledger = await accountItems(env, fam.child.id, 'LED#');
    expect(ledger.reduce((s, l) => s + Number(l.amount), 0)).toBeCloseTo(p.cash, 2);
    expect(Math.min(...ledger.map((l) => Number(l.cashAfter)))).toBeGreaterThanOrEqual(0);
  });

  it('parallel sells cannot sell the same shares twice', async () => {
    await buy({ symbol: 'AAPL', quantity: 3 });
    const results = await Promise.all(Array.from({ length: 6 }, () => sell({ symbol: 'AAPL', quantity: 1 })));
    expect(results.filter((r) => r.statusCode === 201)).toHaveLength(3);
    expect((await portfolio()).holdings).toHaveLength(0);
  });

  it('multiple kids trade simultaneously without affecting each other', async () => {
    const kids = [kid];
    for (let i = 0; i < 4; i++) {
      const c = await makeChild(fam.parent.client, `sim${i}`);
      kids.push(await loginChild(env.app, c.familyCode, c.username));
    }
    await Promise.all(kids.flatMap((k, i) => [
      k.post('/api/orders', { symbol: 'AAPL', side: 'buy', type: 'market', quantity: i + 1, clientOrderId: orderId() }),
      k.post('/api/orders', { symbol: 'TSLA', side: 'buy', type: 'market', quantity: 0.5, clientOrderId: orderId() }),
    ]));
    for (const [i, k] of kids.entries()) {
      const p = (await k.get('/api/portfolio')).body.portfolio;
      expect(p.cash).toBeCloseTo(100000 - (i + 1) * 200.1 - 200, 2);
    }
  });
});
