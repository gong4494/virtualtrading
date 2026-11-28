import { randomUUID } from 'node:crypto';
import Decimal from 'decimal.js';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { ChildProfile } from '@stocksprout/shared';
import { AVATARS, CONSENT_VERSION, type AppContext } from '../context.js';
import { takePendingHash } from '../auth/drivers.js';
import { cancelledIndexes, newId } from '../db/dynamo.js';
import { ALL_ACCOUNTS, K, LEADERBOARD_OPT_IN, type AccountRec, type LedgerRec, type OrderRec, type UserRec } from '../db/model.js';
import { audit, auditItem } from '../lib/audit.js';
import { AppError } from '../lib/errors.js';
import { hashIp } from '../lib/hash.js';
import { toOrder } from '../trading/engine.js';
import { ledgerRow } from './trading.js';

export function toChildProfile(r: UserRec): ChildProfile {
  return {
    id: r.id, role: 'child', username: r.username, displayName: r.displayName, avatar: r.avatar, familyId: r.familyId,
    familyCode: r.familyCode, startingBalance: Number(r.startingBalance), maxOrderValue: r.maxOrderValue ? Number(r.maxOrderValue) : null,
    dailyTradeLimit: r.dailyTradeLimit ?? 25, leaderboardOptIn: !!r.leaderboardOptIn, tradingEnabled: r.tradingEnabled !== false,
    createdAt: r.createdAt,
  };
}

const CHILD_CONSENT = 'As the parent or legal guardian, I consent to creating this child profile and to the collection of the limited information described in the children’s privacy notice (a nickname, username and in-app activity).';

export function registerFamilyRoutes(app: FastifyInstance, ctx: AppContext) {
  const { ddb, auth, sessions, engine, portfolio, games } = ctx;
  const parent = { preHandler: sessions.require('parent') };
  const nowIso = () => new Date(ctx.now()).toISOString();

  const familyMembers = (familyId: string) =>
    ddb.query<UserRec>({ IndexName: 'GSI1', KeyConditionExpression: 'GSI1PK = :p', ExpressionAttributeValues: { ':p': `FAM#${familyId}` } });

  /** Strict account isolation: a parent can only reach children in their own family. */
  async function ownChild(req: FastifyRequest): Promise<UserRec> {
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
    const u = await ddb.get<UserRec>(K.user(id).PK, 'META');
    if (!u || u.role !== 'child' || u.familyId !== req.user!.familyId) throw new AppError(404, 'NOT_FOUND', 'Child profile not found.');
    return u;
  }

  const who = (req: FastifyRequest) => ({ familyId: req.user!.familyId, actor: req.user!.id, actorName: req.user!.displayName, ipHash: hashIp(req.ip) });

  app.get('/api/family', parent, async (req) => {
    const fam = (await ddb.get<{ id: string; name: string; familyCode: string }>(K.family(req.user!.familyId).PK, 'META'))!;
    const kids = (await familyMembers(req.user!.familyId)).filter((u) => u.role === 'child').sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    const values = await portfolio.valueAccounts(kids.map((k) => k.id));
    const counts = await Promise.all(kids.map(async (k) => ({
      lessons: (await ddb.queryPrefix(`USER#${k.id}`, 'LESSON#')).length,
      badges: (await ddb.queryPrefix(`USER#${k.id}`, 'ACH#')).length,
    })));
    return {
      family: { id: fam.id, name: fam.name, familyCode: fam.familyCode },
      children: kids.map((k, i) => {
        const v = values.get(k.id);
        const total = v ? Number(v.total.toDecimalPlaces(2)) : 0;
        const start = v ? Number(v.starting) : 0;
        return {
          ...toChildProfile(k), totalValue: total, totalPl: Number((total - start).toFixed(2)),
          returnPct: start ? Number((((total - start) / start) * 100).toFixed(2)) : 0, holdings: v?.holdings ?? 0,
          lessonsCompleted: counts[i]!.lessons, badges: counts[i]!.badges,
        };
      }),
    };
  });

  app.post('/api/family/children', { ...parent, config: { rateLimit: { max: 20, timeWindow: '1 hour' } } }, async (req, reply) => {
    const body = z.object({
      username: z.string().trim().toLowerCase().regex(/^[a-z0-9_]{3,20}$/, 'Usernames use 3-20 letters, numbers or _.'),
      displayName: z.string().trim().min(1).max(24),
      avatar: z.enum(AVATARS as [string, ...string[]]).default('🦊'),
      password: z.string().min(8, 'Use at least 8 characters.').max(64),
      startingBalance: z.number().positive().max(10_000_000).optional(),
      consent: z.literal(true),
    }).parse(req.body);

    const familyId = req.user!.familyId;
    const kids = (await familyMembers(familyId)).filter((u) => u.role === 'child');
    if (kids.length >= 10) throw new AppError(400, 'TOO_MANY_CHILDREN', 'A family can have up to 10 kid profiles.');
    if (await ddb.get(K.uniqFamUser(familyId, body.username).PK, 'META')) throw new AppError(409, 'USERNAME_TAKEN', 'That username is already used in your family.');

    const starting = new Decimal(body.startingBalance ?? ctx.cfg.DEFAULT_STARTING_BALANCE).toDecimalPlaces(2).toString();
    const { subject } = await auth.createChild(body.password);
    const id = randomUUID();
    const now = nowIso();
    const child: UserRec = {
      ...K.user(id), id, familyId, familyCode: req.user!.familyCode, role: 'child', username: body.username, email: null,
      displayName: body.displayName, avatar: body.avatar, authSubject: subject, passwordHash: takePendingHash(subject), disabled: false,
      createdAt: now, updatedAt: now, startingBalance: starting, maxOrderValue: null, dailyTradeLimit: 25, leaderboardOptIn: false, tradingEnabled: true,
      GSI1PK: `FAM#${familyId}`, GSI1SK: `USER#${now}#${id}`,
    };
    const account: AccountRec & { GSI2PK: string; GSI2SK: string } = {
      ...K.account(id), userId: id, cash: starting, reservedCash: '0', startingBalance: starting, realizedPl: '0', epoch: 1, epochStartedAt: now,
      version: 1, filledCount: 0, limitFilledCount: 0, buyCount: 0, createdAt: now, GSI2PK: ALL_ACCOUNTS, GSI2SK: id,
    };
    const ledgerId = newId(ctx.now());
    const deposit: LedgerRec = {
      ...K.ledger(id, ledgerId), id: ledgerId, epoch: 1, orderId: null, kind: 'deposit', symbol: null, quantity: null, price: null,
      amount: starting, cashAfter: starting, realizedPl: null, memo: 'Starting virtual cash', createdAt: now,
    };
    try {
      await ddb.transact([
        { Put: { Item: { ...K.uniqFamUser(familyId, body.username), userId: id }, ConditionExpression: 'attribute_not_exists(PK)' } as any },
        { Put: { Item: { ...K.uniqSubject(subject), userId: id }, ConditionExpression: 'attribute_not_exists(PK)' } as any },
        { Put: { Item: child } as any },
        { Put: { Item: account } as any },
        { Put: { Item: deposit } as any },
        { Put: { Item: { ...K.consent(req.user!.id, newId(ctx.now())), childUserId: id, version: CONSENT_VERSION, statement: CHILD_CONSENT, ipHash: hashIp(req.ip), createdAt: now } } as any },
        { Put: { Item: auditItem({ ...who(req), target: id, targetName: body.displayName, action: 'child.create', details: { startingBalance: starting } }, ctx.now()) } as any },
      ]);
    } catch (err) {
      await auth.deleteIdentity(subject).catch(() => undefined);
      if (cancelledIndexes(err).includes(0)) throw new AppError(409, 'USERNAME_TAKEN', 'That username is already used in your family.');
      throw err;
    }
    return reply.code(201).send({ child: toChildProfile(child) });
  });

  app.get('/api/family/children/:id', parent, async (req) => ({ child: toChildProfile(await ownChild(req)) }));

  app.patch('/api/family/children/:id', parent, async (req) => {
    const child = await ownChild(req);
    const body = z.object({
      displayName: z.string().trim().min(1).max(24).optional(),
      avatar: z.enum(AVATARS as [string, ...string[]]).optional(),
      startingBalance: z.number().positive().max(10_000_000).optional(),
      maxOrderValue: z.number().positive().max(10_000_000).nullable().optional(),
      dailyTradeLimit: z.number().int().min(1).max(500).optional(),
      leaderboardOptIn: z.boolean().optional(),
      tradingEnabled: z.boolean().optional(),
    }).parse(req.body);
    const next: UserRec = {
      ...child,
      displayName: body.displayName ?? child.displayName,
      avatar: body.avatar ?? child.avatar,
      startingBalance: body.startingBalance !== undefined ? new Decimal(body.startingBalance).toDecimalPlaces(2).toString() : child.startingBalance,
      maxOrderValue: body.maxOrderValue !== undefined ? (body.maxOrderValue === null ? null : String(body.maxOrderValue)) : child.maxOrderValue,
      dailyTradeLimit: body.dailyTradeLimit ?? child.dailyTradeLimit,
      leaderboardOptIn: body.leaderboardOptIn ?? child.leaderboardOptIn,
      tradingEnabled: body.tradingEnabled ?? child.tradingEnabled,
      updatedAt: nowIso(),
    };
    // Global leaderboard membership is a sparse index entry, present only when opted in.
    const { GSI2PK: _p, GSI2SK: _s, ...rest } = next as UserRec & { GSI2PK?: string; GSI2SK?: string };
    const item = next.leaderboardOptIn ? { ...rest, GSI2PK: LEADERBOARD_OPT_IN, GSI2SK: child.id } : rest;
    await ddb.transact([
      { Put: { Item: item } as any },
      { Put: { Item: auditItem({ ...who(req), target: child.id, targetName: next.displayName, action: 'child.settings', details: body }, ctx.now()) } as any },
    ]);
    return { child: toChildProfile(next) };
  });

  app.post('/api/family/children/:id/reset', parent, async (req) => {
    const child = await ownChild(req);
    const body = z.object({ startingBalance: z.number().positive().max(10_000_000).optional() }).parse(req.body ?? {});
    const amount = new Decimal(body.startingBalance ?? child.startingBalance ?? ctx.cfg.DEFAULT_STARTING_BALANCE).toDecimalPlaces(2);
    if (body.startingBalance) await ddb.update(child.PK, 'META', 'SET startingBalance = :s', { ':s': amount.toString() });
    await engine.resetAccount(child.id, amount);
    await audit(ddb, { ...who(req), target: child.id, targetName: child.displayName, action: 'child.reset', details: { startingBalance: amount.toString() } }, ctx.now());
    return { ok: true };
  });

  app.post('/api/family/children/:id/password', { ...parent, config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async (req) => {
    const child = await ownChild(req);
    const { password } = z.object({ password: z.string().min(8).max(64) }).parse(req.body);
    await auth.setPassword(child.authSubject, password);
    await audit(ddb, { ...who(req), target: child.id, targetName: child.displayName, action: 'child.password' }, ctx.now());
    return { ok: true };
  });

  /** Permanently delete a child's profile and data (parental right to delete). */
  app.delete('/api/family/children/:id', parent, async (req) => {
    const child = await ownChild(req);
    const items = [
      ...(await ddb.queryPrefix<{ PK: string; SK: string }>(`USER#${child.id}`, '')),
      ...(await ddb.queryPrefix<{ PK: string; SK: string }>(`ACCT#${child.id}`, '')),
    ];
    await ddb.batchDelete([
      ...items.map(({ PK, SK }) => ({ PK, SK })),
      K.uniqSubject(child.authSubject),
      K.uniqFamUser(child.familyId, child.username),
    ]);
    await audit(ddb, { ...who(req), target: null, action: 'child.delete', details: { username: child.username } }, ctx.now());
    await auth.deleteIdentity(child.authSubject).catch(() => undefined);
    return { ok: true };
  });

  app.get('/api/family/children/:id/portfolio', parent, async (req) => {
    const child = await ownChild(req);
    return { portfolio: await portfolio.summary(child.id), performance: await portfolio.performance(child.id) };
  });

  app.get('/api/family/children/:id/orders', parent, async (req) => {
    const child = await ownChild(req);
    const rows = await ddb.queryPrefix<OrderRec>(`ACCT#${child.id}`, 'ORD#', { forward: false, limit: 200 });
    return { orders: rows.map(toOrder) };
  });

  app.get('/api/family/children/:id/ledger', parent, async (req) => {
    const child = await ownChild(req);
    const rows = await ddb.queryPrefix<LedgerRec>(`ACCT#${child.id}`, 'LED#', { forward: false, limit: 300 });
    return { ledger: rows.map(ledgerRow) };
  });

  app.get('/api/family/children/:id/learning', parent, async (req) => {
    const child = await ownChild(req);
    return { lessons: await games.lessonProgress(child.id), achievements: await games.list(child.id), challenge: await games.today(child.id) };
  });

  app.get('/api/family/audit', parent, async (req) => {
    const rows = await ddb.queryPrefix<{ action: string; details: unknown; actorName?: string; targetName?: string; createdAt: string }>(
      `FAM#${req.user!.familyId}`, 'AUDIT#', { forward: false, limit: 100 });
    return { entries: rows.map((r) => ({ action: r.action, details: r.details, actor: r.actorName ?? null, target: r.targetName ?? null, createdAt: r.createdAt })) };
  });
}
