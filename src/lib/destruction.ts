import { randomUUID } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { ensureDatabaseReady, getDb } from '@/db';
import {
  controlledCopies,
  documentRevisions,
  documentWorkflowLogs,
  type DocumentRevisionRow,
} from '@/db/schema';
import { writeAuditLogWithDb } from '@/lib/audit';
import type { AuthUser } from '@/lib/auth';
import {
  addYearsIso,
  formatBuddhistDate,
  parseBuddhistDateToIso,
  toBangkokIsoDate,
  todayBangkokIso,
} from '@/lib/dates';
import { DEFAULT_APP_SETTINGS, type DocType } from '@/lib/domain';
import { deleteStoredFileIfExists } from '@/lib/file-vault';
import { hasPermission } from '@/lib/rbac';
import { getAppSettings } from '@/lib/settings';
import { WorkflowError } from '@/lib/workflow';

export interface DestroyRevisionOptions {
  ipAddress?: string | null;
}

/**
 * Destroys a `CANCELLED` document revision after verifying `documents:destroy` permission
 * and the `Asia/Bangkok` retention boundary (`todayIso >= cancelledDate + retentionYears[docType]`).
 * Updates the DB row to `DESTROYED` atomically (preserving `originalFileName` & `fileSha256` proof)
 * and safely deletes `./data/uploads/<storedFileKey>.enc` (`ENOENT`-tolerant).
 */
export async function destroyCancelledRevisionAndGetRow(
  revisionId: string,
  actor: AuthUser,
  notes?: string,
  todayIso?: string,
  dataDir?: string,
  opts?: DestroyRevisionOptions
): Promise<DocumentRevisionRow> {
  if (!actor || !actor.isActive || !hasPermission(actor, 'documents:destroy')) {
    throw new WorkflowError(403, 'คุณไม่มีสิทธิ์ทำลายเอกสาร');
  }

  const normalizedId = revisionId?.trim();
  if (!normalizedId) {
    throw new WorkflowError(400, 'ไม่พบรหัสเอกสารที่ระบุ');
  }

  let effectiveTodayIso: string;
  if (todayIso !== undefined) {
    const parsedToday = parseBuddhistDateToIso(todayIso);
    if (!parsedToday) {
      throw new WorkflowError(400, 'รูปแบบวันที่อ้างอิงไม่ถูกต้อง (ตัวอย่าง 09/12/2569)');
    }
    effectiveTodayIso = parsedToday;
  } else {
    effectiveTodayIso = todayBangkokIso();
  }

  const trimmedNotes = notes?.trim() || null;

  await ensureDatabaseReady(dataDir);
  const db = getDb(dataDir);
  const settings = await getAppSettings(dataDir);
  const nowIso = new Date().toISOString();

  const { updatedRow, oldStoredFileKey } = await db.transaction(async (tx) => {
    const [rev] = await tx
      .select()
      .from(documentRevisions)
      .where(eq(documentRevisions.id, normalizedId))
      .limit(1);

    if (!rev) {
      throw new WorkflowError(404, 'ไม่พบข้อมูลเอกสารที่ระบุ');
    }

    if (rev.status === 'DESTROYED') {
      throw new WorkflowError(400, 'เอกสารฉบับนี้ถูกทำลายแล้ว');
    }

    if (rev.status !== 'CANCELLED') {
      throw new WorkflowError(
        400,
        'สามารถทำลายเอกสารได้เฉพาะเอกสารที่ถูกยกเลิก (CANCELLED) แล้วเท่านั้น'
      );
    }

    if (!rev.cancelledAt) {
      throw new WorkflowError(400, 'ไม่พบวันที่ยกเลิกเอกสารสำหรับตรวจสอบอายุการเก็บรักษา');
    }

    const cancelledDateIso = toBangkokIsoDate(rev.cancelledAt);
    if (!cancelledDateIso) {
      throw new WorkflowError(400, 'รูปแบบวันที่ยกเลิกเอกสารไม่ถูกต้อง');
    }

    const docTypeKey = rev.docType as DocType;
    const retentionYears =
      settings.retentionYears[docTypeKey] ?? DEFAULT_APP_SETTINGS.retentionYears.Other;
    const eligibleDateIso = addYearsIso(cancelledDateIso, retentionYears);

    if (effectiveTodayIso < eligibleDateIso) {
      const eligibleDateTh = formatBuddhistDate(eligibleDateIso);
      throw new WorkflowError(
        400,
        `ยังไม่ครบกำหนดระยะเวลาเก็บรักษาเอกสาร (ครบกำหนดทำลายวันที่ ${eligibleDateTh})`
      );
    }

    const workflowComment =
      trimmedNotes ?? `ทำลายเอกสารตามกำหนดเก็บรักษา (${retentionYears} ปี)`;

    await tx
      .update(documentRevisions)
      .set({
        status: 'DESTROYED',
        fileUrl: null,
        storedFileKey: null,
        fileIv: null,
        fileAuthTag: null,
        destroyedAt: nowIso,
        destroyedById: actor.id,
        destructionNotes: trimmedNotes,
        lastEditedById: actor.id,
        lastEditedByName: actor.fullName,
        lastEditedAt: nowIso,
      })
      .where(eq(documentRevisions.id, rev.id));

    await tx
      .update(controlledCopies)
      .set({ isActive: false })
      .where(and(eq(controlledCopies.revisionId, rev.id), eq(controlledCopies.isActive, true)));

    await tx.insert(documentWorkflowLogs).values({
      id: randomUUID(),
      revisionId: rev.id,
      docNumber: rev.docNumber,
      revisionNo: rev.revisionNo,
      action: 'DESTROY',
      fromStatus: 'CANCELLED',
      toStatus: 'DESTROYED',
      actorId: actor.id,
      actorName: actor.fullName,
      comment: workflowComment,
      createdAt: nowIso,
    });

    await writeAuditLogWithDb(tx, {
      actorId: actor.id,
      actorName: actor.fullName,
      actorRole: actor.role,
      action: 'DOCUMENT_DESTROY',
      entityType: 'DOCUMENT_REVISION',
      entityId: rev.id,
      summary: `ทำลายเอกสาร: ${rev.docNumber} Rev ${rev.revisionNo}${rev.originalFileName ? ` (${rev.originalFileName})` : ''}`,
      metadata: {
        docNumber: rev.docNumber,
        revisionNo: rev.revisionNo,
        docType: rev.docType,
        cancelledAt: rev.cancelledAt,
        cancelledDateBangkok: cancelledDateIso,
        retentionYears,
        eligibleDate: eligibleDateIso,
        destroyedAt: nowIso,
        originalFileName: rev.originalFileName,
        fileSha256: rev.fileSha256,
        destructionNotes: trimmedNotes,
      },
      ipAddress: opts?.ipAddress ?? null,
      createdAt: nowIso,
    });

    const [updated] = await tx
      .select()
      .from(documentRevisions)
      .where(eq(documentRevisions.id, rev.id))
      .limit(1);

    return {
      updatedRow: updated!,
      oldStoredFileKey: rev.storedFileKey,
    };
  });

  if (oldStoredFileKey) {
    await deleteStoredFileIfExists(oldStoredFileKey, dataDir);
  }

  return updatedRow;
}

/**
 * Destroys a `CANCELLED` document revision after checking permissions and retention gate.
 */
export async function destroyCancelledRevision(
  revisionId: string,
  actor: AuthUser,
  notes?: string,
  todayIso?: string,
  dataDir?: string,
  opts?: DestroyRevisionOptions
): Promise<void> {
  await destroyCancelledRevisionAndGetRow(revisionId, actor, notes, todayIso, dataDir, opts);
}
