'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { ArchiveX, Lock, Search, ShieldAlert, Trash2, X } from 'lucide-react';
import { useCurrentUser } from '@/components/AppShell';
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
  const { hasPerm } = useCurrentUser();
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
        setErrorMsg(docsData?.error ?? 'ไม่สามารถโหลดรายการเอกสารยกเลิกและทำลายได้');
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
      setErrorMsg('ไม่สามารถเชื่อมต่อเซิร์ฟเวอร์เพื่อโหลดข้อมูลการยกเลิกและทำลายได้');
      setItems([]);
    } finally {
      setLoading(false);
    }
  }, [canView, tab, page, pageSize, q]);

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
        setModalError(data?.error ?? 'ไม่สามารถบันทึกการทำลายเอกสารได้');
        return;
      }
      showToast({
        title: 'บันทึกทำลายเอกสาร (DESTROYED) สำเร็จ',
        description: `${destroyTarget.docNumber} Rev ${destroyTarget.revisionNo}`,
        variant: 'success',
      });
      setDestroyTarget(null);
      setDestroyNotes('');
      await loadData();
    } catch {
      setModalError('ไม่สามารถเชื่อมต่อเซิร์ฟเวอร์เพื่อดำเนินการทำลายเอกสารได้');
    } finally {
      setDestroying(false);
    }
  };

  return (
    <div className="space-y-5">
      <section className="dp-glass flex flex-col justify-between gap-4 rounded-2xl p-5 sm:flex-row sm:items-center sm:p-6">
        <div>
          <p className="text-xs font-semibold text-[#0B8E8E] dark:text-[#28C8C8]">
            Retention Gate · CANCELLED → DESTROYED
          </p>
          <h1 className="mt-1 flex items-center gap-2 text-xl font-bold text-[#142B46] sm:text-2xl dark:text-white">
            <ArchiveX className="h-6 w-6 text-[#C32B83]" />
            <span>บันทึกยกเลิกและทำลายเอกสาร</span>
          </h1>
          <p className="mt-1 text-xs text-[#5C738D] dark:text-[#9DB2C7]">
            แสดงเอกสารที่ยกเลิกแล้วพร้อมนับถอยหลังอายุการเก็บรักษาตามประเภทเอกสาร และล็อกคำสั่งทำลายจนกว่าจะครบกำหนด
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
                  ? 'border-[#12A6A0] bg-[#12A6A0]/15 text-[#0B8E8E] dark:text-[#28C8C8]'
                  : 'border-[var(--dp-glass-border)] bg-[var(--dp-glass-subtle)] text-[#39516E] dark:text-[#E8EDF2]'
              }`}
            >
              {key === 'ALL' ? 'ทั้งหมด' : key === 'CANCELLED' ? 'รอครบกำหนดทำลาย' : 'ทำลายแล้ว'}
            </button>
          ))}
        </div>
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
              aria-label="ค้นหาเอกสารยกเลิกและทำลาย"
              placeholder="ค้นหาเลขที่เอกสาร, ชื่อเอกสาร, หมวดหมู่..."
              className="dp-input w-full rounded-2xl py-2 pl-10 pr-3.5 text-xs sm:text-sm"
            />
          </div>
        </div>

        {loading ? (
          <TableSkeleton />
        ) : errorMsg ? (
          <ErrorRetryCard message={errorMsg} onRetry={loadData} />
        ) : items.length === 0 ? (
          <div className="p-10 text-center text-xs text-[#5C738D] dark:text-[#9DB2C7]">
            ไม่พบเอกสารในรายการยกเลิกหรือทำลาย
          </div>
        ) : (
          <>
            <div className="dp-table-sticky overflow-x-auto">
              <table className="w-full min-w-[900px] border-collapse text-left text-xs sm:text-[13px]">
                <thead>
                  <tr
                    className="border-b border-[var(--dp-glass-border)] text-xs font-bold text-[#39516E] dark:text-[#E8EDF2]"
                    style={{ backgroundColor: 'var(--dp-table-header)' }}
                  >
                    <th className="px-4 py-3.5">เลขที่เอกสาร / Rev</th>
                    <th className="px-4 py-3.5">ชื่อเอกสาร</th>
                    <th className="px-4 py-3.5">ประเภท (อายุเก็บ)</th>
                    <th className="px-4 py-3.5">วันที่ยกเลิก (พ.ศ.)</th>
                    <th className="px-4 py-3.5">ครบกำหนดทำลาย</th>
                    <th className="px-4 py-3.5">สถานะ</th>
                    <th className="px-4 py-3.5 text-right">ดำเนินการ</th>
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
                            className="dp-tabular inline-flex items-center gap-1.5 font-bold text-[#0B8E8E] hover:underline dark:text-[#28C8C8]"
                          >
                            <span>{doc.docNumber}</span>
                            <span className="text-xs font-semibold text-[#5C738D] dark:text-[#9DB2C7]">
                              Rev {doc.revisionNo}
                            </span>
                          </Link>
                        </td>
                        <td className="max-w-xs px-4 py-3.5 font-medium text-[#142B46] dark:text-white">
                          {doc.title}
                        </td>
                        <td className="dp-tabular px-4 py-3.5 text-[#39516E] dark:text-[#E8EDF2]">
                          {doc.docType} ({retention.years} ปี)
                        </td>
                        <td className="dp-tabular px-4 py-3.5 text-[#5C738D] dark:text-[#9DB2C7]">
                          {doc.cancelledAtTh || '—'}
                        </td>
                        <td className="px-4 py-3.5">
                          {doc.status === 'DESTROYED' ? (
                            <span className="dp-tabular text-xs font-semibold text-[#5C738D] dark:text-[#9DB2C7]">
                              ทำลายเมื่อ {doc.destroyedAtTh}
                            </span>
                          ) : (
                            <div>
                              <div className="dp-tabular font-bold text-[#142B46] dark:text-white">
                                ครบกำหนดทำลายวันที่ {retention.eligibleDateTh}
                              </div>
                              {retention.daysRemaining !== null && (
                                <span
                                  className={`dp-tabular text-xs font-semibold ${
                                    retention.isEligible
                                      ? 'text-[#0B8E8E] dark:text-[#28C8C8]'
                                      : 'text-[#C32B83] dark:text-[#F7B7D4]'
                                  }`}
                                >
                                  {retention.isEligible
                                    ? 'ครบกำหนดทำลายแล้ว'
                                    : `เหลือระยะเวลาเก็บรักษาอีก ${retention.daysRemaining} วัน`}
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
                                  ? 'border border-[#C32B83]/50 bg-[#C32B83] text-white hover:brightness-105'
                                  : 'cursor-not-allowed border border-[var(--dp-glass-border)] bg-[var(--dp-glass-subtle)] text-[#5C738D] opacity-60 dark:text-[#9DB2C7]'
                              }`}
                            >
                              {retention.isEligible ? (
                                <Trash2 className="h-3.5 w-3.5" />
                              ) : (
                                <Lock className="h-3.5 w-3.5" />
                              )}
                              <span>บันทึกทำลาย (DESTROYED)</span>
                            </button>
                          ) : (
                            <Link
                              href={`/documents/${doc.id}`}
                              className="dp-glass-subtle rounded-xl px-3 py-1.5 text-xs font-semibold text-[#142B46] dark:text-white"
                            >
                              ดูหลักฐาน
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
            aria-label="ยืนยันการบันทึกทำลายเอกสาร"
            onClick={(e) => e.stopPropagation()}
            className="dp-glass-elevated w-full max-w-lg rounded-2xl p-6"
          >
            <div className="flex items-start justify-between gap-3 border-b border-[var(--dp-glass-border)] pb-3">
              <div className="flex items-center gap-2.5">
                <ShieldAlert className="h-5 w-5 shrink-0 text-[#C32B83]" />
                <h2 className="text-base font-bold text-[#142B46] dark:text-white">
                  ยืนยันการทำลายเอกสาร (DESTROYED)
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setDestroyTarget(null)}
                aria-label="ปิดหน้าต่าง"
                className="rounded-xl p-1 text-[#5C738D]"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <form onSubmit={handleConfirmDestroy} className="mt-4 space-y-4">
              <div className="rounded-2xl border border-[#C32B83]/45 bg-[#F7B7D4]/20 p-3.5 text-xs leading-relaxed text-[#C32B83] dark:text-[#F7B7D4]">
                คำเตือน: การบันทึกทำลายเอกสารจะลบไฟล์ต้นฉบับที่เข้ารหัสบนดิสก์อย่างถาวร และไม่สามารถกู้คืนไฟล์ได้
                (ข้อมูลทะเบียนเอกสาร ค่าแฮช SHA-256 และประวัติการตรวจสอบยังคงเก็บรักษาไว้ตลอดไป)
              </div>

              {modalError && (
                <div className="rounded-2xl border border-[#C32B83]/40 bg-[#F7B7D4]/25 px-3.5 py-2.5 text-xs font-semibold text-[#C32B83]">
                  {modalError}
                </div>
              )}

              <div>
                <label className="mb-1.5 block text-xs font-semibold text-[#142B46] dark:text-[#E8EDF2]">
                  หมายเหตุหรือวิธีการทำลาย (ถ้ามี)
                </label>
                <textarea
                  rows={3}
                  value={destroyNotes}
                  onChange={(e) => setDestroyNotes(e.target.value)}
                  placeholder="เช่น ครบอายุการเก็บรักษาตามนโยบายคุณภาพ อนุมัติทำลายแล้ว"
                  className="dp-input w-full rounded-2xl px-3.5 py-2 text-sm"
                />
              </div>

              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setDestroyTarget(null)}
                  className="dp-glass-subtle rounded-xl px-4 py-2 text-xs font-semibold text-[#142B46] dark:text-white"
                >
                  ยกเลิก
                </button>
                <button
                  type="submit"
                  disabled={destroying}
                  className="rounded-xl bg-[#C32B83] px-4 py-2 text-xs font-semibold text-white transition hover:brightness-105 disabled:opacity-60"
                >
                  {destroying ? 'กำลังทำลายไฟล์...' : 'ยืนยันลบไฟล์และบันทึกทำลาย'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
