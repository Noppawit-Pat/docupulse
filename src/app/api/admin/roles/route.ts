import { NextResponse } from 'next/server';
import { createRoleAdmin, listRolesAdmin } from '@/lib/admin';
import {
  handleRouteError,
  jsonNoStore,
  parseJsonBody,
  withNoStore,
} from '@/lib/api-helpers';
import { getRequestIp, requireAuth, verifySameOrigin } from '@/lib/auth';
import { hasPermission } from '@/lib/rbac';

export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  try {
    const auth = await requireAuth(req);
    if (auth instanceof NextResponse) {
      return withNoStore(auth);
    }

    if (!hasPermission(auth.user, 'rbac:manage') && !hasPermission(auth.user, 'users:manage')) {
      return withNoStore(
        NextResponse.json(
          { error: 'คุณไม่มีสิทธิ์ดำเนินการในรายการนี้' },
          { status: 403 }
        )
      );
    }

    const result = await listRolesAdmin();
    return jsonNoStore(result, 200);
  } catch (err) {
    return handleRouteError('GET /api/admin/roles error', err);
  }
}

export async function POST(req: Request) {
  try {
    const csrfError = verifySameOrigin(req);
    if (csrfError) {
      return withNoStore(csrfError);
    }

    const auth = await requireAuth(req, { permission: 'rbac:manage' });
    if (auth instanceof NextResponse) {
      return withNoStore(auth);
    }

    const bodyResult = await parseJsonBody(req);
    if (!bodyResult.ok) {
      return bodyResult.response;
    }

    const role = await createRoleAdmin(bodyResult.data, auth.user, {
      ipAddress: getRequestIp(req),
    });

    return jsonNoStore({ role }, 201);
  } catch (err) {
    return handleRouteError('POST /api/admin/roles error', err);
  }
}
