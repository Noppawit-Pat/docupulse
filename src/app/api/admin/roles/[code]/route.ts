import { NextResponse } from 'next/server';
import { deleteRoleAdmin, updateRoleAdmin } from '@/lib/admin';
import {
  handleRouteError,
  jsonNoStore,
  parseJsonBody,
  withNoStore,
} from '@/lib/api-helpers';
import { getRequestIp, requireAuth, verifySameOrigin } from '@/lib/auth';

export const dynamic = 'force-dynamic';

export async function PATCH(
  req: Request,
  context: { params: Promise<{ code: string }> }
) {
  try {
    const csrfError = verifySameOrigin(req);
    if (csrfError) {
      return withNoStore(csrfError);
    }

    const auth = await requireAuth(req, { permission: 'rbac:manage' });
    if (auth instanceof NextResponse) {
      return withNoStore(auth);
    }

    const { code } = await context.params;
    const roleCode = decodeURIComponent(code ?? '');
    const bodyResult = await parseJsonBody(req);
    if (!bodyResult.ok) {
      return bodyResult.response;
    }

    const role = await updateRoleAdmin(roleCode, bodyResult.data, auth.user, {
      ipAddress: getRequestIp(req),
    });

    return jsonNoStore({ role }, 200);
  } catch (err) {
    return handleRouteError('PATCH /api/admin/roles/[code] error', err);
  }
}

export async function DELETE(
  req: Request,
  context: { params: Promise<{ code: string }> }
) {
  try {
    const csrfError = verifySameOrigin(req);
    if (csrfError) {
      return withNoStore(csrfError);
    }

    const auth = await requireAuth(req, { permission: 'rbac:manage' });
    if (auth instanceof NextResponse) {
      return withNoStore(auth);
    }

    const { code } = await context.params;
    const roleCode = decodeURIComponent(code ?? '');
    const deleted = await deleteRoleAdmin(roleCode, auth.user, {
      ipAddress: getRequestIp(req),
    });

    return jsonNoStore({ ok: true, code: deleted.code }, 200);
  } catch (err) {
    return handleRouteError('DELETE /api/admin/roles/[code] error', err);
  }
}
