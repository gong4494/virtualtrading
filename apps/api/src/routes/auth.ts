import { randomInt } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { AVATARS, CONSENT_VERSION, type AppContext } from '../context.js';
import { takePendingHash } from '../auth/drivers.js';
import { withTx } from '../db/pool.js';
import { audit } from '../lib/audit.js';
import { AppError } from '../lib/errors.js';
import { hashIp } from '../lib/hash.js';

const WORDS = ['OTTER', 'PANDA', 'TIGER', 'MAPLE', 'COMET', 'RIVER', 'ACORN', 'EAGLE', 'CORAL', 'LUNAR', 'PIXEL', 'SPROUT', 'BISON', 'MANGO', 'ORBIT', 'CEDAR'];

export function familyCode(): string {
  return `${WORDS[randomInt(WORDS.length)]}${randomInt(100, 1000)}`;
}

const email = z.string().trim().toLowerCase().email().max(254);
const PARENT_CONSENT = 'I am the parent or legal guardian, I am 18 or older, and I agree to the Terms and Privacy Policy, including the children’s privacy notice.';

export function registerAuthRoutes(app: FastifyInstance, ctx: AppContext) {
  const { db, auth, sessions } = ctx;
  const strict = { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } };

  app.post('/api/auth/register', strict, async (req, reply) => {
    const body = z.object({
      email,
      password: z.string().min(10, 'Use at least 10 characters.').max(128),
      displayName: z.string().trim().min(1).max(40),
      familyName: z.string().trim().min(1).max(40).optional(),
      consent: z.object({ isParentOrGuardian: z.literal(true), agreesToTerms: z.literal(true) }),
    }).parse(req.body);

    const taken = await db.query("SELECT 1 FROM users WHERE role = 'parent' AND email = $1", [body.email]);
    if (taken.rowCount) throw new AppError(409, 'EMAIL_TAKEN', 'An account with that email already exists.');

    const { subject, needsConfirmation } = await auth.registerParent(body.email, body.password);
    const user = await withTx(db, async (tx) => {
      let fam;
      for (let i = 0; i < 10 && !fam; i++) {
        fam = (await tx.query('INSERT INTO families (name, family_code) VALUES ($1, $2) ON CONFLICT (family_code) DO NOTHING RETURNING *',
          [body.familyName ?? `${body.displayName}'s family`, familyCode()])).rows[0];
      }
      if (!fam) throw new Error('could not allocate family code');
      const u = (await tx.query(
        `INSERT INTO users (family_id, role, username, email, display_name, avatar, auth_subject, password_hash)
         VALUES ($1, 'parent', $2, $2, $3, '🦉', $4, $5) RETURNING *`,
        [fam.id, body.email, body.displayName, subject, takePendingHash(subject)],
      )).rows[0];
      await tx.query('INSERT INTO parental_consents (parent_user_id, consent_version, statement, ip_hash) VALUES ($1, $2, $3, $4)',
        [u.id, CONSENT_VERSION, PARENT_CONSENT, hashIp(req.ip)]);
      await audit(tx, { actor: u.id, action: 'parent.register', ipHash: hashIp(req.ip) });
      return u;
    }).catch(async (err) => {
      await auth.deleteIdentity(subject).catch(() => undefined);
      throw err;
    });

    if (needsConfirmation) return reply.code(201).send({ needsConfirmation: true, email: user.email });
    const tokens = await auth.login(subject, body.password);
    sessions.setCookies(reply, tokens, 'parent');
    return reply.code(201).send({ needsConfirmation: false, user: await sessions.userBySubject(subject) });
  });

  const parentByEmail = async (e: string) =>
    (await db.query("SELECT auth_subject FROM users WHERE role = 'parent' AND email = $1", [e])).rows[0]?.auth_subject as string | undefined;

  app.post('/api/auth/confirm', strict, async (req) => {
    const body = z.object({ email, code: z.string().trim().min(4).max(10) }).parse(req.body);
    const subject = await parentByEmail(body.email);
    if (!subject) throw new AppError(400, 'BAD_CODE', 'That confirmation code is not valid.');
    await auth.confirmParent(subject, body.code);
    return { ok: true };
  });

  app.post('/api/auth/resend', strict, async (req) => {
    const body = z.object({ email }).parse(req.body);
    const subject = await parentByEmail(body.email);
    if (subject) await auth.resendConfirmation(subject).catch(() => undefined);
    return { ok: true }; // do not reveal whether the email exists
  });

  app.post('/api/auth/login', strict, async (req, reply) => {
    const body = z.union([
      z.object({ kind: z.literal('parent'), email, password: z.string().min(1).max(128) }),
      z.object({
        kind: z.literal('child'),
        familyCode: z.string().trim().toUpperCase().min(3).max(16),
        username: z.string().trim().toLowerCase().min(1).max(20),
        password: z.string().min(1).max(128),
      }),
    ]).parse(req.body);

    let subject: string | undefined;
    if (body.kind === 'parent') subject = await parentByEmail(body.email);
    else {
      subject = (await db.query(
        `SELECT u.auth_subject FROM users u JOIN families f ON f.id = u.family_id
         WHERE f.family_code = $1 AND u.username = $2 AND u.role = 'child' AND NOT u.disabled`,
        [body.familyCode, body.username],
      )).rows[0]?.auth_subject;
    }
    if (!subject) throw new AppError(401, 'INVALID_LOGIN', 'That username or password is not right.');
    const tokens = await auth.login(subject, body.password);
    const user = await sessions.userBySubject(subject);
    if (!user) throw new AppError(401, 'INVALID_LOGIN', 'That username or password is not right.');
    sessions.setCookies(reply, tokens, user.role);
    await audit(db, { actor: user.id, action: `${user.role}.login`, ipHash: hashIp(req.ip) });
    return { user };
  });

  app.post('/api/auth/logout', async (req, reply) => {
    await auth.logout(req.cookies.ss_rt ?? null);
    sessions.clearCookies(reply);
    return { ok: true };
  });

  app.get('/api/auth/me', async (req, reply) => {
    const user = await sessions.resolve(req, reply);
    if (!user) return { user: null };
    const { subject: _s, ...pub } = user;
    return { user: pub };
  });

  app.patch('/api/auth/me', { preHandler: sessions.require() }, async (req) => {
    const body = z.object({
      displayName: z.string().trim().min(1).max(40).optional(),
      avatar: z.enum(AVATARS as [string, ...string[]]).optional(),
    }).parse(req.body);
    await db.query('UPDATE users SET display_name = COALESCE($2, display_name), avatar = COALESCE($3, avatar), updated_at = now() WHERE id = $1',
      [req.user!.id, body.displayName ?? null, body.avatar ?? null]);
    return { ok: true };
  });
}
