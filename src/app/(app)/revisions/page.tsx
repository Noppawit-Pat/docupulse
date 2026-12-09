'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { FilterX, History, Search } from 'lucide-react';
import { useCurrentUser } from '@/components/AppShell';
import { StatusPill } from '@/components/StatusPill';
import {
  AccessDeniedCard,
  ErrorRetryCard,
  PaginationBar,
  TableSkeleton,
} from '@/components/WorkflowUiShared';
import { parseBuddhistDateToIso } from '@/lib/dates';
import { DOC_TYPES, DOC_TYPE_LABELS } from '@/lib/domain';

interface RevisionLedgerItem {
  id: string;
  revisionId: string;
  docNumber: string;
  docTitle: string;
  revisionNo: string;
  docType: string;
  category: string;
  action: string;
  actionLabelTh: string;
  fromStatus: string | null;
  fromStatusLabelTh: string | null;
  toStatus: string;
  toStatusLabelTh: string;
  actorName: string;
  comment: string | null;
  createdAtTh: string;
}

const ACTION_OPTIONS = [
  { value: '', label: 'ทุกกิจกรรม' },
  { value: 'CREATE_DRAFT', label: 'สร้างฉบับร่าง' },
  { value: 'CREATE_REVISION', label: 'สร้าง Revision ใหม่' },
  { value: 'SUBMIT_REVIEW', label: 'ส่งทบทวน' },
  { value: 'REVIEW_PASS', label: 'ทบทวนผ่าน' },
  { value: 'SUBMIT_APPROVE', label: 'ส่งอนุมัติ' },
  { value: 'APPROVE', label: 'อนุมัติ' },
  { value: 'REJECT', label: 'ตีกลับ / ไม่อนุมัติ' },
  { value: 'REOPEN_DRAFT', label: 'นำกลับแก้ไขเป็นร่าง' },
  { value: 'PUBLISH_ACTIVE', label: 'ประกาศใช้ (ACTIVE)' },
  { value: 'AUTO_CANCEL_PREVIOUS', label: 'ยกเลิกฉบับก่อนหน้าอัตโนมัติ' },
  { value: 'CONFIRM_NO_CHANGE', label: 'ยืนยันคงใช้ต่อ' },
  { value: 'MANUAL_CANCEL', label: 'ยกเลิกด้วยตนเอง' },
  { value: 'DESTROY', label: 'ทำลายเอกสาร' },
];

export default function RevisionsPage() {
  const { hasPerm } = useCurrentUser();
  const canView = hasPerm('documents:view_non_active');

  const [q, setQ] = useState('');
  const [action, setAction] = useState('');
  const [docType, setDocType] = useState('');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);

  const [items, setItems] = useState<RevisionLedgerItem[]>([]);
  const [total, setTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const isFromValid = !fromDate.trim() || parseBuddhistDateToIso(fromDate) !== null;
  const isToValid = !toDate.trim() || parseBuddhistDateToIso(toDate) !== null;

  const loadRevisions = useCallback(async () => {
    if (!canView || !isFromValid || !isToValid) return;
    setLoading(true);
    setErrorMsg(null);
    try {
      const params = new URLSearchParams({
        page: String(page),
        pageSize: String(pageSize),
        sortDir: 'desc',
      });
      if (q.trim()) params.set('q', q.trim());
      if (action) params.set('action', action);
      if (docType) params.set('docType', docType);
      if (fromDate.trim()) params.set('fromDate', fromDate.trim());
      if (toDate.trim()) params.set('toDate', toDate.trim());

      const res = await fetch(`/api/revisions?${params.toString()}`, { cache: 'no-store' });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data) {
        setErrorMsg(data?.error ?? 'ไม่สามารถโหลดบันทึกการแก้ไขเอกสารได้');
        setItems([]);
      } else {
        setItems(Array.isArray(data.items) ? data.items : []);
        setTotal(Number(data.total ?? 0));
        setTotalPages(Number(data.totalPages ?? 1));
      }
    } catch {
      setErrorMsg('ไม่สามารถเชื่อมต่อเซิร์ฟเวอร์เพื่อโหลดบันทึกการแก้ไขได้');
      setItems([]);
    } finally {
      setLoading(false);
    }
  }, [canView, isFromValid, isToValid, page, pageSize, q, action, docType, fromDate, toDate]);

  useEffect(() => {
    const t = window.setTimeout(() => {
      void loadRevisions();
    }, 120);
    return () => window.clearTimeout(t);
  }, [loadRevisions]);

  if (!canView) {
    return <AccessDeniedCard />;
  }

  return (
    <div className="space-y-5">
      <section className="dp-glass rounded-3xl p-5 sm:p-6">
        <p className="text-xs font-semibold text-[#0B8E8E] dark:text-[#28C8C8]">
          Revision & Workflow Ledger
        </p>
        <h1 className="mt-1 flex items-center gap-2 text-xl font-bold text-[#142B46] sm:text-2xl dark:text-white">
          <History className="h-6 w-6 text-[#12A6A0]" />
          <span>บันทึกการแก้ไขเอกสาร</span>
        </h1>
        <p className="mt-1 text-xs text-[#5C738D] dark:text-[#9DB2C7]">
          ติดตามประวัติการสร้างฉบับร่าง การเปิด Revision ใหม่ การทบทวน อนุมัติ ประกาศใช้ และยกเลิกตามลำดับเวลา
        </p>
      </section>

      <section className="dp-glass rounded-3xl p-4 sm:p-5">
        <div className="grid gap-3 md:grid-cols-12">
          <div className="relative md:col-span-4">
            <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#5C738D]" />
            <input
              type="text"
              value={q}
              onChange={(e) => {
                setQ(e.target.value);
                setPage(1);
              }}
              aria-label="ค้นหาบันทึกการแก้ไข"
              placeholder="ค้นหาเลขที่เอกสาร, ชื่อ, ผู้ดำเนินการ, หมายเหตุ..."
              className="dp-input w-full rounded-2xl py-2 pl-10 pr-3.5 text-xs sm:text-sm"
            />
          </div>

          <div className="md:col-span-2">
            <select
              value={action}
              onChange={(e) => {
                setAction(e.target.value);
                setPage(1);
              }}
              aria-label="กรองตามกิจกรรม"
              className="dp-input w-full rounded-2xl px-3 py-2 text-xs sm:text-sm"
            >
              {ACTION_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          <div className="md:col-span-2">
            <select
              value={docType}
              onChange={(e) => {
                setDocType(e.target.value);
                setPage(1);
              }}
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

          <div className="md:col-span-2">
            <input
              type="text"
              value={fromDate}
              onChange={(e) => {
                setFromDate(e.target.value);
                setPage(1);
              }}
              placeholder="ตั้งแต่ (DD/MM/BBBB)"
              aria-label="วันที่ตั้งแต่ (พ.ศ.)"
              className={`dp-input dp-tabular w-full rounded-2xl px-3 py-2 text-xs sm:text-sm ${
                !isFromValid ? 'border-[#C32B83]' : ''
              }`}
            />
          </div>

          <div className="flex items-center gap-2 md:col-span-2">
            <input
              type="text"
              value={toDate}
              onChange={(e) => {
                setToDate(e.target.value);
                setPage(1);
              }}
              placeholder="ถึง (DD/MM/BBBB)"
              aria-label="วันที่ถึง (พ.ศ.)"
              className={`dp-input dp-tabular w-full rounded-2xl px-3 py-2 text-xs sm:text-sm ${
                !isToValid ? 'border-[#C32B83]' : ''
              }`}
            />
            {(q || action || docType || fromDate || toDate) && (
              <button
                type="button"
                onClick={() => {
                  setQ('');
                  setAction('');
                  setDocType('');
                  setFromDate('');
                  setToDate('');
                  setPage(1);
                }}
                aria-label="ล้างตัวกรอง"
                className="dp-glass-subtle shrink-0 rounded-xl p-2 text-[#C32B83]"
              >
                <FilterX className="h-4 w-4" />
              </button>
            )}
          </div>
        </div>
      </section>

      <section className="dp-glass overflow-hidden rounded-3xl">
        {loading ? (
          <TableSkeleton />
        ) : errorMsg ? (
          <ErrorRetryCard message={errorMsg} onRetry={loadRevisions} />
        ) : items.length === 0 ? (
          <div className="p-10 text-center text-xs text-[#5C738D] dark:text-[#9DB2C7]">
            ไม่พบบันทึกการแก้ไขเอกสารที่ตรงกับเงื่อนไข
          </div>
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[880px] border-collapse text-left text-xs sm:text-[13px]">
                <thead>
                  <tr
                    className="border-b border-[var(--dp-glass-border)] text-[11.5px] font-bold text-[#39516E] dark:text-[#E8EDF2]"
                    style={{ backgroundColor: 'var(--dp-table-header)' }}
                  >
                    <th className="px-4 py-3.5">วัน-เวลา (พ.ศ.)</th>
                    <th className="px-4 py-3.5">เลขที่เอกสาร / Rev</th>
                    <th className="px-4 py-3.5">ชื่อเอกสาร</th>
                    <th className="px-4 py-3.5">กิจกรรม</th>
                    <th className="px-4 py-3.5">การเปลี่ยนสถานะ</th>
                    <th className="px-4 py-3.5">ผู้ดำเนินการ</th>
                    <th className="px-4 py-3.5">หมายเหตุ</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--dp-glass-border)]">
                  {items.map((item) => (
                    <tr key={item.id} className="transition hover:bg-[var(--dp-table-row-hover)]">
                      <td className="dp-tabular whitespace-nowrap px-4 py-3.5 text-[#5C738D] dark:text-[#9DB2C7]">
                        {item.createdAtTh}
                      </td>
                      <td className="px-4 py-3.5">
                        <Link
                          href={`/documents/${item.revisionId}`}
                          className="dp-tabular font-bold text-[#0B8E8E] hover:underline dark:text-[#28C8C8]"
                        >
                          {item.docNumber} Rev {item.revisionNo}
                        </Link>
                      </td>
                      <td className="max-w-xs px-4 py-3.5 font-medium text-[#142B46] dark:text-white">
                        {item.docTitle}
                      </td>
                      <td className="px-4 py-3.5 font-semibold text-[#142B46] dark:text-white">
                        {item.actionLabelTh}
                      </td>
                      <td className="px-4 py-3.5">
                        <div className="flex flex-wrap items-center gap-1.5">
                          {item.fromStatus && <StatusPill status={item.fromStatus} />}
                          {item.fromStatus && <span className="text-[#5C738D]">→</span>}
                          <StatusPill status={item.toStatus} />
                        </div>
                      </td>
                      <td className="whitespace-nowrap px-4 py-3.5 text-[#39516E] dark:text-[#E8EDF2]">
                        {item.actorName}
                      </td>
                      <td className="max-w-xs px-4 py-3.5 text-[#5C738D] dark:text-[#9DB2C7]">
                        {item.comment || '—'}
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
              onPageSizeChange={(n) => {
                setPageSize(n);
                setPage(1);
              }}
            />
          </>
        )}
      </section>
    </div>
  );
}
