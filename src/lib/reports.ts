import {
  and,
  asc,
  desc,
  eq,
  gte,
  lte,
  or,
  sql,
  type AnyColumn,
  type SQL,
} from 'drizzle-orm';
import { ensureDatabaseReady, getDb } from '@/db';
import { auditLogs, documentRevisions, type AuditLogRow } from '@/db/schema';
import type { AuthUser } from '@/lib/auth';
import {
  bangkokDayRangeUtc,
  formatBuddhistDateTime,
  parseBuddhistDateToIso,
  resolveBangkokDateRange,
} from '@/lib/dates';
import {
  buildDocumentWhereClause,
  queryDocuments,
  type DocumentListItem,
} from '@/lib/documents-query';
import {
  DOC_CATEGORIES,
  DOC_TYPES,
  DOC_TYPE_LABELS,
  STATUS_LABELS_TH,
  WORKFLOW_STATUSES,
  type DocType,
  type WorkflowStatus,
} from '@/lib/domain';
import { hasPermission } from '@/lib/rbac';
import { WorkflowError } from '@/lib/workflow';

export const REPORT_KINDS = [
  'master-list',
  'status-summary',
  'type-summary',
  'filtered-list',
  'audit-log',
] as const;

export type ReportKind = (typeof REPORT_KINDS)[number];

export interface ReportFilters {
  q?: string;
  docType?: string;
  docSubtype?: string;
  category?: string;
  status?: string | string[];
  fromDate?: string;
  toDate?: string;
  action?: string;
  entityType?: string;
  actorId?: string;
  sortBy?: string;
  sortDir?: 'asc' | 'desc';
  page?: number;
  pageSize?: number;
}

export interface GetReportOptions {
  dataDir?: string;
  exportAll?: boolean;
  maxExportRows?: number;
}

export interface StatusSummaryRow {
  status: WorkflowStatus;
  statusLabelTh: string;
  count: number;
  percentage: number;
}

export interface DocTypeSummaryRow {
  docType: DocType;
  docTypeLabelTh: string;
  activeCount: number;
  totalCount: number;
}

export interface CategorySummaryRow {
  category: string;
  activeCount: number;
  totalCount: number;
}

export interface TypeCategorySummaryRow {
  docType: string;
  docTypeLabelTh: string;
  category: string;
  activeCount: number;
  totalCount: number;
}

export interface AuditLogReportItem extends AuditLogRow {
  createdAtTh: string;
}

export interface BaseReportPayload {
  kind: ReportKind;
  title: string;
  subtitle: string;
  generatedAt: string;
  generatedAtTh: string;
  generatedBy: string;
  headers: string[];
  rows: string[][];
  truncated?: boolean;
  totalRows?: number;
  exportedRows?: number;
}

export interface MasterListReportResult extends BaseReportPayload {
  kind: 'master-list';
  items: DocumentListItem[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
}

export interface FilteredListReportResult extends BaseReportPayload {
  kind: 'filtered-list';
  items: DocumentListItem[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
}

export interface StatusSummaryReportResult extends BaseReportPayload {
  kind: 'status-summary';
  items: StatusSummaryRow[];
  summary: {
    totalDocuments: number;
  };
}

export interface TypeSummaryReportResult extends BaseReportPayload {
  kind: 'type-summary';
  items: TypeCategorySummaryRow[];
  byDocType: DocTypeSummaryRow[];
  byCategory: CategorySummaryRow[];
  summary: {
    activeDocuments: number;
    totalDocuments: number;
  };
}

export interface AuditLogReportResult extends BaseReportPayload {
  kind: 'audit-log';
  items: AuditLogReportItem[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
}

export type ReportDataResult =
  | MasterListReportResult
  | StatusSummaryReportResult
  | TypeSummaryReportResult
  | FilteredListReportResult
  | AuditLogReportResult;

const MAX_PDF_DOCUMENT_ROWS = 5000;
const MAX_PDF_AUDIT_ROWS = 2000;

function escapeLikePattern(term: string): string {
  return term.replace(/[\\%_]/g, (ch) => `\\${ch}`);
}

function likeContains(column: AnyColumn, term: string): SQL {
  const escaped = `%${escapeLikePattern(term)}%`;
  return sql`${column} LIKE ${escaped} ESCAPE '\\'`;
}

export function isValidReportKind(value: string): value is ReportKind {
  return (REPORT_KINDS as readonly string[]).includes(value);
}

/**
 * Extracts normalized report filter parameters from a request URL's query string.
 */
export function parseReportFiltersFromUrl(url: string): ReportFilters {
  const { searchParams } = new URL(url);
  const sortDirParam = searchParams.get('sortDir');
  return {
    q: searchParams.get('q') ?? undefined,
    docType: searchParams.get('docType') ?? undefined,
    docSubtype: searchParams.get('docSubtype') ?? undefined,
    category: searchParams.get('category') ?? undefined,
    status: searchParams.get('status') ?? undefined,
    fromDate: searchParams.get('fromDate') ?? undefined,
    toDate: searchParams.get('toDate') ?? undefined,
    action: searchParams.get('action') ?? undefined,
    entityType: searchParams.get('entityType') ?? undefined,
    actorId: searchParams.get('actorId') ?? undefined,
    sortBy: searchParams.get('sortBy') ?? undefined,
    sortDir: sortDirParam === 'asc' || sortDirParam === 'desc' ? sortDirParam : undefined,
    page: Number(searchParams.get('page')) || 1,
    pageSize: Number(searchParams.get('pageSize')) || 20,
  };
}

function assertReportPermission(kind: ReportKind, actor: AuthUser): void {
  if (!actor || !actor.isActive) {
    throw new WorkflowError(403, 'บัญชีผู้ใช้งานไม่มีสิทธิ์เข้าถึงระบบรายงาน');
  }

  switch (kind) {
    case 'master-list':
      if (!hasPermission(actor, 'reports:export_master') && !hasPermission(actor, 'reports:export_all')) {
        throw new WorkflowError(403, 'คุณไม่มีสิทธิ์เข้าถึงและส่งออกรายงานทะเบียนเอกสาร');
      }
      return;

    case 'status-summary':
    case 'type-summary':
    case 'filtered-list':
      if (!hasPermission(actor, 'reports:export_all')) {
        throw new WorkflowError(403, 'คุณไม่มีสิทธิ์เข้าถึงรายงานสรุปและรายงานเอกสารภายใน');
      }
      return;

    case 'audit-log':
      if (!hasPermission(actor, 'audit:view')) {
        throw new WorkflowError(403, 'คุณไม่มีสิทธิ์เข้าถึงบันทึกการตรวจสอบระบบ (Audit Log)');
      }
      return;
  }
}

function buildFilterSubtitle(defaultSubtitle: string, filters: ReportFilters): string {
  const parts: string[] = [];
  if (filters.docType?.trim()) parts.push(`ประเภท: ${filters.docType.trim()}`);
  if (filters.category?.trim()) parts.push(`หมวดหมู่: ${filters.category.trim()}`);
  if (filters.status) {
    const statusText = Array.isArray(filters.status)
      ? filters.status.join(', ')
      : filters.status.trim();
    if (statusText) parts.push(`สถานะ: ${statusText}`);
  }
  if (filters.action?.trim()) parts.push(`กิจกรรม: ${filters.action.trim()}`);
  if (filters.entityType?.trim()) parts.push(`ประเภทข้อมูล: ${filters.entityType.trim()}`);
  if (filters.fromDate?.trim() || filters.toDate?.trim()) {
    parts.push(`ช่วงวันที่: ${filters.fromDate?.trim() || '...'} ถึง ${filters.toDate?.trim() || '...'}`);
  }
  if (filters.q?.trim()) parts.push(`คำค้นหา: "${filters.q.trim()}"`);

  return parts.length > 0 ? parts.join('  |  ') : defaultSubtitle;
}

function appendTruncationSubtitle(
  subtitle: string,
  truncated: boolean,
  exportedRows: number,
  totalRows: number
): string {
  if (!truncated) {
    return subtitle;
  }
  return `${subtitle}\nแสดงข้อมูล ${exportedRows} จากทั้งหมด ${totalRows} รายการ (กรุณาระบุตัวกรองเพื่อดูครบทุกแถว)`;
}

async function fetchDocumentsForReport(
  mode: 'master-list' | 'all',
  filters: ReportFilters,
  actor: AuthUser,
  options?: GetReportOptions
): Promise<{
  items: DocumentListItem[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
  truncated: boolean;
  totalRows: number;
  exportedRows: number;
}> {
  if (!options?.exportAll) {
    const res = await queryDocuments(
      {
        mode,
        q: filters.q,
        docType: filters.docType,
        docSubtype: filters.docSubtype,
        category: filters.category,
        status: filters.status,
        fromDate: filters.fromDate,
        toDate: filters.toDate,
        sortBy: filters.sortBy,
        sortDir: filters.sortDir,
        page: filters.page,
        pageSize: filters.pageSize,
      },
      actor,
      { dataDir: options?.dataDir }
    );
    return {
      ...res,
      truncated: false,
      totalRows: res.total,
      exportedRows: res.items.length,
    };
  }

  const maxRows =
    options?.maxExportRows && options.maxExportRows > 0
      ? options.maxExportRows
      : MAX_PDF_DOCUMENT_ROWS;

  const allItems: DocumentListItem[] = [];
  let currentPage = 1;
  let total = 0;
  let totalPages = 1;

  while (currentPage <= totalPages && allItems.length < maxRows) {
    const chunkSize = Math.min(100, Math.max(1, maxRows - allItems.length));
    const chunk = await queryDocuments(
      {
        mode,
        q: filters.q,
        docType: filters.docType,
        docSubtype: filters.docSubtype,
        category: filters.category,
        status: filters.status,
        fromDate: filters.fromDate,
        toDate: filters.toDate,
        sortBy: filters.sortBy,
        sortDir: filters.sortDir,
        page: currentPage,
        pageSize: chunkSize,
      },
      actor,
      {
        dataDir: options?.dataDir,
        knownTotal: currentPage === 1 ? undefined : total,
      }
    );

    if (currentPage === 1) {
      total = chunk.total;
    }
    totalPages = chunk.totalPages;
    allItems.push(...chunk.items);
    if (chunk.items.length === 0) {
      break;
    }
    currentPage += 1;
  }

  const items = allItems.slice(0, maxRows);
  return {
    items,
    total,
    page: 1,
    pageSize: items.length || 1,
    totalPages: 1,
    truncated: total > items.length,
    totalRows: total,
    exportedRows: items.length,
  };
}

/**
 * Generates any of the 5 DocuPulse analytical/regulatory reports (`master-list`, `status-summary`,
 * `type-summary`, `filtered-list`, `audit-log`) while strictly enforcing dynamic RBAC permissions.
 */
export async function getReportData(
  kind: ReportKind,
  filters: ReportFilters = {},
  actor: AuthUser,
  options?: GetReportOptions
): Promise<ReportDataResult> {
  if (!isValidReportKind(kind)) {
    throw new WorkflowError(400, 'ประเภทรายงานที่ระบุไม่ถูกต้อง');
  }

  assertReportPermission(kind, actor);

  const generatedAt = new Date().toISOString();
  const generatedAtTh = formatBuddhistDateTime(generatedAt);
  const generatedBy = actor.fullName;

  if (kind === 'master-list') {
    const result = await fetchDocumentsForReport('master-list', filters, actor, options);
    const headers = [
      'เลขที่เอกสาร',
      'ชื่อเอกสาร',
      'Rev',
      'วันประกาศใช้',
      'ประเภทเอกสาร',
      'ประเภทย่อย',
      'หมวดหมู่',
      'แผนกที่มีสำเนา',
    ];
    const rows = result.items.map((doc) => [
      doc.docNumber,
      doc.title,
      doc.revisionNo,
      doc.effectiveDateTh,
      doc.docType,
      doc.docSubtype || '-',
      doc.category,
      doc.copyDepartments.length > 0 ? doc.copyDepartments.join(', ') : '-',
    ]);

    return {
      kind,
      title: 'ทะเบียนเอกสารควบคุม (Master List)',
      subtitle: appendTruncationSubtitle(
        buildFilterSubtitle('เอกสารควบคุมสถานะใช้งาน (ACTIVE) ทั้งหมดในระบบ', filters),
        result.truncated,
        result.exportedRows,
        result.totalRows
      ),
      generatedAt,
      generatedAtTh,
      generatedBy,
      headers,
      rows,
      ...result,
    };
  }

  if (kind === 'filtered-list') {
    const result = await fetchDocumentsForReport('all', filters, actor, options);
    const headers = [
      'เลขที่เอกสาร',
      'ชื่อเอกสาร',
      'Rev',
      'ประเภท',
      'หมวดหมู่',
      'สถานะ',
      'วันประกาศใช้',
      'วันครบกำหนดทบทวน',
    ];
    const rows = result.items.map((doc) => [
      doc.docNumber,
      doc.title,
      doc.revisionNo,
      doc.docType,
      doc.category,
      doc.statusLabelTh,
      doc.effectiveDateTh,
      doc.nextReviewDateTh,
    ]);

    return {
      kind,
      title: 'รายงานรายการเอกสารควบคุม (ตามเงื่อนไข)',
      subtitle: appendTruncationSubtitle(
        buildFilterSubtitle('รายการเอกสารควบคุมทั้งหมดตามตัวกรองที่เลือก', filters),
        result.truncated,
        result.exportedRows,
        result.totalRows
      ),
      generatedAt,
      generatedAtTh,
      generatedBy,
      headers,
      rows,
      ...result,
    };
  }

  await ensureDatabaseReady(options?.dataDir);
  const db = getDb(options?.dataDir);

  if (kind === 'status-summary') {
    const canViewNonActive = hasPermission(actor, 'documents:view_non_active');
    const whereClause = buildDocumentWhereClause({ ...filters, mode: 'all' }, canViewNonActive);

    const grouped = await db
      .select({
        status: documentRevisions.status,
        cnt: sql<number>`COUNT(*)`,
      })
      .from(documentRevisions)
      .where(whereClause)
      .groupBy(documentRevisions.status);

    const countByStatus = new Map<string, number>();
    let totalDocuments = 0;
    for (const row of grouped) {
      const cnt = Number(row.cnt ?? 0);
      countByStatus.set(row.status, cnt);
      totalDocuments += cnt;
    }

    const items: StatusSummaryRow[] = WORKFLOW_STATUSES.map((status) => {
      const count = countByStatus.get(status) ?? 0;
      const percentage = totalDocuments > 0 ? Number(((count / totalDocuments) * 100).toFixed(1)) : 0;
      return {
        status,
        statusLabelTh: STATUS_LABELS_TH[status],
        count,
        percentage,
      };
    });

    const headers = ['รหัสสถานะ', 'สถานะเอกสาร', 'จำนวน (ฉบับ)', 'สัดส่วน (%)'];
    const rows = [
      ...items.map((item) => [
        item.status,
        item.statusLabelTh,
        String(item.count),
        `${item.percentage.toFixed(1)}%`,
      ]),
      ['รวม', 'รวมเอกสารทั้งหมด', String(totalDocuments), totalDocuments > 0 ? '100.0%' : '0.0%'],
    ];

    return {
      kind,
      title: 'รายงานสรุปจำนวนเอกสารตามสถานะ',
      subtitle: buildFilterSubtitle('สรุปจำนวนเอกสารแยกตามสถานะทั้ง 9 ขั้นตอน', filters),
      generatedAt,
      generatedAtTh,
      generatedBy,
      headers,
      rows,
      items,
      summary: { totalDocuments },
    };
  }

  if (kind === 'type-summary') {
    const canViewNonActive = hasPermission(actor, 'documents:view_non_active');
    const whereClause = buildDocumentWhereClause({ ...filters, mode: 'all' }, canViewNonActive);

    const grouped = await db
      .select({
        docType: documentRevisions.docType,
        category: documentRevisions.category,
        status: documentRevisions.status,
        cnt: sql<number>`COUNT(*)`,
      })
      .from(documentRevisions)
      .where(whereClause)
      .groupBy(documentRevisions.docType, documentRevisions.category, documentRevisions.status);

    const docTypeTotals = new Map<DocType, { activeCount: number; totalCount: number }>(
      DOC_TYPES.map((t) => [t, { activeCount: 0, totalCount: 0 }])
    );
    const categoryTotals = new Map<string, { activeCount: number; totalCount: number }>(
      DOC_CATEGORIES.map((c) => [c, { activeCount: 0, totalCount: 0 }])
    );
    const pairTotals = new Map<string, { docType: string; category: string; activeCount: number; totalCount: number }>();

    let grandActive = 0;
    let grandTotal = 0;

    for (const row of grouped) {
      const cnt = Number(row.cnt ?? 0);
      const isActive = row.status === 'ACTIVE';
      grandTotal += cnt;
      if (isActive) {
        grandActive += cnt;
      }

      if ((DOC_TYPES as readonly string[]).includes(row.docType)) {
        const dt = docTypeTotals.get(row.docType as DocType)!;
        dt.totalCount += cnt;
        if (isActive) dt.activeCount += cnt;
      }

      const existingCat = categoryTotals.get(row.category) ?? { activeCount: 0, totalCount: 0 };
      existingCat.totalCount += cnt;
      if (isActive) existingCat.activeCount += cnt;
      categoryTotals.set(row.category, existingCat);

      const pairKey = `${row.docType}::${row.category}`;
      const existingPair = pairTotals.get(pairKey) ?? {
        docType: row.docType,
        category: row.category,
        activeCount: 0,
        totalCount: 0,
      };
      existingPair.totalCount += cnt;
      if (isActive) existingPair.activeCount += cnt;
      pairTotals.set(pairKey, existingPair);
    }

    const byDocType: DocTypeSummaryRow[] = DOC_TYPES.map((docType) => {
      const counts = docTypeTotals.get(docType)!;
      return {
        docType,
        docTypeLabelTh: DOC_TYPE_LABELS[docType].th,
        activeCount: counts.activeCount,
        totalCount: counts.totalCount,
      };
    });

    const byCategory: CategorySummaryRow[] = Array.from(categoryTotals.entries()).map(
      ([category, counts]) => ({
        category,
        activeCount: counts.activeCount,
        totalCount: counts.totalCount,
      })
    );

    const typeRank = new Map<string, number>(DOC_TYPES.map((t, idx) => [t, idx]));
    const catRank = new Map<string, number>(DOC_CATEGORIES.map((c, idx) => [c, idx]));

    const items: TypeCategorySummaryRow[] = Array.from(pairTotals.values())
      .sort((a, b) => {
        const tr = (typeRank.get(a.docType) ?? 99) - (typeRank.get(b.docType) ?? 99);
        if (tr !== 0) return tr;
        const cr = (catRank.get(a.category) ?? 99) - (catRank.get(b.category) ?? 99);
        return cr !== 0 ? cr : a.category.localeCompare(b.category);
      })
      .map((pair) => ({
        docType: pair.docType,
        docTypeLabelTh:
          DOC_TYPE_LABELS[pair.docType as DocType]?.th ?? pair.docType,
        category: pair.category,
        activeCount: pair.activeCount,
        totalCount: pair.totalCount,
      }));

    const headers = ['ประเภทเอกสาร', 'ชื่อประเภท', 'หมวดหมู่', 'ใช้งาน (ACTIVE)', 'ทั้งหมด (ฉบับ)'];
    const detailRows =
      items.length > 0
        ? items.map((item) => [
            item.docType,
            item.docTypeLabelTh,
            item.category,
            String(item.activeCount),
            String(item.totalCount),
          ])
        : byDocType.map((item) => [
            item.docType,
            item.docTypeLabelTh,
            '-',
            String(item.activeCount),
            String(item.totalCount),
          ]);

    const rows = [
      ...detailRows,
      ['รวม', 'รวมทุกประเภทและหมวดหมู่', '-', String(grandActive), String(grandTotal)],
    ];

    return {
      kind,
      title: 'รายงานสรุปจำนวนเอกสารตามประเภทและหมวดหมู่',
      subtitle: buildFilterSubtitle('สรุปจำนวนเอกสารแยกตามประเภทเอกสารและหมวดหมู่', filters),
      generatedAt,
      generatedAtTh,
      generatedBy,
      headers,
      rows,
      items,
      byDocType,
      byCategory,
      summary: {
        activeDocuments: grandActive,
        totalDocuments: grandTotal,
      },
    };
  }

  // kind === 'audit-log'
  const conditions: SQL[] = [];

  if (filters.action?.trim()) {
    conditions.push(eq(auditLogs.action, filters.action.trim()));
  }
  if (filters.entityType?.trim()) {
    conditions.push(eq(auditLogs.entityType, filters.entityType.trim()));
  }
  if (filters.actorId?.trim()) {
    conditions.push(eq(auditLogs.actorId, filters.actorId.trim()));
  }

  if (filters.fromDate?.trim()) {
    const fromIso = parseBuddhistDateToIso(filters.fromDate);
    if (!fromIso) {
      throw new WorkflowError(400, 'รูปแบบวันที่เริ่มต้นไม่ถูกต้อง (ตัวอย่าง 09/12/2569)');
    }
    conditions.push(gte(auditLogs.createdAt, bangkokDayRangeUtc(fromIso).startUtc));
  }

  if (filters.toDate?.trim()) {
    const toIso = parseBuddhistDateToIso(filters.toDate);
    if (!toIso) {
      throw new WorkflowError(400, 'รูปแบบวันที่สิ้นสุดไม่ถูกต้อง (ตัวอย่าง 09/12/2569)');
    }
    conditions.push(lte(auditLogs.createdAt, bangkokDayRangeUtc(toIso).endUtc));
  }

  const search = filters.q?.trim();
  if (search) {
    const bangkokDateRange = resolveBangkokDateRange(search);
    const searchClauses: SQL[] = [
      likeContains(auditLogs.actorName, search),
      likeContains(auditLogs.actorRole, search),
      likeContains(auditLogs.action, search),
      likeContains(auditLogs.entityType, search),
      likeContains(auditLogs.entityId, search),
      likeContains(auditLogs.summary, search),
      likeContains(auditLogs.ipAddress, search),
    ];

    if (bangkokDateRange) {
      searchClauses.push(
        and(
          gte(auditLogs.createdAt, bangkokDateRange.startUtc),
          lte(auditLogs.createdAt, bangkokDateRange.endUtc)
        )!
      );
    } else {
      searchClauses.push(likeContains(auditLogs.createdAt, search));
    }

    conditions.push(or(...searchClauses)!);
  }

  const whereClause = conditions.length > 0 ? and(...conditions) : undefined;
  const orderCol =
    filters.sortDir === 'asc' ? asc(auditLogs.createdAt) : desc(auditLogs.createdAt);

  const maxAuditRows =
    options?.exportAll && options?.maxExportRows && options.maxExportRows > 0
      ? options.maxExportRows
      : MAX_PDF_AUDIT_ROWS;
  const page = options?.exportAll ? 1 : Math.max(1, Math.floor(Number(filters.page) || 1));
  const pageSize = options?.exportAll
    ? maxAuditRows
    : Math.min(100, Math.max(1, Math.floor(Number(filters.pageSize) || 20)));
  const offset = (page - 1) * pageSize;

  const [countRows, rawRows] = await Promise.all([
    db
      .select({ total: sql<number>`COUNT(*)` })
      .from(auditLogs)
      .where(whereClause),
    db
      .select()
      .from(auditLogs)
      .where(whereClause)
      .orderBy(orderCol, desc(auditLogs.id))
      .limit(pageSize)
      .offset(offset),
  ]);

  const total = Number(countRows[0]?.total ?? 0);
  const totalPages = options?.exportAll ? 1 : Math.max(1, Math.ceil(total / pageSize));
  const items: AuditLogReportItem[] = rawRows.map((row) => ({
    ...row,
    createdAtTh: formatBuddhistDateTime(row.createdAt),
  }));

  const headers = [
    'วัน-เวลา (พ.ศ.)',
    'ผู้ดำเนินการ',
    'บทบาท',
    'กิจกรรม (Action)',
    'ประเภทข้อมูล',
    'รายละเอียด',
    'IP',
  ];
  const rows = items.map((item) => [
    item.createdAtTh,
    item.actorName,
    item.actorRole || '-',
    item.action,
    item.entityType,
    item.summary,
    item.ipAddress || '-',
  ]);

  const truncated = Boolean(options?.exportAll && total > items.length);
  const exportedRows = items.length;
  const totalRows = total;

  return {
    kind,
    title: 'รายงานบันทึกการตรวจสอบระบบ (Audit Log)',
    subtitle: appendTruncationSubtitle(
      buildFilterSubtitle('บันทึกเหตุการณ์ความปลอดภัยและการเปลี่ยนแปลงข้อมูลในระบบ', filters),
      truncated,
      exportedRows,
      totalRows
    ),
    generatedAt,
    generatedAtTh,
    generatedBy,
    headers,
    rows,
    items,
    total,
    page,
    pageSize,
    totalPages,
    truncated,
    totalRows,
    exportedRows,
  };
}
