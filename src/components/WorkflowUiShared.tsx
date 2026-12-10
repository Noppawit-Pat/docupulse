'use client';

import React from 'react';
import Link from 'next/link';
import { ChevronLeft, ChevronRight, Lock, RefreshCw } from 'lucide-react';
import { useLanguage } from '@/components/LanguageProvider';

export function AccessDeniedCard({
  title,
  description,
}: {
  title?: string;
  description?: string;
}) {
  const { t } = useLanguage();
  const resolvedTitle = title ?? t('คุณไม่มีสิทธิ์เข้าถึงหน้านี้', 'Access Denied');
  const resolvedDesc =
    description ??
    t(
      'บัญชีผู้ใช้งานของคุณไม่ได้รับอนุญาตให้เข้าถึงส่วนงานนี้ กรุณาติดต่อผู้ดูแลระบบหากต้องการสิทธิ์เพิ่มเติม',
      'Your account does not have permission to access this section. Contact your administrator if you need access.'
    );

  return (
    <div className="dp-glass rounded-2xl p-8 text-center">
      <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-[var(--dp-danger-soft)] text-[var(--dp-danger)]">
        <Lock className="h-6 w-6" aria-hidden="true" />
      </div>
      <h1 className="mt-4 text-base font-bold text-[var(--dp-text-primary)]">{resolvedTitle}</h1>
      <p className="mx-auto mt-1.5 max-w-md text-xs leading-relaxed text-[var(--dp-text-muted)]">
        {resolvedDesc}
      </p>
      <Link
        href="/"
        className="dp-btn-primary mt-5 inline-flex items-center gap-2 rounded-xl px-4 py-2.5 text-xs font-semibold"
      >
        <span>{t('กลับสู่หน้าแดชบอร์ด', 'Back to Dashboard')}</span>
      </Link>
    </div>
  );
}

export function ErrorRetryCard({
  message,
  onRetry,
}: {
  message: string;
  onRetry: () => void;
}) {
  const { t } = useLanguage();
  return (
    <div className="dp-glass rounded-2xl p-8 text-center">
      <p className="text-sm font-semibold text-[var(--dp-danger)]">{message}</p>
      <button
        type="button"
        onClick={onRetry}
        className="dp-btn-primary mt-4 inline-flex items-center gap-1.5 rounded-xl px-4 py-2.5 text-xs font-semibold"
      >
        <RefreshCw className="h-4 w-4" aria-hidden="true" />
        <span>{t('ลองใหม่อีกครั้ง', 'Try Again')}</span>
      </button>
    </div>
  );
}

export function TableSkeleton({ rows = 5 }: { rows?: number }) {
  const { t } = useLanguage();
  return (
    <div className="space-y-3 p-5" aria-busy="true" aria-label={t('กำลังโหลดรายการ', 'Loading list')}>
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className="dp-skeleton h-12 rounded-xl" />
      ))}
    </div>
  );
}

export function PaginationBar({
  page,
  totalPages,
  total,
  pageSize,
  onPageChange,
  onPageSizeChange,
}: {
  page: number;
  totalPages: number;
  total: number;
  pageSize?: number;
  onPageChange: (nextPage: number) => void;
  onPageSizeChange?: (nextPageSize: number) => void;
}) {
  const { t } = useLanguage();
  return (
    <div className="flex flex-col items-center justify-between gap-3 border-t border-[var(--dp-glass-border)] px-4 py-3.5 sm:flex-row">
      <div className="flex items-center gap-2 text-xs text-[var(--dp-text-muted)]">
        <span className="dp-tabular">
          {t(
            `หน้า ${page} จาก ${totalPages} (ทั้งหมด ${total} รายการ)`,
            `Page ${page} of ${totalPages} (${total} total)`
          )}
        </span>
        {onPageSizeChange && pageSize !== undefined && (
          <select
            value={pageSize}
            onChange={(e) => onPageSizeChange(Number(e.target.value))}
            aria-label={t('จำนวนรายการต่อหน้า', 'Rows per page')}
            className="dp-input rounded-xl px-2.5 py-1.5 text-xs"
          >
            <option value={20}>{t('20 / หน้า', '20 / page')}</option>
            <option value={50}>{t('50 / หน้า', '50 / page')}</option>
            <option value={100}>{t('100 / หน้า', '100 / page')}</option>
          </select>
        )}
      </div>

      <div className="flex items-center gap-2">
        <button
          type="button"
          disabled={page <= 1}
          onClick={() => onPageChange(Math.max(1, page - 1))}
          className="dp-btn-secondary inline-flex items-center gap-1 rounded-xl px-3 py-1.5 text-xs font-semibold"
        >
          <ChevronLeft className="h-4 w-4" aria-hidden="true" />
          <span>{t('ก่อนหน้า', 'Previous')}</span>
        </button>
        <button
          type="button"
          disabled={page >= totalPages}
          onClick={() => onPageChange(Math.min(totalPages, page + 1))}
          className="dp-btn-secondary inline-flex items-center gap-1 rounded-xl px-3 py-1.5 text-xs font-semibold"
        >
          <span>{t('ถัดไป', 'Next')}</span>
          <ChevronRight className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}

export function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
