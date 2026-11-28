import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { accountItems, Client, closeShared, family, loginChild, makeChild, makeParent, orderId, setup, type TestEnv } from './helpers.js';

let env: TestEnv;
beforeEach(async () => {
  env = await setup();
  env.provider.set('AAPL', 200, 198);
});
afterEach(async () => env.close());
afterAll(closeShared);

describe('registration & authentication', () => {
  it('registers a parent with consent and signs them in', async () => {
    const { client, user } = await makeParent(env.app, 'mom@example.com');
    expect(user.role).toBe('parent');
    expect(user.familyCode).toMatch(/^[A-Z]+\d{3}$/);
    const me = await client.get('/api/auth/me');
    expect(me.body.user.email).toBe('mom@example.com');
    const consent = await env.ddb.queryPrefix(`USER#${user.id}`, 'CONSENT#');
    expect(consent).toHaveLength(1);
  });

  it('requires parental consent and strong passwords', async () => {
    const c = new Client(env.app);
    const noConsent = await c.post('/api/auth/register', { email: 'a@b.com', password: 'correct-horse-battery', displayName: 'A', consent: { isParentOrGuardian: false, agreesToTerms: true } });
    expect(noConsent.statusCode).toBe(400);
    const weak = await c.post('/api/auth/register', { email: 'a@b.com', password: 'short', displayName: 'A', consent: { isParentOrGuardian: true, agreesToTerms: true } });
    expect(weak.statusCode).toBe(400);
  });

  it('rejects duplicate emails and wrong passwords', async () => {
    await makeParent(env.app, 'dad@example.com');
    await expect(makeParent(env.app, 'dad@example.com')).rejects.toThrow(/EMAIL_TAKEN/);
    const c = new Client(env.app);
    const bad = await c.post('/api/auth/login', { kind: 'parent', email: 'dad@example.com', password: 'nope-nope-nope' });
    expect(bad.statusCode).toBe(401);
    const good = await c.post('/api/auth/login', { kind: 'parent', email: 'DAD@example.com', password: 'correct-horse-battery' });
    expect(good.statusCode).toBe(200);
  });

  it('lets a child sign in with family code + username, without any email', async () => {
    const { client } = await makeParent(env.app);
    const child = await makeChild(client, 'sam');
    expect(child.startingBalance).toBe(100000);
    const kid = await loginChild(env.app, child.familyCode.toLowerCase(), 'SAM');
    const me = await kid.get('/api/auth/me');
    expect(me.body.user.role).toBe('child');
    expect(me.body.user.email).toBeNull();
    const row = await env.ddb.get<any>(`USER#${child.id}`, 'META');
    expect(row.email).toBeNull();
  });

  it('gives each new child exactly $100,000 virtual cash recorded in the ledger', async () => {
    const { client } = await makeParent(env.app);
    const child = await makeChild(client, 'ana');
    const acct = await env.ddb.get<any>(`ACCT#${child.id}`, 'META');
    expect(Number(acct.cash)).toBe(100000);
    const ledger = await accountItems(env, child.id, 'LED#');
    expect(ledger.map((l) => [l.kind, Number(l.amount)])).toEqual([['deposit', 100000]]);
  });

  it('refreshes an expired access token using the refresh cookie', async () => {
    const { client } = await makeParent(env.app);
    client.cookies.set('ss_at', 'garbage');
    const me = await client.get('/api/auth/me');
    expect(me.body.user?.role).toBe('parent');
    expect(client.cookies.get('ss_at')).not.toBe('garbage');
  });

  it('logs out and clears the session', async () => {
    const { client } = await makeParent(env.app);
    await client.post('/api/auth/logout');
    expect((await client.get('/api/auth/me')).body.user).toBeNull();
  });

  it('blocks state-changing requests without the CSRF header', async () => {
    const { client } = await makeParent(env.app);
    const r = await client.req('POST', '/api/family/children', { username: 'x', displayName: 'x', password: 'kidpass123', consent: true }, { 'x-stocksprout': '' });
    expect(r.statusCode).toBe(403);
  });
});

describe('parent and child permissions', () => {
  it('children cannot use parent endpoints', async () => {
    const { kid, child } = await family(env);
    expect((await kid.get('/api/family')).statusCode).toBe(403);
    expect((await kid.post(`/api/family/children/${child.id}/reset`)).statusCode).toBe(403);
    expect((await kid.patch(`/api/family/children/${child.id}`, { dailyTradeLimit: 500 })).statusCode).toBe(403);
  });

  it('parents cannot trade (only kid profiles have accounts)', async () => {
    const { parent } = await family(env);
    const r = await parent.client.post('/api/orders', { symbol: 'AAPL', side: 'buy', type: 'market', quantity: 1, clientOrderId: orderId() });
    expect(r.statusCode).toBe(403);
  });

  it('a parent cannot see or manage another family’s child', async () => {
    const a = await family(env);
    const b = await makeParent(env.app);
    for (const path of ['', '/portfolio', '/orders', '/ledger', '/learning']) {
      expect((await b.client.get(`/api/family/children/${a.child.id}${path}`)).statusCode).toBe(404);
    }
    expect((await b.client.post(`/api/family/children/${a.child.id}/reset`)).statusCode).toBe(404);
    expect((await b.client.del(`/api/family/children/${a.child.id}`)).statusCode).toBe(404);
    expect((await b.client.get('/api/family')).body.children).toHaveLength(0);
  });

  it('a child only ever sees their own portfolio, orders and watchlist', async () => {
    const { parent, kid } = await family(env);
    const sib = await makeChild(parent.client, 'sibling');
    const kid2 = await loginChild(env.app, sib.familyCode, 'sibling');
    const buy = await kid.post('/api/orders', { symbol: 'AAPL', side: 'buy', type: 'market', quantity: 2, clientOrderId: orderId() });
    expect(buy.statusCode).toBe(201);
    await kid.post('/api/watchlist', { symbol: 'AAPL' });
    expect((await kid2.get('/api/orders')).body.orders).toHaveLength(0);
    expect((await kid2.get('/api/portfolio')).body.portfolio.holdings).toHaveLength(0);
    expect((await kid2.get('/api/watchlist')).body.symbols).toHaveLength(0);
    // cannot cancel a sibling's order
    expect((await kid2.del(`/api/orders/${buy.body.order.id}`)).statusCode).toBe(404);
  });

  it('parents can view a child portfolio, change limits, reset and delete', async () => {
    const { parent, child, kid } = await family(env);
    await kid.post('/api/orders', { symbol: 'AAPL', side: 'buy', type: 'market', quantity: 10, clientOrderId: orderId() });
    const p = await parent.client.get(`/api/family/children/${child.id}/portfolio`);
    expect(p.body.portfolio.holdings[0].symbol).toBe('AAPL');
    const upd = await parent.client.patch(`/api/family/children/${child.id}`, { maxOrderValue: 500, dailyTradeLimit: 5, leaderboardOptIn: true });
    expect(upd.body.child).toMatchObject({ maxOrderValue: 500, dailyTradeLimit: 5, leaderboardOptIn: true });
    const reset = await parent.client.post(`/api/family/children/${child.id}/reset`, { startingBalance: 50000 });
    expect(reset.statusCode).toBe(200);
    const after = (await kid.get('/api/portfolio')).body.portfolio;
    expect(after).toMatchObject({ cash: 50000, totalValue: 50000, holdings: [], startingBalance: 50000 });
    const audit = (await parent.client.get('/api/family/audit')).body.entries.map((e: any) => e.action);
    expect(audit).toEqual(expect.arrayContaining(['child.create', 'child.settings', 'child.reset']));
    const del = await parent.client.del(`/api/family/children/${child.id}`);
    expect(del.statusCode).toBe(200);
    expect(await accountItems(env, child.id, '')).toHaveLength(0);
    expect(await env.ddb.queryPrefix(`USER#${child.id}`, '')).toHaveLength(0);
  });

  it('parent can reset a kid password', async () => {
    const { parent, child } = await family(env);
    await parent.client.post(`/api/family/children/${child.id}/password`, { password: 'newpass456' });
    await expect(loginChild(env.app, child.familyCode, child.username)).rejects.toThrow();
    await loginChild(env.app, child.familyCode, child.username, 'newpass456');
  });
});
