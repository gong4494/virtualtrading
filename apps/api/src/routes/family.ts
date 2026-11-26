import Decimal from 'decimal.js';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { ChildProfile } from '@stocksprout/shared';
import { AVATARS, CONSENT_VERSION, type AppContext } from '../context.js';
import { takePendingHash } from '../auth/drivers.js';
import { withTx } from '../db/pool.js';
import { audit } from '../lib/audit.js';
import { AppError } from '../lib/errors.js';
import { hashIp } from '../lib/hash.js';
import { toOrder } from '../trading/engine.js';
import { ledgerRow } from './trading.js';

type Row = Record<string, any>;

export function toChildProfile(r: Row): ChildProfile {
  return {
    id: r.id, role: 'child', username: r.username, displayName: r.display_name, avatar: r.avatar, familyId: r.family_id,
    familyCode: r.family_code, startingBalance: Number(r.starting_balance), maxOrderValue: r.max_order_value === null ? null : Number(r.max_order_value),
    dailyTradeLimit: r.daily_trade_limit, leaderboardOptIn: r.leaderboard_opt_in, tradingEnabled: r.trading_enabled,
    createdAt: new Date(r.created_at).toISOString(),
  };
}

const CHILD_CONSENT = 'As the parent or legal guardian, I consent to creating this child profile and to the collection of the limited information described in the children’s privacy notice (a nickname, username and in-app activity).';

export function registerFamilyRoutes(app: FastifyInstance, ctx: AppContext) {
  const { db, auth, sessions, engine, portfolio, games } = ctx;
  const parent = { preHandler: sessions.require('parent') };

  /** Strict account isolation: a parent can only reach children in their own family. */
  async function ownChild(req: FastifyRequest): Promise<Row> {
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
    const r = await db.query(
      `SELECT u.*, f.family_code, cs.* , u.id AS id, u.created_at AS created_at FROM users u
       JOIN families f ON f.id = u.family_id JOIN child_settings cs ON cs.user_id = u.id
       WHERE u.id = $1 AND u.family_id = $2 AND u.role = 'child'`,
      [id, req.user!.familyId],
    );
    if (!r.rows[0]) throw new AppError(404, 'NOT_FOUND', 'Child profile not found.');
    return r.rows[0];
  }

  app.get('/api/family', parent, async (req) => {
    const fam = (await db.query('SELECT id, name, family_code FROM families WHERE id = $1', [req.user!.familyId])).rows[0];
    const kids = (await db.query(
      `SELECT u.*, f.family_code, cs.*, u.id AS id, u.created_at AS created_at, a.id AS account_id FROM users u
       JOIN families f ON f.id = u.family_id JOIN child_settings cs ON cs.user_id = u.id JOIN accounts a ON a.user_id = u.id
       WHERE u.family_id = $1 AND u.role = 'child' ORDER BY u.created_at`, [req.user!.familyId],
    )).rows;
    const values = await portfolio.valueAccounts(kids.map((k) => k.account_id));
    const lessons = (await db.query('SELECT user_id, count(*)::int n FROM lesson_progress WHERE user_id = ANY($1) GROUP BY user_id', [kids.map((k) => k.id)])).rows;
    const badges = (await db.query('SELECT user_id, count(*)::int n FROM achievements WHERE user_id = ANY($1) GROUP BY user_id', [kids.map((k) => k.id)])).rows;
    return {
      family: { id: fam.id, name: fam.name, familyCode: fam.family_code },
      children: kids.map((k) => {
        const v = values.get(k.account_id);
        const total = v ? Number(v.total.toDecimalPlaces(2)) : 0;
        const start = v ? Number(v.starting) : 0;
        return {
          ...toChildProfile(k), totalValue: total, totalPl: Number((total - start).toFixed(2)),
          returnPct: start ? Number((((total - start) / start) * 100).toFixed(2)) : 0, holdings: v?.holdings ?? 0,
          lessonsCompleted: lessons.find((l) => l.user_id === k.id)?.n ?? 0, badges: badges.find((b) => b.user_id === k.id)?.n ?? 0,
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

    const count = (await db.query("SELECT count(*)::int n FROM users WHERE family_id = $1 AND role = 'child'", [req.user!.familyId])).rows[0].n;
    if (count >= 10) throw new AppError(400, 'TOO_MANY_CHILDREN', 'A family can have up to 10 kid profiles.');
    const exists = await db.query('SELECT 1 FROM users WHERE family_id = $1 AND username = $2', [req.user!.familyId, body.username]);
    if (exists.rowCount) throw new AppError(409, 'USERNAME_TAKEN', 'That username is already used in your family.');

    const starting = new Decimal(body.startingBalance ?? ctx.cfg.DEFAULT_STARTING_BALANCE).toDecimalPlaces(2);
    const { subject } = await auth.createChild(body.password);
    const child = await withTx(db, async (tx) => {
      const u = (await tx.query(
        `INSERT INTO users (family_id, role, username, display_name, avatar, auth_subject, password_hash)
         VALUES ($1, 'child', $2, $3, $4, $5, $6) RETURNING *`,
        [req.user!.familyId, body.username, body.displayName, body.avatar, subject, takePendingHash(subject)],
      )).rows[0];
      await tx.query('INSERT INTO child_settings (user_id, starting_balance) VALUES ($1, $2)', [u.id, starting.toString()]);
      const at = new Date(ctx.now());
      const a = (await tx.query('INSERT INTO accounts (user_id, cash, starting_balance, epoch_started_at, created_at) VALUES ($1, $2, $2, $3, $3) RETURNING *',
        [u.id, starting.toString(), at])).rows[0];
      await tx.query(`INSERT INTO ledger_entries (account_id, epoch, kind, amount, cash_after, memo, created_at) VALUES ($1, 1, 'deposit', $2, $2, 'Starting virtual cash', $3)`,
        [a.id, starting.toString(), at]);
      await tx.query('INSERT INTO parental_consents (parent_user_id, child_user_id, consent_version, statement, ip_hash) VALUES ($1, $2, $3, $4, $5)',
        [req.user!.id, u.id, CONSENT_VERSION, CHILD_CONSENT, hashIp(req.ip)]);
      await audit(tx, { actor: req.user!.id, target: u.id, action: 'child.create', details: { startingBalance: starting.toString() }, ipHash: hashIp(req.ip) });
      return u;
    }).catch(async (err) => {
      await auth.deleteIdentity(subject).catch(() => undefined);
      throw err;
    });
    const full = (await db.query(
      `SELECT u.*, f.family_code, cs.*, u.id AS id, u.created_at AS created_at FROM users u JOIN families f ON f.id = u.family_id
       JOIN child_settings cs ON cs.user_id = u.id WHERE u.id = $1`, [child.id])).rows[0];
    return reply.code(201).send({ child: toChildProfile(full) });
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
    await withTx(db, async (tx) => {
      await tx.query('UPDATE users SET display_name = COALESCE($2, display_name), avatar = COALESCE($3, avatar), updated_at = now() WHERE id = $1',
        [child.id, body.displayName ?? null, body.avatar ?? null]);
      await tx.query(
        `UPDATE child_settings SET
           starting_balance = COALESCE($2, starting_balance),
           max_order_value = CASE WHEN $3::boolean THEN $4::numeric ELSE max_order_value END,
           daily_trade_limit = COALESCE($5, daily_trade_limit),
           leaderboard_opt_in = COALESCE($6, leaderboard_opt_in),
           trading_enabled = COALESCE($7, trading_enabled), updated_at = now()
         WHERE user_id = $1`,
        [child.id, body.startingBalance ?? null, body.maxOrderValue !== undefined, body.maxOrderValue ?? null,
          body.dailyTradeLimit ?? null, body.leaderboardOptIn ?? null, body.tradingEnabled ?? null],
      );
      await audit(tx, { actor: req.user!.id, target: child.id, action: 'child.settings', details: body, ipHash: hashIp(req.ip) });
    });
    return { child: toChildProfile(await ownChild(req)) };
  });

  app.post('/api/family/children/:id/reset', parent, async (req) => {
    const child = await ownChild(req);
    const body = z.object({ startingBalance: z.number().positive().max(10_000_000).optional() }).parse(req.body ?? {});
    const amount = new Decimal(body.startingBalance ?? child.starting_balance).toDecimalPlaces(2);
    if (body.startingBalance) await db.query('UPDATE child_settings SET starting_balance = $2 WHERE user_id = $1', [child.id, amount.toString()]);
    await engine.resetAccount(child.id, amount);
    await audit(db, { actor: req.user!.id, target: child.id, action: 'child.reset', details: { startingBalance: amount.toString() }, ipHash: hashIp(req.ip) });
    return { ok: true };
  });

  app.post('/api/family/children/:id/password', { ...parent, config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async (req) => {
    const child = await ownChild(req);
    const { password } = z.object({ password: z.string().min(8).max(64) }).parse(req.body);
    await auth.setPassword(child.auth_subject, password);
    await audit(db, { actor: req.user!.id, target: child.id, action: 'child.password', ipHash: hashIp(req.ip) });
    return { ok: true };
  });

  /** Permanently delete a child's profile and data (parental right to delete). */
  app.delete('/api/family/children/:id', parent, async (req) => {
    const child = await ownChild(req);
    await withTx(db, async (tx) => {
      await tx.query("SELECT set_config('app.allow_ledger_delete', 'on', true)");
      await audit(tx, { actor: req.user!.id, target: null, action: 'child.delete', details: { username: child.username }, ipHash: hashIp(req.ip) });
      await tx.query('DELETE FROM users WHERE id = $1', [child.id]);
    });
    await auth.deleteIdentity(child.auth_subject).catch(() => undefined);
    return { ok: true };
  });

  app.get('/api/family/children/:id/portfolio', parent, async (req) => {
    const child = await ownChild(req);
    return { portfolio: await portfolio.summary(child.id), performance: await portfolio.performance(child.id) };
  });

  app.get('/api/family/children/:id/orders', parent, async (req) => {
    const child = await ownChild(req);
    const rows = (await db.query(
      'SELECT o.* FROM orders o JOIN accounts a ON a.id = o.account_id WHERE a.user_id = $1 ORDER BY o.created_at DESC LIMIT 200', [child.id])).rows;
    return { orders: rows.map(toOrder) };
  });

  app.get('/api/family/children/:id/ledger', parent, async (req) => {
    const child = await ownChild(req);
    const rows = (await db.query(
      'SELECT l.* FROM ledger_entries l JOIN accounts a ON a.id = l.account_id WHERE a.user_id = $1 ORDER BY l.id DESC LIMIT 300', [child.id])).rows;
    return { ledger: rows.map(ledgerRow) };
  });

  app.get('/api/family/children/:id/learning', parent, async (req) => {
    const child = await ownChild(req);
    return {
      lessons: await games.lessonProgress(child.id),
      achievements: await games.list(child.id),
      challenge: await games.today(child.id),
    };
  });

  app.get('/api/family/audit', parent, async (req) => {
    const rows = (await db.query(
      `SELECT l.action, l.details, l.created_at, a.display_name AS actor, t.display_name AS target FROM audit_log l
       LEFT JOIN users a ON a.id = l.actor_user_id LEFT JOIN users t ON t.id = l.target_user_id
       WHERE a.family_id = $1 OR t.family_id = $1 ORDER BY l.id DESC LIMIT 100`, [req.user!.familyId])).rows;
    return { entries: rows.map((r) => ({ action: r.action, details: r.details, actor: r.actor, target: r.target, createdAt: new Date(r.created_at).toISOString() })) };
  });
}
