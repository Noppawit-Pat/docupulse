import { NextResponse } from 'next/server';
import { writeAuditLog } from '@/lib/audit';
import { handleRouteError, withNoStore } from '@/lib/api-helpers';
import { getRequestIp, requireAuth } from '@/lib/auth';
import { todayBangkokIso } from '@/lib/dates';
import { generateThaiReportPdf } from '@/lib/pdf-export';
import {
  getReportData,
  isValidReportKind,
  parseReportFiltersFromUrl,
  type ReportKind,
} from '@/lib/reports';
import { WorkflowError } from '@/lib/workflow';

export const dynamic = 'force-dynamic';

const REPORT_PDF_FILENAME_TH: Record<ReportKind, string> = {
  'master-list': 'ทะเบียนเอกสารควบคุม',
  'status-summary': 'สรุปเอกสารตามสถานะ',
  'type-summary': 'สรุปเอกสารตามประเภท',
  'filtered-list': 'รายการเอกสารควบคุม',
  'audit-log': 'บันทึกการตรวจสอบระบบ',
};

function buildPdfContentDisposition(kind: ReportKind): string {
  const dateStamp = todayBangkokIso().replace(/-/g, '');
  const asciiFilename = `docupulse-${kind}-${dateStamp}.pdf`;
  const utf8Filename = `docupulse-${kind}-${REPORT_PDF_FILENAME_TH[kind]}-${dateStamp}.pdf`;
  const utf8Encoded = encodeURIComponent(utf8Filename).replace(
    /['()*!]/g,
    (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`
  );
  return `attachment; filename="${asciiFilename}"; filename*=UTF-8''${utf8Encoded}`;
}

export async function GET(req: Request) {
  try {
    const auth = await requireAuth(req);
    if (auth instanceof NextResponse) {
      return withNoStore(auth);
    }

    const { searchParams } = new URL(req.url);
    const kindParam = (searchParams.get('kind') ?? 'master-list').trim();
    if (!isValidReportKind(kindParam)) {
      throw new WorkflowError(400, 'ประเภทรายงานที่ระบุไม่ถูกต้อง');
    }

    const filters = parseReportFiltersFromUrl(req.url);
    const report = await getReportData(kindParam, filters, auth.user, { exportAll: true });

    const pdfBytes = await generateThaiReportPdf(
      report.title,
      report.headers,
      report.rows,
      {
        generatedBy: report.generatedBy,
        generatedAtTh: report.generatedAtTh,
      },
      { subtitle: report.subtitle }
    );

    await writeAuditLog({
      actorId: auth.user.id,
      actorName: auth.user.fullName,
      actorRole: auth.user.role,
      action: 'EXPORT_PDF',
      entityType: 'REPORT',
      entityId: report.kind,
      summary: `ส่งออกรายงาน PDF: ${report.title} (${report.rows.length} รายการ)`,
      metadata: {
        kind: report.kind,
        title: report.title,
        rowCount: report.rows.length,
        filters: {
          q: filters.q ?? null,
          docType: filters.docType ?? null,
          docSubtype: filters.docSubtype ?? null,
          category: filters.category ?? null,
          status: filters.status ?? null,
          fromDate: filters.fromDate ?? null,
          toDate: filters.toDate ?? null,
          action: filters.action ?? null,
          entityType: filters.entityType ?? null,
        },
      },
      ipAddress: getRequestIp(req),
    });

    const headers: Record<string, string> = {
      'Content-Type': 'application/pdf',
      'Content-Disposition': buildPdfContentDisposition(report.kind),
      'Content-Length': String(pdfBytes.length),
      'Cache-Control': 'no-store, private',
      Pragma: 'no-cache',
      'X-Content-Type-Options': 'nosniff',
    };

    if (report.truncated) {
      headers['X-Report-Truncated'] = 'true';
      headers['X-Report-Total'] = String(report.totalRows ?? report.rows.length);
      headers['X-Report-Exported'] = String(report.exportedRows ?? report.rows.length);
    }

    return new NextResponse(new Uint8Array(pdfBytes), {
      status: 200,
      headers,
    });
  } catch (err) {
    return handleRouteError('GET /api/reports/pdf error', err);
  }
}
