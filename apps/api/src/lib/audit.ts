import type { Db, Tx } from '../db/pool.js';

export async function audit(
  db: Db | Tx,
  entry: { actor: string | null; target?: string | null; action: string; details?: Record<string, unknown>; ipHash?: string | null },
): Promise<void> {
  await db.query(
    'INSERT INTO audit_log (actor_user_id, target_user_id, action, details, ip_hash) VALUES ($1, $2, $3, $4, $5)',
    [entry.actor, entry.target ?? null, entry.action, entry.details ? JSON.stringify(entry.details) : null, entry.ipHash ?? null],
  );
}
