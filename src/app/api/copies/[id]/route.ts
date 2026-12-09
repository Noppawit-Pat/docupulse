import { NextResponse } from 'next/server';
import {
  getRequestIp,
  internalServerErrorResponse,
  requireAuth,
  verifySameOrigin,
} from '@/lib/auth';
import { updateControlledCopy } from '@/lib/copies-reads';
import { WorkflowError } from '@/lib/workflow';

export const dynamic = 'force-dynamic';

function withNoStore(res: NextResponse): NextResponse {
  res.headers.set('Cache-Control', 'no-store');
  return res;
}

export async function PATCH(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const csrfError = verifySameOrigin(req);
    if (csrfError) {
      return withNoStore(csrfError);
    }

    const auth = await requireAuth(req, { permission: 'copies:manage' });
    if (auth instanceof NextResponse) {
      return withNoStore(auth);
    }

    const { id } = await context.params;
    const copyId = id?.trim();
    if (!copyId) {
      return NextResponse.json(
        { error: 'ไม่พบรหัสรายการสำเนาควบคุมที่ระบุ' },
        { status: 400, headers: { 'Cache-Control': 'no-store' } }
      );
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

    const copy = await updateControlledCopy(copyId, rawBody, auth.user, {
      ipAddress: getRequestIp(req),
    });

    return NextResponse.json(
      { copy },
      { status: 200, headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (err) {
    if (err instanceof WorkflowError) {
      return NextResponse.json(
        { error: err.message },
        { status: err.status, headers: { 'Cache-Control': 'no-store' } }
      );
    }
    return internalServerErrorResponse('PATCH /api/copies/[id] error', err);
  }
}
