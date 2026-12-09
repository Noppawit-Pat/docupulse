import { NextResponse } from 'next/server';
import { handleRouteError, jsonNoStore, withNoStore } from '@/lib/api-helpers';
import { requireAuth } from '@/lib/auth';
import { getAppSettings } from '@/lib/settings';

export const dynamic = 'force-dynamic';

/**
 * Returns non-sensitive operational limits (`maxUploadSizeMb`, `reviewReminderDays`, `retentionYears`)
 * for any authenticated user so document creation, upload validation, and retention countdowns
 * reflect live admin settings without exposing `settings:manage` admin configuration endpoints.
 */
export async function GET(req: Request) {
  try {
    const auth = await requireAuth(req);
    if (auth instanceof NextResponse) {
      return withNoStore(auth);
    }

    const settings = await getAppSettings();
    return jsonNoStore(
      {
        maxUploadSizeMb: settings.maxUploadSizeMb,
        reviewReminderDays: settings.reviewReminderDays,
        retentionYears: settings.retentionYears,
      },
      200
    );
  } catch (err) {
    return handleRouteError('GET /api/settings/limits error', err);
  }
}
