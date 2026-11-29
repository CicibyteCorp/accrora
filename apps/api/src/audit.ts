import { isIP } from 'node:net';
import type { AuditAction } from '@accrora/core';
import type { Db, Tx } from './db/client.ts';
import { auditLog } from './db/schema.ts';

export interface AuditEvent {
  tenantId: string | null;
  actorUserId: string | null;
  action: AuditAction;
  targetType?: string;
  targetId?: string;
  metadata?: Record<string, unknown>;
  ipAddress?: string | null;
  userAgent?: string | null;
}

/** Denetim kaydı ekler. Kiracı kayıtları çağıran işlemin bağlamında (RLS) yazılır. */
export async function audit(db: Db | Tx, event: AuditEvent): Promise<void> {
  await db.insert(auditLog).values({
    tenantId: event.tenantId,
    actorUserId: event.actorUserId,
    action: event.action,
    targetType: event.targetType ?? null,
    targetId: event.targetId ?? null,
    metadata: event.metadata ?? {},
    ipAddress: event.ipAddress && isIP(event.ipAddress) ? event.ipAddress : null,
    userAgent: event.userAgent?.slice(0, 500) ?? null,
  });
}
