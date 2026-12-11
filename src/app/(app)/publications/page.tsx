'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { BadgeCheck, CheckCircle2, Eye, Search, X } from 'lucide-react';
import { useCurrentUser } from '@/components/AppShell';
import { BuddhistDateInput } from '@/components/BuddhistDateInput';
import { useLanguage } from '@/components/LanguageProvider';
import { StatusPill } from '@/components/StatusPill';
import { useToast } from '@/components/ToastProvider';
import {
  AccessDeniedCard,
  ErrorRetryCard,
  PaginationBar,
  TableSkeleton,
} from '@/components/WorkflowUiShared';
import type { PublicDocumentRevision } from '@/lib/workflow';

export default function PublicationsPage() {
  const { hasPerm, refreshNavCounts } = useCurrentUser();
  const { t } = useLanguage();
  const { showToast } = useToast();

  const canViewNonActive = hasPerm('documents:view_non_active');
  const canPublish = hasPerm('documents:publish');

  const [items, setItems] = useState<PublicDocumentRevision[]>([]);
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [total, setTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [selectedDoc, setSelectedDoc] = useState<PublicDocumentRevision | null>(null);
  const [effectiveDate, setEffectiveDate] = useState('');
  const [nextReviewDate, setNextReviewDate] = useState('');
  const [comment, setComment] = useState('');
  const [modalError, setModalError] = useState<string | null>(null);
  const [publishing, setPublishing] = useState(false);

  const loadApprovedDocs = useCallback(async () => {
    if (!canViewNonActive && !canPublish) return;
    setLoading(true);
    setErrorMsg(null);
    try {
      const params = new URLSearchParams({
        status: 'APPROVED',
        page: String(page),
        pageSize: String(pageSize),
      });
      if (q.trim()) params.set('q', q.trim());

      const res = await fetch(`/api/documents?${params.toString()}`, {
        cache: 'no-store',
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data) {
        setErrorMsg(
          data?.error ??
            t(
              'ไม่สามารถโหลดรายการเอกสารรออนุมัติประกาศใช้ได้',
              'Unable to load documents pending publication'
            )
        );
        setItems([]);
      } else {
        setItems(Array.isArray(data.items) ? data.items : []);
        setTotal(Number(data.total ?? 0));
        setTotalPages(Math.max(1, Number(data.totalPages ?? 1)));
      }
    } catch {
      setErrorMsg(
        t(
          'ไม่สามารถเชื่อมต่อเซิร์ฟเวอร์เพื่อโหลดรายการประกาศใช้ได้',
          'Unable to connect to the server to load pending publications'
        )
      );
      setItems([]);
    } finally {
      setLoading(false);
    }
  }, [canViewNonActive, canPublish, page, pageSize, q, t]);

  useEffect(() => {
    const t = window.setTimeout(() => {
      void loadApprovedDocs();
    }, 100);
    return () => window.clearTimeout(t);
  }, [loadApprovedDocs]);

  if (!canViewNonActive && !canPublish) {
    return <AccessDeniedCard />;
  }

  const openPublishModal = (doc: PublicDocumentRevision) => {
    setSelectedDoc(doc);
    setEffectiveDate(doc.effectiveDate);
    setNextReviewDate(doc.nextReviewDate);
    setComment('');
    setModalError(null);
  };

  const handlePublishSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedDoc || publishing) return;

    if (!effectiveDate) {
      setModalError(t('กรุณาระบุวันที่เริ่มใช้เอกสาร', 'Please select an effective date'));
      return;
    }
    if (!nextReviewDate) {
      setModalError(
        t('กรุณาระบุวันที่ทบทวนเอกสารครั้งถัดไป', 'Please select the next review date')
      );
      return;
    }
    if (nextReviewDate <= effectiveDate) {
      setModalError(
        t(
          'วันครบกำหนดทบทวนต้องมากกว่าวันที่เริ่มใช้เอกสาร',
          'Next review date must be after the effective date'
        )
      );
      return;
    }

    setPublishing(true);
    setModalError(null);
    try {
      const res = await fetch(
        `/api/documents/${encodeURIComponent(selectedDoc.id)}/transition`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            targetAction: 'PUBLISH_ACTIVE',
            effectiveDate,
            nextReviewDate,
            comment: comment.trim() || undefined,
          }),
        }
      );
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        setModalError(data?.error ?? t('ไม่สามารถประกาศใช้เอกสารได้', 'Failed to publish document'));
        return;
      }
      showToast({
        title: t('บันทึกประกาศใช้เอกสาร (ACTIVE) สำเร็จ', 'Document published (ACTIVE)'),
        description: `${selectedDoc.docNumber} Rev ${selectedDoc.revisionNo}`,
        variant: 'success',
      });
      setSelectedDoc(null);
      void refreshNavCounts();
      await loadApprovedDocs();
    } catch {
      setModalError(
        t(
          'ไม่สามารถเชื่อมต่อเซิร์ฟเวอร์เพื่อประกาศใช้เอกสารได้',
          'Unable to connect to the server to publish document'
        )
      );
    } finally {
      setPublishing(false);
    }
  };

  return (
    <div className="space-y-5">
      <section className="dp-glass rounded-2xl p-5 sm:p-6">
        <h1 className="flex items-center gap-2 text-xl font-bold text-[var(--dp-text-primary)] sm:text-2xl">
          <BadgeCheck className="h-6 w-6 shrink-0 text-[var(--dp-accent)]" aria-hidden="true" />
          <span>{t('บันทึกประกาศใช้เอกสาร', 'Document Publications')}</span>
        </h1>
        <p className="mt-1 text-xs text-[var(--dp-text-muted)]">
          {t(
            'เอกสารที่ผ่านการอนุมัติแล้วและรอการกำหนดวันประกาศใช้ เมื่อบันทึกประกาศใช้ระบบจะยกเลิกฉบับเดิมให้อัตโนมัติ',
            'Approved documents awaiting publication. Publishing sets them ACTIVE and automatically obsoletes the previous revision.'
          )}
        </p>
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
              aria-label={t('ค้นหาเอกสารรอประกาศใช้', 'Search pending publications')}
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
          <ErrorRetryCard message={errorMsg} onRetry={loadApprovedDocs} />
        ) : items.length === 0 ? (
          <div className="p-10 text-center">
            <CheckCircle2 className="mx-auto h-10 w-10 text-[var(--dp-accent)]" aria-hidden="true" />
            <h2 className="mt-3 text-sm font-bold text-[var(--dp-text-primary)]">
              {t('ไม่มีเอกสารที่รอประกาศใช้ในขณะนี้', 'No documents awaiting publication')}
            </h2>
            <p className="mt-1 text-xs text-[var(--dp-text-muted)]">
              {t(
                'เอกสารที่ผ่านการอนุมัติ (APPROVED) จะแสดงในรายการนี้เพื่อรอประกาศใช้เป็น ACTIVE',
                'Approved documents will appear here when ready to be published as ACTIVE.'
              )}
            </p>
          </div>
        ) : (
          <>
            <div className="dp-table-sticky overflow-x-auto">
              <table className="w-full min-w-[780px] border-collapse text-left text-xs sm:text-[13px]">
                <thead>
                  <tr
                    className="border-b border-[var(--dp-glass-border)] text-xs font-bold text-[var(--dp-text-secondary)]"
                    style={{ backgroundColor: 'var(--dp-table-header)' }}
                  >
                    <th className="px-4 py-3.5">{t('เลขที่เอกสาร', 'Doc No.')}</th>
                    <th className="px-4 py-3.5">{t('ชื่อเอกสาร', 'Document Title')}</th>
                    <th className="px-4 py-3.5">Rev</th>
                    <th className="px-4 py-3.5">{t('ประเภท / หมวดหมู่', 'Type / Category')}</th>
                    <th className="px-4 py-3.5">{t('วันอนุมัติ (พ.ศ.)', 'Approved Date (B.E.)')}</th>
                    <th className="px-4 py-3.5">{t('สถานะ', 'Status')}</th>
                    <th className="px-4 py-3.5 text-right">{t('ดำเนินการ', 'Action')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--dp-glass-border)]">
                  {items.map((doc) => (
                    <tr key={doc.id} className="transition hover:bg-[var(--dp-table-row-hover)]">
                      <td className="px-4 py-3.5">
                        <Link
                          href={`/documents/${doc.id}`}
                          className="dp-tabular font-bold text-[var(--dp-accent-strong)] hover:underline"
                        >
                          {doc.docNumber}
                        </Link>
                      </td>
                      <td className="max-w-xs px-4 py-3.5 font-medium text-[var(--dp-text-primary)]">
                        {doc.title}
                      </td>
                      <td className="dp-tabular px-4 py-3.5 font-semibold text-[var(--dp-text-primary)]">
                        Rev {doc.revisionNo}
                      </td>
                      <td className="px-4 py-3.5 text-[var(--dp-text-secondary)]">
                        {doc.docType} · {doc.category}
                      </td>
                      <td className="dp-tabular px-4 py-3.5 text-[var(--dp-text-muted)]">
                        {doc.approvedAtTh || '—'}
                      </td>
                      <td className="px-4 py-3.5">
                        <StatusPill status={doc.status} />
                      </td>
                      <td className="px-4 py-3.5 text-right">
                        <div className="inline-flex items-center gap-2">
                          <Link
                            href={`/documents/${doc.id}`}
                            className="dp-glass-subtle inline-flex items-center gap-1 rounded-xl px-2.5 py-1.5 text-xs font-semibold text-[var(--dp-text-primary)]"
                          >
                            <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>{t('ดูรายละเอียด', 'View')}</span>
                          </Link>
                          {canPublish && (
                            <button
                              type="button"
                              onClick={() => openPublishModal(doc)}
                              className="dp-btn-primary inline-flex items-center gap-1 rounded-xl px-3 py-1.5 text-xs font-semibold"
                            >
                              <BadgeCheck className="h-3.5 w-3.5" aria-hidden="true" />
                              <span>{t('บันทึกประกาศใช้', 'Publish')}</span>
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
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

      {selectedDoc && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          style={{ backgroundColor: 'var(--dp-backdrop)' }}
          onClick={() => setSelectedDoc(null)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label={t('ยืนยันบันทึกประกาศใช้เอกสาร', 'Confirm document publication')}
            onClick={(e) => e.stopPropagation()}
            className="dp-glass-elevated w-full max-w-lg rounded-2xl p-6"
          >
            <div className="flex items-center justify-between border-b border-[var(--dp-glass-border)] pb-3">
              <div>
                <h2 className="text-base font-bold text-[var(--dp-text-primary)]">
                  {t('บันทึกประกาศใช้เอกสาร (ACTIVE)', 'Publish Document (ACTIVE)')}
                </h2>
                <p className="dp-tabular text-xs text-[var(--dp-accent-strong)]">
                  {selectedDoc.docNumber} Rev {selectedDoc.revisionNo} — {selectedDoc.title}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedDoc(null)}
                aria-label={t('ปิดหน้าต่าง', 'Close dialog')}
                className="rounded-xl p-1 text-[var(--dp-text-muted)] hover:bg-[var(--dp-glass-subtle)]"
              >
                <X className="h-5 w-5" aria-hidden="true" />
              </button>
            </div>

            <form onSubmit={handlePublishSubmit} className="mt-4 space-y-4">
              {modalError && (
                <div className="rounded-2xl border border-[var(--dp-danger-border)] bg-[var(--dp-danger-bg)] px-3.5 py-2.5 text-xs font-semibold text-[var(--dp-danger)]">
                  {modalError}
                </div>
              )}

              <BuddhistDateInput
                label={t('วันประกาศใช้ / วันเริ่มมีผล', 'Effective Date')}
                valueIso={effectiveDate}
                onChangeIso={setEffectiveDate}
                required
              />

              <BuddhistDateInput
                label={t('กำหนดวันที่ทบทวนเอกสารครั้งถัดไป', 'Next Review Date')}
                valueIso={nextReviewDate}
                onChangeIso={setNextReviewDate}
                required
              />

              <div>
                <label className="mb-1.5 block text-xs font-semibold text-[var(--dp-text-primary)]">
                  {t('หมายเหตุการประกาศใช้ (ถ้ามี)', 'Publication Notes (Optional)')}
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
                  onClick={() => setSelectedDoc(null)}
                  className="dp-glass-subtle rounded-xl px-4 py-2 text-xs font-semibold text-[var(--dp-text-primary)]"
                >
                  {t('ยกเลิก', 'Cancel')}
                </button>
                <button
                  type="submit"
                  disabled={publishing}
                  className="dp-btn-primary rounded-xl px-4 py-2 text-xs font-semibold"
                >
                  {publishing
                    ? t('กำลังประกาศใช้...', 'Publishing...')
                    : t('ยืนยันประกาศใช้ (ACTIVE)', 'Confirm Publish (ACTIVE)')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
