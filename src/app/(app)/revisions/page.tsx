'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { FilterX, History, Search } from 'lucide-react';
import { useCurrentUser } from '@/components/AppShell';
import { BuddhistDateFilterInput } from '@/components/BuddhistDateInput';
import { useLanguage } from '@/components/LanguageProvider';
import { StatusPill } from '@/components/StatusPill';
import {
  AccessDeniedCard,
  ErrorRetryCard,
  PaginationBar,
  TableSkeleton,
} from '@/components/WorkflowUiShared';
import { parseBuddhistDateToIso } from '@/lib/dates';
import { DOC_TYPES, DOC_TYPE_LABELS } from '@/lib/domain';
import { getDocTypeLabel, getWorkflowActionLabel } from '@/lib/i18n';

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

const ACTION_CODES = [
  'CREATE_DRAFT',
  'CREATE_REVISION',
  'SUBMIT_REVIEW',
  'REVIEW_PASS',
  'SUBMIT_APPROVE',
  'APPROVE',
  'REJECT',
  'REOPEN_DRAFT',
  'PUBLISH_ACTIVE',
  'AUTO_CANCEL_PREVIOUS',
  'CONFIRM_NO_CHANGE',
  'MANUAL_CANCEL',
  'DESTROY',
] as const;

export default function RevisionsPage() {
  const { hasPerm } = useCurrentUser();
  const { locale, t } = useLanguage();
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
        setErrorMsg(
          data?.error ??
            t('ไม่สามารถโหลดบันทึกการแก้ไขเอกสารได้', 'Unable to load revision ledger')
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
          'ไม่สามารถเชื่อมต่อเซิร์ฟเวอร์เพื่อโหลดบันทึกการแก้ไขได้',
          'Unable to connect to the server to load revision history'
        )
      );
      setItems([]);
    } finally {
      setLoading(false);
    }
  }, [canView, isFromValid, isToValid, page, pageSize, q, action, docType, fromDate, toDate, t]);

  useEffect(() => {
    const tmr = window.setTimeout(() => {
      void loadRevisions();
    }, 120);
    return () => window.clearTimeout(tmr);
  }, [loadRevisions]);

  if (!canView) {
    return <AccessDeniedCard />;
  }

  return (
    <div className="space-y-5">
      <section className="dp-glass rounded-2xl p-5 sm:p-6">
        <h1 className="flex items-center gap-2 text-xl font-bold text-[var(--dp-text-primary)] sm:text-2xl">
          <History className="h-6 w-6 shrink-0 text-[var(--dp-accent)]" aria-hidden="true" />
          <span>{t('บันทึกการแก้ไขเอกสาร', 'Revision & Workflow Ledger')}</span>
        </h1>
        <p className="mt-1 text-xs text-[var(--dp-text-muted)]">
          {t(
            'ติดตามประวัติการสร้างฉบับร่าง การเปิด Revision ใหม่ การทบทวน อนุมัติ ประกาศใช้ และยกเลิกตามลำดับเวลา',
            'Chronological audit ledger of drafts, revisions, reviews, approvals, publications, and cancellations.'
          )}
        </p>
      </section>

      <section className="dp-glass rounded-2xl p-4 sm:p-5">
        <div className="grid gap-3 md:grid-cols-12">
          <div className="relative md:col-span-4">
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
              aria-label={t('ค้นหาบันทึกการแก้ไข', 'Search revision ledger')}
              placeholder={t(
                'ค้นหาเลขที่เอกสาร, ชื่อ, ผู้ดำเนินการ, หมายเหตุ...',
                'Search doc no., title, actor, notes...'
              )}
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
              aria-label={t('กรองตามกิจกรรม', 'Filter by action')}
              className="dp-input w-full rounded-2xl px-3 py-2 text-xs sm:text-sm"
            >
              <option value="">{t('ทุกกิจกรรม', 'All actions')}</option>
              {ACTION_CODES.map((code) => (
                <option key={code} value={code}>
                  {getWorkflowActionLabel(code, locale)}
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
          <ErrorRetryCard message={errorMsg} onRetry={loadRevisions} />
        ) : items.length === 0 ? (
          <div className="p-10 text-center text-xs text-[var(--dp-text-muted)]">
            {t('ไม่พบบันทึกการแก้ไขเอกสารที่ตรงกับเงื่อนไข', 'No matching revision records found')}
          </div>
        ) : (
          <>
            <div className="dp-table-sticky overflow-x-auto">
              <table className="w-full min-w-[880px] border-collapse text-left text-xs sm:text-[13px]">
                <thead>
                  <tr
                    className="border-b border-[var(--dp-glass-border)] text-xs font-bold text-[var(--dp-text-secondary)]"
                    style={{ backgroundColor: 'var(--dp-table-header)' }}
                  >
                    <th className="px-4 py-3.5">{t('วัน-เวลา (พ.ศ.)', 'Date & Time (B.E.)')}</th>
                    <th className="px-4 py-3.5">{t('เลขที่เอกสาร / Rev', 'Doc No. / Rev')}</th>
                    <th className="px-4 py-3.5">{t('ชื่อเอกสาร', 'Document Title')}</th>
                    <th className="px-4 py-3.5">{t('กิจกรรม', 'Action')}</th>
                    <th className="px-4 py-3.5">{t('การเปลี่ยนสถานะ', 'Transition')}</th>
                    <th className="px-4 py-3.5">{t('ผู้ดำเนินการ', 'Actor')}</th>
                    <th className="px-4 py-3.5">{t('หมายเหตุ', 'Comment')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--dp-glass-border)]">
                  {items.map((item) => (
                    <tr key={item.id} className="transition hover:bg-[var(--dp-table-row-hover)]">
                      <td className="dp-tabular whitespace-nowrap px-4 py-3.5 text-[var(--dp-text-muted)]">
                        {item.createdAtTh}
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
                        {locale === 'en'
                          ? getWorkflowActionLabel(item.action, 'en')
                          : item.actionLabelTh}
                      </td>
                      <td className="px-4 py-3.5">
                        <div className="flex flex-wrap items-center gap-1.5">
                          {item.fromStatus && <StatusPill status={item.fromStatus} />}
                          {item.fromStatus && (
                            <span className="text-[var(--dp-text-muted)]">
                              {locale === 'en' ? '→' : '→'}
                            </span>
                          )}
                          <StatusPill status={item.toStatus} />
                        </div>
                      </td>
                      <td className="whitespace-nowrap px-4 py-3.5 text-[var(--dp-text-secondary)]">
                        {item.actorName}
                      </td>
                      <td className="max-w-xs px-4 py-3.5 text-[var(--dp-text-muted)]">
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
