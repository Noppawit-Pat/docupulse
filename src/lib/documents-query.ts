import {
  and,
  asc,
  desc,
  eq,
  gte,
  inArray,
  lte,
  or,
  sql,
  type AnyColumn,
  type SQL,
} from 'drizzle-orm';
import { ensureDatabaseReady, getDb } from '@/db';
import {
  appSettings,
  controlledCopies,
  documentReadLogs,
  documentRevisions,
  documentWorkflowLogs,
  type ControlledCopyRow,
  type DocumentWorkflowLogRow,
} from '@/db/schema';
import type { AuthUser } from '@/lib/auth';
import {
  formatBuddhistDate,
  formatBuddhistDateTime,
  normalizeDateSearchQuery,
  parseBuddhistDateToIso,
  todayBangkokIso,
} from '@/lib/dates';
import {
  DOC_TYPES,
  DOC_TYPE_LABELS,
  STATUS_LABELS_TH,
  WORKFLOW_STATUSES,
  type DocType,
  type UserRole,
  type WorkflowStatus,
} from '@/lib/domain';
import { hasPermission } from '@/lib/rbac';
import {
  toPublicDocumentRevision,
  WorkflowError,
  type PublicDocumentRevision,
} from '@/lib/workflow';

export interface DocumentQueryParams {
  mode?: 'master-list' | 'all';
  q?: string;
  docType?: string;
  docSubtype?: string;
  category?: string;
  status?: string | string[];
  fromDate?: string;
  toDate?: string;
  sortBy?: string;
  sortDir?: 'asc' | 'desc';
  page?: number;
  pageSize?: number;
  includeStatusCounts?: boolean;
}

export interface DocumentListItem extends PublicDocumentRevision {
  copyDepartments: string[];
}

export interface PaginatedDocumentsResult {
  items: DocumentListItem[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
  statusCounts?: Record<string, number>;
}

export type DocumentQueryViewer =
  | UserRole
  | string
  | Pick<AuthUser, 'role' | 'permissions'>;

export interface DocumentQueryOptions {
  dataDir?: string;
  canViewNonActive?: boolean;
  knownTotal?: number;
}

const SORTABLE_COLUMNS: Record<string, AnyColumn> = {
  docNumber: documentRevisions.docNumber,
  title: documentRevisions.title,
  revisionNo: documentRevisions.revisionNo,
  docType: documentRevisions.docType,
  docSubtype: documentRevisions.docSubtype,
  category: documentRevisions.category,
  status: documentRevisions.status,
  effectiveDate: documentRevisions.effectiveDate,
  nextReviewDate: documentRevisions.nextReviewDate,
  recordedAt: documentRevisions.recordedAt,
  lastEditedAt: documentRevisions.lastEditedAt,
};

const WORKFLOW_LOG_ACTION_LABELS_TH: Record<string, string> = {
  CREATE_DRAFT: 'สร้างฉบับร่าง',
  CREATE_REVISION: 'สร้าง Revision ใหม่',
  SUBMIT_REVIEW: 'ส่งทบทวน',
  REVIEW_PASS: 'ทบทวนผ่าน',
  SUBMIT_APPROVE: 'ส่งอนุมัติ',
  APPROVE: 'อนุมัติ',
  REJECT: 'ตีกลับ / ไม่อนุมัติ',
  REOPEN_DRAFT: 'นำกลับแก้ไขเป็นร่าง',
  PUBLISH_ACTIVE: 'ประกาศใช้ (ACTIVE)',
  AUTO_CANCEL_PREVIOUS: 'ยกเลิกฉบับก่อนหน้าอัตโนมัติ',
  CONFIRM_NO_CHANGE: 'ยืนยันคงใช้ต่อ',
  MANUAL_CANCEL: 'ยกเลิกด้วยตนเอง',
  DESTROY: 'ทำลายเอกสาร',
};

function resolveCanViewNonActive(
  viewer: DocumentQueryViewer,
  explicitFlag?: boolean
): boolean {
  if (explicitFlag !== undefined) {
    return explicitFlag;
  }
  if (typeof viewer === 'string') {
    return viewer === 'ADMIN' || viewer === 'APPROVER' || viewer === 'EDITOR_REVIEWER';
  }
  return viewer.permissions.includes('documents:view_non_active');
}

function escapeLikePattern(term: string): string {
  return term.replace(/[\\%_]/g, (ch) => `\\${ch}`);
}

function likeContains(column: AnyColumn, term: string): SQL {
  const escaped = `%${escapeLikePattern(term)}%`;
  return sql`${column} LIKE ${escaped} ESCAPE '\\'`;
}

function parseStatusList(input: string | string[] | undefined): string[] {
  if (!input) {
    return [];
  }
  const rawList = Array.isArray(input) ? input : input.split(',');
  return rawList.map((s) => s.trim()).filter(Boolean);
}

function addDaysIso(isoDate: string, days: number): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(Date.UTC(y!, m! - 1, d! + days));
  return dt.toISOString().slice(0, 10);
}

function diffDaysIso(fromIso: string, toIso: string): number {
  const [fy, fm, fd] = fromIso.split('-').map(Number);
  const [ty, tm, td] = toIso.split('-').map(Number);
  const fromMs = Date.UTC(fy!, fm! - 1, fd!);
  const toMs = Date.UTC(ty!, tm! - 1, td!);
  return Math.round((toMs - fromMs) / (24 * 60 * 60 * 1000));
}

function parseReminderDays(raw: string | undefined): number[] {
  if (!raw) return [30, 7, 1];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [30, 7, 1];
    const nums = parsed.filter((n): n is number => typeof n === 'number' && Number.isFinite(n));
    return nums.length > 0 ? nums : [30, 7, 1];
  } catch {
    return [30, 7, 1];
  }
}

/**
 * Builds the Drizzle SQL `WHERE` clause for `document_revisions` queries, enforcing active-only
 * isolation when `canViewNonActive` is `false` and validating Buddhist Era `fromDate`/`toDate` ranges.
 */
export function buildDocumentWhereClause(
  params: DocumentQueryParams,
  canViewNonActive: boolean
): SQL | undefined {
  const mode = params.mode ?? 'all';
  const conditions: SQL[] = [];

  if (mode === 'master-list' || !canViewNonActive) {
    conditions.push(eq(documentRevisions.status, 'ACTIVE'));
  }

  const requestedStatuses = parseStatusList(params.status);
  if (requestedStatuses.length === 1) {
    conditions.push(eq(documentRevisions.status, requestedStatuses[0]!));
  } else if (requestedStatuses.length > 1) {
    conditions.push(inArray(documentRevisions.status, requestedStatuses));
  }

  const docType = params.docType?.trim();
  if (docType) {
    conditions.push(eq(documentRevisions.docType, docType));
  }

  const docSubtype = params.docSubtype?.trim();
  if (docSubtype) {
    conditions.push(eq(documentRevisions.docSubtype, docSubtype));
  }

  const category = params.category?.trim();
  if (category) {
    conditions.push(eq(documentRevisions.category, category));
  }

  if (params.fromDate?.trim()) {
    const fromIso = parseBuddhistDateToIso(params.fromDate);
    if (!fromIso) {
      throw new WorkflowError(400, 'รูปแบบวันที่เริ่มต้นไม่ถูกต้อง (ตัวอย่าง 09/12/2569)');
    }
    conditions.push(gte(documentRevisions.effectiveDate, fromIso));
  }

  if (params.toDate?.trim()) {
    const toIso = parseBuddhistDateToIso(params.toDate);
    if (!toIso) {
      throw new WorkflowError(400, 'รูปแบบวันที่สิ้นสุดไม่ถูกต้อง (ตัวอย่าง 09/12/2569)');
    }
    conditions.push(lte(documentRevisions.effectiveDate, toIso));
  }

  const search = params.q?.trim();
  if (search) {
    const searchClauses: SQL[] = [
      likeContains(documentRevisions.docNumber, search),
      likeContains(documentRevisions.title, search),
      likeContains(documentRevisions.docType, search),
      likeContains(documentRevisions.docSubtype, search),
      likeContains(documentRevisions.category, search),
      likeContains(documentRevisions.recordedByName, search),
      likeContains(documentRevisions.reviewedByName, search),
      likeContains(documentRevisions.approvedByName, search),
      likeContains(documentRevisions.status, search),
      likeContains(documentRevisions.effectiveDate, search),
    ];

    const lowerSearch = search.toLowerCase();
    const matchingStatusCodes = WORKFLOW_STATUSES.filter((code) =>
      STATUS_LABELS_TH[code].toLowerCase().includes(lowerSearch)
    );
    if (matchingStatusCodes.length > 0) {
      searchClauses.push(inArray(documentRevisions.status, matchingStatusCodes));
    }

    const matchingDocTypes = DOC_TYPES.filter(
      (code) =>
        DOC_TYPE_LABELS[code].th.toLowerCase().includes(lowerSearch) ||
        DOC_TYPE_LABELS[code].en.toLowerCase().includes(lowerSearch)
    );
    if (matchingDocTypes.length > 0) {
      searchClauses.push(inArray(documentRevisions.docType, matchingDocTypes));
    }

    const dateFragments = normalizeDateSearchQuery(search);
    for (const frag of dateFragments) {
      searchClauses.push(likeContains(documentRevisions.effectiveDate, frag));
    }

    conditions.push(or(...searchClauses)!);
  }

  return conditions.length > 0 ? and(...conditions) : undefined;
}

/**
 * Queries `document_revisions` with Master List filtering, role isolation, Buddhist Era partial search,
 * sorting, pagination, and live `DISTINCT departmentOrLocation` aggregation from active `controlled_copies`.
 */
export async function queryDocuments(
  params: DocumentQueryParams,
  viewer: DocumentQueryViewer,
  options?: DocumentQueryOptions
): Promise<PaginatedDocumentsResult> {
  await ensureDatabaseReady(options?.dataDir);
  const db = getDb(options?.dataDir);

  const canViewNonActive = resolveCanViewNonActive(viewer, options?.canViewNonActive);
  const page = Math.max(1, Math.floor(Number(params.page) || 1));
  const pageSize = Math.min(100, Math.max(1, Math.floor(Number(params.pageSize) || 20)));
  const offset = (page - 1) * pageSize;

  const whereClause = buildDocumentWhereClause(params, canViewNonActive);
  const whereWithoutStatus = params.includeStatusCounts
    ? buildDocumentWhereClause({ ...params, status: undefined }, canViewNonActive)
    : undefined;

  const sortCol = (params.sortBy && SORTABLE_COLUMNS[params.sortBy]) || documentRevisions.effectiveDate;
  const sortOrder = params.sortDir === 'asc' ? asc(sortCol) : desc(sortCol);

  const [countResult, rows, groupedCounts] = await Promise.all([
    options?.knownTotal !== undefined
      ? Promise.resolve([{ total: options.knownTotal }])
      : db
          .select({ total: sql<number>`COUNT(*)` })
          .from(documentRevisions)
          .where(whereClause),
    db
      .select()
      .from(documentRevisions)
      .where(whereClause)
      .orderBy(sortOrder, asc(documentRevisions.docNumber), desc(documentRevisions.revisionNo))
      .limit(pageSize)
      .offset(offset),
    params.includeStatusCounts
      ? db
          .select({
            status: documentRevisions.status,
            count: sql<number>`COUNT(*)`,
          })
          .from(documentRevisions)
          .where(whereWithoutStatus)
          .groupBy(documentRevisions.status)
      : Promise.resolve(null),
  ]);

  let statusCounts: Record<string, number> | undefined;
  if (groupedCounts) {
    statusCounts = {};
    for (const entry of groupedCounts) {
      statusCounts[entry.status] = Number(entry.count ?? 0);
    }
  }

  const total = Number(countResult[0]?.total ?? 0);
  const totalPages = Math.max(1, Math.ceil(total / pageSize));

  const revisionIds = rows.map((r) => r.id);
  const deptMap = new Map<string, string[]>();

  if (revisionIds.length > 0) {
    const copyRows = await db
      .selectDistinct({
        revisionId: controlledCopies.revisionId,
        departmentOrLocation: controlledCopies.departmentOrLocation,
      })
      .from(controlledCopies)
      .where(
        and(
          inArray(controlledCopies.revisionId, revisionIds),
          eq(controlledCopies.isActive, true)
        )
      )
      .orderBy(asc(controlledCopies.departmentOrLocation));

    for (const copyRow of copyRows) {
      const existing = deptMap.get(copyRow.revisionId);
      if (existing) {
        existing.push(copyRow.departmentOrLocation);
      } else {
        deptMap.set(copyRow.revisionId, [copyRow.departmentOrLocation]);
      }
    }
  }

  const items: DocumentListItem[] = rows.map((row) => ({
    ...toPublicDocumentRevision(row),
    copyDepartments: deptMap.get(row.id) ?? [],
  }));

  return {
    items,
    total,
    page,
    pageSize,
    totalPages,
    ...(statusCounts ? { statusCounts } : {}),
  };
}

export interface DocumentWorkflowLogEntry extends DocumentWorkflowLogRow {
  actionLabelTh: string;
  fromStatusLabelTh: string | null;
  toStatusLabelTh: string;
  createdAtTh: string;
}

export interface DocumentDetailResult {
  document: PublicDocumentRevision;
  copyDepartments: string[];
  copies: Array<ControlledCopyRow & { copiedAtTh: string }>;
  revisionHistory: PublicDocumentRevision[];
  workflowLogs: DocumentWorkflowLogEntry[];
}

function toWorkflowLogEntry(row: DocumentWorkflowLogRow): DocumentWorkflowLogEntry {
  const fromKey = row.fromStatus as WorkflowStatus | null;
  const toKey = row.toStatus as WorkflowStatus;
  return {
    ...row,
    actionLabelTh: WORKFLOW_LOG_ACTION_LABELS_TH[row.action] ?? row.action,
    fromStatusLabelTh: fromKey ? (STATUS_LABELS_TH[fromKey] ?? row.fromStatus) : null,
    toStatusLabelTh: STATUS_LABELS_TH[toKey] ?? row.toStatus,
    createdAtTh: formatBuddhistDateTime(row.createdAt),
  };
}

/**
 * Fetches full document revision detail, active controlled copy departments, revision history,
 * and workflow timeline, enforcing `VIEWER` active-only isolation.
 */
export async function getDocumentDetailForUser(
  revisionId: string,
  actor: AuthUser,
  dataDir?: string
): Promise<DocumentDetailResult | null> {
  await ensureDatabaseReady(dataDir);
  const db = getDb(dataDir);

  const [rev] = await db
    .select()
    .from(documentRevisions)
    .where(eq(documentRevisions.id, revisionId))
    .limit(1);

  if (!rev) {
    return null;
  }

  const canViewNonActive = hasPermission(actor, 'documents:view_non_active');
  if (rev.status !== 'ACTIVE' && !canViewNonActive) {
    throw new WorkflowError(403, 'คุณไม่มีสิทธิ์เข้าถึงเอกสารที่ไม่ได้อยู่ในสถานะใช้งาน');
  }

  const historyWhere = canViewNonActive
    ? eq(documentRevisions.docNumber, rev.docNumber)
    : and(
        eq(documentRevisions.docNumber, rev.docNumber),
        eq(documentRevisions.status, 'ACTIVE')
      );

  const copiesWhere = canViewNonActive
    ? eq(controlledCopies.revisionId, rev.id)
    : and(eq(controlledCopies.revisionId, rev.id), eq(controlledCopies.isActive, true));

  const logsWhere = canViewNonActive
    ? eq(documentWorkflowLogs.docNumber, rev.docNumber)
    : and(
        eq(documentWorkflowLogs.revisionId, rev.id),
        inArray(documentWorkflowLogs.action, ['PUBLISH_ACTIVE', 'CONFIRM_NO_CHANGE'])
      );

  const [historyRows, copyRows, logRows] = await Promise.all([
    db
      .select()
      .from(documentRevisions)
      .where(historyWhere)
      .orderBy(desc(documentRevisions.revisionNo)),
    db
      .select()
      .from(controlledCopies)
      .where(copiesWhere)
      .orderBy(asc(controlledCopies.copyNumber), desc(controlledCopies.createdAt)),
    db
      .select()
      .from(documentWorkflowLogs)
      .where(logsWhere)
      .orderBy(desc(documentWorkflowLogs.createdAt)),
  ]);

  const copyDepartments = Array.from(
    new Set(
      copyRows.filter((c) => c.isActive).map((c) => c.departmentOrLocation)
    )
  ).sort((a, b) => a.localeCompare(b));

  return {
    document: toPublicDocumentRevision(rev),
    copyDepartments,
    copies: copyRows.map((c) => ({
      ...c,
      copiedAtTh: formatBuddhistDate(c.copiedAt),
    })),
    revisionHistory: historyRows.map(toPublicDocumentRevision),
    workflowLogs: logRows.map(toWorkflowLogEntry),
  };
}

export interface RevisionLedgerQueryParams {
  q?: string;
  action?: string;
  docNumber?: string;
  docType?: string;
  fromDate?: string;
  toDate?: string;
  sortDir?: 'asc' | 'desc';
  page?: number;
  pageSize?: number;
}

export interface RevisionLedgerItem extends DocumentWorkflowLogEntry {
  docTitle: string;
  docType: string;
  category: string;
  currentStatus: string;
  currentStatusLabelTh: string;
}

export interface PaginatedRevisionLedgerResult {
  items: RevisionLedgerItem[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
}

/**
 * Queries the chronological `document_workflow_logs` ledger joined with `document_revisions`.
 */
export async function queryWorkflowLogs(
  params: RevisionLedgerQueryParams,
  dataDir?: string
): Promise<PaginatedRevisionLedgerResult> {
  await ensureDatabaseReady(dataDir);
  const db = getDb(dataDir);

  const page = Math.max(1, Math.floor(Number(params.page) || 1));
  const pageSize = Math.min(100, Math.max(1, Math.floor(Number(params.pageSize) || 20)));
  const offset = (page - 1) * pageSize;

  const conditions: SQL[] = [];

  const action = params.action?.trim();
  if (action) {
    conditions.push(eq(documentWorkflowLogs.action, action));
  }

  const docNumber = params.docNumber?.trim();
  if (docNumber) {
    conditions.push(eq(documentWorkflowLogs.docNumber, docNumber));
  }

  const docType = params.docType?.trim();
  if (docType) {
    conditions.push(eq(documentRevisions.docType, docType));
  }

  if (params.fromDate?.trim()) {
    const fromIso = parseBuddhistDateToIso(params.fromDate);
    if (!fromIso) {
      throw new WorkflowError(400, 'รูปแบบวันที่เริ่มต้นไม่ถูกต้อง (ตัวอย่าง 09/12/2569)');
    }
    const startUtc = new Date(`${fromIso}T00:00:00.000+07:00`).toISOString();
    conditions.push(gte(documentWorkflowLogs.createdAt, startUtc));
  }

  if (params.toDate?.trim()) {
    const toIso = parseBuddhistDateToIso(params.toDate);
    if (!toIso) {
      throw new WorkflowError(400, 'รูปแบบวันที่สิ้นสุดไม่ถูกต้อง (ตัวอย่าง 09/12/2569)');
    }
    const endUtc = new Date(`${toIso}T23:59:59.999+07:00`).toISOString();
    conditions.push(lte(documentWorkflowLogs.createdAt, endUtc));
  }

  const search = params.q?.trim();
  if (search) {
    conditions.push(
      or(
        likeContains(documentWorkflowLogs.docNumber, search),
        likeContains(documentWorkflowLogs.revisionNo, search),
        likeContains(documentWorkflowLogs.actorName, search),
        likeContains(documentWorkflowLogs.comment, search),
        likeContains(documentWorkflowLogs.action, search),
        likeContains(documentRevisions.title, search)
      )!
    );
  }

  const whereClause = conditions.length > 0 ? and(...conditions) : undefined;
  const createdOrder =
    params.sortDir === 'asc'
      ? asc(documentWorkflowLogs.createdAt)
      : desc(documentWorkflowLogs.createdAt);

  const [countRows, rows] = await Promise.all([
    db
      .select({ total: sql<number>`COUNT(*)` })
      .from(documentWorkflowLogs)
      .innerJoin(documentRevisions, eq(documentWorkflowLogs.revisionId, documentRevisions.id))
      .where(whereClause),
    db
      .select({
        log: documentWorkflowLogs,
        docTitle: documentRevisions.title,
        docType: documentRevisions.docType,
        category: documentRevisions.category,
        currentStatus: documentRevisions.status,
      })
      .from(documentWorkflowLogs)
      .innerJoin(documentRevisions, eq(documentWorkflowLogs.revisionId, documentRevisions.id))
      .where(whereClause)
      .orderBy(createdOrder, desc(documentWorkflowLogs.id))
      .limit(pageSize)
      .offset(offset),
  ]);

  const total = Number(countRows[0]?.total ?? 0);
  const totalPages = Math.max(1, Math.ceil(total / pageSize));

  const items: RevisionLedgerItem[] = rows.map((r) => ({
    ...toWorkflowLogEntry(r.log),
    docTitle: r.docTitle,
    docType: r.docType,
    category: r.category,
    currentStatus: r.currentStatus,
    currentStatusLabelTh:
      STATUS_LABELS_TH[r.currentStatus as WorkflowStatus] ?? r.currentStatus,
  }));

  return {
    items,
    total,
    page,
    pageSize,
    totalPages,
  };
}

export interface DashboardReviewDueItem extends PublicDocumentRevision {
  daysRemaining: number;
  isOverdue: boolean;
}

export interface DashboardSummary {
  kpis: {
    totalDocuments: number;
    activeDocuments: number;
    pendingApproval: number;
    reviewDue: number;
    cancelledDocuments: number;
  };
  statusCounts: Record<WorkflowStatus, number>;
  docTypeCounts: Record<DocType, number>;
  typeBreakdown: Array<{
    docType: DocType;
    labelEn: string;
    labelTh: string;
    activeCount: number;
    totalCount: number;
  }>;
  queues: {
    pendingApprovals: PublicDocumentRevision[];
    pendingReviews: PublicDocumentRevision[];
    readyToPublish: PublicDocumentRevision[];
    reviewDue: DashboardReviewDueItem[];
  };
}

/**
 * Computes Dashboard KPI totals, 6 Quality Doc Type breakdowns, and role-scoped action queues.
 */
export async function getDashboardSummary(
  actor: AuthUser,
  dataDir?: string
): Promise<DashboardSummary> {
  await ensureDatabaseReady(dataDir);
  const db = getDb(dataDir);

  const canViewNonActive = hasPermission(actor, 'documents:view_non_active');
  const todayIso = todayBangkokIso();

  const [settingsRow] = await db
    .select()
    .from(appSettings)
    .where(eq(appSettings.id, 1))
    .limit(1);

  const reminderDays = parseReminderDays(settingsRow?.reviewReminderDaysJson);
  const maxReminderDays = Math.max(...reminderDays);
  const reviewCutoffIso = addDaysIso(todayIso, maxReminderDays);

  const [statusRows, typeStatusRows, reviewDueCountRows, reviewDueRows] = await Promise.all([
    db
      .select({
        status: documentRevisions.status,
        cnt: sql<number>`COUNT(*)`,
      })
      .from(documentRevisions)
      .groupBy(documentRevisions.status),
    db
      .select({
        docType: documentRevisions.docType,
        status: documentRevisions.status,
        cnt: sql<number>`COUNT(*)`,
      })
      .from(documentRevisions)
      .groupBy(documentRevisions.docType, documentRevisions.status),
    db
      .select({ cnt: sql<number>`COUNT(*)` })
      .from(documentRevisions)
      .where(
        and(
          eq(documentRevisions.status, 'ACTIVE'),
          lte(documentRevisions.nextReviewDate, reviewCutoffIso)
        )
      ),
    db
      .select()
      .from(documentRevisions)
      .where(
        and(
          eq(documentRevisions.status, 'ACTIVE'),
          lte(documentRevisions.nextReviewDate, reviewCutoffIso)
        )
      )
      .orderBy(asc(documentRevisions.nextReviewDate), asc(documentRevisions.docNumber))
      .limit(10),
  ]);

  const statusCounts = Object.fromEntries(
    WORKFLOW_STATUSES.map((s) => [s, 0])
  ) as Record<WorkflowStatus, number>;

  let allTotal = 0;
  for (const row of statusRows) {
    const cnt = Number(row.cnt ?? 0);
    allTotal += cnt;
    if (row.status in statusCounts) {
      if (canViewNonActive || row.status === 'ACTIVE') {
        statusCounts[row.status as WorkflowStatus] = cnt;
      }
    }
  }

  const activeTypeMap = Object.fromEntries(DOC_TYPES.map((t) => [t, 0])) as Record<DocType, number>;
  const totalTypeMap = Object.fromEntries(DOC_TYPES.map((t) => [t, 0])) as Record<DocType, number>;

  for (const row of typeStatusRows) {
    const docType = row.docType as DocType;
    if (!(docType in activeTypeMap)) {
      continue;
    }
    const cnt = Number(row.cnt ?? 0);
    if (row.status === 'ACTIVE') {
      activeTypeMap[docType] += cnt;
    }
    if (canViewNonActive || row.status === 'ACTIVE') {
      totalTypeMap[docType] += cnt;
    }
  }

  const typeBreakdown = DOC_TYPES.map((docType) => ({
    docType,
    labelEn: DOC_TYPE_LABELS[docType].en,
    labelTh: DOC_TYPE_LABELS[docType].th,
    activeCount: activeTypeMap[docType],
    totalCount: totalTypeMap[docType],
  }));

  const [pendingApprovalsRows, pendingReviewsRows, readyToPublishRows] = canViewNonActive
    ? await Promise.all([
        db
          .select()
          .from(documentRevisions)
          .where(eq(documentRevisions.status, 'PENDING_APPROVED'))
          .orderBy(asc(documentRevisions.lastEditedAt))
          .limit(10),
        db
          .select()
          .from(documentRevisions)
          .where(eq(documentRevisions.status, 'PENDING_REVIEW'))
          .orderBy(asc(documentRevisions.lastEditedAt))
          .limit(10),
        db
          .select()
          .from(documentRevisions)
          .where(eq(documentRevisions.status, 'APPROVED'))
          .orderBy(asc(documentRevisions.approvedAt))
          .limit(10),
      ])
    : [[], [], []];

  const reviewDueCount = Number(reviewDueCountRows[0]?.cnt ?? 0);

  return {
    kpis: {
      totalDocuments: canViewNonActive ? allTotal : statusCounts.ACTIVE,
      activeDocuments: statusCounts.ACTIVE,
      pendingApproval: canViewNonActive ? statusCounts.PENDING_APPROVED : 0,
      reviewDue: reviewDueCount,
      cancelledDocuments: canViewNonActive ? statusCounts.CANCELLED : 0,
    },
    statusCounts,
    docTypeCounts: activeTypeMap,
    typeBreakdown,
    queues: {
      pendingApprovals: pendingApprovalsRows.map(toPublicDocumentRevision),
      pendingReviews: pendingReviewsRows.map(toPublicDocumentRevision),
      readyToPublish: readyToPublishRows.map(toPublicDocumentRevision),
      reviewDue: reviewDueRows.map((row) => {
        const daysRemaining = diffDaysIso(todayIso, row.nextReviewDate);
        return {
          ...toPublicDocumentRevision(row),
          daysRemaining,
          isOverdue: daysRemaining < 0,
        };
      }),
    },
  };
}

export interface SidebarNavCounts {
  masterList?: number;
  inProgress?: number;
  reviewDue?: number;
  reviewDueOverdue?: number;
  publications?: number;
  revisions?: number;
  copies?: number;
  reads?: number;
  cancellations?: number;
}

const PRE_ACTIVE_STATUS_SET = new Set<string>([
  'DRAFT',
  'PENDING_REVIEW',
  'REVIEWED',
  'PENDING_APPROVED',
  'APPROVED',
  'REJECTED',
]);

/**
 * Computes RBAC-scoped navigation badge counts for the sidebar and mobile drawer.
 */
export async function getSidebarNavCounts(
  actor: AuthUser,
  dataDir?: string
): Promise<SidebarNavCounts> {
  await ensureDatabaseReady(dataDir);
  const db = getDb(dataDir);

  const canViewActive = hasPermission(actor, 'documents:view_active');
  const canViewNonActive = hasPermission(actor, 'documents:view_non_active');
  const canPublish = hasPermission(actor, 'documents:publish');
  const canManageCopies = hasPermission(actor, 'copies:manage');
  const canViewAllReads = hasPermission(actor, 'reads:view_all');
  const todayIso = todayBangkokIso();

  let reviewCutoffIso = todayIso;
  if (canViewActive) {
    const [settingsRow] = await db
      .select()
      .from(appSettings)
      .where(eq(appSettings.id, 1))
      .limit(1);
    const reminderDays = parseReminderDays(settingsRow?.reviewReminderDaysJson);
    reviewCutoffIso = addDaysIso(todayIso, Math.max(...reminderDays));
  }

  const [statusRows, reviewDueStats, revisionLogRows, copyRows, readRows] = await Promise.all([
    canViewActive || canViewNonActive || canPublish
      ? db
          .select({
            status: documentRevisions.status,
            cnt: sql<number>`COUNT(*)`,
          })
          .from(documentRevisions)
          .groupBy(documentRevisions.status)
      : Promise.resolve(null),
    canViewActive
      ? db
          .select({
            total: sql<number>`COUNT(*)`,
            overdue: sql<number>`COALESCE(SUM(CASE WHEN ${documentRevisions.nextReviewDate} < ${todayIso} THEN 1 ELSE 0 END), 0)`,
          })
          .from(documentRevisions)
          .where(
            and(
              eq(documentRevisions.status, 'ACTIVE'),
              lte(documentRevisions.nextReviewDate, reviewCutoffIso)
            )
          )
      : Promise.resolve(null),
    canViewNonActive
      ? db.select({ cnt: sql<number>`COUNT(*)` }).from(documentWorkflowLogs)
      : Promise.resolve(null),
    canManageCopies
      ? db.select({ cnt: sql<number>`COUNT(*)` }).from(controlledCopies)
      : Promise.resolve(null),
    db
      .select({ cnt: sql<number>`COUNT(*)` })
      .from(documentReadLogs)
      .where(canViewAllReads ? undefined : eq(documentReadLogs.userId, actor.id)),
  ]);

  const counts: SidebarNavCounts = {};

  if (statusRows) {
    let activeTotal = 0;
    let inProgressTotal = 0;
    let approvedTotal = 0;
    let cancelledOrDestroyedTotal = 0;

    for (const row of statusRows) {
      const cnt = Number(row.cnt ?? 0);
      if (row.status === 'ACTIVE') {
        activeTotal += cnt;
      }
      if (PRE_ACTIVE_STATUS_SET.has(row.status)) {
        inProgressTotal += cnt;
      }
      if (row.status === 'APPROVED') {
        approvedTotal += cnt;
      }
      if (row.status === 'CANCELLED' || row.status === 'DESTROYED') {
        cancelledOrDestroyedTotal += cnt;
      }
    }

    if (canViewActive) {
      counts.masterList = activeTotal;
    }
    if (canViewNonActive) {
      counts.inProgress = inProgressTotal;
      counts.cancellations = cancelledOrDestroyedTotal;
    }
    if (canViewNonActive || canPublish) {
      counts.publications = approvedTotal;
    }
  }

  if (reviewDueStats) {
    counts.reviewDue = Number(reviewDueStats[0]?.total ?? 0);
    counts.reviewDueOverdue = Number(reviewDueStats[0]?.overdue ?? 0);
  }

  if (revisionLogRows) {
    counts.revisions = Number(revisionLogRows[0]?.cnt ?? 0);
  }

  if (copyRows) {
    counts.copies = Number(copyRows[0]?.cnt ?? 0);
  }

  counts.reads = Number(readRows[0]?.cnt ?? 0);

  return counts;
}
