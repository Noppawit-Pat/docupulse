'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { ArchiveX, Lock, Search, ShieldAlert, Trash2, X } from 'lucide-react';
import { useCurrentUser } from '@/components/AppShell';
import { useLanguage } from '@/components/LanguageProvider';
import { StatusPill } from '@/components/StatusPill';
import { useToast } from '@/components/ToastProvider';
import {
  AccessDeniedCard,
  ErrorRetryCard,
  PaginationBar,
  TableSkeleton,
} from '@/components/WorkflowUiShared';
import {
  addYearsIso,
  diffDaysIso,
  formatBuddhistDate,
  toBangkokIsoDate,
  todayBangkokIso,
} from '@/lib/dates';
import { DEFAULT_APP_SETTINGS, type DocType } from '@/lib/domain';
import type { PublicDocumentRevision } from '@/lib/workflow';

export default function CancellationsPage() {
  const { hasPerm, refreshNavCounts } = useCurrentUser();
  const { t } = useLanguage();
  const { showToast } = useToast();

  const canView = hasPerm('documents:view_non_active');
  const canDestroy = hasPerm('documents:destroy');

  const [items, setItems] = useState<PublicDocumentRevision[]>([]);
  const [retentionYears, setRetentionYears] = useState<Record<DocType, number>>(
    DEFAULT_APP_SETTINGS.retentionYears
  );
  const [tab, setTab] = useState<'ALL' | 'CANCELLED' | 'DESTROYED'>('ALL');
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [total, setTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [destroyTarget, setDestroyTarget] = useState<PublicDocumentRevision | null>(null);
  const [destroyNotes, setDestroyNotes] = useState('');
  const [destroying, setDestroying] = useState(false);
  const [modalError, setModalError] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    if (!canView) return;
    setLoading(true);
    setErrorMsg(null);
    try {
      const statusParam = tab === 'ALL' ? 'CANCELLED,DESTROYED' : tab;
      const params = new URLSearchParams({
        status: statusParam,
        page: String(page),
        pageSize: String(pageSize),
      });
      if (q.trim()) params.set('q', q.trim());

      const [docsRes, limitsRes] = await Promise.all([
        fetch(`/api/documents?${params.toString()}`, {
          cache: 'no-store',
        }),
        fetch('/api/settings/limits', { cache: 'no-store' }),
      ]);
      const docsData = await docsRes.json().catch(() => null);
      if (!docsRes.ok || !docsData) {
        setErrorMsg(
          docsData?.error ??
            t('ไม่สามารถโหลดรายการเอกสารยกเลิกและทำลายได้', 'Unable to load cancelled & destroyed documents')
        );
        setItems([]);
      } else {
        setItems(Array.isArray(docsData.items) ? docsData.items : []);
        setTotal(Number(docsData.total ?? 0));
        setTotalPages(Math.max(1, Number(docsData.totalPages ?? 1)));
      }

      if (limitsRes.ok) {
        const limitsData = await limitsRes.json().catch(() => null);
        if (limitsData?.retentionYears) {
          setRetentionYears(limitsData.retentionYears as Record<DocType, number>);
        }
      }
    } catch {
      setErrorMsg(
        t(
          'ไม่สามารถเชื่อมต่อเซิร์ฟเวอร์เพื่อโหลดข้อมูลการยกเลิกและทำลายได้',
          'Unable to connect to the server to load retention data'
        )
      );
      setItems([]);
    } finally {
      setLoading(false);
    }
  }, [canView, tab, page, pageSize, q, t]);

  useEffect(() => {
    const t = window.setTimeout(() => {
      void loadData();
    }, 100);
    return () => window.clearTimeout(t);
  }, [loadData]);

  if (!canView) {
    return <AccessDeniedCard />;
  }

  const todayIso = todayBangkokIso();

  const computeRetentionInfo = (doc: PublicDocumentRevision) => {
    const years =
      retentionYears[doc.docType as DocType] ?? DEFAULT_APP_SETTINGS.retentionYears.Other;
    const cancelledIso = toBangkokIsoDate(doc.cancelledAt ?? doc.lastEditedAt);
    if (!cancelledIso) {
      return {
        years,
        eligibleDateTh: '—',
        isEligible: false,
        daysRemaining: null as number | null,
      };
    }
    const eligibleIso = addYearsIso(cancelledIso, years);
    const daysRemaining = diffDaysIso(todayIso, eligibleIso);
    return {
      years,
      eligibleDateTh: formatBuddhistDate(eligibleIso),
      isEligible: todayIso >= eligibleIso,
      daysRemaining,
    };
  };

  const handleConfirmDestroy = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!destroyTarget || destroying) return;
    setDestroying(true);
    setModalError(null);
    try {
      const res = await fetch(
        `/api/documents/${encodeURIComponent(destroyTarget.id)}/destroy`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ notes: destroyNotes.trim() || undefined }),
        }
      );
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        setModalError(data?.error ?? t('ไม่สามารถบันทึกการทำลายเอกสารได้', 'Failed to record destruction'));
        return;
      }
      showToast({
        title: t('บันทึกทำลายเอกสาร (DESTROYED) สำเร็จ', 'Document marked DESTROYED'),
        description: `${destroyTarget.docNumber} Rev ${destroyTarget.revisionNo}`,
        variant: 'success',
      });
      setDestroyTarget(null);
      setDestroyNotes('');
      void refreshNavCounts();
      await loadData();
    } catch {
      setModalError(
        t(
          'ไม่สามารถเชื่อมต่อเซิร์ฟเวอร์เพื่อดำเนินการทำลายเอกสารได้',
          'Unable to connect to the server to confirm destruction'
        )
      );
    } finally {
      setDestroying(false);
    }
  };

  return (
    <div className="space-y-5">
      <section className="dp-glass flex flex-col justify-between gap-4 rounded-2xl p-5 sm:flex-row sm:items-center sm:p-6">
        <div className="min-w-0">
          <h1 className="flex items-center gap-2 text-xl font-bold text-[var(--dp-text-primary)] sm:text-2xl">
            <ArchiveX className="h-6 w-6 shrink-0 text-[var(--dp-danger)]" aria-hidden="true" />
            <span>{t('บันทึกยกเลิกและทำลายเอกสาร', 'Cancellations & Retention Destruction')}</span>
          </h1>
          <p className="mt-1 text-xs text-[var(--dp-text-muted)]">
            {t(
              'แสดงเอกสารที่ยกเลิกแล้วพร้อมนับถอยหลังอายุการเก็บรักษาตามประเภทเอกสาร และล็อกคำสั่งทำลายจนกว่าจะครบกำหนด',
              'Cancelled documents with retention countdown by type. Destruction remains locked until retention period expires.'
            )}
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          {(['ALL', 'CANCELLED', 'DESTROYED'] as const).map((key) => (
            <button
              key={key}
              type="button"
              onClick={() => {
                setTab(key);
                setPage(1);
              }}
              className={`rounded-xl border px-3 py-1.5 text-xs font-semibold transition ${
                tab === key
                  ? 'border-[var(--dp-accent)] bg-[var(--dp-accent-soft)] text-[var(--dp-accent-strong)]'
                  : 'border-[var(--dp-glass-border)] bg-[var(--dp-glass-subtle)] text-[var(--dp-text-secondary)]'
              }`}
            >
              {key === 'ALL'
                ? t('ทั้งหมด', 'All')
                : key === 'CANCELLED'
                  ? t('รอครบกำหนดทำลาย', 'Awaiting Retention')
                  : t('ทำลายแล้ว', 'Destroyed')}
            </button>
          ))}
        </div>
      </section>

      <section className="dp-glass overflow-hidden rounded-2xl">
        <div className="border-b border-[var(--dp-glass-border)] p-4 sm:px-5">
          <div className="relative w-full max-w-sm">
            <Search
              className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--dp-text-muted)]"
              aria-hidden="true"
            />
            <input
              type="text"
              value={q}
              onChange={(e) => {
                setQ(e.target.value);
                setPage(1);
              }}
              aria-label={t('ค้นหาเอกสารยกเลิกและทำลาย', 'Search cancelled and destroyed documents')}
              placeholder={t(
                'ค้นหาเลขที่เอกสาร, ชื่อเอกสาร, หมวดหมู่...',
                'Search doc no., title, category...'
              )}
              className="dp-input w-full rounded-2xl py-2 pl-10 pr-3.5 text-xs sm:text-sm"
            />
          </div>
        </div>

        {loading ? (
          <TableSkeleton />
        ) : errorMsg ? (
          <ErrorRetryCard message={errorMsg} onRetry={loadData} />
        ) : items.length === 0 ? (
          <div className="p-10 text-center text-xs text-[var(--dp-text-muted)]">
            {t('ไม่พบเอกสารในรายการยกเลิกหรือทำลาย', 'No cancelled or destroyed documents found')}
          </div>
        ) : (
          <>
            <div className="dp-table-sticky overflow-x-auto">
              <table className="w-full min-w-[900px] border-collapse text-left text-xs sm:text-[13px]">
                <thead>
                  <tr
                    className="border-b border-[var(--dp-glass-border)] text-xs font-bold text-[var(--dp-text-secondary)]"
                    style={{ backgroundColor: 'var(--dp-table-header)' }}
                  >
                    <th className="px-4 py-3.5">{t('เลขที่เอกสาร / Rev', 'Doc No. / Rev')}</th>
                    <th className="px-4 py-3.5">{t('ชื่อเอกสาร', 'Document Title')}</th>
                    <th className="px-4 py-3.5">{t('ประเภท (อายุเก็บ)', 'Type (Retention)')}</th>
                    <th className="px-4 py-3.5">{t('วันที่ยกเลิก (พ.ศ.)', 'Cancelled Date (B.E.)')}</th>
                    <th className="px-4 py-3.5">{t('ครบกำหนดทำลาย', 'Destruction Eligibility')}</th>
                    <th className="px-4 py-3.5">{t('สถานะ', 'Status')}</th>
                    <th className="px-4 py-3.5 text-right">{t('ดำเนินการ', 'Action')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--dp-glass-border)]">
                  {items.map((doc) => {
                    const retention = computeRetentionInfo(doc);
                    return (
                      <tr key={doc.id} className="transition hover:bg-[var(--dp-table-row-hover)]">
                        <td className="px-4 py-3.5">
                          <Link
                            href={`/documents/${doc.id}`}
                            className="dp-tabular inline-flex items-center gap-1.5 font-bold text-[var(--dp-accent-strong)] hover:underline"
                          >
                            <span>{doc.docNumber}</span>
                            <span className="text-xs font-semibold text-[var(--dp-text-muted)]">
                              Rev {doc.revisionNo}
                            </span>
                          </Link>
                        </td>
                        <td className="max-w-xs px-4 py-3.5 font-medium text-[var(--dp-text-primary)]">
                          {doc.title}
                        </td>
                        <td className="dp-tabular px-4 py-3.5 text-[var(--dp-text-secondary)]">
                          {doc.docType} ({t(`${retention.years} ปี`, `${retention.years} yr`)})
                        </td>
                        <td className="dp-tabular px-4 py-3.5 text-[var(--dp-text-muted)]">
                          {doc.cancelledAtTh || '—'}
                        </td>
                        <td className="px-4 py-3.5">
                          {doc.status === 'DESTROYED' ? (
                            <span className="dp-tabular text-xs font-semibold text-[var(--dp-text-muted)]">
                              {t(`ทำลายเมื่อ ${doc.destroyedAtTh}`, `Destroyed ${doc.destroyedAtTh}`)}
                            </span>
                          ) : (
                            <div>
                              <div className="dp-tabular font-bold text-[var(--dp-text-primary)]">
                                {t(
                                  `ครบกำหนดทำลายวันที่ ${retention.eligibleDateTh}`,
                                  `Eligible on ${retention.eligibleDateTh}`
                                )}
                              </div>
                              {retention.daysRemaining !== null && (
                                <span
                                  className={`dp-tabular text-xs font-semibold ${
                                    retention.isEligible
                                      ? 'text-[var(--dp-accent-strong)]'
                                      : 'text-[var(--dp-danger)]'
                                  }`}
                                >
                                  {retention.isEligible
                                    ? t('ครบกำหนดทำลายแล้ว', 'Retention period completed')
                                    : t(
                                        `เหลือระยะเวลาเก็บรักษาอีก ${retention.daysRemaining} วัน`,
                                        `${retention.daysRemaining} day(s) remaining`
                                      )}
                                </span>
                              )}
                            </div>
                          )}
                        </td>
                        <td className="px-4 py-3.5">
                          <StatusPill status={doc.status} />
                        </td>
                        <td className="px-4 py-3.5 text-right">
                          {doc.status === 'CANCELLED' && canDestroy ? (
                            <button
                              type="button"
                              disabled={!retention.isEligible}
                              onClick={() => {
                                setDestroyTarget(doc);
                                setDestroyNotes('');
                                setModalError(null);
                              }}
                              className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold transition ${
                                retention.isEligible
                                  ? 'border border-[var(--dp-danger)] bg-[var(--dp-danger)] text-white hover:brightness-105'
                                  : 'cursor-not-allowed border border-[var(--dp-glass-border)] bg-[var(--dp-glass-subtle)] text-[var(--dp-text-muted)] opacity-60'
                              }`}
                            >
                              {retention.isEligible ? (
                                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                              ) : (
                                <Lock className="h-3.5 w-3.5" aria-hidden="true" />
                              )}
                              <span>{t('บันทึกทำลาย (DESTROYED)', 'Destroy (DESTROYED)')}</span>
                            </button>
                          ) : (
                            <Link
                              href={`/documents/${doc.id}`}
                              className="dp-glass-subtle rounded-xl px-3 py-1.5 text-xs font-semibold text-[var(--dp-text-primary)]"
                            >
                              {t('ดูหลักฐาน', 'View Evidence')}
                            </Link>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <PaginationBar
              page={page}
              totalPages={totalPages}
              total={total}
              pageSize={pageSize}
              onPageChange={setPage}
              onPageSizeChange={(nextSize) => {
                setPageSize(nextSize);
                setPage(1);
              }}
            />
          </>
        )}
      </section>

      {destroyTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          style={{ backgroundColor: 'var(--dp-backdrop)' }}
          onClick={() => setDestroyTarget(null)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label={t('ยืนยันการบันทึกทำลายเอกสาร', 'Confirm document destruction')}
            onClick={(e) => e.stopPropagation()}
            className="dp-glass-elevated w-full max-w-lg rounded-2xl p-6"
          >
            <div className="flex items-start justify-between gap-3 border-b border-[var(--dp-glass-border)] pb-3">
              <div className="flex items-center gap-2.5">
                <ShieldAlert className="h-5 w-5 shrink-0 text-[var(--dp-danger)]" aria-hidden="true" />
                <h2 className="text-base font-bold text-[var(--dp-text-primary)]">
                  {t('ยืนยันการทำลายเอกสาร (DESTROYED)', 'Confirm Destruction (DESTROYED)')}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setDestroyTarget(null)}
                aria-label={t('ปิดหน้าต่าง', 'Close dialog')}
                className="rounded-xl p-1 text-[var(--dp-text-muted)]"
              >
                <X className="h-5 w-5" aria-hidden="true" />
              </button>
            </div>

            <form onSubmit={handleConfirmDestroy} className="mt-4 space-y-4">
              <div className="rounded-2xl border border-[var(--dp-danger-border)] bg-[var(--dp-danger-bg)] p-3.5 text-xs leading-relaxed text-[var(--dp-danger)]">
                {t(
                  'คำเตือน: การบันทึกทำลายเอกสารจะลบไฟล์ต้นฉบับที่เข้ารหัสบนดิสก์อย่างถาวร และไม่สามารถกู้คืนไฟล์ได้ (ข้อมูลทะเบียนเอกสาร ค่าแฮช SHA-256 และประวัติการตรวจสอบยังคงเก็บรักษาไว้ตลอดไป)',
                  'Warning: Recording destruction permanently deletes the encrypted source file from disk and cannot be undone (registry metadata, SHA-256 hash, and audit history remain preserved).'
                )}
              </div>

              {modalError && (
                <div className="rounded-2xl border border-[var(--dp-danger-border)] bg-[var(--dp-danger-bg)] px-3.5 py-2.5 text-xs font-semibold text-[var(--dp-danger)]">
                  {modalError}
                </div>
              )}

              <div>
                <label className="mb-1.5 block text-xs font-semibold text-[var(--dp-text-primary)]">
                  {t('หมายเหตุหรือวิธีการทำลาย (ถ้ามี)', 'Destruction Notes / Method (Optional)')}
                </label>
                <textarea
                  rows={3}
                  value={destroyNotes}
                  onChange={(e) => setDestroyNotes(e.target.value)}
                  placeholder={t(
                    'เช่น ครบอายุการเก็บรักษาตามนโยบายคุณภาพ อนุมัติทำลายแล้ว',
                    'e.g. Retention period completed per quality policy, approved for destruction'
                  )}
                  className="dp-input w-full rounded-2xl px-3.5 py-2 text-sm"
                />
              </div>

              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setDestroyTarget(null)}
                  className="dp-glass-subtle rounded-xl px-4 py-2 text-xs font-semibold text-[var(--dp-text-primary)]"
                >
                  {t('ยกเลิก', 'Cancel')}
                </button>
                <button
                  type="submit"
                  disabled={destroying}
                  className="rounded-xl bg-[var(--dp-danger)] px-4 py-2 text-xs font-semibold text-white transition hover:brightness-105 disabled:opacity-60"
                >
                  {destroying
                    ? t('กำลังทำลายไฟล์...', 'Destroying file...')
                    : t('ยืนยันลบไฟล์และบันทึกทำลาย', 'Confirm Delete & Destroy')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
