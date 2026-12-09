'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Download, FileSpreadsheet, FilterX, Printer, Search } from 'lucide-react';
import { useCurrentUser } from '@/components/AppShell';
import { useToast } from '@/components/ToastProvider';
import {
  AccessDeniedCard,
  ErrorRetryCard,
  PaginationBar,
  TableSkeleton,
  triggerBlobDownload,
} from '@/components/WorkflowUiShared';
import { parseBuddhistDateToIso } from '@/lib/dates';
import {
  DOC_CATEGORIES,
  DOC_TYPES,
  DOC_TYPE_LABELS,
  STATUS_LABELS_TH,
  WORKFLOW_STATUSES,
} from '@/lib/domain';
import type { ReportKind } from '@/lib/reports';

interface ReportApiResponse {
  kind: ReportKind;
  title: string;
  subtitle: string;
  generatedAtTh: string;
  generatedBy: string;
  headers: string[];
  rows: string[][];
  total?: number;
  page?: number;
  totalPages?: number;
}

const REPORT_TAB_DEFS: Array<{
  kind: ReportKind;
  label: string;
  perm: 'reports:export_all' | 'audit:view' | 'reports:export_master';
}> = [
  { kind: 'status-summary', label: 'สรุปตามสถานะ', perm: 'reports:export_all' },
  { kind: 'type-summary', label: 'สรุปตามประเภท / หมวดหมู่', perm: 'reports:export_all' },
  { kind: 'filtered-list', label: 'รายการเอกสารตามเงื่อนไข', perm: 'reports:export_all' },
  { kind: 'audit-log', label: 'บันทึกตรวจสอบระบบ (Audit Log)', perm: 'audit:view' },
  { kind: 'master-list', label: 'ทะเบียนเอกสาร (Master List)', perm: 'reports:export_master' },
];

export default function ReportsPage() {
  const { hasPerm } = useCurrentUser();
  const { showToast } = useToast();

  const availableTabs = useMemo(
    () =>
      REPORT_TAB_DEFS.filter((tab) => {
        if (tab.perm === 'reports:export_master') {
          return hasPerm('reports:export_master') || hasPerm('reports:export_all');
        }
        return hasPerm(tab.perm);
      }),
    [hasPerm]
  );

  const [kind, setKind] = useState<ReportKind>(() => availableTabs[0]?.kind ?? 'master-list');
  const [q, setQ] = useState('');
  const [docType, setDocType] = useState('');
  const [category, setCategory] = useState('');
  const [status, setStatus] = useState('');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [page, setPage] = useState(1);

  const [report, setReport] = useState<ReportApiResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [exportingPdf, setExportingPdf] = useState(false);

  useEffect(() => {
    if (availableTabs.length > 0 && !availableTabs.some((t) => t.kind === kind)) {
      setKind(availableTabs[0]!.kind);
      setPage(1);
    }
  }, [availableTabs, kind]);

  const isFromValid = !fromDate.trim() || parseBuddhistDateToIso(fromDate) !== null;
  const isToValid = !toDate.trim() || parseBuddhistDateToIso(toDate) !== null;

  const buildQueryString = useCallback(() => {
    const params = new URLSearchParams({
      kind,
      page: String(page),
      pageSize: '20',
    });
    if (q.trim()) params.set('q', q.trim());
    if (kind !== 'audit-log') {
      if (docType) params.set('docType', docType);
      if (category) params.set('category', category);
    }
    if (kind === 'filtered-list' && status) {
      params.set('status', status);
    }
    if (fromDate.trim()) params.set('fromDate', fromDate.trim());
    if (toDate.trim()) params.set('toDate', toDate.trim());
    return params.toString();
  }, [kind, page, q, docType, category, status, fromDate, toDate]);

  const loadReport = useCallback(async () => {
    if (availableTabs.length === 0 || !isFromValid || !isToValid) return;
    setLoading(true);
    setErrorMsg(null);
    try {
      const res = await fetch(`/api/reports?${buildQueryString()}`, { cache: 'no-store' });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data) {
        setErrorMsg(data?.error ?? 'ไม่สามารถโหลดข้อมูลรายงานได้');
        setReport(null);
      } else {
        setReport(data as ReportApiResponse);
      }
    } catch {
      setErrorMsg('ไม่สามารถเชื่อมต่อเซิร์ฟเวอร์เพื่อโหลดรายงานได้');
      setReport(null);
    } finally {
      setLoading(false);
    }
  }, [availableTabs.length, isFromValid, isToValid, buildQueryString]);

  useEffect(() => {
    const t = window.setTimeout(() => {
      void loadReport();
    }, 100);
    return () => window.clearTimeout(t);
  }, [loadReport]);

  if (availableTabs.length === 0) {
    return <AccessDeniedCard />;
  }

  const handleExportPdf = async () => {
    if (exportingPdf || !isFromValid || !isToValid) return;
    setExportingPdf(true);
    try {
      const res = await fetch(`/api/reports/pdf?${buildQueryString()}`, {
        cache: 'no-store',
      });
      if (!res.ok) {
        const err = await res.json().catch(() => null);
        showToast({
          title: 'ส่งออก PDF ไม่สำเร็จ',
          description: err?.error ?? 'กรุณาลองใหม่อีกครั้ง',
          variant: 'error',
        });
        return;
      }
      const blob = await res.blob();
      triggerBlobDownload(blob, `docupulse-${kind}.pdf`);
      showToast({
        title: 'ส่งออกรายงาน PDF สำเร็จ',
        description: report?.title ?? kind,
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

  return (
    <div className="space-y-5">
      <section className="dp-glass flex flex-col justify-between gap-4 rounded-3xl p-5 sm:flex-row sm:items-center sm:p-6">
        <div>
          <p className="text-xs font-semibold text-[#0B8E8E] dark:text-[#28C8C8]">
            Analytics, Regulatory Reports & Thai PDF Export
          </p>
          <h1 className="mt-1 flex items-center gap-2 text-xl font-bold text-[#142B46] sm:text-2xl dark:text-white">
            <FileSpreadsheet className="h-6 w-6 text-[#12A6A0]" />
            <span>รายงานและการพิมพ์</span>
          </h1>
          <p className="mt-1 text-xs text-[#5C738D] dark:text-[#9DB2C7]">
            ออกรายงานสรุปทะเบียนเอกสารและบันทึกตรวจสอบระบบ (Audit Log) พร้อมส่งออก PDF ภาษาไทยมาตรฐาน พ.ศ.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => window.print()}
            className="dp-glass-subtle inline-flex items-center gap-1.5 rounded-2xl px-3.5 py-2 text-xs font-semibold text-[#142B46] hover:border-[#12A6A0] dark:text-white"
          >
            <Printer className="h-4 w-4 text-[#2E6BC6]" />
            <span>พิมพ์หน้านี้</span>
          </button>
          <button
            type="button"
            onClick={handleExportPdf}
            disabled={exportingPdf}
            className="dp-btn-primary inline-flex items-center gap-1.5 rounded-2xl px-4 py-2 text-xs font-semibold"
          >
            <Download className="h-4 w-4" />
            <span>{exportingPdf ? 'กำลังสร้าง PDF...' : 'ส่งออก PDF (ภาษาไทย)'}</span>
          </button>
        </div>
      </section>

      {/* Report Kind Tabs */}
      <div className="flex flex-wrap gap-2">
        {availableTabs.map((tab) => (
          <button
            key={tab.kind}
            type="button"
            onClick={() => {
              setKind(tab.kind);
              setPage(1);
            }}
            className={`rounded-2xl border px-3.5 py-2 text-xs font-semibold transition ${
              kind === tab.kind
                ? 'border-[#12A6A0] bg-[#12A6A0]/15 text-[#0B8E8E] dark:text-[#28C8C8]'
                : 'border-[var(--dp-glass-border)] bg-[var(--dp-glass-bg)] text-[#39516E] dark:text-[#E8EDF2]'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* Filters */}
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
              placeholder="ค้นหาคำสำคัญหรือวันที่ พ.ศ...."
              className="dp-input w-full rounded-2xl py-2 pl-10 pr-3.5 text-xs sm:text-sm"
            />
          </div>

          {kind !== 'audit-log' && (
            <>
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
                  {DOC_TYPES.map((c) => (
                    <option key={c} value={c}>
                      {DOC_TYPE_LABELS[c].th}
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
                  {DOC_CATEGORIES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>
            </>
          )}

          {kind === 'filtered-list' && (
            <div className="md:col-span-2">
              <select
                value={status}
                onChange={(e) => {
                  setStatus(e.target.value);
                  setPage(1);
                }}
                aria-label="กรองตามสถานะ"
                className="dp-input w-full rounded-2xl px-3 py-2 text-xs sm:text-sm"
              >
                <option value="">ทุกสถานะ</option>
                {WORKFLOW_STATUSES.map((s) => (
                  <option key={s} value={s}>
                    {STATUS_LABELS_TH[s]}
                  </option>
                ))}
              </select>
            </div>
          )}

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
            {(q || docType || category || status || fromDate || toDate) && (
              <button
                type="button"
                onClick={() => {
                  setQ('');
                  setDocType('');
                  setCategory('');
                  setStatus('');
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

      {/* Report Output Table */}
      <section className="dp-glass overflow-hidden rounded-3xl">
        {loading ? (
          <TableSkeleton />
        ) : errorMsg ? (
          <ErrorRetryCard message={errorMsg} onRetry={loadReport} />
        ) : !report ? null : (
          <>
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--dp-glass-border)] px-5 py-4">
              <div>
                <h2 className="text-sm font-bold text-[#142B46] dark:text-white">
                  {report.title}
                </h2>
                <p className="mt-0.5 text-xs text-[#5C738D] dark:text-[#9DB2C7]">
                  {report.subtitle}
                </p>
              </div>
              <div className="dp-tabular text-right text-[11px] text-[#5C738D] dark:text-[#9DB2C7]">
                <div>ออกรายงานโดย {report.generatedBy}</div>
                <div>{report.generatedAtTh}</div>
              </div>
            </div>

            {report.rows.length === 0 ? (
              <div className="p-10 text-center text-xs text-[#5C738D] dark:text-[#9DB2C7]">
                ไม่พบข้อมูลในรายงานตามเงื่อนไขที่เลือก
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[780px] border-collapse text-left text-xs sm:text-[13px]">
                  <thead>
                    <tr
                      className="border-b border-[var(--dp-glass-border)] text-[11.5px] font-bold text-[#39516E] dark:text-[#E8EDF2]"
                      style={{ backgroundColor: 'var(--dp-table-header)' }}
                    >
                      {report.headers.map((header) => (
                        <th key={header} className="px-4 py-3.5">
                          {header}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--dp-glass-border)]">
                    {report.rows.map((row, idx) => (
                      <tr key={idx} className="transition hover:bg-[var(--dp-table-row-hover)]">
                        {row.map((cell, cIdx) => (
                          <td
                            key={cIdx}
                            className="dp-tabular px-4 py-3 text-[#142B46] dark:text-[#E8EDF2]"
                          >
                            {cell}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {typeof report.total === 'number' &&
              typeof report.page === 'number' &&
              typeof report.totalPages === 'number' && (
                <PaginationBar
                  page={report.page}
                  totalPages={report.totalPages}
                  total={report.total}
                  onPageChange={setPage}
                />
              )}
          </>
        )}
      </section>
    </div>
  );
}
