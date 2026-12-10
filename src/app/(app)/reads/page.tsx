'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { Eye, FilterX, Search } from 'lucide-react';
import { useCurrentUser } from '@/components/AppShell';
import { BuddhistDateFilterInput } from '@/components/BuddhistDateInput';
import { useLanguage } from '@/components/LanguageProvider';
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
  const { t } = useLanguage();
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
        setErrorMsg(
          data?.error ?? t('ไม่สามารถโหลดบันทึกการอ่านเอกสารได้', 'Unable to load read audit logs')
        );
        setItems([]);
      } else {
        setItems(Array.isArray(data.items) ? data.items : []);
        setTotal(Number(data.total ?? 0));
        setTotalPages(Number(data.totalPages ?? 1));
      }
    } catch {
      setErrorMsg(
        t(
          'ไม่สามารถเชื่อมต่อเซิร์ฟเวอร์เพื่อโหลดบันทึกการอ่านได้',
          'Unable to connect to the server to load read logs'
        )
      );
      setItems([]);
    } finally {
      setLoading(false);
    }
  }, [isFromValid, isToValid, page, pageSize, q, actionType, fromDate, toDate, t]);

  useEffect(() => {
    const tmr = window.setTimeout(() => {
      void loadReads();
    }, 120);
    return () => window.clearTimeout(tmr);
  }, [loadReads]);

  return (
    <div className="space-y-5">
      <section className="dp-glass rounded-2xl p-5 sm:p-6">
        <h1 className="flex items-center gap-2 text-xl font-bold text-[var(--dp-text-primary)] sm:text-2xl">
          <Eye className="h-6 w-6 shrink-0 text-[var(--dp-accent)]" aria-hidden="true" />
          <span>{t('บันทึกการอ่านและการรับทราบเอกสาร', 'Document Read & Acknowledgement Log')}</span>
        </h1>
        <p className="mt-1 text-xs text-[var(--dp-text-muted)]">
          {canViewAll
            ? t(
                'แสดงประวัติการเปิดดูเอกสาร (VIEW) และการกดรับทราบ (ACKNOWLEDGE) ของบุคลากรทั้งหมด',
                'Audit log of all staff document views (VIEW) and read acknowledgements (ACKNOWLEDGE).'
              )
            : t(
                'แสดงประวัติการเปิดดูและรับทราบเอกสารของคุณ',
                'History of your document views and read acknowledgements.'
              )}
        </p>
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
              onChange={(e) => {
                setQ(e.target.value);
                setPage(1);
              }}
              aria-label={t('ค้นหาบันทึกการอ่านเอกสาร', 'Search read audit logs')}
              placeholder={t(
                'ค้นหาเลขที่เอกสาร, ชื่อเอกสาร, ชื่อผู้อ่าน, แผนก...',
                'Search doc no., title, reader, department...'
              )}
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
              aria-label={t('กรองประเภทการอ่าน', 'Filter by activity type')}
              className="dp-input w-full rounded-2xl px-3 py-2 text-xs sm:text-sm"
            >
              <option value="">{t('ทุกประเภทกิจกรรม', 'All activity types')}</option>
              <option value="VIEW">{t('เปิดดูเอกสาร (VIEW)', 'Viewed (VIEW)')}</option>
              <option value="ACKNOWLEDGE">
                {t('รับทราบเอกสาร (ACKNOWLEDGE)', 'Acknowledged (ACKNOWLEDGE)')}
              </option>
            </select>
          </div>

          <div className="md:col-span-2">
            <BuddhistDateFilterInput
              value={fromDate}
              onChange={(next) => {
                setFromDate(next);
                setPage(1);
              }}
              ariaLabel={t('วันที่ตั้งแต่ (พ.ศ.)', 'From date (B.E.)')}
              invalid={!isFromValid}
              placeholder={t('ตั้งแต่ (DD/MM/BBBB)', 'From (DD/MM/BBBB)')}
              align="left"
            />
          </div>

          <div className="flex items-center gap-2 md:col-span-2">
            <BuddhistDateFilterInput
              value={toDate}
              onChange={(next) => {
                setToDate(next);
                setPage(1);
              }}
              ariaLabel={t('วันที่ถึง (พ.ศ.)', 'To date (B.E.)')}
              invalid={!isToValid}
              placeholder={t('ถึง (DD/MM/BBBB)', 'To (DD/MM/BBBB)')}
              align="right"
              className="flex-1"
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
                aria-label={t('ล้างตัวกรอง', 'Clear filters')}
                className="dp-glass-subtle shrink-0 rounded-xl p-2 text-[var(--dp-danger)]"
              >
                <FilterX className="h-4 w-4" aria-hidden="true" />
              </button>
            )}
          </div>
        </div>
      </section>

      <section className="dp-glass overflow-hidden rounded-2xl">
        {loading ? (
          <TableSkeleton />
        ) : errorMsg ? (
          <ErrorRetryCard message={errorMsg} onRetry={loadReads} />
        ) : items.length === 0 ? (
          <div className="p-10 text-center text-xs text-[var(--dp-text-muted)]">
            {t('ไม่พบประวัติการอ่านเอกสาร', 'No document read logs found')}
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
                    <th className="px-4 py-3.5">{t('วัน-เวลา (พ.ศ.)', 'Date & Time (B.E.)')}</th>
                    <th className="px-4 py-3.5">{t('เลขที่เอกสาร / Rev', 'Doc No. / Rev')}</th>
                    <th className="px-4 py-3.5">{t('ชื่อเอกสาร', 'Document Title')}</th>
                    <th className="px-4 py-3.5">{t('ผู้ใช้งาน', 'User')}</th>
                    <th className="px-4 py-3.5">{t('แผนก', 'Department')}</th>
                    <th className="px-4 py-3.5">{t('กิจกรรม', 'Activity')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--dp-glass-border)]">
                  {items.map((item) => (
                    <tr key={item.id} className="transition hover:bg-[var(--dp-table-row-hover)]">
                      <td className="dp-tabular whitespace-nowrap px-4 py-3.5 text-[var(--dp-text-muted)]">
                        {item.readAtTh}
                      </td>
                      <td className="px-4 py-3.5">
                        <Link
                          href={`/documents/${item.revisionId}`}
                          className="dp-tabular font-bold text-[var(--dp-accent-strong)] hover:underline"
                        >
                          {item.docNumber} Rev {item.revisionNo}
                        </Link>
                      </td>
                      <td className="max-w-xs px-4 py-3.5 font-medium text-[var(--dp-text-primary)]">
                        {item.docTitle}
                      </td>
                      <td className="px-4 py-3.5 font-semibold text-[var(--dp-text-primary)]">
                        {item.userName}
                      </td>
                      <td className="px-4 py-3.5 text-[var(--dp-text-secondary)]">
                        {item.department || '—'}
                      </td>
                      <td className="px-4 py-3.5">
                        <span
                          className={`rounded-full border px-2.5 py-0.5 text-xs font-semibold ${
                            item.actionType === 'ACKNOWLEDGE'
                              ? 'border-[var(--dp-accent)]/40 bg-[var(--dp-accent-soft)] text-[var(--dp-accent-strong)]'
                              : 'border-[var(--dp-info-border)] bg-[var(--dp-info-bg)] text-[var(--dp-info)]'
                          }`}
                        >
                          {item.actionType === 'ACKNOWLEDGE'
                            ? t(item.actionLabelTh, 'Acknowledged')
                            : t(item.actionLabelTh, 'Viewed')}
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
