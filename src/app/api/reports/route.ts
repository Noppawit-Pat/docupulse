import { NextResponse } from 'next/server';
import { handleRouteError, jsonNoStore, withNoStore } from '@/lib/api-helpers';
import { requireAuth } from '@/lib/auth';
import {
  getReportData,
  isValidReportKind,
  parseReportFiltersFromUrl,
} from '@/lib/reports';
import { WorkflowError } from '@/lib/workflow';

export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  try {
    const auth = await requireAuth(req);
    if (auth instanceof NextResponse) {
      return withNoStore(auth);
    }

    const { searchParams } = new URL(req.url);
    const kindParam = (searchParams.get('kind') ?? 'status-summary').trim();
    if (!isValidReportKind(kindParam)) {
      throw new WorkflowError(400, 'ประเภทรายงานที่ระบุไม่ถูกต้อง');
    }

    const filters = parseReportFiltersFromUrl(req.url);
    const report = await getReportData(kindParam, filters, auth.user);
    return jsonNoStore(report, 200);
  } catch (err) {
    return handleRouteError('GET /api/reports error', err);
  }
}
