import { NextResponse } from 'next/server';
import { resetRoleAdmin } from '@/lib/admin';
import { handleRouteError, jsonNoStore, withNoStore } from '@/lib/api-helpers';
import { getRequestIp, requireAuth, verifySameOrigin } from '@/lib/auth';

export const dynamic = 'force-dynamic';

export async function POST(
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
    const role = await resetRoleAdmin(roleCode, auth.user, {
      ipAddress: getRequestIp(req),
    });

    return jsonNoStore({ role }, 200);
  } catch (err) {
    return handleRouteError('POST /api/admin/roles/[code]/reset error', err);
  }
}
