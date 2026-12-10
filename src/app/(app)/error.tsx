'use client';

import React, { useEffect } from 'react';
import Link from 'next/link';
import { AlertTriangle, LayoutDashboard, RefreshCw } from 'lucide-react';

export default function AppRouteError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error('[DocuPulse] Route boundary error:', error);
  }, [error]);

  return (
    <div className="dp-glass mx-auto my-8 max-w-xl rounded-2xl p-8 text-center">
      <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-[#C32B83]/15 text-[#C32B83] dark:text-[#F7B7D4]">
        <AlertTriangle className="h-6 w-6" aria-hidden="true" />
      </div>
      <h1 className="mt-4 text-lg font-bold text-[var(--dp-text-primary)]">
        เกิดข้อผิดพลาดระหว่างแสดงผลหน้านี้
      </h1>
      <p className="mt-1.5 text-sm leading-relaxed text-[var(--dp-text-muted)]">
        ระบบไม่สามารถโหลดข้อมูลส่วนนี้ได้ชั่วคราว คุณสามารถลองโหลดหน้านี้ใหม่หรือกลับไปยังหน้าแดชบอร์ดหลักได้
      </p>

      <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
        <button
          type="button"
          onClick={() => reset()}
          className="dp-btn-primary inline-flex items-center gap-2 rounded-xl px-4 py-2.5 text-xs font-semibold"
        >
          <RefreshCw className="h-4 w-4" aria-hidden="true" />
          <span>ลองใหม่อีกครั้ง</span>
        </button>
        <Link
          href="/"
          className="dp-btn-secondary inline-flex items-center gap-2 rounded-xl px-4 py-2.5 text-xs font-semibold"
        >
          <LayoutDashboard className="h-4 w-4 text-[var(--dp-accent)]" aria-hidden="true" />
          <span>กลับสู่หน้าแดชบอร์ด</span>
        </Link>
      </div>
    </div>
  );
}
