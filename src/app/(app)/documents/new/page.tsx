'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, FilePlus2 } from 'lucide-react';
import { useCurrentUser } from '@/components/AppShell';
import { DocumentForm } from '@/components/DocumentForm';
import { AccessDeniedCard } from '@/components/WorkflowUiShared';
import { DEFAULT_APP_SETTINGS } from '@/lib/domain';

export default function NewDocumentPage() {
  const { hasPerm } = useCurrentUser();
  const canCreate = hasPerm('documents:create');
  const canReadSettings = hasPerm('settings:manage');
  const [maxUploadSizeMb, setMaxUploadSizeMb] = useState(DEFAULT_APP_SETTINGS.maxUploadSizeMb);

  useEffect(() => {
    if (!canCreate || !canReadSettings) return;
    let active = true;
    fetch('/api/settings', { cache: 'no-store' })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (active && data?.settings?.maxUploadSizeMb) {
          setMaxUploadSizeMb(Number(data.settings.maxUploadSizeMb));
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [canCreate, canReadSettings]);

  if (!canCreate) {
    return <AccessDeniedCard />;
  }

  return (
    <div className="space-y-5">
      <section className="dp-glass flex flex-col justify-between gap-4 rounded-3xl p-5 sm:flex-row sm:items-center sm:p-6">
        <div>
          <p className="text-xs font-semibold text-[#0B8E8E] dark:text-[#28C8C8]">
            Document Creation · ฉบับร่างเริ่มต้น (Rev 00)
          </p>
          <h1 className="mt-1 flex items-center gap-2 text-xl font-bold text-[#142B46] sm:text-2xl dark:text-white">
            <FilePlus2 className="h-6 w-6 text-[#12A6A0]" />
            <span>สร้างเอกสารควบคุมใหม่</span>
          </h1>
          <p className="mt-1 text-xs text-[#5C738D] dark:text-[#9DB2C7]">
            กรอกข้อมูลเอกสารและวันที่ พ.ศ. เพื่อสร้างฉบับร่าง (DRAFT) ก่อนส่งทบทวนและอนุมัติ
          </p>
        </div>

        <Link
          href="/master-list"
          className="dp-glass-subtle inline-flex items-center gap-1.5 self-start rounded-2xl px-4 py-2 text-xs font-semibold text-[#142B46] transition hover:border-[#12A6A0] dark:text-white"
        >
          <ArrowLeft className="h-4 w-4" />
          <span>กลับทะเบียนเอกสาร</span>
        </Link>
      </section>

      <section className="dp-glass rounded-3xl p-5 sm:p-6">
        <DocumentForm mode="create" maxUploadSizeMb={maxUploadSizeMb} />
      </section>
    </div>
  );
}
