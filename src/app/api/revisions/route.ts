import { NextResponse } from 'next/server';
import { internalServerErrorResponse, requireAuth } from '@/lib/auth';
import { queryWorkflowLogs } from '@/lib/documents-query';
import { WorkflowError } from '@/lib/workflow';

export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  try {
    const auth = await requireAuth(req, { permission: 'documents:view_non_active' });
    if (auth instanceof NextResponse) {
      return auth;
    }

    const { searchParams } = new URL(req.url);
    const sortDirParam = searchParams.get('sortDir');

    const result = await queryWorkflowLogs({
      q: searchParams.get('q') ?? undefined,
      action: searchParams.get('action') ?? undefined,
      docNumber: searchParams.get('docNumber') ?? undefined,
      docType: searchParams.get('docType') ?? undefined,
      fromDate: searchParams.get('fromDate') ?? undefined,
      toDate: searchParams.get('toDate') ?? undefined,
      sortDir: sortDirParam === 'asc' || sortDirParam === 'desc' ? sortDirParam : 'desc',
      page: Number(searchParams.get('page')) || 1,
      pageSize: Number(searchParams.get('pageSize')) || 20,
    });

    return NextResponse.json(result, {
      status: 200,
      headers: { 'Cache-Control': 'no-store' },
    });
  } catch (err) {
    if (err instanceof WorkflowError) {
      return NextResponse.json(
        { error: err.message },
        { status: err.status, headers: { 'Cache-Control': 'no-store' } }
      );
    }
    return internalServerErrorResponse('GET /api/revisions error', err);
  }
}
