import { NextResponse } from 'next/server';
import {
  getRequestIp,
  internalServerErrorResponse,
  requireAuth,
  verifySameOrigin,
} from '@/lib/auth';
import { createControlledCopy, listCopiesWithPreviousRecall } from '@/lib/copies-reads';
import { WorkflowError } from '@/lib/workflow';

export const dynamic = 'force-dynamic';

function withNoStore(res: NextResponse): NextResponse {
  res.headers.set('Cache-Control', 'no-store');
  return res;
}

function parseOptionalBoolean(raw: string | null): boolean | undefined {
  if (raw === null) return undefined;
  const normalized = raw.trim().toLowerCase();
  if (normalized === 'true' || normalized === '1') return true;
  if (normalized === 'false' || normalized === '0') return false;
  return undefined;
}

export async function GET(req: Request) {
  try {
    const auth = await requireAuth(req, { permission: 'copies:manage' });
    if (auth instanceof NextResponse) {
      return withNoStore(auth);
    }

    const { searchParams } = new URL(req.url);
    const sortDirParam = searchParams.get('sortDir');

    const result = await listCopiesWithPreviousRecall({
      revisionId: searchParams.get('revisionId') ?? undefined,
      docNumber: searchParams.get('docNumber') ?? undefined,
      department: searchParams.get('department') ?? undefined,
      isActive: parseOptionalBoolean(searchParams.get('isActive')),
      q: searchParams.get('q') ?? undefined,
      fromDate: searchParams.get('fromDate') ?? undefined,
      toDate: searchParams.get('toDate') ?? undefined,
      sortBy: searchParams.get('sortBy') ?? undefined,
      sortDir: sortDirParam === 'asc' || sortDirParam === 'desc' ? sortDirParam : undefined,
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
    return internalServerErrorResponse('GET /api/copies error', err);
  }
}

export async function POST(req: Request) {
  try {
    const csrfError = verifySameOrigin(req);
    if (csrfError) {
      return withNoStore(csrfError);
    }

    const auth = await requireAuth(req, { permission: 'copies:manage' });
    if (auth instanceof NextResponse) {
      return withNoStore(auth);
    }

    let rawBody: unknown;
    try {
      rawBody = await req.json();
    } catch {
      return NextResponse.json(
        { error: 'รูปแบบข้อมูลคำขอไม่ถูกต้อง' },
        { status: 400, headers: { 'Cache-Control': 'no-store' } }
      );
    }

    const copy = await createControlledCopy(rawBody, auth.user, {
      ipAddress: getRequestIp(req),
    });

    return NextResponse.json(
      { copy },
      { status: 201, headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (err) {
    if (err instanceof WorkflowError) {
      return NextResponse.json(
        { error: err.message },
        { status: err.status, headers: { 'Cache-Control': 'no-store' } }
      );
    }
    return internalServerErrorResponse('POST /api/copies error', err);
  }
}
