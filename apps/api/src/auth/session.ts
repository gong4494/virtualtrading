import type { FastifyReply, FastifyRequest } from 'fastify';
import type { PublicUser, Role } from '@stocksprout/shared';
import type { Config } from '../config.js';
import type { Db } from '../db/pool.js';
import { AppError } from '../lib/errors.js';
import type { AuthDriver, Tokens } from './drivers.js';

export const AT_COOKIE = 'ss_at';
export const RT_COOKIE = 'ss_rt';

export interface SessionUser extends PublicUser {
  subject: string;
}

declare module 'fastify' {
  interface FastifyRequest {
    user?: SessionUser;
  }
}

type Row = Record<string, any>;

export function toPublicUser(r: Row): SessionUser {
  return {
    id: r.id,
    role: r.role,
    username: r.username,
    displayName: r.display_name,
    avatar: r.avatar,
    familyId: r.family_id,
    familyCode: r.family_code,
    email: r.role === 'parent' ? r.email : null,
    subject: r.auth_subject,
  };
}

export class Sessions {
  constructor(private cfg: Config, private db: Db, private auth: AuthDriver) {}

  private get secure() {
    return this.cfg.COOKIE_SECURE || this.cfg.PUBLIC_ORIGIN.startsWith('https://');
  }

  setCookies(reply: FastifyReply, tokens: Tokens, role: Role): void {
    const base = { httpOnly: true, secure: this.secure, sameSite: 'lax' as const, path: '/' };
    reply.setCookie(AT_COOKIE, tokens.accessToken, { ...base, maxAge: tokens.expiresIn });
    if (tokens.refreshToken) {
      // Kids get shorter sessions on shared family devices.
      reply.setCookie(RT_COOKIE, tokens.refreshToken, { ...base, maxAge: role === 'child' ? 7 * 86400 : 30 * 86400 });
    }
  }

  clearCookies(reply: FastifyReply): void {
    reply.clearCookie(AT_COOKIE, { path: '/' });
    reply.clearCookie(RT_COOKIE, { path: '/' });
  }

  async userBySubject(subject: string): Promise<SessionUser | null> {
    const r = await this.db.query(
      `SELECT u.*, f.family_code FROM users u JOIN families f ON f.id = u.family_id WHERE u.auth_subject = $1 AND NOT u.disabled`,
      [subject],
    );
    return r.rows[0] ? toPublicUser(r.rows[0]) : null;
  }

  /** Resolve the current user from cookies, transparently refreshing an expired access token. */
  async resolve(req: FastifyRequest, reply: FastifyReply | null): Promise<SessionUser | null> {
    const at = req.cookies[AT_COOKIE];
    if (at) {
      try {
        const { subject } = await this.auth.verify(at);
        return await this.userBySubject(subject);
      } catch {
        /* fall through to refresh */
      }
    }
    const rt = req.cookies[RT_COOKIE];
    if (!rt || !reply) return null;
    try {
      const t = await this.auth.refresh(rt);
      const user = await this.userBySubject(t.subject);
      if (user) this.setCookies(reply, t, user.role);
      return user;
    } catch {
      this.clearCookies(reply);
      return null;
    }
  }

  /** preHandler factory: require a signed-in user, optionally with a role. */
  require(role?: Role) {
    return async (req: FastifyRequest, reply: FastifyReply) => {
      const user = await this.resolve(req, reply);
      if (!user) throw new AppError(401, 'UNAUTHENTICATED', 'Please sign in.');
      if (role && user.role !== role) {
        throw new AppError(403, 'FORBIDDEN', role === 'child' ? 'This page is for kid accounts.' : 'Only parents can do that.');
      }
      req.user = user;
    };
  }
}
