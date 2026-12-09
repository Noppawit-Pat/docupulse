import type { Client } from '@libsql/client';
import type { LibSQLDatabase } from 'drizzle-orm/libsql';
import { appSettings } from './schema';
import type * as schema from './schema';

const DDL_STATEMENTS: readonly string[] = [
  `CREATE TABLE IF NOT EXISTS roles (
    code TEXT PRIMARY KEY NOT NULL,
    name TEXT NOT NULL,
    description TEXT,
    isSystem INTEGER NOT NULL DEFAULT 0,
    permissionsJson TEXT NOT NULL,
    createdAt TEXT NOT NULL,
    updatedAt TEXT NOT NULL
  );`,
  `CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY NOT NULL,
    username TEXT NOT NULL UNIQUE,
    fullName TEXT NOT NULL,
    email TEXT UNIQUE,
    department TEXT,
    role TEXT NOT NULL REFERENCES roles(code) ON UPDATE CASCADE ON DELETE RESTRICT,
    canDownload INTEGER NOT NULL DEFAULT 0,
    isActive INTEGER NOT NULL DEFAULT 1,
    mustChangePassword INTEGER NOT NULL DEFAULT 1,
    passwordHash TEXT NOT NULL,
    failedLoginAttempts INTEGER NOT NULL DEFAULT 0,
    lockedUntil TEXT,
    createdAt TEXT NOT NULL,
    updatedAt TEXT NOT NULL
  );`,
  `CREATE TABLE IF NOT EXISTS sessions (
    id TEXT PRIMARY KEY NOT NULL,
    userId TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    tokenHash TEXT NOT NULL UNIQUE,
    expiresAt TEXT NOT NULL,
    lastActivityAt TEXT NOT NULL,
    ipAddress TEXT,
    userAgent TEXT,
    createdAt TEXT NOT NULL
  );`,
  `CREATE TABLE IF NOT EXISTS document_revisions (
    id TEXT PRIMARY KEY NOT NULL,
    docNumber TEXT NOT NULL,
    title TEXT NOT NULL,
    revisionNo TEXT NOT NULL,
    docType TEXT NOT NULL,
    docSubtype TEXT,
    category TEXT NOT NULL,
    status TEXT NOT NULL,
    recordedById TEXT NOT NULL REFERENCES users(id),
    recordedByName TEXT NOT NULL DEFAULT '',
    recordedAt TEXT NOT NULL,
    reviewedById TEXT REFERENCES users(id),
    reviewedByName TEXT,
    reviewedAt TEXT,
    approvedById TEXT REFERENCES users(id),
    approvedByName TEXT,
    approvedAt TEXT,
    effectiveDate TEXT NOT NULL,
    nextReviewDate TEXT NOT NULL,
    lastEditedById TEXT NOT NULL REFERENCES users(id),
    lastEditedByName TEXT NOT NULL DEFAULT '',
    lastEditedAt TEXT NOT NULL,
    fileUrl TEXT,
    storedFileKey TEXT,
    originalFileName TEXT,
    fileMimeType TEXT,
    fileSizeBytes INTEGER,
    fileIv TEXT,
    fileAuthTag TEXT,
    fileSha256 TEXT,
    notes TEXT,
    rejectionReason TEXT,
    cancelledAt TEXT,
    cancelledById TEXT REFERENCES users(id),
    destroyedAt TEXT,
    destroyedById TEXT REFERENCES users(id),
    destructionNotes TEXT,
    previousRevisionId TEXT
  );`,
  `CREATE UNIQUE INDEX IF NOT EXISTS uq_doc_number_revision_no ON document_revisions(docNumber, revisionNo);`,
  `CREATE UNIQUE INDEX IF NOT EXISTS idx_one_active_per_doc ON document_revisions(docNumber) WHERE status = 'ACTIVE';`,
  `CREATE UNIQUE INDEX IF NOT EXISTS idx_one_wip_per_doc ON document_revisions(docNumber) WHERE status IN ('DRAFT','PENDING_REVIEW','REVIEWED','PENDING_APPROVED','APPROVED','REJECTED');`,
  `CREATE INDEX IF NOT EXISTS idx_doc_revisions_status ON document_revisions(status);`,
  `CREATE INDEX IF NOT EXISTS idx_doc_revisions_type_cat ON document_revisions(docType, category);`,
  `CREATE INDEX IF NOT EXISTS idx_doc_revisions_next_review ON document_revisions(nextReviewDate);`,
  `CREATE INDEX IF NOT EXISTS idx_doc_revisions_doc_number ON document_revisions(docNumber);`,
  `CREATE TABLE IF NOT EXISTS document_workflow_logs (
    id TEXT PRIMARY KEY NOT NULL,
    revisionId TEXT NOT NULL REFERENCES document_revisions(id),
    docNumber TEXT NOT NULL,
    revisionNo TEXT NOT NULL,
    action TEXT NOT NULL,
    fromStatus TEXT,
    toStatus TEXT NOT NULL,
    actorId TEXT NOT NULL REFERENCES users(id),
    actorName TEXT NOT NULL DEFAULT '',
    comment TEXT,
    createdAt TEXT NOT NULL
  );`,
  `CREATE INDEX IF NOT EXISTS idx_workflow_logs_revision_id ON document_workflow_logs(revisionId);`,
  `CREATE INDEX IF NOT EXISTS idx_workflow_logs_created_at ON document_workflow_logs(createdAt);`,
  `CREATE TABLE IF NOT EXISTS controlled_copies (
    id TEXT PRIMARY KEY NOT NULL,
    revisionId TEXT NOT NULL REFERENCES document_revisions(id),
    copyNumber TEXT NOT NULL,
    copyCount INTEGER NOT NULL DEFAULT 1,
    departmentOrLocation TEXT NOT NULL,
    recipientName TEXT NOT NULL,
    copiedAt TEXT NOT NULL,
    recordedById TEXT NOT NULL REFERENCES users(id),
    notes TEXT,
    isActive INTEGER NOT NULL DEFAULT 1,
    createdAt TEXT NOT NULL
  );`,
  `CREATE INDEX IF NOT EXISTS idx_controlled_copies_revision_active ON controlled_copies(revisionId, isActive);`,
  `CREATE TABLE IF NOT EXISTS document_read_logs (
    id TEXT PRIMARY KEY NOT NULL,
    revisionId TEXT NOT NULL REFERENCES document_revisions(id),
    userId TEXT NOT NULL REFERENCES users(id),
    userName TEXT NOT NULL,
    department TEXT,
    actionType TEXT NOT NULL,
    readAt TEXT NOT NULL
  );`,
  `CREATE INDEX IF NOT EXISTS idx_read_logs_revision_read_at ON document_read_logs(revisionId, readAt);`,
  `CREATE TABLE IF NOT EXISTS review_alert_logs (
    id TEXT PRIMARY KEY NOT NULL,
    revisionId TEXT NOT NULL REFERENCES document_revisions(id),
    thresholdDays INTEGER NOT NULL,
    targetReviewDate TEXT NOT NULL,
    triggeredAt TEXT NOT NULL
  );`,
  `CREATE UNIQUE INDEX IF NOT EXISTS uq_review_alert_cycle ON review_alert_logs(revisionId, thresholdDays, targetReviewDate);`,
  `CREATE TABLE IF NOT EXISTS audit_logs (
    id TEXT PRIMARY KEY NOT NULL,
    actorId TEXT,
    actorName TEXT NOT NULL,
    actorRole TEXT,
    action TEXT NOT NULL,
    entityType TEXT NOT NULL,
    entityId TEXT,
    summary TEXT NOT NULL,
    metadataJson TEXT,
    ipAddress TEXT,
    createdAt TEXT NOT NULL
  );`,
  `CREATE INDEX IF NOT EXISTS idx_audit_logs_created_at ON audit_logs(createdAt);`,
  `CREATE TABLE IF NOT EXISTS app_settings (
    id INTEGER PRIMARY KEY NOT NULL DEFAULT 1,
    maxUploadSizeMb INTEGER NOT NULL DEFAULT 25,
    reviewReminderDaysJson TEXT NOT NULL DEFAULT '[30,7,1]',
    retentionYearsJson TEXT NOT NULL DEFAULT '{"QM":10,"PM":5,"WI":5,"SD":5,"FM":3,"Other":3}',
    updatedById TEXT,
    updatedAt TEXT NOT NULL
  );`,
];

export async function runMigrations(
  db: LibSQLDatabase<typeof schema> & { $client: Client }
): Promise<void> {
  for (const statement of DDL_STATEMENTS) {
    await db.$client.execute(statement);
  }

  await db
    .insert(appSettings)
    .values({
      id: 1,
      maxUploadSizeMb: 25,
      reviewReminderDaysJson: '[30,7,1]',
      retentionYearsJson: '{"QM":10,"PM":5,"WI":5,"SD":5,"FM":3,"Other":3}',
      updatedById: null,
      updatedAt: new Date().toISOString(),
    })
    .onConflictDoNothing({ target: appSettings.id });
}
