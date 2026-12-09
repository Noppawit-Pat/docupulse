'use client';

import React, { Suspense, useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import {
  ArrowUpDown,
  ChevronLeft,
  ChevronRight,
  Download,
  FileText,
  FilterX,
  Plus,
  Search,
} from 'lucide-react';
import { useCurrentUser } from '@/components/AppShell';
import { useToast } from '@/components/ToastProvider';
import { formatBuddhistDate, parseBuddhistDateToIso } from '@/lib/dates';
import { DOC_CATEGORIES, DOC_TYPES, DOC_TYPE_LABELS } from '@/lib/domain';

interface MasterListItem {
  id: string;
  docNumber: string;
  title: string;
  revisionNo: string;
  docType: string;
  docTypeLabelTh?: string;
  docSubtype: string | null;
  category: string;
  status: string;
  effectiveDate: string;
  effectiveDateTh?: string;
  nextReviewDate: string;
  nextReviewDateTh?: string;
  copyDepartments: string[];
}

interface MasterListResponse {
  items: MasterListItem[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
}

type SortKey =
  | 'docNumber'
  | 'title'
  | 'revisionNo'
  | 'effectiveDate'
  | 'docType'
  | 'docSubtype'
  | 'category';

function MasterListContent() {
  const searchParams = useSearchParams();
  const { hasPerm } = useCurrentUser();
  const { showToast } = useToast();

  const [q, setQ] = useState(() => searchParams.get('q') ?? '');
  const [docType, setDocType] = useState(() => searchParams.get('docType') ?? '');
  const [category, setCategory] = useState(() => searchParams.get('category') ?? '');
  const [fromDate, setFromDate] = useState(() => searchParams.get('fromDate') ?? '');
  const [toDate, setToDate] = useState(() => searchParams.get('toDate') ?? '');
  const [sortBy, setSortBy] = useState<SortKey>('docNumber');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);

  const [data, setData] = useState<MasterListResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [exportingPdf, setExportingPdf] = useState(false);
  const abortControllerRef = useRef<AbortController | null>(null);

  const canCreate = hasPerm('documents:create');
  const canExportPdf = hasPerm('reports:export_master') || hasPerm('reports:export_all');

  const trimmedFromDate = fromDate.trim();
  const trimmedToDate = toDate.trim();
  const isFromDateValid = !trimmedFromDate || parseBuddhistDateToIso(trimmedFromDate) !== null;
  const isToDateValid = !trimmedToDate || parseBuddhistDateToIso(trimmedToDate) !== null;

  const searchQueryKey = searchParams.toString();

  useEffect(() => {
    const nextParams = new URLSearchParams(searchQueryKey);
    setQ(nextParams.get('q') ?? '');
    setDocType(nextParams.get('docType') ?? '');
    setCategory(nextParams.get('category') ?? '');
    setFromDate(nextParams.get('fromDate') ?? '');
    setToDate(nextParams.get('toDate') ?? '');
    setPage(1);
  }, [searchQueryKey]);

  const fetchMasterList = useCallback(async () => {
    abortControllerRef.current?.abort();
    const controller = new AbortController();
    abortControllerRef.current = controller;

    setLoading(true);
    setErrorMsg(null);
    try {
      const params = new URLSearchParams({
        mode: 'master-list',
        page: String(page),
        pageSize: String(pageSize),
        sortBy,
        sortDir,
      });
      if (q.trim()) params.set('q', q.trim());
      if (docType) params.set('docType', docType);
      if (category) params.set('category', category);
      if (trimmedFromDate && parseBuddhistDateToIso(trimmedFromDate) !== null) {
        params.set('fromDate', trimmedFromDate);
      }
      if (trimmedToDate && parseBuddhistDateToIso(trimmedToDate) !== null) {
        params.set('toDate', trimmedToDate);
      }

      const res = await fetch(`/api/documents?${params.toString()}`, {
        method: 'GET',
        cache: 'no-store',
        signal: controller.signal,
      });
      if (controller.signal.aborted) {
        return;
      }
      const payload = await res.json().catch(() => null);
      if (controller.signal.aborted) {
        return;
      }
      if (!res.ok || !payload) {
        setErrorMsg(payload?.error ?? 'ไม่สามารถโหลดทะเบียนเอกสารได้ในขณะนี้');
        setData(null);
      } else {
        setData(payload as MasterListResponse);
      }
    } catch (err) {
      if (controller.signal.aborted || (err as { name?: string })?.name === 'AbortError') {
        return;
      }
      setErrorMsg('ไม่สามารถเชื่อมต่อเซิร์ฟเวอร์เพื่อโหลดทะเบียนเอกสารได้');
      setData(null);
    } finally {
      if (!controller.signal.aborted) {
        setLoading(false);
      }
    }
  }, [page, pageSize, sortBy, sortDir, q, docType, category, trimmedFromDate, trimmedToDate]);

  useEffect(() => {
    if (!isFromDateValid || !isToDateValid) {
      abortControllerRef.current?.abort();
      setLoading(false);
      return;
    }
    const timer = window.setTimeout(() => {
      void fetchMasterList();
    }, 120);
    return () => {
      window.clearTimeout(timer);
      abortControllerRef.current?.abort();
    };
  }, [fetchMasterList, isFromDateValid, isToDateValid]);

  const handleSort = (column: SortKey) => {
    if (sortBy === column) {
      setSortDir((prev) => (prev === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortBy(column);
      setSortDir('asc');
    }
    setPage(1);
  };

  const handleClearFilters = () => {
    setQ('');
    setDocType('');
    setCategory('');
    setFromDate('');
    setToDate('');
    setPage(1);
  };

  const handleExportPdf = async () => {
    if (exportingPdf) return;
    if (!isFromDateValid || !isToDateValid) {
      showToast({
        title: 'รูปแบบวันที่ไม่ถูกต้อง',
        description: 'กรุณาระบุช่วงวันที่ พ.ศ. ให้ครบถ้วน (ตัวอย่าง 09/12/2569)',
        variant: 'warning',
      });
      return;
    }
    setExportingPdf(true);
    try {
      const params = new URLSearchParams({
        kind: 'master-list',
        sortBy,
        sortDir,
      });
      if (q.trim()) params.set('q', q.trim());
      if (docType) params.set('docType', docType);
      if (category) params.set('category', category);
      if (trimmedFromDate) params.set('fromDate', trimmedFromDate);
      if (trimmedToDate) params.set('toDate', trimmedToDate);

      const res = await fetch(`/api/reports/pdf?${params.toString()}`, {
        method: 'GET',
        cache: 'no-store',
      });
      if (!res.ok) {
        const errData = await res.json().catch(() => null);
        showToast({
          title: 'ส่งออก PDF ไม่สำเร็จ',
          description: errData?.error ?? 'กรุณาตรวจสอบตัวกรองหรือลองใหม่อีกครั้ง',
          variant: 'error',
        });
        return;
      }

      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = 'docupulse-master-list.pdf';
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);

      showToast({
        title: 'ส่งออกรายงาน PDF สำเร็จ',
        description: 'ไฟล์ทะเบียนเอกสารควบคุมถูกดาวน์โหลดแล้ว',
        variant: 'success',
      });
    } catch {
      showToast({
        title: 'ส่งออก PDF ไม่สำเร็จ',
        description: 'เกิดข้อผิดพลาดในการเชื่อมต่อเซิร์ฟเวอร์',
        variant: 'error',
      });
    } finally {
      setExportingPdf(false);
    }
  };

  const renderSortButton = (label: string, key: SortKey) => {
    const active = sortBy === key;
    return (
      <button
        type="button"
        onClick={() => handleSort(key)}
        className={`inline-flex items-center gap-1 font-bold transition hover:text-[#12A6A0] ${
          active ? 'text-[#0B8E8E] dark:text-[#28C8C8]' : ''
        }`}
      >
        <span>{label}</span>
        <ArrowUpDown className="h-3.5 w-3.5 shrink-0" />
      </button>
    );
  };

  const hasActiveFilters = Boolean(q.trim() || docType || category || fromDate.trim() || toDate.trim());

  return (
    <div className="space-y-5">
      {/* Header */}
      <section className="dp-glass flex flex-col justify-between gap-4 rounded-3xl p-5 sm:flex-row sm:items-center sm:p-6">
        <div>
          <p className="text-xs font-semibold text-[#0B8E8E] dark:text-[#28C8C8]">
            Master List · เอกสารสถานะใช้งาน (ACTIVE)
          </p>
          <h1 className="mt-1 text-xl font-bold text-[#142B46] sm:text-2xl dark:text-white">
            ทะเบียนเอกสารควบคุม
          </h1>
          <p className="mt-1 text-xs text-[#5C738D] dark:text-[#9DB2C7]">
            แสดงเฉพาะเอกสารที่ประกาศใช้งานปัจจุบัน พร้อมข้อมูลวันที่ พ.ศ. และแผนกที่ถือสำเนาควบคุม
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {canExportPdf && (
            <button
              type="button"
              onClick={handleExportPdf}
              disabled={exportingPdf}
              className="dp-glass-subtle inline-flex items-center gap-2 rounded-2xl px-4 py-2 text-xs font-semibold text-[#142B46] transition hover:border-[#12A6A0] disabled:opacity-60 dark:text-white"
            >
              <Download className="h-4 w-4 text-[#12A6A0]" />
              <span>{exportingPdf ? 'กำลังสร้าง PDF...' : 'ส่งออก PDF'}</span>
            </button>
          )}
          {canCreate && (
            <Link
              href="/documents/new"
              className="dp-btn-primary inline-flex items-center gap-1.5 rounded-2xl px-4 py-2 text-xs font-semibold"
            >
              <Plus className="h-4 w-4" />
              <span>สร้างเอกสารใหม่</span>
            </Link>
          )}
        </div>
      </section>

      {/* Search & Filters */}
      <section className="dp-glass rounded-3xl p-4 sm:p-5">
        <div className="grid gap-3 md:grid-cols-12">
          <div className="relative md:col-span-4">
            <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#5C738D] dark:text-[#9DB2C7]" />
            <input
              type="text"
              value={q}
              onChange={(e) => {
                setQ(e.target.value);
                setPage(1);
              }}
              aria-label="ค้นหาทะเบียนเอกสาร"
              placeholder="ค้นหาเลขที่, ชื่อ, ผู้จัดทำ, หรือวันที่ พ.ศ. (09/12/2569)..."
              className="dp-input w-full rounded-2xl py-2 pl-10 pr-3.5 text-xs sm:text-sm"
            />
          </div>

          <div className="md:col-span-2">
            <select
              value={docType}
              onChange={(e) => {
                setDocType(e.target.value);
                setPage(1);
              }}
              aria-label="กรองตามประเภทเอกสารหลัก"
              className="dp-input w-full rounded-2xl px-3 py-2 text-xs sm:text-sm"
            >
              <option value="">ทุกประเภทเอกสาร</option>
              {DOC_TYPES.map((typeCode) => (
                <option key={typeCode} value={typeCode}>
                  {DOC_TYPE_LABELS[typeCode].th}
                </option>
              ))}
            </select>
          </div>

          <div className="md:col-span-2">
            <select
              value={category}
              onChange={(e) => {
                setCategory(e.target.value);
                setPage(1);
              }}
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

          <div className="md:col-span-2">
            <input
              type="text"
              value={fromDate}
              onChange={(e) => {
                setFromDate(e.target.value);
                setPage(1);
              }}
              aria-label="วันประกาศใช้ตั้งแต่ (พ.ศ.)"
              aria-invalid={!isFromDateValid}
              placeholder="ตั้งแต่ (DD/MM/BBBB)"
              className={`dp-input dp-tabular w-full rounded-2xl px-3 py-2 text-xs sm:text-sm ${
                !isFromDateValid ? 'border-[#C32B83]' : ''
              }`}
            />
            {!isFromDateValid && (
              <p className="mt-1 px-1 text-[11px] font-medium text-[#C32B83] dark:text-[#F7B7D4]">
                รูปแบบวันที่ไม่ถูกต้อง (ตัวอย่าง 09/12/2569)
              </p>
            )}
          </div>

          <div className="md:col-span-2">
            <div className="flex items-center gap-2">
              <input
                type="text"
                value={toDate}
                onChange={(e) => {
                  setToDate(e.target.value);
                  setPage(1);
                }}
                aria-label="วันประกาศใช้ถึง (พ.ศ.)"
                aria-invalid={!isToDateValid}
                placeholder="ถึง (DD/MM/BBBB)"
                className={`dp-input dp-tabular w-full rounded-2xl px-3 py-2 text-xs sm:text-sm ${
                  !isToDateValid ? 'border-[#C32B83]' : ''
                }`}
              />
              {hasActiveFilters && (
                <button
                  type="button"
                  onClick={handleClearFilters}
                  aria-label="ล้างตัวกรองทั้งหมด"
                  title="ล้างตัวกรอง"
                  className="dp-glass-subtle shrink-0 rounded-xl p-2 text-[#C32B83] hover:border-[#C32B83]/50"
                >
                  <FilterX className="h-4 w-4" />
                </button>
              )}
            </div>
            {!isToDateValid && (
              <p className="mt-1 px-1 text-[11px] font-medium text-[#C32B83] dark:text-[#F7B7D4]">
                รูปแบบวันที่ไม่ถูกต้อง (ตัวอย่าง 09/12/2569)
              </p>
            )}
          </div>
        </div>
      </section>

      {/* Master List Table */}
      <section className="dp-glass overflow-hidden rounded-3xl">
        {loading ? (
          <div className="space-y-3 p-5">
            {[0, 1, 2, 3, 4].map((i) => (
              <div key={i} className="dp-skeleton h-12 rounded-2xl" />
            ))}
          </div>
        ) : errorMsg ? (
          <div className="p-8 text-center">
            <p className="text-sm font-semibold text-[#C32B83] dark:text-[#F7B7D4]">
              {errorMsg}
            </p>
            <button
              type="button"
              onClick={() => void fetchMasterList()}
              className="dp-btn-primary mt-4 rounded-xl px-4 py-2 text-xs font-semibold"
            >
              ลองใหม่อีกครั้ง
            </button>
          </div>
        ) : !data || data.items.length === 0 ? (
          <div className="p-10 text-center">
            <FileText className="mx-auto h-10 w-10 text-[#5C738D]/60 dark:text-[#9DB2C7]/60" />
            <h2 className="mt-3 text-sm font-bold text-[#142B46] dark:text-white">
              ไม่พบเอกสารในทะเบียนเอกสารควบคุม
            </h2>
            <p className="mt-1 text-xs text-[#5C738D] dark:text-[#9DB2C7]">
              {hasActiveFilters
                ? 'ลองปรับคำค้นหาหรือล้างตัวกรองเพื่อดูรายการทั้งหมด'
                : 'ยังไม่มีเอกสารที่ประกาศใช้งาน (ACTIVE) ในขณะนี้'}
            </p>
          </div>
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[920px] border-collapse text-left text-xs sm:text-[13px]">
                <thead>
                  <tr
                    className="border-b border-[var(--dp-glass-border)] text-[11.5px] text-[#39516E] dark:text-[#E8EDF2]"
                    style={{ backgroundColor: 'var(--dp-table-header)' }}
                  >
                    <th className="px-4 py-3.5">{renderSortButton('เลขที่เอกสาร', 'docNumber')}</th>
                    <th className="px-4 py-3.5">{renderSortButton('ชื่อเอกสาร', 'title')}</th>
                    <th className="px-4 py-3.5">{renderSortButton('ครั้งที่แก้ไข (Rev)', 'revisionNo')}</th>
                    <th className="px-4 py-3.5">{renderSortButton('วันประกาศใช้', 'effectiveDate')}</th>
                    <th className="px-4 py-3.5">{renderSortButton('ประเภทเอกสารหลัก', 'docType')}</th>
                    <th className="px-4 py-3.5">{renderSortButton('ประเภทย่อย', 'docSubtype')}</th>
                    <th className="px-4 py-3.5">{renderSortButton('หมวดหมู่', 'category')}</th>
                    <th className="px-4 py-3.5 font-bold">แผนกที่มีสำเนาเอกสาร</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--dp-glass-border)]">
                  {data.items.map((item) => {
                    const effectiveTh =
                      item.effectiveDateTh || formatBuddhistDate(item.effectiveDate);
                    return (
                      <tr
                        key={item.id}
                        className="transition hover:bg-[var(--dp-table-row-hover)]"
                      >
                        <td className="px-4 py-3.5">
                          <Link
                            href={`/documents/${item.id}`}
                            className="dp-tabular font-bold text-[#0B8E8E] hover:underline dark:text-[#28C8C8]"
                          >
                            {item.docNumber}
                          </Link>
                        </td>
                        <td className="max-w-xs px-4 py-3.5 font-medium text-[#142B46] dark:text-white">
                          <Link href={`/documents/${item.id}`} className="hover:underline">
                            {item.title}
                          </Link>
                        </td>
                        <td className="px-4 py-3.5">
                          <span className="dp-tabular rounded-lg bg-[#142B46]/8 px-2 py-0.5 text-xs font-semibold text-[#142B46] dark:bg-white/10 dark:text-white">
                            Rev {item.revisionNo}
                          </span>
                        </td>
                        <td className="dp-tabular whitespace-nowrap px-4 py-3.5 font-medium text-[#39516E] dark:text-[#E8EDF2]">
                          {effectiveTh}
                        </td>
                        <td className="whitespace-nowrap px-4 py-3.5 text-[#39516E] dark:text-[#E8EDF2]">
                          {item.docTypeLabelTh ?? item.docType}
                        </td>
                        <td className="whitespace-nowrap px-4 py-3.5 text-[#5C738D] dark:text-[#9DB2C7]">
                          {item.docSubtype || '—'}
                        </td>
                        <td className="whitespace-nowrap px-4 py-3.5 text-[#39516E] dark:text-[#E8EDF2]">
                          {item.category}
                        </td>
                        <td className="px-4 py-3.5">
                          {item.copyDepartments && item.copyDepartments.length > 0 ? (
                            <div className="flex flex-wrap gap-1.5">
                              {item.copyDepartments.map((dept) => (
                                <span
                                  key={dept}
                                  className="rounded-full border border-[#12A6A0]/35 bg-[#12A6A0]/10 px-2.5 py-0.5 text-[11px] font-semibold text-[#0B8E8E] dark:text-[#28C8C8]"
                                >
                                  {dept}
                                </span>
                              ))}
                            </div>
                          ) : (
                            <span className="text-xs text-[#5C738D] dark:text-[#9DB2C7]">—</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Pagination Footer */}
            <div className="flex flex-col items-center justify-between gap-3 border-t border-[var(--dp-glass-border)] px-4 py-3.5 sm:flex-row">
              <div className="flex items-center gap-2 text-xs text-[#5C738D] dark:text-[#9DB2C7]">
                <span className="dp-tabular">
                  หน้า {data.page} จาก {data.totalPages} (ทั้งหมด {data.total} รายการ)
                </span>
                <select
                  value={pageSize}
                  onChange={(e) => {
                    setPageSize(Number(e.target.value));
                    setPage(1);
                  }}
                  aria-label="จำนวนรายการต่อหน้า"
                  className="dp-input rounded-xl px-2 py-1 text-xs"
                >
                  <option value={20}>20 / หน้า</option>
                  <option value={50}>50 / หน้า</option>
                  <option value={100}>100 / หน้า</option>
                </select>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={page <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  className="dp-glass-subtle inline-flex items-center gap-1 rounded-xl px-3 py-1.5 text-xs font-semibold text-[#142B46] disabled:opacity-45 dark:text-white"
                >
                  <ChevronLeft className="h-4 w-4" />
                  <span>ก่อนหน้า</span>
                </button>
                <button
                  type="button"
                  disabled={page >= data.totalPages}
                  onClick={() => setPage((p) => Math.min(data.totalPages, p + 1))}
                  className="dp-glass-subtle inline-flex items-center gap-1 rounded-xl px-3 py-1.5 text-xs font-semibold text-[#142B46] disabled:opacity-45 dark:text-white"
                >
                  <span>ถัดไป</span>
                  <ChevronRight className="h-4 w-4" />
                </button>
              </div>
            </div>
          </>
        )}
      </section>
    </div>
  );
}

export default function MasterListPage() {
  return (
    <Suspense
      fallback={
        <div className="dp-glass rounded-3xl p-6">
          <div className="dp-skeleton h-10 w-64 rounded-xl" />
          <div className="dp-skeleton mt-4 h-64 rounded-2xl" />
        </div>
      }
    >
      <MasterListContent />
    </Suspense>
  );
}
