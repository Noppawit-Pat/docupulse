'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { BellRing, CheckCircle2, GitBranchPlus, Search, X } from 'lucide-react';
import { useCurrentUser } from '@/components/AppShell';
import { BuddhistDateInput } from '@/components/BuddhistDateInput';
import { useToast } from '@/components/ToastProvider';
import { AccessDeniedCard, ErrorRetryCard, TableSkeleton } from '@/components/WorkflowUiShared';
import { addYearsIso } from '@/lib/dates';
import { DOC_CATEGORIES, DOC_TYPES, DOC_TYPE_LABELS } from '@/lib/domain';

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
  const { hasPerm } = useCurrentUser();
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
        setErrorMsg(data?.error ?? 'ไม่สามารถโหลดรายการครบกำหนดทบทวนได้');
        setItems([]);
      } else {
        setItems(Array.isArray(data.items) ? data.items : []);
        setOverdueCount(Number(data.overdueCount ?? 0));
        if (Array.isArray(data.reminderDays)) {
          setReminderDays(data.reminderDays as number[]);
        }
      }
    } catch {
      setErrorMsg('ไม่สามารถเชื่อมต่อเซิร์ฟเวอร์เพื่อโหลดรายการครบกำหนดทบทวนได้');
      setItems([]);
    } finally {
      setLoading(false);
    }
  }, [canView, q, docType, category, overdueOnly]);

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
      setModalError('กรุณาระบุวันที่ทบทวนเอกสารครั้งถัดไป');
      return;
    }
    if (nextReviewDate <= confirmTarget.effectiveDate) {
      setModalError('วันครบกำหนดทบทวนต้องมากกว่าวันที่เริ่มใช้เอกสาร');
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
        setModalError(data?.error ?? 'ไม่สามารถยืนยันคงใช้เอกสารต่อได้');
        return;
      }
      showToast({
        title: 'ยืนยันคงใช้เอกสารต่อแล้ว',
        description: `${confirmTarget.docNumber} Rev ${confirmTarget.revisionNo}`,
        variant: 'success',
      });
      setConfirmTarget(null);
      await loadReviewDue();
    } catch {
      setModalError('ไม่สามารถเชื่อมต่อเซิร์ฟเวอร์เพื่อบันทึกข้อมูลได้');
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
          title: 'เปิด Revision ใหม่ไม่สำเร็จ',
          description: data?.error ?? 'กรุณาตรวจสอบว่าไม่มีฉบับร่างค้างอยู่',
          variant: 'error',
        });
        return;
      }
      showToast({
        title: 'เปิด Revision ใหม่สำเร็จ',
        description: `${item.docNumber} Rev ${data.document.revisionNo}`,
        variant: 'success',
      });
      router.push(`/documents/${data.document.id}`);
    } catch {
      showToast({
        title: 'เชื่อมต่อไม่สำเร็จ',
        description: 'ไม่สามารถเปิด Revision ใหม่ได้',
        variant: 'error',
      });
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-5">
      <section className="dp-glass flex flex-col justify-between gap-4 rounded-3xl p-5 sm:flex-row sm:items-center sm:p-6">
        <div>
          <p className="text-xs font-semibold text-[#0B8E8E] dark:text-[#28C8C8]">
            Periodic Review Alerts · แจ้งเตือนล่วงหน้า {reminderDays.join(', ')} วัน
          </p>
          <h1 className="mt-1 flex items-center gap-2 text-xl font-bold text-[#142B46] sm:text-2xl dark:text-white">
            <BellRing className="h-6 w-6 text-[#C32B83]" />
            <span>เอกสารครบกำหนดทบทวน</span>
          </h1>
          <p className="mt-1 text-xs text-[#5C738D] dark:text-[#9DB2C7]">
            ตรวจสอบเอกสาร ACTIVE ที่ใกล้ครบกำหนดหรือเกินกำหนดทบทวน เพื่อยืนยันคงใช้ต่อหรือเปิด Revision ใหม่
          </p>
        </div>

        <div className="flex items-center gap-3">
          <div className="dp-glass-subtle rounded-2xl px-4 py-2 text-center">
            <div className="text-[11px] font-semibold text-[#5C738D] dark:text-[#9DB2C7]">
              เกินกำหนด
            </div>
            <div className="dp-tabular text-lg font-extrabold text-[#C32B83] dark:text-[#F7B7D4]">
              {overdueCount}
            </div>
          </div>
          <div className="dp-glass-subtle rounded-2xl px-4 py-2 text-center">
            <div className="text-[11px] font-semibold text-[#5C738D] dark:text-[#9DB2C7]">
              ทั้งหมดในรอบเตือน
            </div>
            <div className="dp-tabular text-lg font-extrabold text-[#142B46] dark:text-white">
              {items.length}
            </div>
          </div>
        </div>
      </section>

      <section className="dp-glass rounded-3xl p-4 sm:p-5">
        <div className="grid gap-3 md:grid-cols-12">
          <div className="relative md:col-span-5">
            <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#5C738D]" />
            <input
              type="text"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="ค้นหาเลขที่เอกสาร, ชื่อเอกสาร..."
              className="dp-input w-full rounded-2xl py-2 pl-10 pr-3.5 text-xs sm:text-sm"
            />
          </div>

          <div className="md:col-span-2">
            <select
              value={docType}
              onChange={(e) => setDocType(e.target.value)}
              aria-label="กรองตามประเภทเอกสาร"
              className="dp-input w-full rounded-2xl px-3 py-2 text-xs sm:text-sm"
            >
              <option value="">ทุกประเภท</option>
              {DOC_TYPES.map((code) => (
                <option key={code} value={code}>
                  {DOC_TYPE_LABELS[code].th}
                </option>
              ))}
            </select>
          </div>

          <div className="md:col-span-3">
            <select
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              aria-label="กรองตามหมวดหมู่"
              className="dp-input w-full rounded-2xl px-3 py-2 text-xs sm:text-sm"
            >
              <option value="">ทุกหมวดหมู่</option>
              {DOC_CATEGORIES.map((cat) => (
                <option key={cat} value={cat}>
                  {cat}
                </option>
              ))}
            </select>
          </div>

          <label className="dp-glass-subtle flex cursor-pointer items-center justify-center gap-2 rounded-2xl px-3 py-2 text-xs font-semibold md:col-span-2">
            <input
              type="checkbox"
              checked={overdueOnly}
              onChange={(e) => setOverdueOnly(e.target.checked)}
              className="accent-[#C32B83]"
            />
            <span>เฉพาะเกินกำหนด</span>
          </label>
        </div>
      </section>

      <section className="dp-glass overflow-hidden rounded-3xl">
        {loading ? (
          <TableSkeleton />
        ) : errorMsg ? (
          <ErrorRetryCard message={errorMsg} onRetry={loadReviewDue} />
        ) : items.length === 0 ? (
          <div className="p-10 text-center">
            <CheckCircle2 className="mx-auto h-10 w-10 text-[#12A6A0]" />
            <h2 className="mt-3 text-sm font-bold text-[#142B46] dark:text-white">
              ไม่มีเอกสารครบกำหนดทบทวนในขณะนี้
            </h2>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[880px] border-collapse text-left text-xs sm:text-[13px]">
              <thead>
                <tr
                  className="border-b border-[var(--dp-glass-border)] text-[11.5px] font-bold text-[#39516E] dark:text-[#E8EDF2]"
                  style={{ backgroundColor: 'var(--dp-table-header)' }}
                >
                  <th className="px-4 py-3.5">เลขที่เอกสาร / Rev</th>
                  <th className="px-4 py-3.5">ชื่อเอกสาร</th>
                  <th className="px-4 py-3.5">ประเภท / หมวดหมู่</th>
                  <th className="px-4 py-3.5">ครบกำหนดทบทวน (พ.ศ.)</th>
                  <th className="px-4 py-3.5">ความเร่งด่วน</th>
                  <th className="px-4 py-3.5 text-right">ดำเนินการ</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--dp-glass-border)]">
                {items.map((item) => (
                  <tr key={item.id} className="transition hover:bg-[var(--dp-table-row-hover)]">
                    <td className="px-4 py-3.5">
                      <Link
                        href={`/documents/${item.id}`}
                        className="dp-tabular font-bold text-[#0B8E8E] hover:underline dark:text-[#28C8C8]"
                      >
                        {item.docNumber} Rev {item.revisionNo}
                      </Link>
                    </td>
                    <td className="max-w-xs px-4 py-3.5 font-medium text-[#142B46] dark:text-white">
                      {item.title}
                    </td>
                    <td className="px-4 py-3.5 text-[#39516E] dark:text-[#E8EDF2]">
                      {item.docType} · {item.category}
                    </td>
                    <td className="dp-tabular px-4 py-3.5 font-semibold text-[#142B46] dark:text-white">
                      {item.nextReviewDateTh}
                    </td>
                    <td className="px-4 py-3.5">
                      <span
                        className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                          item.isOverdue
                            ? 'bg-[#C32B83]/15 text-[#C32B83] dark:bg-[#C32B83]/25 dark:text-[#F7B7D4]'
                            : 'bg-amber-500/15 text-amber-800 dark:text-amber-300'
                        }`}
                      >
                        {item.urgencyLabelTh}
                      </span>
                    </td>
                    <td className="px-4 py-3.5 text-right">
                      <div className="inline-flex flex-wrap justify-end gap-2">
                        {canConfirmContinue && (
                          <button
                            type="button"
                            disabled={busyId !== null}
                            onClick={() => openConfirmModal(item)}
                            className="dp-glass-subtle inline-flex items-center gap-1 rounded-xl px-2.5 py-1.5 text-xs font-semibold text-[#0B8E8E] hover:border-[#12A6A0] dark:text-[#28C8C8]"
                          >
                            <CheckCircle2 className="h-3.5 w-3.5" />
                            <span>ยืนยันคงใช้ต่อ</span>
                          </button>
                        )}
                        {canRevise && (
                          <button
                            type="button"
                            disabled={busyId !== null}
                            onClick={() => void handleOpenRevision(item)}
                            className="dp-btn-primary inline-flex items-center gap-1 rounded-xl px-2.5 py-1.5 text-xs font-semibold"
                          >
                            <GitBranchPlus className="h-3.5 w-3.5" />
                            <span>เปิด Revision ใหม่</span>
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
            aria-label="ยืนยันคงใช้เอกสารต่อ"
            onClick={(e) => e.stopPropagation()}
            className="dp-glass-elevated w-full max-w-lg rounded-3xl p-6"
          >
            <div className="flex items-center justify-between border-b border-[var(--dp-glass-border)] pb-3">
              <div>
                <h2 className="text-base font-bold text-[#142B46] dark:text-white">
                  ยืนยันคงใช้เอกสารต่อ (ไม่แก้ไขเนื้อหา)
                </h2>
                <p className="dp-tabular text-xs text-[#0B8E8E] dark:text-[#28C8C8]">
                  {confirmTarget.docNumber} Rev {confirmTarget.revisionNo} — {confirmTarget.title}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setConfirmTarget(null)}
                aria-label="ปิดหน้าต่าง"
                className="rounded-xl p-1 text-[#5C738D]"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <form onSubmit={handleConfirmSubmit} className="mt-4 space-y-4">
              {modalError && (
                <div className="rounded-2xl border border-[#C32B83]/40 bg-[#F7B7D4]/20 px-3.5 py-2.5 text-xs font-semibold text-[#C32B83]">
                  {modalError}
                </div>
              )}

              <BuddhistDateInput
                label="กำหนดวันที่ทบทวนครั้งถัดไป"
                valueIso={nextReviewDate}
                onChangeIso={setNextReviewDate}
                required
              />

              <div>
                <label className="mb-1.5 block text-xs font-semibold text-[#142B46] dark:text-[#E8EDF2]">
                  ความเห็นผลการทบทวน (ถ้ามี)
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
                  className="dp-glass-subtle rounded-xl px-4 py-2 text-xs font-semibold text-[#142B46] dark:text-white"
                >
                  ยกเลิก
                </button>
                <button
                  type="submit"
                  disabled={busyId !== null}
                  className="dp-btn-primary rounded-xl px-4 py-2 text-xs font-semibold"
                >
                  {busyId ? 'กำลังบันทึก...' : 'ยืนยันคงใช้ต่อ'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
