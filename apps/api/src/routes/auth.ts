import { randomInt, randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { AVATARS, CONSENT_VERSION, type AppContext } from '../context.js';
import { takePendingHash } from '../auth/drivers.js';
import { cancelledIndexes, newId } from '../db/dynamo.js';
import { K, type FamilyRec, type UserRec } from '../db/model.js';
import { audit, auditItem } from '../lib/audit.js';
import { AppError } from '../lib/errors.js';
import { hashIp } from '../lib/hash.js';

const WORDS = ['OTTER', 'PANDA', 'TIGER', 'MAPLE', 'COMET', 'RIVER', 'ACORN', 'EAGLE', 'CORAL', 'LUNAR', 'PIXEL', 'SPROUT', 'BISON', 'MANGO', 'ORBIT', 'CEDAR'];

export function familyCode(): string {
  return `${WORDS[randomInt(WORDS.length)]}${randomInt(100, 1000)}`;
}

const email = z.string().trim().toLowerCase().email().max(254);
const PARENT_CONSENT = 'I am the parent or legal guardian, I am 18 or older, and I agree to the Terms and Privacy Policy, including the children’s privacy notice.';

export function registerAuthRoutes(app: FastifyInstance, ctx: AppContext) {
  const { ddb, auth, sessions } = ctx;
  const strict = { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } };

  const parentSubjectByEmail = async (e: string) => {
    const ref = await ddb.get<{ userId: string }>(K.uniqEmail(e).PK, 'META');
    if (!ref) return undefined;
    return (await ddb.get<UserRec>(K.user(ref.userId).PK, 'META'))?.authSubject;
  };

  app.post('/api/auth/register', strict, async (req, reply) => {
    const body = z.object({
      email,
      password: z.string().min(10, 'Use at least 10 characters.').max(128),
      displayName: z.string().trim().min(1).max(40),
      familyName: z.string().trim().min(1).max(40).optional(),
      consent: z.object({ isParentOrGuardian: z.literal(true), agreesToTerms: z.literal(true) }),
    }).parse(req.body);

    if (await ddb.get(K.uniqEmail(body.email).PK, 'META')) throw new AppError(409, 'EMAIL_TAKEN', 'An account with that email already exists.');

    const { subject, needsConfirmation } = await auth.registerParent(body.email, body.password);
    const passwordHash = takePendingHash(subject);
    const now = new Date(ctx.now()).toISOString();
    const userId = randomUUID();
    const familyId = randomUUID();
    let created = false;
    try {
      for (let attempt = 0; attempt < 10 && !created; attempt++) {
        const code = familyCode();
        const fam: FamilyRec = { ...K.family(familyId), id: familyId, name: body.familyName ?? `${body.displayName}'s family`, familyCode: code, createdAt: now };
        const user: UserRec = {
          ...K.user(userId), id: userId, familyId, familyCode: code, role: 'parent', username: body.email, email: body.email,
          displayName: body.displayName, avatar: '🦉', authSubject: subject, passwordHash, disabled: false, createdAt: now, updatedAt: now,
          GSI1PK: `FAM#${familyId}`, GSI1SK: `USER#${now}#${userId}`,
        } as UserRec;
        const isNew = 'attribute_not_exists(PK)';
        try {
          await ddb.transact([
            { Put: { Item: { ...K.uniqFamilyCode(code), familyId }, ConditionExpression: isNew } as any },
            { Put: { Item: { ...K.uniqEmail(body.email), userId }, ConditionExpression: isNew } as any },
            { Put: { Item: { ...K.uniqSubject(subject), userId }, ConditionExpression: isNew } as any },
            { Put: { Item: fam } as any },
            { Put: { Item: user } as any },
            { Put: { Item: { ...K.consent(userId, newId(ctx.now())), version: CONSENT_VERSION, statement: PARENT_CONSENT, ipHash: hashIp(req.ip), createdAt: now } } as any },
            { Put: { Item: auditItem({ familyId, actor: userId, actorName: body.displayName, action: 'parent.register', ipHash: hashIp(req.ip) }, ctx.now()) } as any },
          ]);
          created = true;
        } catch (e) {
          const failed = cancelledIndexes(e);
          if (failed.includes(1)) throw new AppError(409, 'EMAIL_TAKEN', 'An account with that email already exists.');
          if (!failed.includes(0)) throw e; // anything but a family-code collision
        }
      }
      if (!created) throw new Error('could not allocate family code');
    } catch (err) {
      await auth.deleteIdentity(subject).catch(() => undefined);
      throw err;
    }

    if (needsConfirmation) return reply.code(201).send({ needsConfirmation: true, email: body.email });
    const tokens = await auth.login(subject, body.password);
    sessions.setCookies(reply, tokens, 'parent');
    return reply.code(201).send({ needsConfirmation: false, user: await sessions.userBySubject(subject) });
  });

  app.post('/api/auth/confirm', strict, async (req) => {
    const body = z.object({ email, code: z.string().trim().min(4).max(10) }).parse(req.body);
    const subject = await parentSubjectByEmail(body.email);
    if (!subject) throw new AppError(400, 'BAD_CODE', 'That confirmation code is not valid.');
    await auth.confirmParent(subject, body.code);
    return { ok: true };
  });

  app.post('/api/auth/resend', strict, async (req) => {
    const body = z.object({ email }).parse(req.body);
    const subject = await parentSubjectByEmail(body.email);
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
    if (body.kind === 'parent') subject = await parentSubjectByEmail(body.email);
    else {
      const fam = await ddb.get<{ familyId: string }>(K.uniqFamilyCode(body.familyCode).PK, 'META');
      const ref = fam ? await ddb.get<{ userId: string }>(K.uniqFamUser(fam.familyId, body.username).PK, 'META') : null;
      const user = ref ? await ddb.get<UserRec>(K.user(ref.userId).PK, 'META') : null;
      if (user?.role === 'child' && !user.disabled) subject = user.authSubject;
    }
    if (!subject) throw new AppError(401, 'INVALID_LOGIN', 'That username or password is not right.');
    const tokens = await auth.login(subject, body.password);
    const user = await sessions.userBySubject(subject);
    if (!user) throw new AppError(401, 'INVALID_LOGIN', 'That username or password is not right.');
    sessions.setCookies(reply, tokens, user.role);
    await audit(ddb, { familyId: user.familyId, actor: user.id, actorName: user.displayName, action: `${user.role}.login`, ipHash: hashIp(req.ip) }, ctx.now());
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
    const sets = ['updatedAt = :t'];
    const values: Record<string, unknown> = { ':t': new Date(ctx.now()).toISOString() };
    if (body.displayName) { sets.push('displayName = :n'); values[':n'] = body.displayName; }
    if (body.avatar) { sets.push('avatar = :a'); values[':a'] = body.avatar; }
    await ddb.update(K.user(req.user!.id).PK, 'META', `SET ${sets.join(', ')}`, values);
    return { ok: true };
  });
}
