import { NextResponse } from 'next/server';
import {
  getRequestIp,
  internalServerErrorResponse,
  requireAuth,
  verifySameOrigin,
} from '@/lib/auth';
import { listReadLogs, readLogCreateSchema, recordDocumentRead } from '@/lib/copies-reads';
import { formatZodErrorThai } from '@/lib/validation';
import { WorkflowError } from '@/lib/workflow';

export const dynamic = 'force-dynamic';

function withNoStore(res: NextResponse): NextResponse {
  res.headers.set('Cache-Control', 'no-store');
  return res;
}

export async function GET(req: Request) {
  try {
    const auth = await requireAuth(req);
    if (auth instanceof NextResponse) {
      return withNoStore(auth);
    }

    const { searchParams } = new URL(req.url);
    const sortDirParam = searchParams.get('sortDir');

    const result = await listReadLogs(
      {
        revisionId: searchParams.get('revisionId') ?? undefined,
        docNumber: searchParams.get('docNumber') ?? undefined,
        userId: searchParams.get('userId') ?? undefined,
        actionType: searchParams.get('actionType') ?? undefined,
        department: searchParams.get('department') ?? undefined,
        date: searchParams.get('date') ?? undefined,
        fromDate: searchParams.get('fromDate') ?? undefined,
        toDate: searchParams.get('toDate') ?? undefined,
        q: searchParams.get('q') ?? undefined,
        sortDir: sortDirParam === 'asc' || sortDirParam === 'desc' ? sortDirParam : 'desc',
        page: Number(searchParams.get('page')) || 1,
        pageSize: Number(searchParams.get('pageSize')) || 20,
      },
      auth.user
    );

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
    return internalServerErrorResponse('GET /api/reads error', err);
  }
}

export async function POST(req: Request) {
  try {
    const csrfError = verifySameOrigin(req);
    if (csrfError) {
      return withNoStore(csrfError);
    }

    const auth = await requireAuth(req);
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

    const parsed = readLogCreateSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        { error: formatZodErrorThai(parsed.error) },
        { status: 400, headers: { 'Cache-Control': 'no-store' } }
      );
    }

    const log = await recordDocumentRead(
      parsed.data.revisionId,
      auth.user,
      parsed.data.actionType,
      { ipAddress: getRequestIp(req) }
    );

    return NextResponse.json(
      { log },
      { status: 201, headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (err) {
    if (err instanceof WorkflowError) {
      return NextResponse.json(
        { error: err.message },
        { status: err.status, headers: { 'Cache-Control': 'no-store' } }
      );
    }
    return internalServerErrorResponse('POST /api/reads error', err);
  }
}
