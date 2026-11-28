import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { loadConfig } from '../src/config.js';
import { buildApp } from '../src/app.js';
import { Ddb } from '../src/db/dynamo.js';
import { TestProvider } from '../src/market/test-provider.js';
import type { AppContext } from '../src/context.js';

/** DynamoDB Local endpoint (see docs/DEPLOYMENT.md#tests). */
export const DDB_ENDPOINT = process.env.DYNAMODB_ENDPOINT ?? 'http://localhost:8000';

/** Tuesday 2026-11-24 10:00 ET — regular session open. */
export const OPEN_TIME = Date.parse('2026-11-24T15:00:00Z');
/** Thanksgiving 2026-11-26 — market closed all day. */
export const HOLIDAY_TIME = Date.parse('2026-11-26T16:00:00Z');

export interface TestEnv {
  app: FastifyInstance;
  ctx: AppContext;
  ddb: Ddb;
  provider: TestProvider;
  clock: { t: number };
  close(): Promise<void>;
}

let tableSeq = 0;

export async function setup(overrides: Record<string, string> = {}): Promise<TestEnv> {
  // A fresh table per test keeps tests isolated (DynamoDB Local creates tables instantly).
  const table = `stocksprout_test_${process.pid}_${Date.now()}_${++tableSeq}`;
  const ddb = new Ddb({ table, region: 'us-east-1', endpoint: DDB_ENDPOINT });
  await ddb.ensureTable();
  const cfg = loadConfig({
    NODE_ENV: 'test', MARKET_DATA_PROVIDER: 'test', AUTH_DRIVER: 'local', SESSION_SECRET: 'test-secret-test-secret',
    DYNAMODB_TABLE: table, DYNAMODB_ENDPOINT: DDB_ENDPOINT, EXEC_SLIPPAGE_BPS: '0', EXEC_DEFAULT_SPREAD_BPS: '0', ...overrides,
  });
  const clock = { t: OPEN_TIME };
  const provider = new TestProvider();
  provider.now = () => clock.t;
  // Advancing the clock a few seconds whenever a test changes a price makes the
  // service treat cached quotes as stale, like a real market moving over time.
  const set = provider.set.bind(provider);
  provider.set = (...args: Parameters<TestProvider['set']>) => {
    clock.t += 3000;
    set(...args);
  };
  const { app, ctx } = await buildApp(cfg, { ddb, provider, now: () => clock.t, background: false });
  return { app, ctx, ddb, provider, clock, close: () => app.close() };
}

export async function closeShared() {}

/** All items of one kind for an account (test assertions). */
export async function accountItems(env: TestEnv, userId: string, prefix: string) {
  return env.ddb.queryPrefix<Record<string, any>>(`ACCT#${userId}`, prefix);
}

/** Minimal cookie-jar client around app.inject(). */
export class Client {
  cookies = new Map<string, string>();
  constructor(private app: FastifyInstance) {}

  async req(method: string, url: string, body?: unknown, headers: Record<string, string> = {}): Promise<LightMyRequestResponse & { body: any }> {
    const res = await this.app.inject({
      method: method as any, url, payload: body as any,
      headers: {
        'x-stocksprout': '1',
        cookie: [...this.cookies].map(([k, v]) => `${k}=${v}`).join('; '),
        ...headers,
      },
    });
    for (const c of res.cookies as Array<{ name: string; value: string; maxAge?: number }>) {
      if (c.value === '' || c.maxAge === 0) this.cookies.delete(c.name);
      else this.cookies.set(c.name, c.value);
    }
    let parsed: any = res.body;
    try {
      parsed = JSON.parse(res.body);
    } catch {
      /* non-JSON */
    }
    return Object.assign(res, { body: parsed });
  }
  get = (url: string) => this.req('GET', url);
  post = (url: string, body?: unknown) => this.req('POST', url, body ?? {});
  patch = (url: string, body?: unknown) => this.req('PATCH', url, body ?? {});
  del = (url: string) => this.req('DELETE', url);
}

let n = 0;
export async function makeParent(app: FastifyInstance, email = `parent${++n}@example.com`) {
  const c = new Client(app);
  const r = await c.post('/api/auth/register', {
    email, password: 'correct-horse-battery', displayName: 'Pat',
    consent: { isParentOrGuardian: true, agreesToTerms: true },
  });
  if (r.statusCode !== 201) throw new Error(`register failed: ${JSON.stringify(r.body)}`);
  return { client: c, user: r.body.user, email };
}

export async function makeChild(parent: Client, username = `kid${++n}`, extra: Record<string, unknown> = {}) {
  const r = await parent.post('/api/family/children', { username, displayName: `Kid ${n}`, password: 'kidpass123', consent: true, ...extra });
  if (r.statusCode !== 201) throw new Error(`create child failed: ${JSON.stringify(r.body)}`);
  return r.body.child;
}

export async function loginChild(app: FastifyInstance, familyCode: string, username: string, password = 'kidpass123') {
  const c = new Client(app);
  const r = await c.post('/api/auth/login', { kind: 'child', familyCode, username, password });
  if (r.statusCode !== 200) throw new Error(`child login failed: ${JSON.stringify(r.body)}`);
  return c;
}

/** Parent + one logged-in child, ready to trade. */
export async function family(env: TestEnv) {
  const parent = await makeParent(env.app);
  const child = await makeChild(parent.client);
  const kid = await loginChild(env.app, child.familyCode, child.username);
  return { parent, child, kid };
}

let oid = 0;
export const orderId = () => `test-order-${Date.now()}-${++oid}`;
