'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { BadgeCheck, CheckCircle2, Eye, Search, X } from 'lucide-react';
import { useCurrentUser } from '@/components/AppShell';
import { BuddhistDateInput } from '@/components/BuddhistDateInput';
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
  const { hasPerm } = useCurrentUser();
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
        setErrorMsg(data?.error ?? 'ไม่สามารถโหลดรายการเอกสารรออนุมัติประกาศใช้ได้');
        setItems([]);
      } else {
        setItems(Array.isArray(data.items) ? data.items : []);
        setTotal(Number(data.total ?? 0));
        setTotalPages(Math.max(1, Number(data.totalPages ?? 1)));
      }
    } catch {
      setErrorMsg('ไม่สามารถเชื่อมต่อเซิร์ฟเวอร์เพื่อโหลดรายการประกาศใช้ได้');
      setItems([]);
    } finally {
      setLoading(false);
    }
  }, [canViewNonActive, canPublish, page, pageSize, q]);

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
      setModalError('กรุณาระบุวันที่เริ่มใช้เอกสาร');
      return;
    }
    if (!nextReviewDate) {
      setModalError('กรุณาระบุวันที่ทบทวนเอกสารครั้งถัดไป');
      return;
    }
    if (nextReviewDate <= effectiveDate) {
      setModalError('วันครบกำหนดทบทวนต้องมากกว่าวันที่เริ่มใช้เอกสาร');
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
        setModalError(data?.error ?? 'ไม่สามารถประกาศใช้เอกสารได้');
        return;
      }
      showToast({
        title: 'บันทึกประกาศใช้เอกสาร (ACTIVE) สำเร็จ',
        description: `${selectedDoc.docNumber} Rev ${selectedDoc.revisionNo}`,
        variant: 'success',
      });
      setSelectedDoc(null);
      await loadApprovedDocs();
    } catch {
      setModalError('ไม่สามารถเชื่อมต่อเซิร์ฟเวอร์เพื่อประกาศใช้เอกสารได้');
    } finally {
      setPublishing(false);
    }
  };

  return (
    <div className="space-y-5">
      <section className="dp-glass rounded-2xl p-5 sm:p-6">
        <p className="text-xs font-semibold text-[#0B8E8E] dark:text-[#28C8C8]">
          Document Publication · APPROVED → ACTIVE
        </p>
        <h1 className="mt-1 flex items-center gap-2 text-xl font-bold text-[#142B46] sm:text-2xl dark:text-white">
          <BadgeCheck className="h-6 w-6 text-[#12A6A0]" />
          <span>บันทึกประกาศใช้เอกสาร</span>
        </h1>
        <p className="mt-1 text-xs text-[#5C738D] dark:text-[#9DB2C7]">
          เอกสารที่ผ่านการอนุมัติแล้วและรอการกำหนดวันประกาศใช้ เมื่อบันทึกประกาศใช้ระบบจะยกเลิกฉบับเดิมให้อัตโนมัติ
        </p>
      </section>

      <section className="dp-glass overflow-hidden rounded-2xl">
        <div className="border-b border-[var(--dp-glass-border)] p-4 sm:px-5">
          <div className="relative w-full max-w-sm">
            <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#5C738D]" />
            <input
              type="text"
              value={q}
              onChange={(e) => {
                setQ(e.target.value);
                setPage(1);
              }}
              aria-label="ค้นหาเอกสารรอประกาศใช้"
              placeholder="ค้นหาเลขที่เอกสาร, ชื่อเอกสาร, หมวดหมู่..."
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
            <CheckCircle2 className="mx-auto h-10 w-10 text-[#12A6A0]" />
            <h2 className="mt-3 text-sm font-bold text-[#142B46] dark:text-white">
              ไม่มีเอกสารที่รอประกาศใช้ในขณะนี้
            </h2>
            <p className="mt-1 text-xs text-[#5C738D] dark:text-[#9DB2C7]">
              เอกสารที่ผ่านการอนุมัติ (APPROVED) จะแสดงในรายการนี้เพื่อรอประกาศใช้เป็น ACTIVE
            </p>
          </div>
        ) : (
          <>
            <div className="dp-table-sticky overflow-x-auto">
              <table className="w-full min-w-[780px] border-collapse text-left text-xs sm:text-[13px]">
                <thead>
                  <tr
                    className="border-b border-[var(--dp-glass-border)] text-xs font-bold text-[#39516E] dark:text-[#E8EDF2]"
                    style={{ backgroundColor: 'var(--dp-table-header)' }}
                  >
                    <th className="px-4 py-3.5">เลขที่เอกสาร</th>
                    <th className="px-4 py-3.5">ชื่อเอกสาร</th>
                    <th className="px-4 py-3.5">Rev</th>
                    <th className="px-4 py-3.5">ประเภท / หมวดหมู่</th>
                    <th className="px-4 py-3.5">วันอนุมัติ (พ.ศ.)</th>
                    <th className="px-4 py-3.5">สถานะ</th>
                    <th className="px-4 py-3.5 text-right">ดำเนินการ</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--dp-glass-border)]">
                  {items.map((doc) => (
                    <tr key={doc.id} className="transition hover:bg-[var(--dp-table-row-hover)]">
                      <td className="px-4 py-3.5">
                        <Link
                          href={`/documents/${doc.id}`}
                          className="dp-tabular font-bold text-[#0B8E8E] hover:underline dark:text-[#28C8C8]"
                        >
                          {doc.docNumber}
                        </Link>
                      </td>
                      <td className="max-w-xs px-4 py-3.5 font-medium text-[#142B46] dark:text-white">
                        {doc.title}
                      </td>
                      <td className="dp-tabular px-4 py-3.5 font-semibold">Rev {doc.revisionNo}</td>
                      <td className="px-4 py-3.5 text-[#39516E] dark:text-[#E8EDF2]">
                        {doc.docType} · {doc.category}
                      </td>
                      <td className="dp-tabular px-4 py-3.5 text-[#5C738D] dark:text-[#9DB2C7]">
                        {doc.approvedAtTh || '—'}
                      </td>
                      <td className="px-4 py-3.5">
                        <StatusPill status={doc.status} />
                      </td>
                      <td className="px-4 py-3.5 text-right">
                        <div className="inline-flex items-center gap-2">
                          <Link
                            href={`/documents/${doc.id}`}
                            className="dp-glass-subtle inline-flex items-center gap-1 rounded-xl px-2.5 py-1.5 text-xs font-semibold text-[#142B46] dark:text-white"
                          >
                            <Eye className="h-3.5 w-3.5" />
                            <span>ดูรายละเอียด</span>
                          </Link>
                          {canPublish && (
                            <button
                              type="button"
                              onClick={() => openPublishModal(doc)}
                              className="dp-btn-primary inline-flex items-center gap-1 rounded-xl px-3 py-1.5 text-xs font-semibold"
                            >
                              <BadgeCheck className="h-3.5 w-3.5" />
                              <span>บันทึกประกาศใช้</span>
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
            aria-label="ยืนยันบันทึกประกาศใช้เอกสาร"
            onClick={(e) => e.stopPropagation()}
            className="dp-glass-elevated w-full max-w-lg rounded-2xl p-6"
          >
            <div className="flex items-center justify-between border-b border-[var(--dp-glass-border)] pb-3">
              <div>
                <h2 className="text-base font-bold text-[#142B46] dark:text-white">
                  บันทึกประกาศใช้เอกสาร (ACTIVE)
                </h2>
                <p className="dp-tabular text-xs text-[#0B8E8E] dark:text-[#28C8C8]">
                  {selectedDoc.docNumber} Rev {selectedDoc.revisionNo} — {selectedDoc.title}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedDoc(null)}
                aria-label="ปิดหน้าต่าง"
                className="rounded-xl p-1 text-[#5C738D] hover:bg-[#142B46]/5 dark:text-[#9DB2C7]"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <form onSubmit={handlePublishSubmit} className="mt-4 space-y-4">
              {modalError && (
                <div className="rounded-2xl border border-[#C32B83]/40 bg-[#F7B7D4]/20 px-3.5 py-2.5 text-xs font-semibold text-[#C32B83] dark:text-[#F7B7D4]">
                  {modalError}
                </div>
              )}

              <BuddhistDateInput
                label="วันประกาศใช้ / วันเริ่มมีผล"
                valueIso={effectiveDate}
                onChangeIso={setEffectiveDate}
                required
              />

              <BuddhistDateInput
                label="กำหนดวันที่ทบทวนเอกสารครั้งถัดไป"
                valueIso={nextReviewDate}
                onChangeIso={setNextReviewDate}
                required
              />

              <div>
                <label className="mb-1.5 block text-xs font-semibold text-[#142B46] dark:text-[#E8EDF2]">
                  หมายเหตุการประกาศใช้ (ถ้ามี)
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
                  className="dp-glass-subtle rounded-xl px-4 py-2 text-xs font-semibold text-[#142B46] dark:text-white"
                >
                  ยกเลิก
                </button>
                <button
                  type="submit"
                  disabled={publishing}
                  className="dp-btn-primary rounded-xl px-4 py-2 text-xs font-semibold"
                >
                  {publishing ? 'กำลังประกาศใช้...' : 'ยืนยันประกาศใช้ (ACTIVE)'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
