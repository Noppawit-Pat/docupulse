import { randomUUID } from 'node:crypto';
import {
  and,
  asc,
  desc,
  eq,
  gte,
  inArray,
  isNotNull,
  lte,
  or,
  sql,
  type AnyColumn,
  type SQL,
} from 'drizzle-orm';
import { z } from 'zod';
import { ensureDatabaseReady, getDb } from '@/db';
import {
  controlledCopies,
  documentReadLogs,
  documentRevisions,
  users,
  type ControlledCopyRow,
  type DocumentReadLogRow,
} from '@/db/schema';
import { writeAuditLogWithDb } from '@/lib/audit';
import type { AuthUser } from '@/lib/auth';
import {
  formatBuddhistDate,
  formatBuddhistDateTime,
  normalizeDateSearchQuery,
  parseBuddhistDateToIso,
} from '@/lib/dates';
import { STATUS_LABELS_TH, type WorkflowStatus } from '@/lib/domain';
import { DESTROYED_DOCUMENT_MESSAGE_TH } from '@/lib/file-vault';
import { canPerformAction, hasPermission } from '@/lib/rbac';
import { controlledCopySchema, formatZodErrorThai } from '@/lib/validation';
import { WorkflowError } from '@/lib/workflow';

export const READ_ACTION_TYPES = ['VIEW', 'ACKNOWLEDGE'] as const;
export type ReadActionType = (typeof READ_ACTION_TYPES)[number];

const READ_ACTION_LABELS_TH: Record<ReadActionType, string> = {
  VIEW: 'เปิดดูเอกสาร',
  ACKNOWLEDGE: 'รับทราบเอกสาร',
};

export interface CopiesReadsOperationOptions {
  ipAddress?: string | null;
  dataDir?: string;
}

export interface ControlledCopyEntry extends ControlledCopyRow {
  copiedAtTh: string;
  createdAtTh: string;
  docNumber: string;
  docTitle: string;
  revisionNo: string;
  docType: string;
  category: string;
  revisionStatus: string;
  revisionStatusLabelTh: string;
  recordedByName: string;
}

export interface PendingRecallCopySnapshot {
  id: string;
  copyNumber: string;
  copyCount: number;
  departmentOrLocation: string;
  recipientName: string;
  copiedAt: string;
  copiedAtTh: string;
  notes: string | null;
  isActive: boolean;
}

export interface PendingRecallReminder {
  revisionId: string;
  docNumber: string;
  title: string;
  revisionNo: string;
  docType: string;
  category: string;
  previousRevisionId: string;
  previousRevisionNo: string;
  pendingRecallDepartments: string[];
  previousCopies: PendingRecallCopySnapshot[];
}

export interface ListCopiesQuery {
  revisionId?: string;
  docNumber?: string;
  department?: string;
  isActive?: boolean;
  q?: string;
  fromDate?: string;
  toDate?: string;
  sortBy?: string;
  sortDir?: 'asc' | 'desc';
  page?: number;
  pageSize?: number;
}

export interface ListCopiesResult {
  items: ControlledCopyEntry[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
  pendingRecallReminders: PendingRecallReminder[];
  pendingRecallDepartments: string[];
}

export interface ReadLogItem extends DocumentReadLogRow {
  actionLabelTh: string;
  readAtTh: string;
  docNumber: string;
  docTitle: string;
  revisionNo: string;
  docType: string;
  category: string;
  status: string;
  statusLabelTh: string;
}

export interface ListReadLogsQuery {
  revisionId?: string;
  docNumber?: string;
  userId?: string;
  actionType?: string;
  department?: string;
  date?: string;
  fromDate?: string;
  toDate?: string;
  q?: string;
  sortDir?: 'asc' | 'desc';
  page?: number;
  pageSize?: number;
}

export interface PaginatedReadLogsResult {
  items: ReadLogItem[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
}

const COPY_SORTABLE_COLUMNS: Record<string, AnyColumn> = {
  copiedAt: controlledCopies.copiedAt,
  copyNumber: controlledCopies.copyNumber,
  departmentOrLocation: controlledCopies.departmentOrLocation,
  recipientName: controlledCopies.recipientName,
  createdAt: controlledCopies.createdAt,
  docNumber: documentRevisions.docNumber,
};

const controlledCopyUpdateSchema = z
  .object({
    copyNumber: z
      .string({ invalid_type_error: 'กรุณาระบุเลขที่สำเนา' })
      .trim()
      .min(1, 'กรุณาระบุเลขที่สำเนา')
      .optional(),
    copyCount: z.coerce
      .number({ invalid_type_error: 'จำนวนชุดสำเนาต้องเป็นตัวเลขจำนวนเต็ม' })
      .int('จำนวนชุดสำเนาต้องเป็นตัวเลขจำนวนเต็ม')
      .min(1, 'จำนวนชุดสำเนาต้องมากกว่าหรือเท่ากับ 1')
      .optional(),
    departmentOrLocation: z
      .string({ invalid_type_error: 'กรุณาระบุแผนกหรือที่อยู่ผู้รับสำเนา' })
      .trim()
      .min(1, 'กรุณาระบุแผนกหรือที่อยู่ผู้รับสำเนา')
      .optional(),
    recipientName: z
      .string({ invalid_type_error: 'กรุณาระบุชื่อผู้รับสำเนา' })
      .trim()
      .min(1, 'กรุณาระบุชื่อผู้รับสำเนา')
      .optional(),
    copiedAt: z
      .string({ invalid_type_error: 'รูปแบบวันที่ทำสำเนาไม่ถูกต้อง (ตัวอย่าง 09/12/2569)' })
      .trim()
      .min(1, 'กรุณาระบุวันที่ทำสำเนา')
      .transform((val, ctx) => {
        const iso = parseBuddhistDateToIso(val);
        if (!iso) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: 'รูปแบบวันที่ทำสำเนาไม่ถูกต้อง (ตัวอย่าง 09/12/2569)',
          });
          return z.NEVER;
        }
        return iso;
      })
      .optional(),
    notes: z
      .string()
      .trim()
      .nullable()
      .optional()
      .transform((v) => (v === undefined ? undefined : v && v.length > 0 ? v : null)),
    isActive: z
      .boolean({ invalid_type_error: 'สถานะการใช้งานสำเนาต้องเป็นค่าจริงหรือเท็จ' })
      .optional(),
  })
  .refine(
    (val) =>
      val.copyNumber !== undefined ||
      val.copyCount !== undefined ||
      val.departmentOrLocation !== undefined ||
      val.recipientName !== undefined ||
      val.copiedAt !== undefined ||
      val.notes !== undefined ||
      val.isActive !== undefined,
    { message: 'กรุณาระบุข้อมูลที่ต้องการแก้ไข' }
  );

export const readLogCreateSchema = z.object({
  revisionId: z
    .string({
      required_error: 'กรุณาระบุเอกสารที่ต้องการบันทึกการอ่าน',
      invalid_type_error: 'กรุณาระบุเอกสารที่ต้องการบันทึกการอ่าน',
    })
    .trim()
    .min(1, 'กรุณาระบุเอกสารที่ต้องการบันทึกการอ่าน'),
  actionType: z.enum(READ_ACTION_TYPES, {
    required_error: 'กรุณาระบุประเภทการบันทึกการอ่านเอกสาร',
    invalid_type_error: 'ประเภทการบันทึกการอ่านเอกสารไม่ถูกต้อง',
  }),
});

function escapeLikePattern(term: string): string {
  return term.replace(/[\\%_]/g, (ch) => `\\${ch}`);
}

function likeContains(column: AnyColumn, term: string): SQL {
  const escaped = `%${escapeLikePattern(term)}%`;
  return sql`${column} LIKE ${escaped} ESCAPE '\\'`;
}

function bangkokDayRangeUtc(startIso: string, endIso: string = startIso): { startUtc: string; endUtc: string } {
  return {
    startUtc: new Date(`${startIso}T00:00:00.000+07:00`).toISOString(),
    endUtc: new Date(`${endIso}T23:59:59.999+07:00`).toISOString(),
  };
}

function resolveBangkokDateRange(rawDate: string): { startUtc: string; endUtc: string } | null {
  const trimmed = rawDate.trim();
  if (!trimmed) {
    return null;
  }

  const exactIso = parseBuddhistDateToIso(trimmed);
  if (exactIso) {
    return bangkokDayRangeUtc(exactIso, exactIso);
  }

  const monthYearBe = /^(\d{1,2})\/(\d{4})$/.exec(trimmed);
  if (monthYearBe) {
    const month = Number(monthYearBe[1]);
    const ceYear = Number(monthYearBe[2]) - 543;
    if (month >= 1 && month <= 12 && ceYear >= 1800 && ceYear <= 2500) {
      const lastDay = new Date(Date.UTC(ceYear, month, 0)).getUTCDate();
      const mm = String(month).padStart(2, '0');
      const dd = String(lastDay).padStart(2, '0');
      return bangkokDayRangeUtc(`${ceYear}-${mm}-01`, `${ceYear}-${mm}-${dd}`);
    }
  }

  const isoMonthYear = /^(\d{4})-(\d{2})$/.exec(trimmed);
  if (isoMonthYear) {
    const year = Number(isoMonthYear[1]);
    const month = Number(isoMonthYear[2]);
    if (year >= 1800 && year <= 2500 && month >= 1 && month <= 12) {
      const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
      const mm = String(month).padStart(2, '0');
      const dd = String(lastDay).padStart(2, '0');
      return bangkokDayRangeUtc(`${year}-${mm}-01`, `${year}-${mm}-${dd}`);
    }
  }

  const yearOnly = /^(\d{4})$/.exec(trimmed);
  if (yearOnly) {
    const num = Number(yearOnly[1]);
    const ceYear = num >= 2300 ? num - 543 : num;
    if (ceYear >= 1800 && ceYear <= 2500) {
      return bangkokDayRangeUtc(`${ceYear}-01-01`, `${ceYear}-12-31`);
    }
  }

  return null;
}

function toControlledCopyEntry(row: {
  copy: ControlledCopyRow;
  docNumber: string;
  docTitle: string;
  revisionNo: string;
  docType: string;
  category: string;
  revisionStatus: string;
  recordedByName: string | null;
}): ControlledCopyEntry {
  const statusKey = row.revisionStatus as WorkflowStatus;
  return {
    ...row.copy,
    copiedAtTh: formatBuddhistDate(row.copy.copiedAt),
    createdAtTh: formatBuddhistDateTime(row.copy.createdAt),
    docNumber: row.docNumber,
    docTitle: row.docTitle,
    revisionNo: row.revisionNo,
    docType: row.docType,
    category: row.category,
    revisionStatus: row.revisionStatus,
    revisionStatusLabelTh: STATUS_LABELS_TH[statusKey] ?? row.revisionStatus,
    recordedByName: row.recordedByName ?? '',
  };
}

function toReadLogItem(row: {
  log: DocumentReadLogRow;
  docNumber: string;
  docTitle: string;
  revisionNo: string;
  docType: string;
  category: string;
  status: string;
}): ReadLogItem {
  const actionType = row.log.actionType as ReadActionType;
  const statusKey = row.status as WorkflowStatus;
  return {
    ...row.log,
    actionLabelTh: READ_ACTION_LABELS_TH[actionType] ?? row.log.actionType,
    readAtTh: formatBuddhistDateTime(row.log.readAt),
    docNumber: row.docNumber,
    docTitle: row.docTitle,
    revisionNo: row.revisionNo,
    docType: row.docType,
    category: row.category,
    status: row.status,
    statusLabelTh: STATUS_LABELS_TH[statusKey] ?? row.status,
  };
}

/**
 * Registers a controlled copy distribution entry for an `ACTIVE` document revision with audit logging.
 */
export async function createControlledCopy(
  input: unknown,
  actor: AuthUser,
  opts?: CopiesReadsOperationOptions
): Promise<ControlledCopyEntry> {
  if (!hasPermission(actor, 'copies:manage')) {
    throw new WorkflowError(403, 'คุณไม่มีสิทธิ์จัดการบันทึกการทำสำเนาควบคุม');
  }

  const parsed = controlledCopySchema.safeParse(input);
  if (!parsed.success) {
    throw new WorkflowError(400, formatZodErrorThai(parsed.error));
  }

  const data = parsed.data;
  await ensureDatabaseReady(opts?.dataDir);
  const db = getDb(opts?.dataDir);
  const nowIso = new Date().toISOString();
  const newId = randomUUID();

  return await db.transaction(async (tx) => {
    const [rev] = await tx
      .select()
      .from(documentRevisions)
      .where(eq(documentRevisions.id, data.revisionId))
      .limit(1);

    if (!rev) {
      throw new WorkflowError(404, 'ไม่พบข้อมูลเอกสารที่ระบุ');
    }

    if (rev.status !== 'ACTIVE') {
      throw new WorkflowError(
        400,
        'สามารถบันทึกการทำสำเนาควบคุมได้เฉพาะเอกสารที่กำลังใช้งาน (ACTIVE) เท่านั้น'
      );
    }

    const insertRow: typeof controlledCopies.$inferInsert = {
      id: newId,
      revisionId: rev.id,
      copyNumber: data.copyNumber,
      copyCount: data.copyCount,
      departmentOrLocation: data.departmentOrLocation,
      recipientName: data.recipientName,
      copiedAt: data.copiedAt,
      recordedById: actor.id,
      notes: data.notes,
      isActive: true,
      createdAt: nowIso,
    };

    await tx.insert(controlledCopies).values(insertRow);

    await writeAuditLogWithDb(tx, {
      actorId: actor.id,
      actorName: actor.fullName,
      actorRole: actor.role,
      action: 'CONTROLLED_COPY_CREATE',
      entityType: 'CONTROLLED_COPY',
      entityId: newId,
      summary: `บันทึกสำเนาควบคุมเลขที่ ${data.copyNumber} สำหรับเอกสาร ${rev.docNumber} Rev ${rev.revisionNo} (${data.departmentOrLocation})`,
      metadata: {
        revisionId: rev.id,
        docNumber: rev.docNumber,
        revisionNo: rev.revisionNo,
        copyNumber: data.copyNumber,
        copyCount: data.copyCount,
        departmentOrLocation: data.departmentOrLocation,
        recipientName: data.recipientName,
        copiedAt: data.copiedAt,
      },
      ipAddress: opts?.ipAddress ?? null,
      createdAt: nowIso,
    });

    const [created] = await tx
      .select()
      .from(controlledCopies)
      .where(eq(controlledCopies.id, newId))
      .limit(1);

    return toControlledCopyEntry({
      copy: created!,
      docNumber: rev.docNumber,
      docTitle: rev.title,
      revisionNo: rev.revisionNo,
      docType: rev.docType,
      category: rev.category,
      revisionStatus: rev.status,
      recordedByName: actor.fullName,
    });
  });
}

/**
 * Updates controlled copy details or `isActive` status with Thai validation and audit logging.
 */
export async function updateControlledCopy(
  copyId: string,
  patchInput: unknown,
  actor: AuthUser,
  opts?: CopiesReadsOperationOptions
): Promise<ControlledCopyEntry> {
  if (!hasPermission(actor, 'copies:manage')) {
    throw new WorkflowError(403, 'คุณไม่มีสิทธิ์จัดการบันทึกการทำสำเนาควบคุม');
  }

  const normalizedId = copyId?.trim();
  if (!normalizedId) {
    throw new WorkflowError(400, 'ไม่พบรหัสรายการสำเนาควบคุมที่ระบุ');
  }

  if (typeof patchInput !== 'object' || patchInput === null || Array.isArray(patchInput)) {
    throw new WorkflowError(400, 'รูปแบบข้อมูลคำขอไม่ถูกต้อง');
  }

  const parsed = controlledCopyUpdateSchema.safeParse(patchInput);
  if (!parsed.success) {
    throw new WorkflowError(400, formatZodErrorThai(parsed.error));
  }

  const data = parsed.data;
  await ensureDatabaseReady(opts?.dataDir);
  const db = getDb(opts?.dataDir);
  const nowIso = new Date().toISOString();

  return await db.transaction(async (tx) => {
    const rows = await tx
      .select({
        copy: controlledCopies,
        rev: documentRevisions,
        recordedByName: users.fullName,
      })
      .from(controlledCopies)
      .innerJoin(documentRevisions, eq(controlledCopies.revisionId, documentRevisions.id))
      .leftJoin(users, eq(controlledCopies.recordedById, users.id))
      .where(eq(controlledCopies.id, normalizedId))
      .limit(1);

    if (rows.length === 0) {
      throw new WorkflowError(404, 'ไม่พบข้อมูลรายการสำเนาควบคุมที่ระบุ');
    }

    const { copy: existing, rev, recordedByName } = rows[0]!;

    if (data.isActive === true && rev.status !== 'ACTIVE') {
      throw new WorkflowError(
        400,
        'ไม่สามารถเปิดใช้งานสำเนาควบคุมของเอกสารที่ไม่ได้อยู่ในสถานะ ACTIVE ได้'
      );
    }

    const updateValues: Partial<typeof controlledCopies.$inferInsert> = {};
    if (data.copyNumber !== undefined) updateValues.copyNumber = data.copyNumber;
    if (data.copyCount !== undefined) updateValues.copyCount = data.copyCount;
    if (data.departmentOrLocation !== undefined) {
      updateValues.departmentOrLocation = data.departmentOrLocation;
    }
    if (data.recipientName !== undefined) updateValues.recipientName = data.recipientName;
    if (data.copiedAt !== undefined) updateValues.copiedAt = data.copiedAt;
    if (data.notes !== undefined) updateValues.notes = data.notes;
    if (data.isActive !== undefined) updateValues.isActive = data.isActive;

    await tx
      .update(controlledCopies)
      .set(updateValues)
      .where(eq(controlledCopies.id, normalizedId));

    const [updated] = await tx
      .select()
      .from(controlledCopies)
      .where(eq(controlledCopies.id, normalizedId))
      .limit(1);

    await writeAuditLogWithDb(tx, {
      actorId: actor.id,
      actorName: actor.fullName,
      actorRole: actor.role,
      action: 'CONTROLLED_COPY_UPDATE',
      entityType: 'CONTROLLED_COPY',
      entityId: normalizedId,
      summary: `แก้ไขข้อมูลสำเนาควบคุมเลขที่ ${updated!.copyNumber} (${rev.docNumber} Rev ${rev.revisionNo})`,
      metadata: {
        revisionId: rev.id,
        docNumber: rev.docNumber,
        revisionNo: rev.revisionNo,
        previousIsActive: existing.isActive,
        newIsActive: updated!.isActive,
        updatedFields: Object.keys(updateValues),
      },
      ipAddress: opts?.ipAddress ?? null,
      createdAt: nowIso,
    });

    return toControlledCopyEntry({
      copy: updated!,
      docNumber: rev.docNumber,
      docTitle: rev.title,
      revisionNo: rev.revisionNo,
      docType: rev.docType,
      category: rev.category,
      revisionStatus: rev.status,
      recordedByName,
    });
  });
}

async function computePendingRecallReminders(
  db: ReturnType<typeof getDb>,
  filters: { revisionId?: string; docNumber?: string }
): Promise<{
  pendingRecallReminders: PendingRecallReminder[];
  pendingRecallDepartments: string[];
}> {
  const activeConditions: SQL[] = [
    eq(documentRevisions.status, 'ACTIVE'),
    isNotNull(documentRevisions.previousRevisionId),
  ];

  if (filters.revisionId?.trim()) {
    activeConditions.push(eq(documentRevisions.id, filters.revisionId.trim()));
  }
  if (filters.docNumber?.trim()) {
    activeConditions.push(eq(documentRevisions.docNumber, filters.docNumber.trim()));
  }

  const activeRevs = await db
    .select({
      id: documentRevisions.id,
      docNumber: documentRevisions.docNumber,
      title: documentRevisions.title,
      revisionNo: documentRevisions.revisionNo,
      docType: documentRevisions.docType,
      category: documentRevisions.category,
      previousRevisionId: documentRevisions.previousRevisionId,
    })
    .from(documentRevisions)
    .where(and(...activeConditions))
    .orderBy(asc(documentRevisions.docNumber));

  const revsWithPrev = activeRevs.filter(
    (r): r is typeof r & { previousRevisionId: string } => Boolean(r.previousRevisionId)
  );
  if (revsWithPrev.length === 0) {
    return { pendingRecallReminders: [], pendingRecallDepartments: [] };
  }

  const activeRevIds = revsWithPrev.map((r) => r.id);
  const prevRevIds = Array.from(new Set(revsWithPrev.map((r) => r.previousRevisionId)));

  const [prevRevRows, prevCopyRows, activeCopyRows] = await Promise.all([
    db
      .select({
        id: documentRevisions.id,
        revisionNo: documentRevisions.revisionNo,
      })
      .from(documentRevisions)
      .where(inArray(documentRevisions.id, prevRevIds)),
    db
      .select()
      .from(controlledCopies)
      .where(inArray(controlledCopies.revisionId, prevRevIds))
      .orderBy(asc(controlledCopies.departmentOrLocation), asc(controlledCopies.copyNumber)),
    db
      .select({
        revisionId: controlledCopies.revisionId,
        departmentOrLocation: controlledCopies.departmentOrLocation,
      })
      .from(controlledCopies)
      .where(
        and(
          inArray(controlledCopies.revisionId, activeRevIds),
          eq(controlledCopies.isActive, true)
        )
      ),
  ]);

  const prevRevNoById = new Map<string, string>();
  for (const r of prevRevRows) {
    prevRevNoById.set(r.id, r.revisionNo);
  }

  const prevCopiesByRev = new Map<string, ControlledCopyRow[]>();
  for (const copy of prevCopyRows) {
    const list = prevCopiesByRev.get(copy.revisionId);
    if (list) {
      list.push(copy);
    } else {
      prevCopiesByRev.set(copy.revisionId, [copy]);
    }
  }

  const activeDeptsByRev = new Map<string, Set<string>>();
  for (const row of activeCopyRows) {
    const dept = row.departmentOrLocation.trim();
    let set = activeDeptsByRev.get(row.revisionId);
    if (!set) {
      set = new Set<string>();
      activeDeptsByRev.set(row.revisionId, set);
    }
    set.add(dept);
  }

  const pendingRecallReminders: PendingRecallReminder[] = [];
  const allPendingDepartments = new Set<string>();

  for (const rev of revsWithPrev) {
    const prevCopies = prevCopiesByRev.get(rev.previousRevisionId) ?? [];
    if (prevCopies.length === 0) {
      continue;
    }

    const activeDepts = activeDeptsByRev.get(rev.id) ?? new Set<string>();
    const pendingDeptSet = new Set<string>();
    for (const copy of prevCopies) {
      const dept = copy.departmentOrLocation.trim();
      if (dept && !activeDepts.has(dept)) {
        pendingDeptSet.add(dept);
      }
    }

    if (pendingDeptSet.size === 0) {
      continue;
    }

    const pendingDepts = Array.from(pendingDeptSet).sort((a, b) => a.localeCompare(b));
    for (const d of pendingDepts) {
      allPendingDepartments.add(d);
    }

    const previousCopies: PendingRecallCopySnapshot[] = prevCopies
      .filter((c) => pendingDeptSet.has(c.departmentOrLocation.trim()))
      .map((c) => ({
        id: c.id,
        copyNumber: c.copyNumber,
        copyCount: c.copyCount,
        departmentOrLocation: c.departmentOrLocation,
        recipientName: c.recipientName,
        copiedAt: c.copiedAt,
        copiedAtTh: formatBuddhistDate(c.copiedAt),
        notes: c.notes,
        isActive: c.isActive,
      }));

    pendingRecallReminders.push({
      revisionId: rev.id,
      docNumber: rev.docNumber,
      title: rev.title,
      revisionNo: rev.revisionNo,
      docType: rev.docType,
      category: rev.category,
      previousRevisionId: rev.previousRevisionId,
      previousRevisionNo: prevRevNoById.get(rev.previousRevisionId) ?? '',
      pendingRecallDepartments: pendingDepts,
      previousCopies,
    });
  }

  return {
    pendingRecallReminders,
    pendingRecallDepartments: Array.from(allPendingDepartments).sort((a, b) => a.localeCompare(b)),
  };
}

/**
 * Lists controlled copy records joined with document revision metadata alongside
 * `pendingRecallReminders` for `ACTIVE` revisions whose previous revision has unreplaced copy departments.
 */
export async function listCopiesWithPreviousRecall(
  query: ListCopiesQuery = {},
  dataDir?: string
): Promise<ListCopiesResult> {
  await ensureDatabaseReady(dataDir);
  const db = getDb(dataDir);

  const page = Math.max(1, Math.floor(Number(query.page) || 1));
  const pageSize = Math.min(100, Math.max(1, Math.floor(Number(query.pageSize) || 20)));
  const offset = (page - 1) * pageSize;

  const conditions: SQL[] = [];

  if (query.revisionId?.trim()) {
    conditions.push(eq(controlledCopies.revisionId, query.revisionId.trim()));
  }

  if (query.docNumber?.trim()) {
    conditions.push(eq(documentRevisions.docNumber, query.docNumber.trim()));
  }

  if (query.department?.trim()) {
    conditions.push(eq(controlledCopies.departmentOrLocation, query.department.trim()));
  }

  if (typeof query.isActive === 'boolean') {
    conditions.push(eq(controlledCopies.isActive, query.isActive));
  }

  if (query.fromDate?.trim()) {
    const fromIso = parseBuddhistDateToIso(query.fromDate);
    if (!fromIso) {
      throw new WorkflowError(400, 'รูปแบบวันที่เริ่มต้นไม่ถูกต้อง (ตัวอย่าง 09/12/2569)');
    }
    conditions.push(gte(controlledCopies.copiedAt, fromIso));
  }

  if (query.toDate?.trim()) {
    const toIso = parseBuddhistDateToIso(query.toDate);
    if (!toIso) {
      throw new WorkflowError(400, 'รูปแบบวันที่สิ้นสุดไม่ถูกต้อง (ตัวอย่าง 09/12/2569)');
    }
    conditions.push(lte(controlledCopies.copiedAt, toIso));
  }

  const search = query.q?.trim();
  if (search) {
    const searchClauses: SQL[] = [
      likeContains(controlledCopies.copyNumber, search),
      likeContains(controlledCopies.departmentOrLocation, search),
      likeContains(controlledCopies.recipientName, search),
      likeContains(controlledCopies.notes, search),
      likeContains(controlledCopies.copiedAt, search),
      likeContains(documentRevisions.docNumber, search),
      likeContains(documentRevisions.title, search),
    ];

    for (const frag of normalizeDateSearchQuery(search)) {
      searchClauses.push(likeContains(controlledCopies.copiedAt, frag));
    }

    conditions.push(or(...searchClauses)!);
  }

  const whereClause = conditions.length > 0 ? and(...conditions) : undefined;
  const sortCol =
    (query.sortBy && COPY_SORTABLE_COLUMNS[query.sortBy]) || controlledCopies.copiedAt;
  const sortOrder = query.sortDir === 'asc' ? asc(sortCol) : desc(sortCol);

  const [countRows, rows, recall] = await Promise.all([
    db
      .select({ total: sql<number>`COUNT(*)` })
      .from(controlledCopies)
      .innerJoin(documentRevisions, eq(controlledCopies.revisionId, documentRevisions.id))
      .where(whereClause),
    db
      .select({
        copy: controlledCopies,
        docNumber: documentRevisions.docNumber,
        docTitle: documentRevisions.title,
        revisionNo: documentRevisions.revisionNo,
        docType: documentRevisions.docType,
        category: documentRevisions.category,
        revisionStatus: documentRevisions.status,
        recordedByName: users.fullName,
      })
      .from(controlledCopies)
      .innerJoin(documentRevisions, eq(controlledCopies.revisionId, documentRevisions.id))
      .leftJoin(users, eq(controlledCopies.recordedById, users.id))
      .where(whereClause)
      .orderBy(sortOrder, desc(controlledCopies.createdAt))
      .limit(pageSize)
      .offset(offset),
    computePendingRecallReminders(db, {
      revisionId: query.revisionId,
      docNumber: query.docNumber,
    }),
  ]);

  const total = Number(countRows[0]?.total ?? 0);
  const totalPages = Math.max(1, Math.ceil(total / pageSize));

  return {
    items: rows.map(toControlledCopyEntry),
    total,
    page,
    pageSize,
    totalPages,
    pendingRecallReminders: recall.pendingRecallReminders,
    pendingRecallDepartments: recall.pendingRecallDepartments,
  };
}

/**
 * Records a `VIEW` or `ACKNOWLEDGE` event in `document_read_logs`, enforcing `VIEWER` active-only
 * isolation (`403`) and `DESTROYED` (`410`) guards, and writing `audit_logs` on `ACKNOWLEDGE`.
 */
export async function recordDocumentRead(
  revisionId: string,
  actor: AuthUser,
  actionType: ReadActionType,
  opts?: CopiesReadsOperationOptions
): Promise<ReadLogItem> {
  const normalizedId = revisionId?.trim();
  if (!normalizedId) {
    throw new WorkflowError(400, 'กรุณาระบุเอกสารที่ต้องการบันทึกการอ่าน');
  }

  if (actionType !== 'VIEW' && actionType !== 'ACKNOWLEDGE') {
    throw new WorkflowError(400, 'ประเภทการบันทึกการอ่านเอกสารไม่ถูกต้อง');
  }

  if (
    !hasPermission(actor, 'documents:view_active') &&
    !hasPermission(actor, 'documents:view_non_active')
  ) {
    throw new WorkflowError(403, 'คุณไม่มีสิทธิ์เข้าถึงเอกสารนี้');
  }

  await ensureDatabaseReady(opts?.dataDir);
  const db = getDb(opts?.dataDir);
  const nowIso = new Date().toISOString();
  const newId = randomUUID();

  return await db.transaction(async (tx) => {
    const [rev] = await tx
      .select()
      .from(documentRevisions)
      .where(eq(documentRevisions.id, normalizedId))
      .limit(1);

    if (!rev) {
      throw new WorkflowError(404, 'ไม่พบข้อมูลเอกสารที่ระบุ');
    }

    if (rev.status === 'DESTROYED') {
      throw new WorkflowError(410, DESTROYED_DOCUMENT_MESSAGE_TH);
    }

    if (!canPerformAction(actor, 'VIEW_DOCUMENT', { status: rev.status as WorkflowStatus })) {
      throw new WorkflowError(
        403,
        rev.status === 'ACTIVE'
          ? 'คุณไม่มีสิทธิ์เข้าถึงเอกสารที่กำลังใช้งาน'
          : 'คุณไม่มีสิทธิ์เข้าถึงเอกสารที่ไม่ได้อยู่ในสถานะใช้งาน'
      );
    }

    await tx.insert(documentReadLogs).values({
      id: newId,
      revisionId: rev.id,
      userId: actor.id,
      userName: actor.fullName,
      department: actor.department ?? null,
      actionType,
      readAt: nowIso,
    });

    if (actionType === 'ACKNOWLEDGE') {
      await writeAuditLogWithDb(tx, {
        actorId: actor.id,
        actorName: actor.fullName,
        actorRole: actor.role,
        action: 'DOCUMENT_ACKNOWLEDGE',
        entityType: 'DOCUMENT_REVISION',
        entityId: rev.id,
        summary: `รับทราบเอกสาร: ${rev.docNumber} Rev ${rev.revisionNo} (${rev.title})`,
        metadata: {
          docNumber: rev.docNumber,
          revisionNo: rev.revisionNo,
          department: actor.department ?? null,
          actionType,
        },
        ipAddress: opts?.ipAddress ?? null,
        createdAt: nowIso,
      });
    }

    const [created] = await tx
      .select()
      .from(documentReadLogs)
      .where(eq(documentReadLogs.id, newId))
      .limit(1);

    return toReadLogItem({
      log: created!,
      docNumber: rev.docNumber,
      docTitle: rev.title,
      revisionNo: rev.revisionNo,
      docType: rev.docType,
      category: rev.category,
      status: rev.status,
    });
  });
}

function isAuthUser(value: unknown): value is AuthUser {
  return (
    typeof value === 'object' &&
    value !== null &&
    'id' in value &&
    'permissions' in value &&
    Array.isArray((value as AuthUser).permissions)
  );
}

/**
 * Queries `document_read_logs` joined with `document_revisions`.
 * When an `actor` is provided without `reads:view_all`, results are strictly scoped to `actor.id`.
 */
export async function listReadLogs(
  query: ListReadLogsQuery = {},
  actorOrOpts?: AuthUser | { actor?: AuthUser; dataDir?: string },
  dataDirArg?: string
): Promise<PaginatedReadLogsResult> {
  const actor = isAuthUser(actorOrOpts) ? actorOrOpts : actorOrOpts?.actor;
  const dataDir = isAuthUser(actorOrOpts) ? dataDirArg : (actorOrOpts?.dataDir ?? dataDirArg);

  await ensureDatabaseReady(dataDir);
  const db = getDb(dataDir);

  const page = Math.max(1, Math.floor(Number(query.page) || 1));
  const pageSize = Math.min(100, Math.max(1, Math.floor(Number(query.pageSize) || 20)));
  const offset = (page - 1) * pageSize;

  const conditions: SQL[] = [];

  if (actor && !hasPermission(actor, 'reads:view_all')) {
    conditions.push(eq(documentReadLogs.userId, actor.id));
  } else if (query.userId?.trim()) {
    conditions.push(eq(documentReadLogs.userId, query.userId.trim()));
  }

  if (query.revisionId?.trim()) {
    conditions.push(eq(documentReadLogs.revisionId, query.revisionId.trim()));
  }

  if (query.docNumber?.trim()) {
    conditions.push(eq(documentRevisions.docNumber, query.docNumber.trim()));
  }

  if (query.actionType?.trim()) {
    const normalizedAction = query.actionType.trim().toUpperCase();
    if (normalizedAction !== 'VIEW' && normalizedAction !== 'ACKNOWLEDGE') {
      throw new WorkflowError(400, 'ประเภทการบันทึกการอ่านเอกสารไม่ถูกต้อง');
    }
    conditions.push(eq(documentReadLogs.actionType, normalizedAction));
  }

  if (query.department?.trim()) {
    conditions.push(eq(documentReadLogs.department, query.department.trim()));
  }

  if (query.date?.trim()) {
    const range = resolveBangkokDateRange(query.date);
    if (!range) {
      throw new WorkflowError(400, 'รูปแบบวันที่ไม่ถูกต้อง (ตัวอย่าง 09/12/2569)');
    }
    conditions.push(gte(documentReadLogs.readAt, range.startUtc));
    conditions.push(lte(documentReadLogs.readAt, range.endUtc));
  }

  if (query.fromDate?.trim()) {
    const fromIso = parseBuddhistDateToIso(query.fromDate);
    if (!fromIso) {
      throw new WorkflowError(400, 'รูปแบบวันที่เริ่มต้นไม่ถูกต้อง (ตัวอย่าง 09/12/2569)');
    }
    conditions.push(gte(documentReadLogs.readAt, bangkokDayRangeUtc(fromIso).startUtc));
  }

  if (query.toDate?.trim()) {
    const toIso = parseBuddhistDateToIso(query.toDate);
    if (!toIso) {
      throw new WorkflowError(400, 'รูปแบบวันที่สิ้นสุดไม่ถูกต้อง (ตัวอย่าง 09/12/2569)');
    }
    conditions.push(lte(documentReadLogs.readAt, bangkokDayRangeUtc(toIso).endUtc));
  }

  const search = query.q?.trim();
  if (search) {
    const bangkokDateRange = resolveBangkokDateRange(search);
    const searchClauses: SQL[] = [
      likeContains(documentRevisions.docNumber, search),
      likeContains(documentRevisions.title, search),
      likeContains(documentRevisions.revisionNo, search),
      likeContains(documentReadLogs.userName, search),
      likeContains(documentReadLogs.department, search),
      likeContains(documentReadLogs.actionType, search),
    ];

    if (!bangkokDateRange) {
      searchClauses.push(likeContains(documentReadLogs.readAt, search));
    }

    const matchingActions = READ_ACTION_TYPES.filter((code) =>
      READ_ACTION_LABELS_TH[code].includes(search)
    );
    if (matchingActions.length > 0) {
      searchClauses.push(inArray(documentReadLogs.actionType, matchingActions));
    }

    if (bangkokDateRange) {
      searchClauses.push(
        and(
          gte(documentReadLogs.readAt, bangkokDateRange.startUtc),
          lte(documentReadLogs.readAt, bangkokDateRange.endUtc)
        )!
      );
    }

    conditions.push(or(...searchClauses)!);
  }

  const whereClause = conditions.length > 0 ? and(...conditions) : undefined;
  const sortOrder =
    query.sortDir === 'asc' ? asc(documentReadLogs.readAt) : desc(documentReadLogs.readAt);

  const [countRows, rows] = await Promise.all([
    db
      .select({ total: sql<number>`COUNT(*)` })
      .from(documentReadLogs)
      .innerJoin(documentRevisions, eq(documentReadLogs.revisionId, documentRevisions.id))
      .where(whereClause),
    db
      .select({
        log: documentReadLogs,
        docNumber: documentRevisions.docNumber,
        docTitle: documentRevisions.title,
        revisionNo: documentRevisions.revisionNo,
        docType: documentRevisions.docType,
        category: documentRevisions.category,
        status: documentRevisions.status,
      })
      .from(documentReadLogs)
      .innerJoin(documentRevisions, eq(documentReadLogs.revisionId, documentRevisions.id))
      .where(whereClause)
      .orderBy(sortOrder, desc(documentReadLogs.id))
      .limit(pageSize)
      .offset(offset),
  ]);

  const total = Number(countRows[0]?.total ?? 0);
  const totalPages = Math.max(1, Math.ceil(total / pageSize));

  return {
    items: rows.map(toReadLogItem),
    total,
    page,
    pageSize,
    totalPages,
  };
}
