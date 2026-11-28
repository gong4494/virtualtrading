import { newId, type Ddb } from '../db/dynamo.js';
import { K } from '../db/model.js';

export interface AuditEntry {
  familyId: string;
  actor: string | null;
  actorName?: string | null;
  target?: string | null;
  targetName?: string | null;
  action: string;
  details?: Record<string, unknown>;
  ipHash?: string | null;
}

/** Item for the family's audit trail (use in a transaction or with put). */
export function auditItem(e: AuditEntry, now = Date.now()) {
  const id = newId(now);
  return { ...K.audit(e.familyId, id), id, ...e, target: e.target ?? null, details: e.details ?? null, createdAt: new Date(now).toISOString() };
}

export async function audit(ddb: Ddb, e: AuditEntry, now = Date.now()): Promise<void> {
  await ddb.put(auditItem(e, now));
}
