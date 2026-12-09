import { randomUUID } from 'node:crypto';
import { and, asc, eq, inArray, lte } from 'drizzle-orm';
import { ensureDatabaseReady, getDb } from '@/db';
import { documentRevisions, reviewAlertLogs } from '@/db/schema';
import {
  addDaysIso,
  diffDaysIso,
  formatBuddhistDateTime,
  parseBuddhistDateToIso,
  todayBangkokIso,
} from '@/lib/dates';
import { getAppSettings } from '@/lib/settings';
import {
  toPublicDocumentRevision,
  WorkflowError,
  type PublicDocumentRevision,
} from '@/lib/workflow';

export interface ReviewDueItem extends PublicDocumentRevision {
  daysRemaining: number;
  isOverdue: boolean;
  matchedThresholdDays: number;
  urgencyLabelTh: string;
  alertTriggeredAt: string | null;
  alertTriggeredAtTh: string | null;
}

function resolveMatchedThreshold(daysRemaining: number, reminderDaysAsc: number[]): number {
  if (daysRemaining < 0) {
    return -1;
  }
  for (const threshold of reminderDaysAsc) {
    if (daysRemaining <= threshold) {
      return threshold;
    }
  }
  return reminderDaysAsc[reminderDaysAsc.length - 1] ?? 1;
}

function buildUrgencyLabelTh(daysRemaining: number): string {
  if (daysRemaining < 0) {
    return `เกินกำหนดทบทวน ${Math.abs(daysRemaining)} วัน`;
  }
  if (daysRemaining === 0) {
    return 'ครบกำหนดทบทวนวันนี้';
  }
  return `ใกล้ครบกำหนดทบทวน (อีก ${daysRemaining} วัน)`;
}

/**
 * Evaluates all `ACTIVE` document revisions against `app_settings.reviewReminderDaysJson`
 * and idempotently records per-cycle alert rows in `review_alert_logs` using
 * `ON CONFLICT DO NOTHING` on `UNIQUE(revisionId, thresholdDays, targetReviewDate)`.
 */
export async function computeAndSyncReviewDueAlerts(
  todayIso?: string,
  dataDir?: string
): Promise<ReviewDueItem[]> {
  let effectiveTodayIso: string;
  if (todayIso !== undefined) {
    const normalized = parseBuddhistDateToIso(todayIso);
    if (!normalized) {
      throw new WorkflowError(400, 'รูปแบบวันที่อ้างอิงไม่ถูกต้อง (ตัวอย่าง 09/12/2569)');
    }
    effectiveTodayIso = normalized;
  } else {
    effectiveTodayIso = todayBangkokIso();
  }

  await ensureDatabaseReady(dataDir);
  const db = getDb(dataDir);
  const settings = await getAppSettings(dataDir);

  const reminderDaysAsc = [...settings.reviewReminderDays].sort((a, b) => a - b);
  const maxThreshold = reminderDaysAsc[reminderDaysAsc.length - 1] ?? 30;
  const cutoffIso = addDaysIso(effectiveTodayIso, maxThreshold);

  const dueRows = await db
    .select()
    .from(documentRevisions)
    .where(
      and(
        eq(documentRevisions.status, 'ACTIVE'),
        lte(documentRevisions.nextReviewDate, cutoffIso)
      )
    )
    .orderBy(asc(documentRevisions.nextReviewDate), asc(documentRevisions.docNumber));

  if (dueRows.length === 0) {
    return [];
  }

  const nowIso = new Date().toISOString();
  const candidates = dueRows.map((row) => {
    const daysRemaining = diffDaysIso(effectiveTodayIso, row.nextReviewDate);
    const matchedThresholdDays = resolveMatchedThreshold(daysRemaining, reminderDaysAsc);
    return {
      row,
      daysRemaining,
      isOverdue: daysRemaining < 0,
      matchedThresholdDays,
      targetReviewDate: row.nextReviewDate,
    };
  });

  const existingTriggeredAtByKey = new Map<string, string>();
  const revisionIds = candidates.map((c) => c.row.id);
  const CHUNK_SIZE = 150;

  await db.transaction(async (tx) => {
    for (let i = 0; i < candidates.length; i += CHUNK_SIZE) {
      const chunk = candidates.slice(i, i + CHUNK_SIZE);
      await tx
        .insert(reviewAlertLogs)
        .values(
          chunk.map((c) => ({
            id: randomUUID(),
            revisionId: c.row.id,
            thresholdDays: c.matchedThresholdDays,
            targetReviewDate: c.targetReviewDate,
            triggeredAt: nowIso,
          }))
        )
        .onConflictDoNothing({
          target: [
            reviewAlertLogs.revisionId,
            reviewAlertLogs.thresholdDays,
            reviewAlertLogs.targetReviewDate,
          ],
        });
    }

    for (let i = 0; i < revisionIds.length; i += CHUNK_SIZE) {
      const idChunk = revisionIds.slice(i, i + CHUNK_SIZE);
      const alertRows = await tx
        .select()
        .from(reviewAlertLogs)
        .where(inArray(reviewAlertLogs.revisionId, idChunk));

      for (const alert of alertRows) {
        const key = `${alert.revisionId}:${alert.thresholdDays}:${alert.targetReviewDate}`;
        existingTriggeredAtByKey.set(key, alert.triggeredAt);
      }
    }
  });

  return candidates.map((c) => {
    const key = `${c.row.id}:${c.matchedThresholdDays}:${c.targetReviewDate}`;
    const alertTriggeredAt = existingTriggeredAtByKey.get(key) ?? null;
    return {
      ...toPublicDocumentRevision(c.row),
      daysRemaining: c.daysRemaining,
      isOverdue: c.isOverdue,
      matchedThresholdDays: c.matchedThresholdDays,
      urgencyLabelTh: buildUrgencyLabelTh(c.daysRemaining),
      alertTriggeredAt,
      alertTriggeredAtTh: alertTriggeredAt ? formatBuddhistDateTime(alertTriggeredAt) : null,
    };
  });
}
