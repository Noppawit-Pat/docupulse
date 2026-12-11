'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { BellRing, CheckCircle2, GitBranchPlus, Search, X } from 'lucide-react';
import { useCurrentUser } from '@/components/AppShell';
import { BuddhistDateInput } from '@/components/BuddhistDateInput';
import { useLanguage } from '@/components/LanguageProvider';
import { useToast } from '@/components/ToastProvider';
import { AccessDeniedCard, ErrorRetryCard, TableSkeleton } from '@/components/WorkflowUiShared';
import { addYearsIso } from '@/lib/dates';
import { DOC_CATEGORIES, DOC_TYPES, DOC_TYPE_LABELS } from '@/lib/domain';
import { getDocTypeLabel } from '@/lib/i18n';

interface ReviewDueItem {
  id: string;
  docNumber: string;
  title: string;
  revisionNo: string;
  docType: string;
  category: string;
  effectiveDate: string;
  effectiveDateTh: string;
  nextReviewDate: string;
  nextReviewDateTh: string;
  daysRemaining: number;
  isOverdue: boolean;
  urgencyLabelTh: string;
  alertTriggeredAtTh: string | null;
}

export default function ReviewDuePage() {
  const router = useRouter();
  const { hasPerm, refreshNavCounts } = useCurrentUser();
  const { locale, t } = useLanguage();
  const { showToast } = useToast();

  const canView = hasPerm('documents:view_active');
  const canConfirmContinue = hasPerm('documents:confirm_continue');
  const canRevise = hasPerm('documents:revise');

  const [q, setQ] = useState('');
  const [docType, setDocType] = useState('');
  const [category, setCategory] = useState('');
  const [overdueOnly, setOverdueOnly] = useState(false);

  const [items, setItems] = useState<ReviewDueItem[]>([]);
  const [overdueCount, setOverdueCount] = useState(0);
  const [reminderDays, setReminderDays] = useState<number[]>([30, 7, 1]);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [confirmTarget, setConfirmTarget] = useState<ReviewDueItem | null>(null);
  const [nextReviewDate, setNextReviewDate] = useState('');
  const [comment, setComment] = useState('');
  const [modalError, setModalError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const loadReviewDue = useCallback(async () => {
    if (!canView) return;
    setLoading(true);
    setErrorMsg(null);
    try {
      const params = new URLSearchParams();
      if (q.trim()) params.set('q', q.trim());
      if (docType) params.set('docType', docType);
      if (category) params.set('category', category);
      if (overdueOnly) params.set('overdueOnly', 'true');

      const res = await fetch(`/api/review-due?${params.toString()}`, { cache: 'no-store' });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data) {
        setErrorMsg(
          data?.error ?? t('ไม่สามารถโหลดรายการครบกำหนดทบทวนได้', 'Unable to load review-due list')
        );
        setItems([]);
      } else {
        setItems(Array.isArray(data.items) ? data.items : []);
        setOverdueCount(Number(data.overdueCount ?? 0));
        if (Array.isArray(data.reminderDays)) {
          setReminderDays(data.reminderDays as number[]);
        }
      }
    } catch {
      setErrorMsg(
        t(
          'ไม่สามารถเชื่อมต่อเซิร์ฟเวอร์เพื่อโหลดรายการครบกำหนดทบทวนได้',
          'Unable to connect to the server to load review-due documents'
        )
      );
      setItems([]);
    } finally {
      setLoading(false);
    }
  }, [canView, q, docType, category, overdueOnly, t]);

  useEffect(() => {
    const t = window.setTimeout(() => {
      void loadReviewDue();
    }, 100);
    return () => window.clearTimeout(t);
  }, [loadReviewDue]);

  if (!canView) {
    return <AccessDeniedCard />;
  }

  const openConfirmModal = (item: ReviewDueItem) => {
    setConfirmTarget(item);
    try {
      setNextReviewDate(addYearsIso(item.nextReviewDate, 1));
    } catch {
      setNextReviewDate('');
    }
    setComment('');
    setModalError(null);
  };

  const handleConfirmSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!confirmTarget || busyId) return;

    if (!nextReviewDate) {
      setModalError(
        t('กรุณาระบุวันที่ทบทวนเอกสารครั้งถัดไป', 'Please select the next review date')
      );
      return;
    }
    if (nextReviewDate <= confirmTarget.effectiveDate) {
      setModalError(
        t(
          'วันครบกำหนดทบทวนต้องมากกว่าวันที่เริ่มใช้เอกสาร',
          'Next review date must be after the effective date'
        )
      );
      return;
    }

    setBusyId(confirmTarget.id);
    setModalError(null);
    try {
      const res = await fetch(
        `/api/documents/${encodeURIComponent(confirmTarget.id)}/transition`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            targetAction: 'CONFIRM_NO_CHANGE',
            nextReviewDate,
            comment: comment.trim() || undefined,
          }),
        }
      );
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        setModalError(data?.error ?? t('ไม่สามารถยืนยันคงใช้เอกสารต่อได้', 'Failed to confirm continued use'));
        return;
      }
      showToast({
        title: t('ยืนยันคงใช้เอกสารต่อแล้ว', 'Continued use confirmed'),
        description: `${confirmTarget.docNumber} Rev ${confirmTarget.revisionNo}`,
        variant: 'success',
      });
      setConfirmTarget(null);
      void refreshNavCounts();
      await loadReviewDue();
    } catch {
      setModalError(
        t('ไม่สามารถเชื่อมต่อเซิร์ฟเวอร์เพื่อบันทึกข้อมูลได้', 'Unable to connect to the server')
      );
    } finally {
      setBusyId(null);
    }
  };

  const handleOpenRevision = async (item: ReviewDueItem) => {
    if (busyId) return;
    setBusyId(item.id);
    try {
      const res = await fetch(`/api/documents/${encodeURIComponent(item.id)}/revise`, {
        method: 'POST',
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.document?.id) {
        showToast({
          title: t('เปิด Revision ใหม่ไม่สำเร็จ', 'Failed to create new revision'),
          description:
            data?.error ?? t('กรุณาตรวจสอบว่าไม่มีฉบับร่างค้างอยู่', 'Ensure no draft revision exists'),
          variant: 'error',
        });
        return;
      }
      showToast({
        title: t('เปิด Revision ใหม่สำเร็จ', 'New revision created'),
        description: `${item.docNumber} Rev ${data.document.revisionNo}`,
        variant: 'success',
      });
      void refreshNavCounts();
      router.push(`/documents/${data.document.id}`);
    } catch {
      showToast({
        title: t('เชื่อมต่อไม่สำเร็จ', 'Connection error'),
        description: t('ไม่สามารถเปิด Revision ใหม่ได้', 'Unable to create new revision'),
        variant: 'error',
      });
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-5">
      <section className="dp-glass flex flex-col justify-between gap-4 rounded-2xl p-5 sm:flex-row sm:items-center sm:p-6">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="flex items-center gap-2 text-xl font-bold text-[var(--dp-text-primary)] sm:text-2xl">
              <BellRing className="h-6 w-6 shrink-0 text-[var(--dp-danger)]" aria-hidden="true" />
              <span>{t('เอกสารครบกำหนดทบทวน', 'Documents Due for Review')}</span>
            </h1>
            <span className="dp-tabular rounded-full border border-[var(--dp-glass-border)] bg-[var(--dp-glass-subtle)] px-2.5 py-0.5 text-xs font-semibold text-[var(--dp-accent-strong)]">
              {t(`แจ้งเตือนล่วงหน้า ${reminderDays.join(', ')} วัน`, `Alerts: ${reminderDays.join(', ')} days`)}
            </span>
          </div>
          <p className="mt-1 text-xs text-[var(--dp-text-muted)]">
            {t(
              'ตรวจสอบเอกสาร ACTIVE ที่ใกล้ครบกำหนดหรือเกินกำหนดทบทวน เพื่อยืนยันคงใช้ต่อหรือเปิด Revision ใหม่',
              'Inspect active documents approaching or past review due date to confirm continued use or open a new revision.'
            )}
          </p>
        </div>

        <div className="flex items-center gap-3">
          <div className="dp-glass-subtle rounded-2xl px-4 py-2 text-center">
            <div className="text-xs font-semibold text-[var(--dp-text-muted)]">
              {t('เกินกำหนด', 'Overdue')}
            </div>
            <div className="dp-tabular text-lg font-extrabold text-[var(--dp-danger)]">
              {overdueCount}
            </div>
          </div>
          <div className="dp-glass-subtle rounded-2xl px-4 py-2 text-center">
            <div className="text-xs font-semibold text-[var(--dp-text-muted)]">
              {t('ทั้งหมดในรอบเตือน', 'In Window')}
            </div>
            <div className="dp-tabular text-lg font-extrabold text-[var(--dp-text-primary)]">
              {items.length}
            </div>
          </div>
        </div>
      </section>

      <section className="dp-glass rounded-2xl p-4 sm:p-5">
        <div className="grid gap-3 md:grid-cols-12">
          <div className="relative md:col-span-5">
            <Search
              className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--dp-text-muted)]"
              aria-hidden="true"
            />
            <input
              type="text"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              aria-label={t('ค้นหาเอกสารครบกำหนดทบทวน', 'Search review-due documents')}
              placeholder={t('ค้นหาเลขที่เอกสาร, ชื่อเอกสาร...', 'Search doc no., title...')}
              className="dp-input w-full rounded-2xl py-2 pl-10 pr-3.5 text-xs sm:text-sm"
            />
          </div>

          <div className="md:col-span-2">
            <select
              value={docType}
              onChange={(e) => setDocType(e.target.value)}
              aria-label={t('กรองตามประเภทเอกสาร', 'Filter by document type')}
              className="dp-input w-full rounded-2xl px-3 py-2 text-xs sm:text-sm"
            >
              <option value="">{t('ทุกประเภท', 'All types')}</option>
              {DOC_TYPES.map((code) => (
                <option key={code} value={code}>
                  {getDocTypeLabel(code, locale, DOC_TYPE_LABELS[code].th)}
                </option>
              ))}
            </select>
          </div>

          <div className="md:col-span-3">
            <select
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              aria-label={t('กรองตามหมวดหมู่', 'Filter by category')}
              className="dp-input w-full rounded-2xl px-3 py-2 text-xs sm:text-sm"
            >
              <option value="">{t('ทุกหมวดหมู่', 'All categories')}</option>
              {DOC_CATEGORIES.map((cat) => (
                <option key={cat} value={cat}>
                  {cat}
                </option>
              ))}
            </select>
          </div>

          <label className="dp-glass-subtle flex cursor-pointer items-center justify-center gap-2 rounded-2xl px-3 py-2 text-xs font-semibold text-[var(--dp-text-primary)] md:col-span-2">
            <input
              type="checkbox"
              checked={overdueOnly}
              onChange={(e) => setOverdueOnly(e.target.checked)}
              className="accent-[var(--dp-danger)]"
            />
            <span>{t('เฉพาะเกินกำหนด', 'Overdue only')}</span>
          </label>
        </div>
      </section>

      <section className="dp-glass overflow-hidden rounded-2xl">
        {loading ? (
          <TableSkeleton />
        ) : errorMsg ? (
          <ErrorRetryCard message={errorMsg} onRetry={loadReviewDue} />
        ) : items.length === 0 ? (
          <div className="p-10 text-center">
            <CheckCircle2 className="mx-auto h-10 w-10 text-[var(--dp-accent)]" aria-hidden="true" />
            <h2 className="mt-3 text-sm font-bold text-[var(--dp-text-primary)]">
              {t('ไม่มีเอกสารครบกำหนดทบทวนในขณะนี้', 'No documents due for review')}
            </h2>
          </div>
        ) : (
          <div className="dp-table-sticky overflow-x-auto">
            <table className="w-full min-w-[880px] border-collapse text-left text-xs sm:text-[13px]">
              <thead>
                <tr
                  className="border-b border-[var(--dp-glass-border)] text-xs font-bold text-[var(--dp-text-secondary)]"
                  style={{ backgroundColor: 'var(--dp-table-header)' }}
                >
                  <th className="px-4 py-3.5">{t('เลขที่เอกสาร / Rev', 'Doc No. / Rev')}</th>
                  <th className="px-4 py-3.5">{t('ชื่อเอกสาร', 'Document Title')}</th>
                  <th className="px-4 py-3.5">{t('ประเภท / หมวดหมู่', 'Type / Category')}</th>
                  <th className="px-4 py-3.5">{t('ครบกำหนดทบทวน (พ.ศ.)', 'Review Due (B.E.)')}</th>
                  <th className="px-4 py-3.5">{t('ความเร่งด่วน', 'Urgency')}</th>
                  <th className="px-4 py-3.5 text-right">{t('ดำเนินการ', 'Action')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--dp-glass-border)]">
                {items.map((item) => (
                  <tr key={item.id} className="transition hover:bg-[var(--dp-table-row-hover)]">
                    <td className="px-4 py-3.5">
                      <Link
                        href={`/documents/${item.id}`}
                        className="dp-tabular font-bold text-[var(--dp-accent-strong)] hover:underline"
                      >
                        {item.docNumber} Rev {item.revisionNo}
                      </Link>
                    </td>
                    <td className="max-w-xs px-4 py-3.5 font-medium text-[var(--dp-text-primary)]">
                      {item.title}
                    </td>
                    <td className="px-4 py-3.5 text-[var(--dp-text-secondary)]">
                      {item.docType} · {item.category}
                    </td>
                    <td className="dp-tabular px-4 py-3.5 font-semibold text-[var(--dp-text-primary)]">
                      {item.nextReviewDateTh}
                    </td>
                    <td className="px-4 py-3.5">
                      <span
                        className={`rounded-full px-2.5 py-0.5 text-xs font-bold ${
                          item.isOverdue
                            ? 'bg-[var(--dp-danger-bg)] text-[var(--dp-danger)]'
                            : 'bg-[var(--dp-warning-bg)] text-[var(--dp-warning)]'
                        }`}
                      >
                        {locale === 'en'
                          ? item.isOverdue
                            ? `Overdue ${Math.abs(item.daysRemaining)}d`
                            : `Due in ${item.daysRemaining}d`
                          : item.urgencyLabelTh}
                      </span>
                    </td>
                    <td className="px-4 py-3.5 text-right">
                      <div className="inline-flex flex-wrap justify-end gap-2">
                        {canConfirmContinue && (
                          <button
                            type="button"
                            disabled={busyId !== null}
                            onClick={() => openConfirmModal(item)}
                            className="dp-glass-subtle inline-flex items-center gap-1 rounded-xl px-2.5 py-1.5 text-xs font-semibold text-[var(--dp-accent-strong)] hover:border-[var(--dp-accent)]"
                          >
                            <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>{t('ยืนยันคงใช้ต่อ', 'Confirm No Change')}</span>
                          </button>
                        )}
                        {canRevise && (
                          <button
                            type="button"
                            disabled={busyId !== null}
                            onClick={() => void handleOpenRevision(item)}
                            className="dp-btn-primary inline-flex items-center gap-1 rounded-xl px-2.5 py-1.5 text-xs font-semibold"
                          >
                            <GitBranchPlus className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>{t('เปิด Revision ใหม่', 'New Revision')}</span>
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {confirmTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          style={{ backgroundColor: 'var(--dp-backdrop)' }}
          onClick={() => setConfirmTarget(null)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label={t('ยืนยันคงใช้เอกสารต่อ', 'Confirm continued use')}
            onClick={(e) => e.stopPropagation()}
            className="dp-glass-elevated w-full max-w-lg rounded-2xl p-6"
          >
            <div className="flex items-center justify-between border-b border-[var(--dp-glass-border)] pb-3">
              <div>
                <h2 className="text-base font-bold text-[var(--dp-text-primary)]">
                  {t('ยืนยันคงใช้เอกสารต่อ (ไม่แก้ไขเนื้อหา)', 'Confirm Continued Use (No Change)')}
                </h2>
                <p className="dp-tabular text-xs text-[var(--dp-accent-strong)]">
                  {confirmTarget.docNumber} Rev {confirmTarget.revisionNo} — {confirmTarget.title}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setConfirmTarget(null)}
                aria-label={t('ปิดหน้าต่าง', 'Close dialog')}
                className="rounded-xl p-1 text-[var(--dp-text-muted)]"
              >
                <X className="h-5 w-5" aria-hidden="true" />
              </button>
            </div>

            <form onSubmit={handleConfirmSubmit} className="mt-4 space-y-4">
              {modalError && (
                <div className="rounded-2xl border border-[var(--dp-danger-border)] bg-[var(--dp-danger-bg)] px-3.5 py-2.5 text-xs font-semibold text-[var(--dp-danger)]">
                  {modalError}
                </div>
              )}

              <BuddhistDateInput
                label={t('กำหนดวันที่ทบทวนครั้งถัดไป', 'Next Review Date')}
                valueIso={nextReviewDate}
                onChangeIso={setNextReviewDate}
                required
              />

              <div>
                <label className="mb-1.5 block text-xs font-semibold text-[var(--dp-text-primary)]">
                  {t('ความเห็นผลการทบทวน (ถ้ามี)', 'Review Comments (Optional)')}
                </label>
                <textarea
                  rows={2}
                  value={comment}
                  onChange={(e) => setComment(e.target.value)}
                  className="dp-input w-full rounded-2xl px-3.5 py-2 text-sm"
                />
              </div>

              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setConfirmTarget(null)}
                  className="dp-glass-subtle rounded-xl px-4 py-2 text-xs font-semibold text-[var(--dp-text-primary)]"
                >
                  {t('ยกเลิก', 'Cancel')}
                </button>
                <button
                  type="submit"
                  disabled={busyId !== null}
                  className="dp-btn-primary rounded-xl px-4 py-2 text-xs font-semibold"
                >
                  {busyId
                    ? t('กำลังบันทึก...', 'Saving...')
                    : t('ยืนยันคงใช้ต่อ', 'Confirm No Change')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
