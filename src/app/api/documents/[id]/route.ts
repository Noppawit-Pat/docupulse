import { NextResponse } from 'next/server';
import {
  getRequestIp,
  internalServerErrorResponse,
  requireAuth,
  verifySameOrigin,
} from '@/lib/auth';
import { getDocumentDetailForUser } from '@/lib/documents-query';
import { toPublicDocumentRevision, updateDocumentDraft, WorkflowError } from '@/lib/workflow';

export const dynamic = 'force-dynamic';

export async function GET(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const auth = await requireAuth(req, { permission: 'documents:view_active' });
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

    const detail = await getDocumentDetailForUser(revisionId, auth.user);
    if (!detail) {
      return NextResponse.json(
        { error: 'ไม่พบข้อมูลเอกสารที่ระบุ' },
        { status: 404, headers: { 'Cache-Control': 'no-store' } }
      );
    }

    return NextResponse.json(detail, {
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
    return internalServerErrorResponse('GET /api/documents/[id] error', err);
  }
}

export async function PATCH(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const csrfError = verifySameOrigin(req);
    if (csrfError) {
      return csrfError;
    }

    const auth = await requireAuth(req, { permission: 'documents:edit_draft' });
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

    let rawBody: unknown;
    try {
      rawBody = await req.json();
    } catch {
      return NextResponse.json(
        { error: 'รูปแบบข้อมูลคำขอไม่ถูกต้อง' },
        { status: 400, headers: { 'Cache-Control': 'no-store' } }
      );
    }

    const updated = await updateDocumentDraft(revisionId, rawBody, auth.user, {
      ipAddress: getRequestIp(req),
    });

    return NextResponse.json(
      { document: toPublicDocumentRevision(updated) },
      { status: 200, headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (err) {
    if (err instanceof WorkflowError) {
      return NextResponse.json(
        { error: err.message },
        { status: err.status, headers: { 'Cache-Control': 'no-store' } }
      );
    }
    return internalServerErrorResponse('PATCH /api/documents/[id] error', err);
  }
}
