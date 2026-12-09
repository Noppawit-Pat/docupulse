import { NextResponse } from 'next/server';
import { withNoStore } from '@/lib/api-helpers';
import {
  getRequestIp,
  internalServerErrorResponse,
  requireAuth,
  verifySameOrigin,
} from '@/lib/auth';
import { destroyCancelledRevisionAndGetRow } from '@/lib/destruction';
import { formatZodErrorThai, transitionSchema } from '@/lib/validation';
import {
  toPublicDocumentRevision,
  transitionDocumentRevision,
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
      return withNoStore(csrfError);
    }

    const auth = await requireAuth(req);
    if (auth instanceof NextResponse) {
      return withNoStore(auth);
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

    const parsed = transitionSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        { error: formatZodErrorThai(parsed.error) },
        { status: 400, headers: { 'Cache-Control': 'no-store' } }
      );
    }

    if (parsed.data.targetAction === 'DESTROY') {
      const rawObj =
        typeof rawBody === 'object' && rawBody !== null && !Array.isArray(rawBody)
          ? (rawBody as Record<string, unknown>)
          : {};
      const extraNotes =
        typeof rawObj.notes === 'string'
          ? rawObj.notes
          : typeof rawObj.destructionNotes === 'string'
            ? rawObj.destructionNotes
            : undefined;
      const destroyNotes =
        parsed.data.comment ?? parsed.data.cancellationReason ?? extraNotes;

      const destroyed = await destroyCancelledRevisionAndGetRow(
        revisionId,
        auth.user,
        destroyNotes ?? undefined,
        undefined,
        undefined,
        { ipAddress: getRequestIp(req) }
      );

      return NextResponse.json(
        { document: toPublicDocumentRevision(destroyed) },
        { status: 200, headers: { 'Cache-Control': 'no-store' } }
      );
    }

    const updated = await transitionDocumentRevision({
      revisionId,
      targetAction: parsed.data.targetAction,
      actor: auth.user,
      comment: parsed.data.comment ?? undefined,
      cancellationReason: parsed.data.cancellationReason ?? undefined,
      effectiveDate: parsed.data.effectiveDate,
      nextReviewDate: parsed.data.nextReviewDate,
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
    return internalServerErrorResponse('POST /api/documents/[id]/transition error', err);
  }
}
