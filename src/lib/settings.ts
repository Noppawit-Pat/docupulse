import { eq } from 'drizzle-orm';
import { ensureDatabaseReady, getDb } from '@/db';
import { appSettings } from '@/db/schema';
import { writeAuditLogWithDb } from '@/lib/audit';
import type { AuthUser } from '@/lib/auth';
import { formatBuddhistDateTime } from '@/lib/dates';
import { DEFAULT_APP_SETTINGS, DOC_TYPES, type AppSettings, type DocType } from '@/lib/domain';
import { hasPermission } from '@/lib/rbac';
import { formatZodErrorThai, settingsUpdateSchema } from '@/lib/validation';
import { WorkflowError } from '@/lib/workflow';

export interface AppSettingsRecord extends AppSettings {
  updatedById: string | null;
  updatedAt: string;
  updatedAtTh: string;
}

export interface SettingsOperationOptions {
  ipAddress?: string | null;
  dataDir?: string;
}

/**
 * Parses `reviewReminderDaysJson` safely into a deduplicated descending array of positive day offsets.
 */
export function parseReviewReminderDays(raw: string | null | undefined): number[] {
  if (!raw) {
    return [...DEFAULT_APP_SETTINGS.reviewReminderDays];
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      return [...DEFAULT_APP_SETTINGS.reviewReminderDays];
    }
    const valid = Array.from(
      new Set(
        parsed.filter(
          (n): n is number =>
            typeof n === 'number' && Number.isInteger(n) && n >= 1 && n <= 365
        )
      )
    ).sort((a, b) => b - a);
    return valid.length > 0 ? valid : [...DEFAULT_APP_SETTINGS.reviewReminderDays];
  } catch {
    return [...DEFAULT_APP_SETTINGS.reviewReminderDays];
  }
}

/**
 * Parses `retentionYearsJson` safely into a complete `Record<DocType, number>` with default fallbacks.
 */
export function parseRetentionYears(raw: string | null | undefined): Record<DocType, number> {
  const result: Record<DocType, number> = { ...DEFAULT_APP_SETTINGS.retentionYears };
  if (!raw) {
    return result;
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      return result;
    }
    const rec = parsed as Record<string, unknown>;
    for (const docType of DOC_TYPES) {
      const val = rec[docType];
      if (typeof val === 'number' && Number.isInteger(val) && val >= 1 && val <= 100) {
        result[docType] = val;
      }
    }
    return result;
  } catch {
    return result;
  }
}

/**
 * Reads the singleton `app_settings` record (`id = 1`) with safe defaults.
 */
export async function getAppSettings(dataDir?: string): Promise<AppSettingsRecord> {
  await ensureDatabaseReady(dataDir);
  const db = getDb(dataDir);

  const [row] = await db
    .select()
    .from(appSettings)
    .where(eq(appSettings.id, 1))
    .limit(1);

  const nowIso = new Date().toISOString();
  const maxUploadSizeMb =
    row && row.maxUploadSizeMb >= 1 && row.maxUploadSizeMb <= 500
      ? row.maxUploadSizeMb
      : DEFAULT_APP_SETTINGS.maxUploadSizeMb;
  const reviewReminderDays = parseReviewReminderDays(row?.reviewReminderDaysJson);
  const retentionYears = parseRetentionYears(row?.retentionYearsJson);
  const updatedAt = row?.updatedAt ?? nowIso;

  return {
    maxUploadSizeMb,
    reviewReminderDays,
    retentionYears,
    updatedById: row?.updatedById ?? null,
    updatedAt,
    updatedAtTh: formatBuddhistDateTime(updatedAt),
  };
}

/**
 * Validates and persists updates to the singleton `app_settings` row with audit logging.
 */
export async function updateAppSettings(
  input: unknown,
  actor: AuthUser,
  opts?: SettingsOperationOptions
): Promise<AppSettingsRecord> {
  if (!actor.isActive || !hasPermission(actor, 'settings:manage')) {
    throw new WorkflowError(403, 'คุณไม่มีสิทธิ์แก้ไขการตั้งค่าระบบ');
  }

  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    throw new WorkflowError(400, 'รูปแบบข้อมูลคำขอไม่ถูกต้อง');
  }

  const raw = input as Record<string, unknown>;
  if (
    raw.maxUploadSizeMb === undefined &&
    raw.reviewReminderDays === undefined &&
    raw.retentionYears === undefined
  ) {
    throw new WorkflowError(400, 'กรุณาระบุข้อมูลการตั้งค่าที่ต้องการบันทึก');
  }

  await ensureDatabaseReady(opts?.dataDir);
  const db = getDb(opts?.dataDir);
  const nowIso = new Date().toISOString();

  return await db.transaction(async (tx) => {
    const [row] = await tx
      .select()
      .from(appSettings)
      .where(eq(appSettings.id, 1))
      .limit(1);

    const currentUpdatedAt = row?.updatedAt ?? nowIso;
    const current: AppSettingsRecord = {
      maxUploadSizeMb:
        row && row.maxUploadSizeMb >= 1 && row.maxUploadSizeMb <= 500
          ? row.maxUploadSizeMb
          : DEFAULT_APP_SETTINGS.maxUploadSizeMb,
      reviewReminderDays: parseReviewReminderDays(row?.reviewReminderDaysJson),
      retentionYears: parseRetentionYears(row?.retentionYearsJson),
      updatedById: row?.updatedById ?? null,
      updatedAt: currentUpdatedAt,
      updatedAtTh: formatBuddhistDateTime(currentUpdatedAt),
    };

    const mergedCandidate = {
      maxUploadSizeMb:
        raw.maxUploadSizeMb !== undefined ? raw.maxUploadSizeMb : current.maxUploadSizeMb,
      reviewReminderDays:
        raw.reviewReminderDays !== undefined
          ? raw.reviewReminderDays
          : current.reviewReminderDays,
      retentionYears:
        raw.retentionYears !== undefined &&
        typeof raw.retentionYears === 'object' &&
        raw.retentionYears !== null &&
        !Array.isArray(raw.retentionYears)
          ? { ...current.retentionYears, ...(raw.retentionYears as Record<string, unknown>) }
          : raw.retentionYears !== undefined
            ? raw.retentionYears
            : current.retentionYears,
    };

    const parsed = settingsUpdateSchema.safeParse(mergedCandidate);
    if (!parsed.success) {
      throw new WorkflowError(400, formatZodErrorThai(parsed.error));
    }

    const next = parsed.data;

    await tx
      .insert(appSettings)
      .values({
        id: 1,
        maxUploadSizeMb: next.maxUploadSizeMb,
        reviewReminderDaysJson: JSON.stringify(next.reviewReminderDays),
        retentionYearsJson: JSON.stringify(next.retentionYears),
        updatedById: actor.id,
        updatedAt: nowIso,
      })
      .onConflictDoUpdate({
        target: appSettings.id,
        set: {
          maxUploadSizeMb: next.maxUploadSizeMb,
          reviewReminderDaysJson: JSON.stringify(next.reviewReminderDays),
          retentionYearsJson: JSON.stringify(next.retentionYears),
          updatedById: actor.id,
          updatedAt: nowIso,
        },
      });

    await writeAuditLogWithDb(tx, {
      actorId: actor.id,
      actorName: actor.fullName,
      actorRole: actor.role,
      action: 'SETTINGS_UPDATED',
      entityType: 'APP_SETTINGS',
      entityId: '1',
      summary: `อัปเดตการตั้งค่าระบบ (อัปโหลดสูงสุด ${next.maxUploadSizeMb} MB)`,
      metadata: {
        previous: {
          maxUploadSizeMb: current.maxUploadSizeMb,
          reviewReminderDays: current.reviewReminderDays,
          retentionYears: current.retentionYears,
        },
        next,
      },
      ipAddress: opts?.ipAddress ?? null,
      createdAt: nowIso,
    });

    return {
      maxUploadSizeMb: next.maxUploadSizeMb,
      reviewReminderDays: next.reviewReminderDays,
      retentionYears: next.retentionYears,
      updatedById: actor.id,
      updatedAt: nowIso,
      updatedAtTh: formatBuddhistDateTime(nowIso),
    };
  });
}
