import { randomUUID } from 'node:crypto';
import { and, eq, inArray, ne } from 'drizzle-orm';
import { ensureDatabaseReady, getDb } from '@/db';
import {
  controlledCopies,
  documentRevisions,
  documentWorkflowLogs,
  type DocumentRevisionRow,
} from '@/db/schema';
import { writeAuditLogWithDb } from '@/lib/audit';
import type { AuthUser } from '@/lib/auth';
import { formatBuddhistDate, formatBuddhistDateTime, parseBuddhistDateToIso } from '@/lib/dates';
import {
  DOC_TYPE_LABELS,
  STATUS_LABELS_TH,
  type DocType,
  type WorkflowAction,
  type WorkflowStatus,
} from '@/lib/domain';
import { canPerformAction, hasPermission } from '@/lib/rbac';
import { documentMetadataSchema, formatZodErrorThai } from '@/lib/validation';

const WIP_STATUSES: readonly WorkflowStatus[] = [
  'DRAFT',
  'PENDING_REVIEW',
  'REVIEWED',
  'PENDING_APPROVED',
  'APPROVED',
  'REJECTED',
];

export type PublicDocumentRevision = Omit<
  DocumentRevisionRow,
  'storedFileKey' | 'fileIv' | 'fileAuthTag'
> & {
  hasFile: boolean;
  effectiveDateTh: string;
  nextReviewDateTh: string;
  statusLabelTh: string;
  docTypeLabelTh: string;
  recordedAtTh: string;
  reviewedAtTh: string | null;
  approvedAtTh: string | null;
  lastEditedAtTh: string;
  cancelledAtTh: string | null;
  destroyedAtTh: string | null;
};

/**
 * Typed domain error carrying an HTTP status code and friendly Thai user message.
 */
export class WorkflowError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = 'WorkflowError';
    this.status = status;
  }
}

/**
 * Converts a raw DB `document_revisions` row into an API-safe representation without internal storage keys.
 */
export function toPublicDocumentRevision(row: DocumentRevisionRow): PublicDocumentRevision {
  const { storedFileKey, fileIv, fileAuthTag, ...publicFields } = row;
  void fileIv;
  void fileAuthTag;
  const statusKey = row.status as WorkflowStatus;
  const docTypeKey = row.docType as DocType;

  return {
    ...publicFields,
    hasFile: Boolean(storedFileKey || row.fileUrl),
    effectiveDateTh: formatBuddhistDate(row.effectiveDate),
    nextReviewDateTh: formatBuddhistDate(row.nextReviewDate),
    statusLabelTh: STATUS_LABELS_TH[statusKey] ?? row.status,
    docTypeLabelTh: DOC_TYPE_LABELS[docTypeKey]?.th ?? row.docType,
    recordedAtTh: formatBuddhistDateTime(row.recordedAt),
    reviewedAtTh: row.reviewedAt ? formatBuddhistDateTime(row.reviewedAt) : null,
    approvedAtTh: row.approvedAt ? formatBuddhistDateTime(row.approvedAt) : null,
    lastEditedAtTh: formatBuddhistDateTime(row.lastEditedAt),
    cancelledAtTh: row.cancelledAt ? formatBuddhistDateTime(row.cancelledAt) : null,
    destroyedAtTh: row.destroyedAt ? formatBuddhistDateTime(row.destroyedAt) : null,
  };
}

function isSqliteUniqueConstraintError(err: unknown): boolean {
  let current: unknown = err;
  for (let depth = 0; depth < 6 && current; depth++) {
    if (typeof current === 'object' && current !== null) {
      const rec = current as { code?: unknown; message?: unknown; cause?: unknown };
      if (typeof rec.code === 'string' && rec.code.startsWith('SQLITE_CONSTRAINT')) {
        return true;
      }
      if (
        typeof rec.message === 'string' &&
        /UNIQUE constraint failed|SQLITE_CONSTRAINT_UNIQUE|SQLITE_CONSTRAINT/i.test(rec.message)
      ) {
        return true;
      }
      current = rec.cause;
    } else {
      break;
    }
  }
  return false;
}

function normalizeOptionalDateInput(value: string | null | undefined, fieldLabel: string): string | undefined {
  if (value === undefined || value === null) {
    return undefined;
  }
  const trimmed = value.trim();
  if (!trimmed) {
    return undefined;
  }
  const iso = parseBuddhistDateToIso(trimmed);
  if (!iso) {
    throw new WorkflowError(400, `รูปแบบ${fieldLabel}ไม่ถูกต้อง (ตัวอย่าง 09/12/2569)`);
  }
  return iso;
}

function normalizeDocSubtype(docType: DocType, docSubtype: string | null): string | null {
  if (docType === 'SD' || docType === 'FM') {
    return docSubtype;
  }
  return null;
}

function assertNoExistingDocNumberConflict(
  existingRows: Array<{ id: string; status: string }>
): void {
  if (existingRows.length === 0) {
    return;
  }
  if (existingRows.some((r) => (WIP_STATUSES as readonly string[]).includes(r.status))) {
    throw new WorkflowError(409, 'เอกสารเลขที่นี้มีฉบับร่างหรือฉบับรอดำเนินการอยู่แล้ว');
  }
  if (existingRows.some((r) => r.status === 'ACTIVE')) {
    throw new WorkflowError(
      409,
      'เลขที่เอกสารนี้มีอยู่ในระบบแล้ว กรุณาใช้คำสั่ง "สร้าง Revision ใหม่" จากเอกสารที่ใช้งานอยู่'
    );
  }
  throw new WorkflowError(409, 'เลขที่เอกสารนี้มีประวัติอยู่ในระบบแล้ว กรุณาใช้เลขที่เอกสารอื่น');
}

function authorizeTransitionRequest(
  rev: DocumentRevisionRow,
  targetAction: WorkflowAction,
  actor: AuthUser
): void {
  const currentStatus = rev.status as WorkflowStatus;

  const missingPermission = (() => {
    switch (targetAction) {
      case 'SUBMIT_REVIEW':
        return !hasPermission(actor, 'documents:submit_review');
      case 'REVIEW_PASS':
        return !hasPermission(actor, 'documents:review');
      case 'SUBMIT_APPROVE':
        return !hasPermission(actor, 'documents:submit_approve');
      case 'APPROVE':
        return !hasPermission(actor, 'documents:approve');
      case 'REJECT':
        if (currentStatus === 'PENDING_REVIEW') {
          return !hasPermission(actor, 'documents:review');
        }
        if (currentStatus === 'PENDING_APPROVED') {
          return !hasPermission(actor, 'documents:approve');
        }
        return !hasPermission(actor, 'documents:review') && !hasPermission(actor, 'documents:approve');
      case 'REOPEN_DRAFT':
        return !hasPermission(actor, 'documents:edit_draft');
      case 'PUBLISH_ACTIVE':
        return !hasPermission(actor, 'documents:publish');
      case 'CONFIRM_NO_CHANGE':
        return !hasPermission(actor, 'documents:confirm_continue');
      case 'MANUAL_CANCEL':
        return !hasPermission(actor, 'documents:cancel_manual');
      default:
        return true;
    }
  })();

  if (missingPermission) {
    throw new WorkflowError(403, 'คุณไม่มีสิทธิ์ดำเนินการในขั้นตอนนี้');
  }

  const isReviewStep =
    targetAction === 'REVIEW_PASS' ||
    (targetAction === 'REJECT' && currentStatus === 'PENDING_REVIEW');
  if (isReviewStep && rev.recordedById === actor.id && actor.role !== 'ADMIN') {
    throw new WorkflowError(403, 'ผู้จัดทำเอกสารไม่สามารถทบทวนเอกสารของตนเองได้');
  }

  if (targetAction === 'PUBLISH_ACTIVE' && currentStatus === 'ACTIVE') {
    throw new WorkflowError(409, 'เอกสารฉบับนี้ถูกประกาศใช้งาน (ACTIVE) แล้ว');
  }

  if (
    !canPerformAction(actor, targetAction, {
      recordedById: rev.recordedById,
      status: currentStatus,
    })
  ) {
    const statusLabel = STATUS_LABELS_TH[currentStatus] ?? rev.status;
    throw new WorkflowError(400, `ไม่สามารถดำเนินการในสถานะปัจจุบัน (${statusLabel}) ได้`);
  }
}

export interface WorkflowOperationOptions {
  ipAddress?: string | null;
  dataDir?: string;
}

/**
 * Creates a new controlled document (`Rev 00`) in `DRAFT` status inside a transaction.
 */
export async function createDocumentDraft(
  input: unknown,
  actor: AuthUser,
  opts?: WorkflowOperationOptions
): Promise<DocumentRevisionRow> {
  if (!canPerformAction(actor, 'CREATE_DRAFT')) {
    throw new WorkflowError(403, 'คุณไม่มีสิทธิ์สร้างเอกสารใหม่');
  }

  const parsed = documentMetadataSchema.safeParse(input);
  if (!parsed.success) {
    throw new WorkflowError(400, formatZodErrorThai(parsed.error));
  }

  const data = parsed.data;
  const normalizedSubtype = normalizeDocSubtype(data.docType, data.docSubtype);

  await ensureDatabaseReady(opts?.dataDir);
  const db = getDb(opts?.dataDir);
  const nowIso = new Date().toISOString();
  const newId = randomUUID();

  try {
    return await db.transaction(async (tx) => {
      const existingRows = await tx
        .select({ id: documentRevisions.id, status: documentRevisions.status })
        .from(documentRevisions)
        .where(eq(documentRevisions.docNumber, data.docNumber));

      assertNoExistingDocNumberConflict(existingRows);

      const newRow: typeof documentRevisions.$inferInsert = {
        id: newId,
        docNumber: data.docNumber,
        title: data.title,
        revisionNo: '00',
        docType: data.docType,
        docSubtype: normalizedSubtype,
        category: data.category,
        status: 'DRAFT',
        recordedById: actor.id,
        recordedByName: actor.fullName,
        recordedAt: nowIso,
        reviewedById: null,
        reviewedByName: null,
        reviewedAt: null,
        approvedById: null,
        approvedByName: null,
        approvedAt: null,
        effectiveDate: data.effectiveDate,
        nextReviewDate: data.nextReviewDate,
        lastEditedById: actor.id,
        lastEditedByName: actor.fullName,
        lastEditedAt: nowIso,
        fileUrl: null,
        storedFileKey: null,
        originalFileName: null,
        fileMimeType: null,
        fileSizeBytes: null,
        fileIv: null,
        fileAuthTag: null,
        fileSha256: null,
        notes: data.notes,
        rejectionReason: null,
        cancelledAt: null,
        cancelledById: null,
        destroyedAt: null,
        destroyedById: null,
        destructionNotes: null,
        previousRevisionId: null,
      };

      await tx.insert(documentRevisions).values(newRow);

      await tx.insert(documentWorkflowLogs).values({
        id: randomUUID(),
        revisionId: newId,
        docNumber: data.docNumber,
        revisionNo: '00',
        action: 'CREATE_DRAFT',
        fromStatus: null,
        toStatus: 'DRAFT',
        actorId: actor.id,
        actorName: actor.fullName,
        comment: 'สร้างเอกสารฉบับร่างใหม่',
        createdAt: nowIso,
      });

      await writeAuditLogWithDb(tx, {
        actorId: actor.id,
        actorName: actor.fullName,
        actorRole: actor.role,
        action: 'DOCUMENT_CREATE_DRAFT',
        entityType: 'DOCUMENT_REVISION',
        entityId: newId,
        summary: `สร้างเอกสารฉบับร่างใหม่: ${data.docNumber} (${data.title})`,
        metadata: { docNumber: data.docNumber, revisionNo: '00', docType: data.docType },
        ipAddress: opts?.ipAddress ?? null,
        createdAt: nowIso,
      });

      const [inserted] = await tx
        .select()
        .from(documentRevisions)
        .where(eq(documentRevisions.id, newId))
        .limit(1);

      return inserted!;
    });
  } catch (err) {
    if (err instanceof WorkflowError) {
      throw err;
    }
    if (isSqliteUniqueConstraintError(err)) {
      throw new WorkflowError(
        409,
        'เลขที่เอกสารนี้มีอยู่ในระบบแล้ว กรุณาตรวจสอบหรือใช้คำสั่ง "สร้าง Revision ใหม่"'
      );
    }
    throw err;
  }
}

/**
 * Updates metadata fields of a `DRAFT` document revision inside a transaction.
 */
export async function updateDocumentDraft(
  revisionId: string,
  patchInput: unknown,
  actor: AuthUser,
  opts?: WorkflowOperationOptions
): Promise<DocumentRevisionRow> {
  if (!canPerformAction(actor, 'EDIT_DRAFT')) {
    throw new WorkflowError(403, 'คุณไม่มีสิทธิ์แก้ไขเอกสารฉบับร่าง');
  }

  if (typeof patchInput !== 'object' || patchInput === null || Array.isArray(patchInput)) {
    throw new WorkflowError(400, 'รูปแบบข้อมูลคำขอไม่ถูกต้อง');
  }

  const patch = patchInput as Record<string, unknown>;
  await ensureDatabaseReady(opts?.dataDir);
  const db = getDb(opts?.dataDir);
  const nowIso = new Date().toISOString();

  try {
    return await db.transaction(async (tx) => {
      const [existing] = await tx
        .select()
        .from(documentRevisions)
        .where(eq(documentRevisions.id, revisionId))
        .limit(1);

      if (!existing) {
        throw new WorkflowError(404, 'ไม่พบข้อมูลเอกสารที่ระบุ');
      }

      if (existing.status !== 'DRAFT') {
        throw new WorkflowError(400, 'สามารถแก้ไขข้อมูลได้เฉพาะเอกสารในสถานะฉบับร่าง (DRAFT) เท่านั้น');
      }

      if (
        existing.previousRevisionId !== null &&
        patch.docNumber !== undefined &&
        String(patch.docNumber).trim() !== existing.docNumber
      ) {
        throw new WorkflowError(400, 'ไม่สามารถเปลี่ยนเลขที่เอกสารของฉบับแก้ไข (Revision) ได้');
      }

      const nextDocType = patch.docType !== undefined ? patch.docType : existing.docType;
      const docTypeChangedAwayFromSubtype =
        patch.docType !== undefined &&
        nextDocType !== 'SD' &&
        nextDocType !== 'FM' &&
        patch.docSubtype === undefined;

      const candidate = {
        docNumber: patch.docNumber !== undefined ? patch.docNumber : existing.docNumber,
        title: patch.title !== undefined ? patch.title : existing.title,
        docType: nextDocType,
        docSubtype: docTypeChangedAwayFromSubtype
          ? null
          : patch.docSubtype !== undefined
            ? patch.docSubtype
            : existing.docSubtype,
        category: patch.category !== undefined ? patch.category : existing.category,
        effectiveDate:
          patch.effectiveDate !== undefined ? patch.effectiveDate : existing.effectiveDate,
        nextReviewDate:
          patch.nextReviewDate !== undefined ? patch.nextReviewDate : existing.nextReviewDate,
        notes: patch.notes !== undefined ? patch.notes : existing.notes,
      };

      const parsed = documentMetadataSchema.safeParse(candidate);
      if (!parsed.success) {
        throw new WorkflowError(400, formatZodErrorThai(parsed.error));
      }

      const data = parsed.data;
      const normalizedSubtype = normalizeDocSubtype(data.docType, data.docSubtype);

      if (data.docNumber !== existing.docNumber) {
        const conflicts = await tx
          .select({ id: documentRevisions.id, status: documentRevisions.status })
          .from(documentRevisions)
          .where(
            and(
              eq(documentRevisions.docNumber, data.docNumber),
              ne(documentRevisions.id, revisionId)
            )
          );
        assertNoExistingDocNumberConflict(conflicts);
      }

      await tx
        .update(documentRevisions)
        .set({
          docNumber: data.docNumber,
          title: data.title,
          docType: data.docType,
          docSubtype: normalizedSubtype,
          category: data.category,
          effectiveDate: data.effectiveDate,
          nextReviewDate: data.nextReviewDate,
          notes: data.notes,
          lastEditedById: actor.id,
          lastEditedByName: actor.fullName,
          lastEditedAt: nowIso,
        })
        .where(eq(documentRevisions.id, revisionId));

      if (data.docNumber !== existing.docNumber) {
        await tx
          .update(documentWorkflowLogs)
          .set({ docNumber: data.docNumber })
          .where(eq(documentWorkflowLogs.revisionId, revisionId));
      }

      await writeAuditLogWithDb(tx, {
        actorId: actor.id,
        actorName: actor.fullName,
        actorRole: actor.role,
        action: 'DOCUMENT_EDIT_DRAFT',
        entityType: 'DOCUMENT_REVISION',
        entityId: revisionId,
        summary: `แก้ไขข้อมูลเอกสารฉบับร่าง: ${data.docNumber} Rev ${existing.revisionNo}`,
        metadata: {
          docNumber: data.docNumber,
          revisionNo: existing.revisionNo,
          ...(data.docNumber !== existing.docNumber
            ? { previousDocNumber: existing.docNumber }
            : {}),
        },
        ipAddress: opts?.ipAddress ?? null,
        createdAt: nowIso,
      });

      const [updated] = await tx
        .select()
        .from(documentRevisions)
        .where(eq(documentRevisions.id, revisionId))
        .limit(1);

      return updated!;
    });
  } catch (err) {
    if (err instanceof WorkflowError) {
      throw err;
    }
    if (isSqliteUniqueConstraintError(err)) {
      throw new WorkflowError(409, 'เลขที่เอกสารนี้มีอยู่ในระบบแล้ว ไม่สามารถใช้เลขที่ซ้ำได้');
    }
    throw err;
  }
}

/**
 * Creates a new `DRAFT` revision (`Rev N+1`) cloned from an `ACTIVE` revision, leaving the `ACTIVE` revision live.
 */
export async function createRevisionFromActive(
  activeRevisionId: string,
  actor: AuthUser,
  opts?: WorkflowOperationOptions
): Promise<DocumentRevisionRow> {
  if (!canPerformAction(actor, 'CREATE_REVISION')) {
    throw new WorkflowError(403, 'คุณไม่มีสิทธิ์สร้าง Revision ใหม่');
  }

  await ensureDatabaseReady(opts?.dataDir);
  const db = getDb(opts?.dataDir);
  const nowIso = new Date().toISOString();
  const newId = randomUUID();

  try {
    return await db.transaction(async (tx) => {
      const [target] = await tx
        .select()
        .from(documentRevisions)
        .where(eq(documentRevisions.id, activeRevisionId))
        .limit(1);

      if (!target) {
        throw new WorkflowError(404, 'ไม่พบข้อมูลเอกสารที่ระบุ');
      }

      if (target.status !== 'ACTIVE') {
        throw new WorkflowError(
          400,
          'สามารถสร้าง Revision ใหม่ได้เฉพาะเอกสารที่กำลังใช้งาน (ACTIVE) เท่านั้น'
        );
      }

      const familyRows = await tx
        .select({
          id: documentRevisions.id,
          revisionNo: documentRevisions.revisionNo,
          status: documentRevisions.status,
        })
        .from(documentRevisions)
        .where(eq(documentRevisions.docNumber, target.docNumber));

      if (familyRows.some((r) => (WIP_STATUSES as readonly string[]).includes(r.status))) {
        throw new WorkflowError(409, 'เอกสารเลขที่นี้มีฉบับร่างหรือฉบับรอดำเนินการอยู่แล้ว');
      }

      const maxRevNum = familyRows.reduce((max, r) => {
        const parsed = Number.parseInt(r.revisionNo, 10);
        return Number.isFinite(parsed) ? Math.max(max, parsed) : max;
      }, 0);
      const nextRevisionNo = String(maxRevNum + 1).padStart(2, '0');

      await tx.insert(documentRevisions).values({
        id: newId,
        docNumber: target.docNumber,
        title: target.title,
        revisionNo: nextRevisionNo,
        docType: target.docType,
        docSubtype: target.docSubtype,
        category: target.category,
        status: 'DRAFT',
        recordedById: actor.id,
        recordedByName: actor.fullName,
        recordedAt: nowIso,
        reviewedById: null,
        reviewedByName: null,
        reviewedAt: null,
        approvedById: null,
        approvedByName: null,
        approvedAt: null,
        effectiveDate: target.effectiveDate,
        nextReviewDate: target.nextReviewDate,
        lastEditedById: actor.id,
        lastEditedByName: actor.fullName,
        lastEditedAt: nowIso,
        fileUrl: null,
        storedFileKey: null,
        originalFileName: null,
        fileMimeType: null,
        fileSizeBytes: null,
        fileIv: null,
        fileAuthTag: null,
        fileSha256: null,
        notes: target.notes,
        rejectionReason: null,
        cancelledAt: null,
        cancelledById: null,
        destroyedAt: null,
        destroyedById: null,
        destructionNotes: null,
        previousRevisionId: target.id,
      });

      await tx.insert(documentWorkflowLogs).values({
        id: randomUUID(),
        revisionId: newId,
        docNumber: target.docNumber,
        revisionNo: nextRevisionNo,
        action: 'CREATE_REVISION',
        fromStatus: 'ACTIVE',
        toStatus: 'DRAFT',
        actorId: actor.id,
        actorName: actor.fullName,
        comment: `สร้าง Revision ${nextRevisionNo} จากฉบับ ${target.revisionNo}`,
        createdAt: nowIso,
      });

      await writeAuditLogWithDb(tx, {
        actorId: actor.id,
        actorName: actor.fullName,
        actorRole: actor.role,
        action: 'DOCUMENT_CREATE_REVISION',
        entityType: 'DOCUMENT_REVISION',
        entityId: newId,
        summary: `สร้าง Revision ใหม่ ${target.docNumber} Rev ${nextRevisionNo} จาก Rev ${target.revisionNo}`,
        metadata: {
          docNumber: target.docNumber,
          revisionNo: nextRevisionNo,
          previousRevisionId: target.id,
        },
        ipAddress: opts?.ipAddress ?? null,
        createdAt: nowIso,
      });

      const [created] = await tx
        .select()
        .from(documentRevisions)
        .where(eq(documentRevisions.id, newId))
        .limit(1);

      return created!;
    });
  } catch (err) {
    if (err instanceof WorkflowError) {
      throw err;
    }
    if (isSqliteUniqueConstraintError(err)) {
      throw new WorkflowError(409, 'เอกสารเลขที่นี้มีฉบับร่างหรือฉบับรอดำเนินการอยู่แล้ว');
    }
    throw err;
  }
}

export interface TransitionDocumentParams {
  revisionId: string;
  targetAction: WorkflowAction;
  actor: AuthUser;
  comment?: string;
  cancellationReason?: string;
  effectiveDate?: string;
  nextReviewDate?: string;
  ipAddress?: string | null;
  dataDir?: string;
}

/**
 * Executes a validated workflow transition inside a single SQLite transaction,
 * enforcing RBAC, self-review guards, atomic prior-revision cancellation, and audit logging.
 */
export async function transitionDocumentRevision(
  params: TransitionDocumentParams
): Promise<DocumentRevisionRow> {
  const { revisionId, targetAction, actor, dataDir, ipAddress } = params;

  if (targetAction === 'DESTROY') {
    throw new WorkflowError(
      400,
      'กรุณาดำเนินการทำลายเอกสารผ่านคำสั่งเฉพาะ /api/documents/[id]/destroy'
    );
  }

  const normalizedEffectiveDate = normalizeOptionalDateInput(
    params.effectiveDate,
    'วันที่เริ่มใช้เอกสาร'
  );
  const normalizedNextReviewDate = normalizeOptionalDateInput(
    params.nextReviewDate,
    'วันที่ทบทวนเอกสารครั้งถัดไป'
  );
  const trimmedComment = params.comment?.trim() || null;
  const trimmedCancelReason = params.cancellationReason?.trim() || trimmedComment;

  await ensureDatabaseReady(dataDir);
  const db = getDb(dataDir);
  const nowIso = new Date().toISOString();

  try {
    return await db.transaction(async (tx) => {
      const [rev] = await tx
        .select()
        .from(documentRevisions)
        .where(eq(documentRevisions.id, revisionId))
        .limit(1);

      if (!rev) {
        throw new WorkflowError(404, 'ไม่พบข้อมูลเอกสารที่ระบุ');
      }

      authorizeTransitionRequest(rev, targetAction, actor);

      const fromStatus = rev.status as WorkflowStatus;
      let toStatus: WorkflowStatus = fromStatus;
      let logComment: string | null = trimmedComment;
      let auditAction = `DOCUMENT_${targetAction}`;
      let auditSummary = '';
      let auditMetadata: Record<string, unknown> = {
        docNumber: rev.docNumber,
        revisionNo: rev.revisionNo,
        fromStatus,
      };

      switch (targetAction) {
        case 'SUBMIT_REVIEW': {
          if (!rev.storedFileKey && !rev.fileUrl) {
            throw new WorkflowError(400, 'กรุณาอัปโหลดไฟล์เอกสารก่อนส่งทบทวน');
          }
          toStatus = 'PENDING_REVIEW';
          await tx
            .update(documentRevisions)
            .set({
              status: toStatus,
              rejectionReason: null,
              lastEditedById: actor.id,
              lastEditedByName: actor.fullName,
              lastEditedAt: nowIso,
            })
            .where(eq(documentRevisions.id, rev.id));
          auditSummary = `ส่งทบทวนเอกสาร: ${rev.docNumber} Rev ${rev.revisionNo}`;
          break;
        }

        case 'REVIEW_PASS': {
          const isAdminSelfOverride = rev.recordedById === actor.id && actor.role === 'ADMIN';
          toStatus = 'REVIEWED';
          await tx
            .update(documentRevisions)
            .set({
              status: toStatus,
              reviewedById: actor.id,
              reviewedByName: actor.fullName,
              reviewedAt: nowIso,
              lastEditedById: actor.id,
              lastEditedByName: actor.fullName,
              lastEditedAt: nowIso,
            })
            .where(eq(documentRevisions.id, rev.id));
          if (isAdminSelfOverride && !logComment) {
            logComment = 'ผู้ดูแลระบบทบทวนเอกสารแทนผู้จัดทำ';
          }
          auditSummary = isAdminSelfOverride
            ? `ทบทวนเอกสารผ่าน (ผู้ดูแลระบบทบทวนแทนผู้จัดทำ): ${rev.docNumber} Rev ${rev.revisionNo}`
            : `ทบทวนเอกสารผ่าน: ${rev.docNumber} Rev ${rev.revisionNo}`;
          auditMetadata = { ...auditMetadata, adminSelfReviewOverride: isAdminSelfOverride };
          break;
        }

        case 'SUBMIT_APPROVE': {
          toStatus = 'PENDING_APPROVED';
          await tx
            .update(documentRevisions)
            .set({
              status: toStatus,
              lastEditedById: actor.id,
              lastEditedByName: actor.fullName,
              lastEditedAt: nowIso,
            })
            .where(eq(documentRevisions.id, rev.id));
          auditSummary = `ส่งอนุมัติเอกสาร: ${rev.docNumber} Rev ${rev.revisionNo}`;
          break;
        }

        case 'APPROVE': {
          toStatus = 'APPROVED';
          await tx
            .update(documentRevisions)
            .set({
              status: toStatus,
              approvedById: actor.id,
              approvedByName: actor.fullName,
              approvedAt: nowIso,
              lastEditedById: actor.id,
              lastEditedByName: actor.fullName,
              lastEditedAt: nowIso,
            })
            .where(eq(documentRevisions.id, rev.id));
          auditSummary = `อนุมัติเอกสาร: ${rev.docNumber} Rev ${rev.revisionNo}`;
          break;
        }

        case 'REJECT': {
          if (!trimmedComment) {
            throw new WorkflowError(400, 'กรุณาระบุเหตุผลในการตีกลับหรือไม่อนุมัติเอกสาร');
          }
          toStatus = 'REJECTED';
          logComment = trimmedComment;
          await tx
            .update(documentRevisions)
            .set({
              status: toStatus,
              rejectionReason: trimmedComment,
              lastEditedById: actor.id,
              lastEditedByName: actor.fullName,
              lastEditedAt: nowIso,
            })
            .where(eq(documentRevisions.id, rev.id));
          auditSummary = `ตีกลับ/ไม่อนุมัติเอกสาร: ${rev.docNumber} Rev ${rev.revisionNo}`;
          auditMetadata = { ...auditMetadata, reason: trimmedComment };
          break;
        }

        case 'REOPEN_DRAFT': {
          toStatus = 'DRAFT';
          await tx
            .update(documentRevisions)
            .set({
              status: toStatus,
              reviewedById: null,
              reviewedByName: null,
              reviewedAt: null,
              approvedById: null,
              approvedByName: null,
              approvedAt: null,
              lastEditedById: actor.id,
              lastEditedByName: actor.fullName,
              lastEditedAt: nowIso,
            })
            .where(eq(documentRevisions.id, rev.id));
          auditSummary = `นำเอกสารกลับเป็นฉบับร่างเพื่อแก้ไข: ${rev.docNumber} Rev ${rev.revisionNo}`;
          break;
        }

        case 'PUBLISH_ACTIVE': {
          const nextEffDate = normalizedEffectiveDate ?? rev.effectiveDate;
          const nextRevDate = normalizedNextReviewDate ?? rev.nextReviewDate;
          if (!nextEffDate) {
            throw new WorkflowError(400, 'กรุณาระบุวันที่เริ่มใช้เอกสาร');
          }
          if (!nextRevDate) {
            throw new WorkflowError(400, 'กรุณาระบุวันที่ทบทวนเอกสารครั้งถัดไป');
          }
          if (nextRevDate <= nextEffDate) {
            throw new WorkflowError(400, 'วันครบกำหนดทบทวนต้องมากกว่าวันที่เริ่มใช้เอกสาร');
          }

          toStatus = 'ACTIVE';

          const priorActiveRows = await tx
            .select({
              id: documentRevisions.id,
              docNumber: documentRevisions.docNumber,
              revisionNo: documentRevisions.revisionNo,
            })
            .from(documentRevisions)
            .where(
              and(
                eq(documentRevisions.docNumber, rev.docNumber),
                eq(documentRevisions.status, 'ACTIVE'),
                ne(documentRevisions.id, rev.id)
              )
            );

          const copyRevisionIdsToDeactivate = new Set<string>();
          if (rev.previousRevisionId) {
            copyRevisionIdsToDeactivate.add(rev.previousRevisionId);
          }

          for (const prior of priorActiveRows) {
            copyRevisionIdsToDeactivate.add(prior.id);
            await tx
              .update(documentRevisions)
              .set({
                status: 'CANCELLED',
                cancelledAt: nowIso,
                cancelledById: actor.id,
                lastEditedById: actor.id,
                lastEditedByName: actor.fullName,
                lastEditedAt: nowIso,
              })
              .where(eq(documentRevisions.id, prior.id));

            await tx.insert(documentWorkflowLogs).values({
              id: randomUUID(),
              revisionId: prior.id,
              docNumber: prior.docNumber,
              revisionNo: prior.revisionNo,
              action: 'AUTO_CANCEL_PREVIOUS',
              fromStatus: 'ACTIVE',
              toStatus: 'CANCELLED',
              actorId: actor.id,
              actorName: actor.fullName,
              comment: `ยกเลิกอัตโนมัติเนื่องจากประกาศใช้ Rev ${rev.revisionNo}`,
              createdAt: nowIso,
            });
          }

          if (copyRevisionIdsToDeactivate.size > 0) {
            await tx
              .update(controlledCopies)
              .set({ isActive: false })
              .where(
                and(
                  inArray(controlledCopies.revisionId, Array.from(copyRevisionIdsToDeactivate)),
                  eq(controlledCopies.isActive, true)
                )
              );
          }

          await tx
            .update(documentRevisions)
            .set({
              status: toStatus,
              effectiveDate: nextEffDate,
              nextReviewDate: nextRevDate,
              lastEditedById: actor.id,
              lastEditedByName: actor.fullName,
              lastEditedAt: nowIso,
            })
            .where(eq(documentRevisions.id, rev.id));

          auditSummary = `ประกาศใช้เอกสาร: ${rev.docNumber} Rev ${rev.revisionNo} (มีผล ${formatBuddhistDate(nextEffDate)})`;
          auditMetadata = {
            ...auditMetadata,
            effectiveDate: nextEffDate,
            nextReviewDate: nextRevDate,
            autoCancelledRevisionIds: priorActiveRows.map((p) => p.id),
          };
          break;
        }

        case 'CONFIRM_NO_CHANGE': {
          if (!normalizedNextReviewDate) {
            throw new WorkflowError(400, 'กรุณาระบุวันที่ทบทวนเอกสารครั้งถัดไป');
          }
          if (normalizedNextReviewDate <= rev.effectiveDate) {
            throw new WorkflowError(400, 'วันครบกำหนดทบทวนต้องมากกว่าวันที่เริ่มใช้เอกสาร');
          }
          toStatus = 'ACTIVE';
          logComment = logComment ?? 'ยืนยันคงใช้เอกสารต่อโดยไม่มีการแก้ไขเนื้อหา';

          await tx
            .update(documentRevisions)
            .set({
              nextReviewDate: normalizedNextReviewDate,
              lastEditedById: actor.id,
              lastEditedByName: actor.fullName,
              lastEditedAt: nowIso,
            })
            .where(eq(documentRevisions.id, rev.id));

          auditSummary = `ยืนยันคงใช้เอกสารต่อ: ${rev.docNumber} Rev ${rev.revisionNo} (ทบทวนถัดไป ${formatBuddhistDate(normalizedNextReviewDate)})`;
          auditMetadata = {
            ...auditMetadata,
            previousNextReviewDate: rev.nextReviewDate,
            nextReviewDate: normalizedNextReviewDate,
          };
          break;
        }

        case 'MANUAL_CANCEL': {
          if (!trimmedCancelReason) {
            throw new WorkflowError(400, 'กรุณาระบุเหตุผลในการยกเลิกเอกสาร');
          }
          toStatus = 'CANCELLED';
          logComment = trimmedCancelReason;

          await tx
            .update(documentRevisions)
            .set({
              status: toStatus,
              cancelledAt: nowIso,
              cancelledById: actor.id,
              lastEditedById: actor.id,
              lastEditedByName: actor.fullName,
              lastEditedAt: nowIso,
            })
            .where(eq(documentRevisions.id, rev.id));

          await tx
            .update(controlledCopies)
            .set({ isActive: false })
            .where(
              and(eq(controlledCopies.revisionId, rev.id), eq(controlledCopies.isActive, true))
            );

          auditSummary = `ยกเลิกเอกสารด้วยตนเอง: ${rev.docNumber} Rev ${rev.revisionNo}`;
          auditMetadata = { ...auditMetadata, reason: trimmedCancelReason };
          break;
        }
      }

      await tx.insert(documentWorkflowLogs).values({
        id: randomUUID(),
        revisionId: rev.id,
        docNumber: rev.docNumber,
        revisionNo: rev.revisionNo,
        action: targetAction,
        fromStatus,
        toStatus,
        actorId: actor.id,
        actorName: actor.fullName,
        comment: logComment,
        createdAt: nowIso,
      });

      await writeAuditLogWithDb(tx, {
        actorId: actor.id,
        actorName: actor.fullName,
        actorRole: actor.role,
        action: auditAction,
        entityType: 'DOCUMENT_REVISION',
        entityId: rev.id,
        summary: auditSummary,
        metadata: { ...auditMetadata, toStatus },
        ipAddress: ipAddress ?? null,
        createdAt: nowIso,
      });

      const [updated] = await tx
        .select()
        .from(documentRevisions)
        .where(eq(documentRevisions.id, rev.id))
        .limit(1);

      return updated!;
    });
  } catch (err) {
    if (err instanceof WorkflowError) {
      throw err;
    }
    if (isSqliteUniqueConstraintError(err)) {
      throw new WorkflowError(
        409,
        'เอกสารเลขที่นี้มีฉบับที่กำลังใช้งาน (ACTIVE) หรือฉบับรอดำเนินการอยู่แล้ว'
      );
    }
    throw err;
  }
}
