'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { Eye, FilterX, Search } from 'lucide-react';
import { useCurrentUser } from '@/components/AppShell';
import {
  ErrorRetryCard,
  PaginationBar,
  TableSkeleton,
} from '@/components/WorkflowUiShared';
import { parseBuddhistDateToIso } from '@/lib/dates';

interface ReadLogItem {
  id: string;
  revisionId: string;
  docNumber: string;
  docTitle: string;
  revisionNo: string;
  userName: string;
  department: string | null;
  actionType: 'VIEW' | 'ACKNOWLEDGE';
  actionLabelTh: string;
  readAtTh: string;
}

export default function ReadsPage() {
  const { hasPerm } = useCurrentUser();
  const canViewAll = hasPerm('reads:view_all');

  const [q, setQ] = useState('');
  const [actionType, setActionType] = useState('');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);

  const [items, setItems] = useState<ReadLogItem[]>([]);
  const [total, setTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const isFromValid = !fromDate.trim() || parseBuddhistDateToIso(fromDate) !== null;
  const isToValid = !toDate.trim() || parseBuddhistDateToIso(toDate) !== null;

  const loadReads = useCallback(async () => {
    if (!isFromValid || !isToValid) return;
    setLoading(true);
    setErrorMsg(null);
    try {
      const params = new URLSearchParams({
        page: String(page),
        pageSize: String(pageSize),
        sortDir: 'desc',
      });
      if (q.trim()) params.set('q', q.trim());
      if (actionType) params.set('actionType', actionType);
      if (fromDate.trim()) params.set('fromDate', fromDate.trim());
      if (toDate.trim()) params.set('toDate', toDate.trim());

      const res = await fetch(`/api/reads?${params.toString()}`, { cache: 'no-store' });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data) {
        setErrorMsg(data?.error ?? 'ไม่สามารถโหลดบันทึกการอ่านเอกสารได้');
        setItems([]);
      } else {
        setItems(Array.isArray(data.items) ? data.items : []);
        setTotal(Number(data.total ?? 0));
        setTotalPages(Number(data.totalPages ?? 1));
      }
    } catch {
      setErrorMsg('ไม่สามารถเชื่อมต่อเซิร์ฟเวอร์เพื่อโหลดบันทึกการอ่านได้');
      setItems([]);
    } finally {
      setLoading(false);
    }
  }, [isFromValid, isToValid, page, pageSize, q, actionType, fromDate, toDate]);

  useEffect(() => {
    const t = window.setTimeout(() => {
      void loadReads();
    }, 120);
    return () => window.clearTimeout(t);
  }, [loadReads]);

  return (
    <div className="space-y-5">
      <section className="dp-glass rounded-3xl p-5 sm:p-6">
        <p className="text-xs font-semibold text-[#0B8E8E] dark:text-[#28C8C8]">
          Read & Acknowledgement Audit
        </p>
        <h1 className="mt-1 flex items-center gap-2 text-xl font-bold text-[#142B46] sm:text-2xl dark:text-white">
          <Eye className="h-6 w-6 text-[#12A6A0]" />
          <span>บันทึกการอ่านและการรับทราบเอกสาร</span>
        </h1>
        <p className="mt-1 text-xs text-[#5C738D] dark:text-[#9DB2C7]">
          {canViewAll
            ? 'แสดงประวัติการเปิดดูเอกสาร (VIEW) และการกดรับทราบ (ACKNOWLEDGE) ของบุคลากรทั้งหมด'
            : 'แสดงประวัติการเปิดดูและรับทราบเอกสารของคุณ'}
        </p>
      </section>

      <section className="dp-glass rounded-3xl p-4 sm:p-5">
        <div className="grid gap-3 md:grid-cols-12">
          <div className="relative md:col-span-5">
            <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#5C738D]" />
            <input
              type="text"
              value={q}
              onChange={(e) => {
                setQ(e.target.value);
                setPage(1);
              }}
              placeholder="ค้นหาเลขที่เอกสาร, ชื่อเอกสาร, ชื่อผู้อ่าน, แผนก..."
              className="dp-input w-full rounded-2xl py-2 pl-10 pr-3.5 text-xs sm:text-sm"
            />
          </div>

          <div className="md:col-span-3">
            <select
              value={actionType}
              onChange={(e) => {
                setActionType(e.target.value);
                setPage(1);
              }}
              aria-label="กรองประเภทการอ่าน"
              className="dp-input w-full rounded-2xl px-3 py-2 text-xs sm:text-sm"
            >
              <option value="">ทุกประเภทกิจกรรม</option>
              <option value="VIEW">เปิดดูเอกสาร (VIEW)</option>
              <option value="ACKNOWLEDGE">รับทราบเอกสาร (ACKNOWLEDGE)</option>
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
              className={`dp-input dp-tabular w-full rounded-2xl px-3 py-2 text-xs sm:text-sm ${
                !isToValid ? 'border-[#C32B83]' : ''
              }`}
            />
            {(q || actionType || fromDate || toDate) && (
              <button
                type="button"
                onClick={() => {
                  setQ('');
                  setActionType('');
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
          <ErrorRetryCard message={errorMsg} onRetry={loadReads} />
        ) : items.length === 0 ? (
          <div className="p-10 text-center text-xs text-[#5C738D] dark:text-[#9DB2C7]">
            ไม่พบประวัติการอ่านเอกสาร
          </div>
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[780px] border-collapse text-left text-xs sm:text-[13px]">
                <thead>
                  <tr
                    className="border-b border-[var(--dp-glass-border)] text-[11.5px] font-bold text-[#39516E] dark:text-[#E8EDF2]"
                    style={{ backgroundColor: 'var(--dp-table-header)' }}
                  >
                    <th className="px-4 py-3.5">วัน-เวลา (พ.ศ.)</th>
                    <th className="px-4 py-3.5">เลขที่เอกสาร / Rev</th>
                    <th className="px-4 py-3.5">ชื่อเอกสาร</th>
                    <th className="px-4 py-3.5">ผู้ใช้งาน</th>
                    <th className="px-4 py-3.5">แผนก</th>
                    <th className="px-4 py-3.5">กิจกรรม</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--dp-glass-border)]">
                  {items.map((item) => (
                    <tr key={item.id} className="transition hover:bg-[var(--dp-table-row-hover)]">
                      <td className="dp-tabular whitespace-nowrap px-4 py-3.5 text-[#5C738D] dark:text-[#9DB2C7]">
                        {item.readAtTh}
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
                        {item.userName}
                      </td>
                      <td className="px-4 py-3.5 text-[#39516E] dark:text-[#E8EDF2]">
                        {item.department || '—'}
                      </td>
                      <td className="px-4 py-3.5">
                        <span
                          className={`rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${
                            item.actionType === 'ACKNOWLEDGE'
                              ? 'border-[#12A6A0]/45 bg-[#12A6A0]/15 text-[#0B8E8E] dark:text-[#28C8C8]'
                              : 'border-[#2E6BC6]/35 bg-[#2E6BC6]/10 text-[#2E6BC6] dark:text-[#9FC2FA]'
                          }`}
                        >
                          {item.actionLabelTh}
                        </span>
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
