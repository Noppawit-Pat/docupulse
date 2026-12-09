import { sql } from 'drizzle-orm';
import { index, integer, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';

export const roles = sqliteTable('roles', {
  code: text('code').primaryKey(),
  name: text('name').notNull(),
  description: text('description'),
  isSystem: integer('isSystem', { mode: 'boolean' }).notNull().default(false),
  permissionsJson: text('permissionsJson').notNull(),
  createdAt: text('createdAt').notNull(),
  updatedAt: text('updatedAt').notNull(),
});

export const users = sqliteTable('users', {
  id: text('id').primaryKey(),
  username: text('username').notNull().unique(),
  fullName: text('fullName').notNull(),
  email: text('email').unique(),
  department: text('department'),
  role: text('role')
    .notNull()
    .references(() => roles.code, { onUpdate: 'cascade', onDelete: 'restrict' }),
  canDownload: integer('canDownload', { mode: 'boolean' }).notNull().default(false),
  isActive: integer('isActive', { mode: 'boolean' }).notNull().default(true),
  mustChangePassword: integer('mustChangePassword', { mode: 'boolean' }).notNull().default(true),
  passwordHash: text('passwordHash').notNull(),
  failedLoginAttempts: integer('failedLoginAttempts').notNull().default(0),
  lockedUntil: text('lockedUntil'),
  createdAt: text('createdAt').notNull(),
  updatedAt: text('updatedAt').notNull(),
});

export const sessions = sqliteTable('sessions', {
  id: text('id').primaryKey(),
  userId: text('userId')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  tokenHash: text('tokenHash').notNull().unique(),
  expiresAt: text('expiresAt').notNull(),
  lastActivityAt: text('lastActivityAt').notNull(),
  ipAddress: text('ipAddress'),
  userAgent: text('userAgent'),
  createdAt: text('createdAt').notNull(),
});

export const documentRevisions = sqliteTable(
  'document_revisions',
  {
    id: text('id').primaryKey(),
    docNumber: text('docNumber').notNull(),
    title: text('title').notNull(),
    revisionNo: text('revisionNo').notNull(),
    docType: text('docType').notNull(),
    docSubtype: text('docSubtype'),
    category: text('category').notNull(),
    status: text('status').notNull(),
    recordedById: text('recordedById')
      .notNull()
      .references(() => users.id),
    recordedByName: text('recordedByName').notNull().default(''),
    recordedAt: text('recordedAt').notNull(),
    reviewedById: text('reviewedById').references(() => users.id),
    reviewedByName: text('reviewedByName'),
    reviewedAt: text('reviewedAt'),
    approvedById: text('approvedById').references(() => users.id),
    approvedByName: text('approvedByName'),
    approvedAt: text('approvedAt'),
    effectiveDate: text('effectiveDate').notNull(),
    nextReviewDate: text('nextReviewDate').notNull(),
    lastEditedById: text('lastEditedById')
      .notNull()
      .references(() => users.id),
    lastEditedByName: text('lastEditedByName').notNull().default(''),
    lastEditedAt: text('lastEditedAt').notNull(),
    fileUrl: text('fileUrl'),
    storedFileKey: text('storedFileKey'),
    originalFileName: text('originalFileName'),
    fileMimeType: text('fileMimeType'),
    fileSizeBytes: integer('fileSizeBytes'),
    fileIv: text('fileIv'),
    fileAuthTag: text('fileAuthTag'),
    fileSha256: text('fileSha256'),
    notes: text('notes'),
    rejectionReason: text('rejectionReason'),
    cancelledAt: text('cancelledAt'),
    cancelledById: text('cancelledById').references(() => users.id),
    destroyedAt: text('destroyedAt'),
    destroyedById: text('destroyedById').references(() => users.id),
    destructionNotes: text('destructionNotes'),
    previousRevisionId: text('previousRevisionId'),
  },
  (table) => [
    uniqueIndex('uq_doc_number_revision_no').on(table.docNumber, table.revisionNo),
    uniqueIndex('idx_one_active_per_doc')
      .on(table.docNumber)
      .where(sql`${table.status} = 'ACTIVE'`),
    uniqueIndex('idx_one_wip_per_doc')
      .on(table.docNumber)
      .where(
        sql`${table.status} IN ('DRAFT','PENDING_REVIEW','REVIEWED','PENDING_APPROVED','APPROVED','REJECTED')`
      ),
    index('idx_doc_revisions_status').on(table.status),
    index('idx_doc_revisions_type_cat').on(table.docType, table.category),
    index('idx_doc_revisions_next_review').on(table.nextReviewDate),
    index('idx_doc_revisions_doc_number').on(table.docNumber),
  ]
);

export const documentWorkflowLogs = sqliteTable(
  'document_workflow_logs',
  {
    id: text('id').primaryKey(),
    revisionId: text('revisionId')
      .notNull()
      .references(() => documentRevisions.id),
    docNumber: text('docNumber').notNull(),
    revisionNo: text('revisionNo').notNull(),
    action: text('action').notNull(),
    fromStatus: text('fromStatus'),
    toStatus: text('toStatus').notNull(),
    actorId: text('actorId')
      .notNull()
      .references(() => users.id),
    actorName: text('actorName').notNull().default(''),
    comment: text('comment'),
    createdAt: text('createdAt').notNull(),
  },
  (table) => [
    index('idx_workflow_logs_revision_id').on(table.revisionId),
    index('idx_workflow_logs_created_at').on(table.createdAt),
  ]
);

export const controlledCopies = sqliteTable(
  'controlled_copies',
  {
    id: text('id').primaryKey(),
    revisionId: text('revisionId')
      .notNull()
      .references(() => documentRevisions.id),
    copyNumber: text('copyNumber').notNull(),
    copyCount: integer('copyCount').notNull().default(1),
    departmentOrLocation: text('departmentOrLocation').notNull(),
    recipientName: text('recipientName').notNull(),
    copiedAt: text('copiedAt').notNull(),
    recordedById: text('recordedById')
      .notNull()
      .references(() => users.id),
    notes: text('notes'),
    isActive: integer('isActive', { mode: 'boolean' }).notNull().default(true),
    createdAt: text('createdAt').notNull(),
  },
  (table) => [index('idx_controlled_copies_revision_active').on(table.revisionId, table.isActive)]
);

export const documentReadLogs = sqliteTable(
  'document_read_logs',
  {
    id: text('id').primaryKey(),
    revisionId: text('revisionId')
      .notNull()
      .references(() => documentRevisions.id),
    userId: text('userId')
      .notNull()
      .references(() => users.id),
    userName: text('userName').notNull(),
    department: text('department'),
    actionType: text('actionType').notNull(),
    readAt: text('readAt').notNull(),
  },
  (table) => [index('idx_read_logs_revision_read_at').on(table.revisionId, table.readAt)]
);

export const reviewAlertLogs = sqliteTable(
  'review_alert_logs',
  {
    id: text('id').primaryKey(),
    revisionId: text('revisionId')
      .notNull()
      .references(() => documentRevisions.id),
    thresholdDays: integer('thresholdDays').notNull(),
    targetReviewDate: text('targetReviewDate').notNull(),
    triggeredAt: text('triggeredAt').notNull(),
  },
  (table) => [
    uniqueIndex('uq_review_alert_cycle').on(
      table.revisionId,
      table.thresholdDays,
      table.targetReviewDate
    ),
  ]
);

export const auditLogs = sqliteTable(
  'audit_logs',
  {
    id: text('id').primaryKey(),
    actorId: text('actorId'),
    actorName: text('actorName').notNull(),
    actorRole: text('actorRole'),
    action: text('action').notNull(),
    entityType: text('entityType').notNull(),
    entityId: text('entityId'),
    summary: text('summary').notNull(),
    metadataJson: text('metadataJson'),
    ipAddress: text('ipAddress'),
    createdAt: text('createdAt').notNull(),
  },
  (table) => [index('idx_audit_logs_created_at').on(table.createdAt)]
);

export const appSettings = sqliteTable('app_settings', {
  id: integer('id').primaryKey().default(1),
  maxUploadSizeMb: integer('maxUploadSizeMb').notNull().default(25),
  reviewReminderDaysJson: text('reviewReminderDaysJson').notNull().default('[30,7,1]'),
  retentionYearsJson: text('retentionYearsJson')
    .notNull()
    .default('{"QM":10,"PM":5,"WI":5,"SD":5,"FM":3,"Other":3}'),
  updatedById: text('updatedById'),
  updatedAt: text('updatedAt').notNull(),
});

export type RoleRow = typeof roles.$inferSelect;
export type UserRow = typeof users.$inferSelect;
export type SessionRow = typeof sessions.$inferSelect;
export type DocumentRevisionRow = typeof documentRevisions.$inferSelect;
export type DocumentWorkflowLogRow = typeof documentWorkflowLogs.$inferSelect;
export type ControlledCopyRow = typeof controlledCopies.$inferSelect;
export type DocumentReadLogRow = typeof documentReadLogs.$inferSelect;
export type ReviewAlertLogRow = typeof reviewAlertLogs.$inferSelect;
export type AuditLogRow = typeof auditLogs.$inferSelect;
export type AppSettingsRow = typeof appSettings.$inferSelect;
