'use client';

import React from 'react';
import Link from 'next/link';
import { ChevronLeft, ChevronRight, Lock, RefreshCw } from 'lucide-react';

export function AccessDeniedCard({
  title = 'คุณไม่มีสิทธิ์เข้าถึงหน้านี้',
  description = 'บัญชีผู้ใช้งานของคุณไม่ได้รับอนุญาตให้เข้าถึงส่วนงานนี้ กรุณาติดต่อผู้ดูแลระบบหากต้องการสิทธิ์เพิ่มเติม',
}: {
  title?: string;
  description?: string;
}) {
  return (
    <div className="dp-glass rounded-2xl p-8 text-center">
      <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-[#C32B83]/15 text-[#C32B83] dark:text-[#F7B7D4]">
        <Lock className="h-6 w-6" aria-hidden="true" />
      </div>
      <h1 className="mt-4 text-base font-bold text-[var(--dp-text-primary)]">{title}</h1>
      <p className="mx-auto mt-1.5 max-w-md text-xs leading-relaxed text-[var(--dp-text-muted)]">
        {description}
      </p>
      <Link
        href="/"
        className="dp-btn-primary mt-5 inline-flex items-center gap-2 rounded-xl px-4 py-2.5 text-xs font-semibold"
      >
        <span>กลับสู่หน้าแดชบอร์ด</span>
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
  return (
    <div className="dp-glass rounded-2xl p-8 text-center">
      <p className="text-sm font-semibold text-[#C32B83] dark:text-[#F7B7D4]">{message}</p>
      <button
        type="button"
        onClick={onRetry}
        className="dp-btn-primary mt-4 inline-flex items-center gap-1.5 rounded-xl px-4 py-2.5 text-xs font-semibold"
      >
        <RefreshCw className="h-4 w-4" aria-hidden="true" />
        <span>ลองใหม่อีกครั้ง</span>
      </button>
    </div>
  );
}

export function TableSkeleton({ rows = 5 }: { rows?: number }) {
  return (
    <div className="space-y-3 p-5" aria-busy="true" aria-label="กำลังโหลดรายการ">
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
  return (
    <div className="flex flex-col items-center justify-between gap-3 border-t border-[var(--dp-glass-border)] px-4 py-3.5 sm:flex-row">
      <div className="flex items-center gap-2 text-xs text-[var(--dp-text-muted)]">
        <span className="dp-tabular">
          หน้า {page} จาก {totalPages} (ทั้งหมด {total} รายการ)
        </span>
        {onPageSizeChange && pageSize !== undefined && (
          <select
            value={pageSize}
            onChange={(e) => onPageSizeChange(Number(e.target.value))}
            aria-label="จำนวนรายการต่อหน้า"
            className="dp-input rounded-xl px-2.5 py-1.5 text-xs"
          >
            <option value={20}>20 / หน้า</option>
            <option value={50}>50 / หน้า</option>
            <option value={100}>100 / หน้า</option>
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
          <span>ก่อนหน้า</span>
        </button>
        <button
          type="button"
          disabled={page >= totalPages}
          onClick={() => onPageChange(Math.min(totalPages, page + 1))}
          className="dp-btn-secondary inline-flex items-center gap-1 rounded-xl px-3 py-1.5 text-xs font-semibold"
        >
          <span>ถัดไป</span>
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
