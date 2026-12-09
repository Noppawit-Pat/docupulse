import { NextResponse } from 'next/server';
import {
  handleRouteError,
  jsonNoStore,
  parseJsonBody,
  withNoStore,
} from '@/lib/api-helpers';
import { getRequestIp, requireAuth, verifySameOrigin } from '@/lib/auth';
import { destroyCancelledRevisionAndGetRow } from '@/lib/destruction';
import { toPublicDocumentRevision } from '@/lib/workflow';

export const dynamic = 'force-dynamic';

function extractDestroyNotes(body: unknown): string | undefined {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    return undefined;
  }
  const rec = body as Record<string, unknown>;
  const raw = rec.notes ?? rec.destructionNotes ?? rec.comment;
  return typeof raw === 'string' ? raw : undefined;
}

export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const csrfError = verifySameOrigin(req);
    if (csrfError) {
      return withNoStore(csrfError);
    }

    const auth = await requireAuth(req, { permission: 'documents:destroy' });
    if (auth instanceof NextResponse) {
      return withNoStore(auth);
    }

    const { id } = await context.params;
    const revisionId = id?.trim();
    if (!revisionId) {
      return jsonNoStore({ error: 'ไม่พบรหัสเอกสารที่ระบุ' }, 400);
    }

    const bodyResult = await parseJsonBody(req, { allowEmpty: true });
    if (!bodyResult.ok) {
      return bodyResult.response;
    }

    const notes = extractDestroyNotes(bodyResult.data);
    const updated = await destroyCancelledRevisionAndGetRow(
      revisionId,
      auth.user,
      notes,
      undefined,
      undefined,
      { ipAddress: getRequestIp(req) }
    );

    return jsonNoStore({ document: toPublicDocumentRevision(updated) }, 200);
  } catch (err) {
    return handleRouteError('POST /api/documents/[id]/destroy error', err);
  }
}
