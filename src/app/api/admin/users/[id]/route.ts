import { NextResponse } from 'next/server';
import { deleteUserAdmin, updateUserAdmin } from '@/lib/admin';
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
  context: { params: Promise<{ id: string }> }
) {
  try {
    const csrfError = verifySameOrigin(req);
    if (csrfError) {
      return withNoStore(csrfError);
    }

    const auth = await requireAuth(req, { permission: 'users:manage' });
    if (auth instanceof NextResponse) {
      return withNoStore(auth);
    }

    const { id } = await context.params;
    const bodyResult = await parseJsonBody(req);
    if (!bodyResult.ok) {
      return bodyResult.response;
    }

    const user = await updateUserAdmin(id, bodyResult.data, auth.user, {
      ipAddress: getRequestIp(req),
    });

    return jsonNoStore({ user }, 200);
  } catch (err) {
    return handleRouteError('PATCH /api/admin/users/[id] error', err);
  }
}

export async function DELETE(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const csrfError = verifySameOrigin(req);
    if (csrfError) {
      return withNoStore(csrfError);
    }

    const auth = await requireAuth(req, { permission: 'users:manage' });
    if (auth instanceof NextResponse) {
      return withNoStore(auth);
    }

    const { id } = await context.params;
    const deleted = await deleteUserAdmin(id, auth.user, {
      ipAddress: getRequestIp(req),
    });

    return jsonNoStore({ ok: true, id: deleted.id, username: deleted.username }, 200);
  } catch (err) {
    return handleRouteError('DELETE /api/admin/users/[id] error', err);
  }
}
