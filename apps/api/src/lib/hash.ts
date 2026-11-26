import { createHash } from 'node:crypto';

/** One-way hash for IPs in audit logs: lets us spot abuse without storing raw IPs. */
export function hashIp(ip: string | undefined, salt = process.env.SESSION_SECRET ?? 'stocksprout'): string | null {
  if (!ip) return null;
  return createHash('sha256').update(`${salt}:${ip}`).digest('hex').slice(0, 32);
}
