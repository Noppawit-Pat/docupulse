import { randomUUID } from 'node:crypto';
import { ensureDatabaseReady, getDb, type AppDatabase } from '@/db';
import { auditLogs } from '@/db/schema';

export interface AuditEntry {
  actorId?: string | null;
  actorName: string;
  actorRole?: string | null;
  action: string;
  entityType: string;
  entityId?: string | null;
  summary: string;
  metadata?: Record<string, unknown> | unknown[] | null;
  metadataJson?: string | null;
  ipAddress?: string | null;
  createdAt?: string;
}

type AuditExecutor = Pick<AppDatabase, 'insert'>;

/**
 * Inserts an immutable audit log record using a provided Drizzle DB or transaction handle.
 */
export async function writeAuditLogWithDb(executor: AuditExecutor, entry: AuditEntry): Promise<void> {
  const metadataJson =
    entry.metadataJson !== undefined
      ? entry.metadataJson
      : entry.metadata !== undefined && entry.metadata !== null
        ? JSON.stringify(entry.metadata)
        : null;

  await executor.insert(auditLogs).values({
    id: randomUUID(),
    actorId: entry.actorId ?? null,
    actorName: entry.actorName,
    actorRole: entry.actorRole ?? null,
    action: entry.action,
    entityType: entry.entityType,
    entityId: entry.entityId ?? null,
    summary: entry.summary,
    metadataJson,
    ipAddress: entry.ipAddress ?? null,
    createdAt: entry.createdAt ?? new Date().toISOString(),
  });
}

/**
 * Appends an immutable record to `audit_logs`.
 */
export async function writeAuditLog(entry: AuditEntry, dataDir?: string): Promise<void> {
  await ensureDatabaseReady(dataDir);
  const db = getDb(dataDir);
  await writeAuditLogWithDb(db, entry);
}
