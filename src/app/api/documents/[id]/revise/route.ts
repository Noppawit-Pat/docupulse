import { NextResponse } from 'next/server';
import {
  getRequestIp,
  internalServerErrorResponse,
  requireAuth,
  verifySameOrigin,
} from '@/lib/auth';
import {
  createRevisionFromActive,
  toPublicDocumentRevision,
  WorkflowError,
} from '@/lib/workflow';

export const dynamic = 'force-dynamic';

export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const csrfError = verifySameOrigin(req);
    if (csrfError) {
      return csrfError;
    }

    const auth = await requireAuth(req, { permission: 'documents:revise' });
    if (auth instanceof NextResponse) {
      return auth;
    }

    const { id } = await context.params;
    const revisionId = id?.trim();
    if (!revisionId) {
      return NextResponse.json(
        { error: 'ไม่พบรหัสเอกสารที่ระบุ' },
        { status: 400, headers: { 'Cache-Control': 'no-store' } }
      );
    }

    const created = await createRevisionFromActive(revisionId, auth.user, {
      ipAddress: getRequestIp(req),
    });

    return NextResponse.json(
      { document: toPublicDocumentRevision(created) },
      { status: 201, headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (err) {
    if (err instanceof WorkflowError) {
      return NextResponse.json(
        { error: err.message },
        { status: err.status, headers: { 'Cache-Control': 'no-store' } }
      );
    }
    return internalServerErrorResponse('POST /api/documents/[id]/revise error', err);
  }
}
