'use client';

import React, { useCallback, useEffect, useState } from 'react';
import {
  ArchiveRestore,
  BookOpen,
  Download,
  Save,
  Settings,
  ShieldAlert,
} from 'lucide-react';
import { useCurrentUser } from '@/components/AppShell';
import { useLanguage } from '@/components/LanguageProvider';
import { useToast } from '@/components/ToastProvider';
import {
  AccessDeniedCard,
  ErrorRetryCard,
  TableSkeleton,
  triggerBlobDownload,
} from '@/components/WorkflowUiShared';
import {
  DEFAULT_APP_SETTINGS,
  DOC_TYPES,
  DOC_TYPE_LABELS,
  type DocType,
} from '@/lib/domain';
import { getDocTypeLabel } from '@/lib/i18n';

export default function SettingsPage() {
  const { hasPerm } = useCurrentUser();
  const { locale, t } = useLanguage();
  const { showToast } = useToast();

  const canManageSettings = hasPerm('settings:manage');
  const canExportBackup = hasPerm('backup:export');

  const [maxUploadSizeMb, setMaxUploadSizeMb] = useState(
    String(DEFAULT_APP_SETTINGS.maxUploadSizeMb)
  );
  const [reminderDaysText, setReminderDaysText] = useState(
    DEFAULT_APP_SETTINGS.reviewReminderDays.join(', ')
  );
  const [retentionYears, setRetentionYears] = useState<Record<DocType, string>>({
    QM: String(DEFAULT_APP_SETTINGS.retentionYears.QM),
    PM: String(DEFAULT_APP_SETTINGS.retentionYears.PM),
    WI: String(DEFAULT_APP_SETTINGS.retentionYears.WI),
    SD: String(DEFAULT_APP_SETTINGS.retentionYears.SD),
    FM: String(DEFAULT_APP_SETTINGS.retentionYears.FM),
    Other: String(DEFAULT_APP_SETTINGS.retentionYears.Other),
  });
  const [updatedAtTh, setUpdatedAtTh] = useState<string | null>(null);

  const [loading, setLoading] = useState(canManageSettings);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [backingUp, setBackingUp] = useState(false);
  const [lastBackupInfo, setLastBackupInfo] = useState<{
    filename: string;
    sha256: string | null;
  } | null>(null);

  const loadSettings = useCallback(async () => {
    if (!canManageSettings) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setErrorMsg(null);
    try {
      const res = await fetch('/api/settings', { cache: 'no-store' });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.settings) {
        setErrorMsg(
          data?.error ?? t('ไม่สามารถโหลดการตั้งค่าระบบได้', 'Unable to load system settings')
        );
      } else {
        const s = data.settings;
        setMaxUploadSizeMb(String(s.maxUploadSizeMb));
        setReminderDaysText(
          Array.isArray(s.reviewReminderDays) ? s.reviewReminderDays.join(', ') : '30, 7, 1'
        );
        const nextRet = {} as Record<DocType, string>;
        for (const docTypeCode of DOC_TYPES) {
          nextRet[docTypeCode] = String(
            s.retentionYears?.[docTypeCode] ?? DEFAULT_APP_SETTINGS.retentionYears[docTypeCode]
          );
        }
        setRetentionYears(nextRet);
        setUpdatedAtTh(s.updatedAtTh ?? null);
      }
    } catch {
      setErrorMsg(
        t(
          'ไม่สามารถเชื่อมต่อเซิร์ฟเวอร์เพื่อโหลดการตั้งค่าได้',
          'Unable to connect to the server to load settings'
        )
      );
    } finally {
      setLoading(false);
    }
  }, [canManageSettings, t]);

  useEffect(() => {
    void loadSettings();
  }, [loadSettings]);

  if (!canManageSettings && !canExportBackup) {
    return <AccessDeniedCard />;
  }

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving || !canManageSettings) return;

    const parsedReminderDays = reminderDaysText
      .split(',')
      .map((s) => Number(s.trim()))
      .filter((n) => Number.isInteger(n) && n >= 1 && n <= 365);

    if (parsedReminderDays.length === 0) {
      showToast({
        title: t('วันแจ้งเตือนไม่ถูกต้อง', 'Invalid reminder days'),
        description: t(
          'กรุณาระบุตัวเลขจำนวนวัน 1–365 คั่นด้วยเครื่องหมายจุลภาค เช่น 30, 7, 1',
          'Enter numbers between 1 and 365 separated by commas, e.g. 30, 7, 1'
        ),
        variant: 'warning',
      });
      return;
    }

    const retentionPayload = {} as Record<DocType, number>;
    for (const docTypeCode of DOC_TYPES) {
      retentionPayload[docTypeCode] = Number(retentionYears[docTypeCode]);
    }

    setSaving(true);
    try {
      const res = await fetch('/api/settings', {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          maxUploadSizeMb: Number(maxUploadSizeMb),
          reviewReminderDays: parsedReminderDays,
          retentionYears: retentionPayload,
        }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        showToast({
          title: t('บันทึกการตั้งค่าไม่สำเร็จ', 'Failed to save settings'),
          description: data?.error ?? t('กรุณาตรวจสอบข้อมูลที่กรอก', 'Please check your inputs'),
          variant: 'error',
        });
        return;
      }
      setUpdatedAtTh(data?.settings?.updatedAtTh ?? null);
      showToast({
        title: t('บันทึกการตั้งค่าระบบสำเร็จ', 'System settings saved'),
        variant: 'success',
      });
    } catch {
      showToast({
        title: t('เชื่อมต่อไม่สำเร็จ', 'Connection error'),
        description: t('ไม่สามารถบันทึกการตั้งค่าได้', 'Unable to save system settings'),
        variant: 'error',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleExportBackup = async () => {
    if (backingUp || !canExportBackup) return;
    setBackingUp(true);
    try {
      const res = await fetch('/api/admin/backup/export', { method: 'POST' });
      if (!res.ok) {
        const err = await res.json().catch(() => null);
        showToast({
          title: t('สำรองข้อมูลไม่สำเร็จ', 'Backup export failed'),
          description: err?.error ?? t('กรุณาลองใหม่อีกครั้ง', 'Please try again'),
          variant: 'error',
        });
        return;
      }
      const disposition = res.headers.get('content-disposition') ?? '';
      const match = /filename="([^"]+)"/.exec(disposition);
      const filename = match?.[1] ?? 'docupulse-backup.zip';
      const sha256 = res.headers.get('x-backup-sha256');
      const blob = await res.blob();
      triggerBlobDownload(blob, filename);
      setLastBackupInfo({ filename, sha256 });
      showToast({
        title: t('สำรองข้อมูลระบบ (.zip) สำเร็จ', 'System backup (.zip) exported'),
        description: filename,
        variant: 'success',
      });
    } catch {
      showToast({
        title: t('เชื่อมต่อไม่สำเร็จ', 'Connection error'),
        description: t('ไม่สามารถสร้างไฟล์สำรองข้อมูลได้', 'Unable to generate backup archive'),
        variant: 'error',
      });
    } finally {
      setBackingUp(false);
    }
  };

  return (
    <div className="space-y-5">
      <section className="dp-glass rounded-2xl p-5 sm:p-6">
        <h1 className="flex items-center gap-2 text-xl font-bold text-[var(--dp-text-primary)] sm:text-2xl">
          <Settings className="h-6 w-6 shrink-0 text-[var(--dp-accent)]" aria-hidden="true" />
          <span>{t('ตั้งค่าระบบและสำรองข้อมูล', 'System Settings & Backup')}</span>
        </h1>
        <p className="mt-1 text-xs text-[var(--dp-text-muted)]">
          {t(
            'ปรับแต่งขนาดไฟล์อัปโหลดสูงสุด วันแจ้งเตือนทบทวน อายุการเก็บรักษาเอกสาร และดาวน์โหลดไฟล์สำรองฐานข้อมูล',
            'Configure max upload limits, periodic review alerts, retention years, and atomic encrypted backups.'
          )}
        </p>
      </section>

      {canManageSettings && (
        <section className="dp-glass rounded-2xl p-5 sm:p-6">
          {loading ? (
            <TableSkeleton rows={4} />
          ) : errorMsg ? (
            <ErrorRetryCard message={errorMsg} onRetry={loadSettings} />
          ) : (
            <form onSubmit={handleSaveSettings} className="space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-sm font-bold text-[var(--dp-text-primary)]">
                  {t('พารามิเตอร์ควบคุมเอกสาร', 'Document Control Parameters')}
                </h2>
                {updatedAtTh && (
                  <span className="dp-tabular text-xs text-[var(--dp-text-muted)]">
                    {t(`แก้ไขล่าสุด: ${updatedAtTh}`, `Last updated: ${updatedAtTh}`)}
                  </span>
                )}
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label
                    htmlFor="setting-max-mb"
                    className="mb-1.5 block text-xs font-semibold text-[var(--dp-text-primary)]"
                  >
                    {t('ขนาดไฟล์อัปโหลดสูงสุด (MB, 1–500)', 'Max Upload File Size (MB, 1–500)')}
                  </label>
                  <input
                    id="setting-max-mb"
                    type="number"
                    min={1}
                    max={500}
                    value={maxUploadSizeMb}
                    onChange={(e) => setMaxUploadSizeMb(e.target.value)}
                    className="dp-input dp-tabular w-full rounded-2xl px-3.5 py-2.5 text-sm"
                  />
                </div>

                <div>
                  <label
                    htmlFor="setting-reminder-days"
                    className="mb-1.5 block text-xs font-semibold text-[var(--dp-text-primary)]"
                  >
                    {t(
                      'แจ้งเตือนล่วงหน้าก่อนครบกำหนดทบทวน (วัน คั่นด้วย ,)',
                      'Advance Review Reminder Days (comma-separated)'
                    )}
                  </label>
                  <input
                    id="setting-reminder-days"
                    type="text"
                    value={reminderDaysText}
                    onChange={(e) => setReminderDaysText(e.target.value)}
                    placeholder={t('เช่น 30, 7, 1', 'e.g. 30, 7, 1')}
                    className="dp-input dp-tabular w-full rounded-2xl px-3.5 py-2.5 text-sm"
                  />
                </div>
              </div>

              <div>
                <h3 className="mb-2.5 text-xs font-bold text-[var(--dp-text-primary)]">
                  {t(
                    'อายุการเก็บรักษาเอกสารหลังยกเลิก ก่อนอนุญาตให้ทำลาย (ปี)',
                    'Post-Cancellation Retention Period Before Destruction (Years)'
                  )}
                </h3>
                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  {DOC_TYPES.map((typeCode) => (
                    <div
                      key={typeCode}
                      className="dp-glass-subtle flex items-center justify-between gap-3 rounded-2xl px-3.5 py-2.5"
                    >
                      <label
                        htmlFor={`ret-${typeCode}`}
                        className="text-xs font-semibold text-[var(--dp-text-primary)]"
                      >
                        {getDocTypeLabel(typeCode, locale, DOC_TYPE_LABELS[typeCode].th)}
                      </label>
                      <input
                        id={`ret-${typeCode}`}
                        type="number"
                        min={1}
                        max={100}
                        value={retentionYears[typeCode]}
                        onChange={(e) =>
                          setRetentionYears((prev) => ({
                            ...prev,
                            [typeCode]: e.target.value,
                          }))
                        }
                        className="dp-input dp-tabular w-20 rounded-xl px-2.5 py-1.5 text-center text-sm"
                      />
                    </div>
                  ))}
                </div>
              </div>

              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={saving}
                  className="dp-btn-primary inline-flex items-center gap-1.5 rounded-2xl px-5 py-2.5 text-xs font-semibold"
                >
                  <Save className="h-4 w-4" aria-hidden="true" />
                  <span>{saving ? t('กำลังบันทึก...', 'Saving...') : t('บันทึกการตั้งค่า', 'Save Settings')}</span>
                </button>
              </div>
            </form>
          )}
        </section>
      )}

      {canExportBackup && (
        <section className="dp-glass rounded-2xl p-5 sm:p-6">
          <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
            <div>
              <h2 className="flex items-center gap-2 text-sm font-bold text-[var(--dp-text-primary)]">
                <ArchiveRestore className="h-5 w-5 text-[var(--dp-accent)]" aria-hidden="true" />
                <span>
                  {t(
                    'สำรองข้อมูลระบบแบบสมบูรณ์ (SQLite Snapshot + ไฟล์เข้ารหัส)',
                    'Atomic System Backup (SQLite Snapshot + Encrypted Files)'
                  )}
                </span>
              </h2>
              <p className="mt-1 text-xs text-[var(--dp-text-muted)]">
                {t(
                  'สร้างไฟล์ `.zip` ด้วยคำสั่ง VACUUM INTO เพื่อความปลอดภัยของฐานข้อมูลขณะมีผู้ใช้งานพร้อมไฟล์เข้ารหัสทั้งหมด',
                  'Generates a `.zip` archive using SQLite VACUUM INTO alongside all encrypted upload files.'
                )}
              </p>
            </div>

            <button
              type="button"
              disabled={backingUp}
              onClick={handleExportBackup}
              className="dp-btn-primary inline-flex shrink-0 items-center gap-2 rounded-2xl px-4 py-2.5 text-xs font-semibold"
            >
              <Download className="h-4 w-4" aria-hidden="true" />
              <span>
                {backingUp
                  ? t('กำลังสร้างไฟล์สำรอง...', 'Creating backup...')
                  : t('สำรองข้อมูลระบบ (.zip)', 'Export Backup (.zip)')}
              </span>
            </button>
          </div>

          <div className="mt-4 flex items-start gap-2.5 rounded-2xl border border-[var(--dp-danger-border)] bg-[var(--dp-danger-bg)] p-3.5 text-xs text-[var(--dp-danger)]">
            <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span>
              {t(
                'หมายเหตุด้านความปลอดภัย: ไฟล์สำรอง `.zip` ไม่ได้บรรจุกุญแจเข้ารหัส `FILE_ENCRYPTION_KEY` กรุณาสำรองไฟล์ `.env` ไว้ในที่ปลอดภัยแยกต่างหากเพื่อใช้กู้คืนไฟล์เอกสาร',
                'Security note: Backup `.zip` archives do not include `FILE_ENCRYPTION_KEY`. Keep your `.env` file backed up separately to decrypt restored files.'
              )}
            </span>
          </div>

          {lastBackupInfo && (
            <div className="dp-glass-subtle mt-3 rounded-2xl px-4 py-2.5 text-xs">
              <div className="font-semibold text-[var(--dp-accent-strong)]">
                {t(`ดาวน์โหลดแล้ว: ${lastBackupInfo.filename}`, `Downloaded: ${lastBackupInfo.filename}`)}
              </div>
              {lastBackupInfo.sha256 && (
                <div className="dp-tabular mt-0.5 break-all font-mono text-xs text-[var(--dp-text-muted)]">
                  SHA-256: {lastBackupInfo.sha256}
                </div>
              )}
            </div>
          )}
        </section>
      )}

      {/* Built-in Quick Manual */}
      <section className="dp-glass rounded-2xl p-5 sm:p-6">
        <h2 className="flex items-center gap-2 text-sm font-bold text-[var(--dp-text-primary)]">
          <BookOpen className="h-5 w-5 text-[var(--dp-info)]" aria-hidden="true" />
          <span>
            {t(
              'คู่มือการใช้งานย่อสำหรับผู้ดูแลระบบและผู้ใช้งาน',
              'Quick Reference Manual for Admins & Staff'
            )}
          </span>
        </h2>
        <div className="mt-4 grid gap-3 sm:grid-cols-2">
          <div className="dp-glass-subtle rounded-2xl p-4 text-xs">
            <h3 className="font-bold text-[var(--dp-text-primary)]">
              {t('1. วงจรชีวิตเอกสาร 9 สถานะ', '1. 9-State Document Lifecycle')}
            </h3>
            <p className="mt-1 leading-relaxed text-[var(--dp-text-muted)]">
              {t(
                'ฉบับร่าง (DRAFT) → รอทบทวน → ทบทวนแล้ว → รออนุมัติ → อนุมัติแล้ว → ใช้งาน (ACTIVE) เมื่อประกาศใช้ฉบับใหม่ ระบบจะยกเลิกฉบับเดิมและสำเนาเดิมให้อัตโนมัติ',
                'DRAFT → PENDING_REVIEW → REVIEWED → PENDING_APPROVED → APPROVED → ACTIVE. Publishing a new revision automatically obsoletes prior revisions and copies.'
              )}
            </p>
          </div>
          <div className="dp-glass-subtle rounded-2xl p-4 text-xs">
            <h3 className="font-bold text-[var(--dp-text-primary)]">
              {t('2. การทำลายเอกสารตามอายุเก็บ', '2. Retention-Gated Destruction')}
            </h3>
            <p className="mt-1 leading-relaxed text-[var(--dp-text-muted)]">
              {t(
                'เอกสารที่ถูกยกเลิก (CANCELLED) จะปลดล็อกปุ่มบันทึกทำลายเมื่อครบอายุปีตามประเภทเอกสาร โดยลบไฟล์เข้ารหัสบนดิสก์และเก็บประวัติการตรวจสอบไว้ถาวร',
                'Cancelled documents unlock destruction only after the configured retention years by type, erasing encrypted disk files while keeping permanent audit trails.'
              )}
            </p>
          </div>
          <div className="dp-glass-subtle rounded-2xl p-4 text-xs">
            <h3 className="font-bold text-[var(--dp-text-primary)]">
              {t('3. สิทธิ์ Role และสิทธิ์ดาวน์โหลด', '3. Roles & Download Access')}
            </h3>
            <p className="mt-1 leading-relaxed text-[var(--dp-text-muted)]">
              {t(
                'กำหนดสิทธิ์รายความสามารถ (22 สิทธิ์) ได้ที่เมนูจัดการสิทธิ์ RBAC และควบคุมสิทธิ์ดาวน์โหลดรายบุคคลที่เมนูจัดการผู้ใช้งาน',
                'Configure all 22 capability permissions under RBAC Management and per-user download flags under User Management.'
              )}
            </p>
          </div>
          <div className="dp-glass-subtle rounded-2xl p-4 text-xs">
            <h3 className="font-bold text-[var(--dp-text-primary)]">
              {t('4. การค้นหาและวันที่ พ.ศ.', '4. Quick Search & Buddhist Calendar')}
            </h3>
            <p className="mt-1 leading-relaxed text-[var(--dp-text-muted)]">
              {t(
                'ทุกหน้าแสดงผลและรับข้อมูลวันที่เป็นปี พ.ศ. รูปแบบ DD/MM/BBBB (เช่น 09/12/2569) และกด Ctrl + K เพื่อค้นหาด่วนได้ตลอดเวลา',
                'All views format and accept Buddhist Era dates (DD/MM/BBBB, e.g. 09/12/2569) with a built-in calendar picker and Ctrl + K quick search.'
              )}
            </p>
          </div>
        </div>
      </section>
    </div>
  );
}
