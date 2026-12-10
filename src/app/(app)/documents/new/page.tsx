'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, FilePlus2 } from 'lucide-react';
import { useCurrentUser } from '@/components/AppShell';
import { DocumentForm } from '@/components/DocumentForm';
import { useLanguage } from '@/components/LanguageProvider';
import { AccessDeniedCard } from '@/components/WorkflowUiShared';
import { DEFAULT_APP_SETTINGS } from '@/lib/domain';

export default function NewDocumentPage() {
  const { hasPerm } = useCurrentUser();
  const { t } = useLanguage();
  const canCreate = hasPerm('documents:create');
  const [maxUploadSizeMb, setMaxUploadSizeMb] = useState(DEFAULT_APP_SETTINGS.maxUploadSizeMb);

  useEffect(() => {
    if (!canCreate) return;
    let active = true;
    fetch('/api/settings/limits', { cache: 'no-store' })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (active && typeof data?.maxUploadSizeMb === 'number') {
          setMaxUploadSizeMb(Number(data.maxUploadSizeMb));
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [canCreate]);

  if (!canCreate) {
    return <AccessDeniedCard />;
  }

  return (
    <div className="space-y-5">
      <section className="dp-glass flex flex-col justify-between gap-4 rounded-2xl p-5 sm:flex-row sm:items-center sm:p-6">
        <div className="min-w-0">
          <h1 className="flex items-center gap-2 text-xl font-bold text-[var(--dp-text-primary)] sm:text-2xl">
            <FilePlus2 className="h-6 w-6 shrink-0 text-[var(--dp-accent)]" aria-hidden="true" />
            <span>{t('สร้างเอกสารควบคุมใหม่', 'Create Controlled Document')}</span>
          </h1>
          <p className="mt-1 text-xs text-[var(--dp-text-muted)]">
            {t(
              'กรอกข้อมูลเอกสารและวันที่ พ.ศ. เพื่อสร้างฉบับร่าง (DRAFT) ก่อนส่งทบทวนและอนุมัติ',
              'Enter document details and Buddhist calendar dates to create a draft (Rev 00) before submitting for review.'
            )}
          </p>
        </div>

        <Link
          href="/master-list"
          className="dp-glass-subtle inline-flex items-center gap-1.5 self-start rounded-2xl px-4 py-2 text-xs font-semibold text-[var(--dp-text-primary)] transition hover:border-[var(--dp-accent)]"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          <span>{t('กลับทะเบียนเอกสาร', 'Back to Master List')}</span>
        </Link>
      </section>

      <section className="dp-glass rounded-2xl p-5 sm:p-6">
        <DocumentForm mode="create" maxUploadSizeMb={maxUploadSizeMb} />
      </section>
    </div>
  );
}
