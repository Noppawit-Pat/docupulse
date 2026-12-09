import { NextResponse } from 'next/server';
import { createUserAdmin, listUsersAdmin } from '@/lib/admin';
import {
  handleRouteError,
  jsonNoStore,
  parseJsonBody,
  withNoStore,
} from '@/lib/api-helpers';
import { getRequestIp, requireAuth, verifySameOrigin } from '@/lib/auth';

export const dynamic = 'force-dynamic';

function parseOptionalBoolean(raw: string | null): boolean | undefined {
  if (raw === null) return undefined;
  const normalized = raw.trim().toLowerCase();
  if (normalized === 'true' || normalized === '1') return true;
  if (normalized === 'false' || normalized === '0') return false;
  return undefined;
}

export async function GET(req: Request) {
  try {
    const auth = await requireAuth(req, { permission: 'users:manage' });
    if (auth instanceof NextResponse) {
      return withNoStore(auth);
    }

    const { searchParams } = new URL(req.url);
    const items = await listUsersAdmin({
      q: searchParams.get('q') ?? undefined,
      role: searchParams.get('role') ?? undefined,
      isActive: parseOptionalBoolean(searchParams.get('isActive')),
    });

    return jsonNoStore({ users: items, total: items.length });
  } catch (err) {
    return handleRouteError('GET /api/admin/users error', err);
  }
}

export async function POST(req: Request) {
  try {
    const csrfError = verifySameOrigin(req);
    if (csrfError) {
      return withNoStore(csrfError);
    }

    const auth = await requireAuth(req, { permission: 'users:manage' });
    if (auth instanceof NextResponse) {
      return withNoStore(auth);
    }

    const bodyResult = await parseJsonBody(req);
    if (!bodyResult.ok) {
      return bodyResult.response;
    }

    const user = await createUserAdmin(bodyResult.data, auth.user, {
      ipAddress: getRequestIp(req),
    });

    return jsonNoStore({ user }, 201);
  } catch (err) {
    return handleRouteError('POST /api/admin/users error', err);
  }
}
