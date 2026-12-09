import { NextResponse } from 'next/server';
import {
  handleRouteError,
  jsonNoStore,
  parseJsonBody,
  withNoStore,
} from '@/lib/api-helpers';
import { getRequestIp, requireAuth, verifySameOrigin } from '@/lib/auth';
import { getAppSettings, updateAppSettings } from '@/lib/settings';

export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  try {
    const auth = await requireAuth(req, { permission: 'settings:manage' });
    if (auth instanceof NextResponse) {
      return withNoStore(auth);
    }

    const settings = await getAppSettings();
    return jsonNoStore({ settings }, 200);
  } catch (err) {
    return handleRouteError('GET /api/settings error', err);
  }
}

export async function PATCH(req: Request) {
  try {
    const csrfError = verifySameOrigin(req);
    if (csrfError) {
      return withNoStore(csrfError);
    }

    const auth = await requireAuth(req, { permission: 'settings:manage' });
    if (auth instanceof NextResponse) {
      return withNoStore(auth);
    }

    const bodyResult = await parseJsonBody(req);
    if (!bodyResult.ok) {
      return bodyResult.response;
    }

    const settings = await updateAppSettings(bodyResult.data, auth.user, {
      ipAddress: getRequestIp(req),
    });

    return jsonNoStore({ settings }, 200);
  } catch (err) {
    return handleRouteError('PATCH /api/settings error', err);
  }
}
