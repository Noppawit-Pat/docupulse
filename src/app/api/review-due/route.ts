import { NextResponse } from 'next/server';
import { handleRouteError, jsonNoStore, withNoStore } from '@/lib/api-helpers';
import { requireAuth } from '@/lib/auth';
import { formatBuddhistDate, todayBangkokIso } from '@/lib/dates';
import { computeAndSyncReviewDueAlerts } from '@/lib/review-due';
import { getAppSettings } from '@/lib/settings';

export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  try {
    const auth = await requireAuth(req, { permission: 'documents:view_active' });
    if (auth instanceof NextResponse) {
      return withNoStore(auth);
    }

    const { searchParams } = new URL(req.url);
    const docTypeFilter = searchParams.get('docType')?.trim() ?? '';
    const categoryFilter = searchParams.get('category')?.trim() ?? '';
    const overdueOnly = ['true', '1'].includes(
      searchParams.get('overdueOnly')?.trim().toLowerCase() ?? ''
    );
    const search = searchParams.get('q')?.trim().toLowerCase() ?? '';

    const [allItems, settings] = await Promise.all([
      computeAndSyncReviewDueAlerts(),
      getAppSettings(),
    ]);

    const filtered = allItems.filter((item) => {
      if (docTypeFilter && item.docType !== docTypeFilter) {
        return false;
      }
      if (categoryFilter && item.category !== categoryFilter) {
        return false;
      }
      if (overdueOnly && !item.isOverdue) {
        return false;
      }
      if (search) {
        const haystack = [
          item.docNumber,
          item.title,
          item.docType,
          item.category,
          item.nextReviewDate,
          item.nextReviewDateTh,
          item.urgencyLabelTh,
        ]
          .join(' ')
          .toLowerCase();
        if (!haystack.includes(search)) {
          return false;
        }
      }
      return true;
    });

    const todayIso = todayBangkokIso();
    return jsonNoStore({
      items: filtered,
      total: filtered.length,
      overdueCount: filtered.filter((item) => item.isOverdue).length,
      reminderDays: settings.reviewReminderDays,
      todayIso,
      todayTh: formatBuddhistDate(todayIso),
    });
  } catch (err) {
    return handleRouteError('GET /api/review-due error', err);
  }
}
