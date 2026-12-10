'use client';

import React, { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import {
  ArrowRight,
  ClipboardList,
  FilterX,
  Plus,
  Search,
} from 'lucide-react';
import { useCurrentUser } from '@/components/AppShell';
import { useLanguage } from '@/components/LanguageProvider';
import { StatusPill } from '@/components/StatusPill';
import {
  AccessDeniedCard,
  ErrorRetryCard,
  PaginationBar,
  TableSkeleton,
} from '@/components/WorkflowUiShared';
import type { AuthUser } from '@/lib/auth';
import {
  DOC_CATEGORIES,
  DOC_TYPES,
  DOC_TYPE_LABELS,
  type PermissionCode,
  type WorkflowStatus,
} from '@/lib/domain';
import { type AppLocale, getDocTypeLabel, getStatusLabel } from '@/lib/i18n';
import { canPerformAction } from '@/lib/rbac';
import type { PublicDocumentRevision } from '@/lib/workflow';

export const PRE_ACTIVE_STATUSES = [
  'DRAFT',
  'PENDING_REVIEW',
  'REVIEWED',
  'PENDING_APPROVED',
  'APPROVED',
  'REJECTED',
] as const;

export type PreActiveStatus = (typeof PRE_ACTIVE_STATUSES)[number];

const PRE_ACTIVE_STATUS_PARAM = PRE_ACTIVE_STATUSES.join(',');

interface NextStepGuidance {
  hintText: string;
  actionLabel: string;
  tone: 'teal' | 'amber' | 'magenta' | 'neutral';
  detailNote?: string | null;
}

const TONE_BADGE_CLASSES: Record<NextStepGuidance['tone'], string> = {
  teal: 'border-[var(--dp-accent)]/35 bg-[var(--dp-accent-soft)] text-[var(--dp-accent-strong)]',
  amber:
    'border-[var(--dp-warning-border)] bg-[var(--dp-warning-bg)] text-[var(--dp-warning)]',
  magenta:
    'border-[var(--dp-danger-border)] bg-[var(--dp-danger-bg)] text-[var(--dp-danger)]',
  neutral:
    'border-[var(--dp-glass-border-strong)] bg-[var(--dp-glass-subtle)] text-[var(--dp-text-secondary)]',
};

function getNextStepGuidance(
  doc: PublicDocumentRevision,
  authUserLike: AuthUser | null,
  locale: AppLocale
): NextStepGuidance {
  const isEn = locale === 'en';
  const status = doc.status as WorkflowStatus;
  const target = {
    recordedById: doc.recordedById,
    status,
  };

  switch (status) {
    case 'DRAFT': {
      if (!doc.hasFile) {
        return {
          hintText: isEn
            ? 'Please upload an attachment before submitting for review'
            : 'กรุณาอัปโหลดไฟล์แนบก่อนส่งทบทวน',
          actionLabel: isEn ? 'Upload File' : 'อัปโหลดไฟล์',
          tone: 'amber',
        };
      }
      if (authUserLike && canPerformAction(authUserLike, 'SUBMIT_REVIEW', target)) {
        return {
          hintText: isEn ? 'Ready to submit for review' : 'พร้อมส่งทบทวน',
          actionLabel: isEn ? 'Submit Review' : 'เปิดส่งทบทวน',
          tone: 'teal',
        };
      }
      return {
        hintText: isEn ? 'Draft (awaiting submission)' : 'ฉบับร่าง (รอส่งทบทวน)',
        actionLabel: isEn ? 'Open' : 'เปิดดู',
        tone: 'neutral',
      };
    }

    case 'PENDING_REVIEW': {
      if (
        authUserLike &&
        doc.recordedById === authUserLike.id &&
        authUserLike.role !== 'ADMIN'
      ) {
        return {
          hintText: isEn
            ? 'Awaiting another reviewer (cannot review own draft)'
            : 'รอผู้ทบทวนท่านอื่น (ห้ามตรวจเอกสารตนเอง)',
          actionLabel: isEn ? 'Open' : 'เปิดดู',
          tone: 'magenta',
        };
      }
      if (authUserLike && canPerformAction(authUserLike, 'REVIEW_PASS', target)) {
        return {
          hintText: isEn ? 'Awaiting your review (Pass / Reject)' : 'รอคุณทบทวน (ผ่าน / ตีกลับ)',
          actionLabel: isEn ? 'Review' : 'เข้าทบทวน',
          tone: 'teal',
        };
      }
      return {
        hintText: isEn ? 'Awaiting reviewer' : 'รอผู้ทบทวนตรวจสอบ',
        actionLabel: isEn ? 'Open' : 'เปิดดู',
        tone: 'neutral',
      };
    }

    case 'REVIEWED': {
      if (authUserLike && canPerformAction(authUserLike, 'SUBMIT_APPROVE', target)) {
        return {
          hintText: isEn ? 'Ready to submit for approval' : 'พร้อมส่งขออนุมัติ',
          actionLabel: isEn ? 'Submit Approval' : 'ส่งอนุมัติ',
          tone: 'teal',
        };
      }
      return {
        hintText: isEn ? 'Awaiting submission for approval' : 'รอส่งขออนุมัติ',
        actionLabel: isEn ? 'Open' : 'เปิดดู',
        tone: 'neutral',
      };
    }

    case 'PENDING_APPROVED': {
      if (authUserLike && canPerformAction(authUserLike, 'APPROVE', target)) {
        return {
          hintText: isEn ? 'Awaiting your approval decision' : 'รอคุณพิจารณาอนุมัติ',
          actionLabel: isEn ? 'Approve' : 'พิจารณาอนุมัติ',
          tone: 'magenta',
        };
      }
      return {
        hintText: isEn ? 'Awaiting approver decision' : 'รอผู้อนุมัติพิจารณา',
        actionLabel: isEn ? 'Open' : 'เปิดดู',
        tone: 'neutral',
      };
    }

    case 'APPROVED': {
      if (authUserLike && canPerformAction(authUserLike, 'PUBLISH_ACTIVE', target)) {
        return {
          hintText: isEn ? 'Ready to publish (ACTIVE)' : 'พร้อมบันทึกประกาศใช้ (ACTIVE)',
          actionLabel: isEn ? 'Publish' : 'ประกาศใช้',
          tone: 'teal',
        };
      }
      return {
        hintText: isEn ? 'Awaiting publication' : 'รอบันทึกประกาศใช้',
        actionLabel: isEn ? 'Open' : 'เปิดดู',
        tone: 'neutral',
      };
    }

    case 'REJECTED': {
      const reason = doc.rejectionReason?.trim();
      const shortReason =
        reason && reason.length > 72 ? `${reason.slice(0, 72)}...` : reason || null;
      return {
        hintText: isEn
          ? 'Rejected — return to draft to revise'
          : 'ถูกตีกลับแก้ไข — นำกลับเป็นร่างเพื่อแก้ไข',
        actionLabel: isEn ? 'Revise' : 'เปิดแก้ไข',
        tone: 'magenta',
        detailNote: shortReason,
      };
    }

    default:
      return {
        hintText: getStatusLabel(status, locale),
        actionLabel: isEn ? 'Open' : 'เปิดดู',
        tone: 'neutral',
      };
  }
}

function isValidPreActiveStatus(value: string | null): value is PreActiveStatus {
  return Boolean(value && (PRE_ACTIVE_STATUSES as readonly string[]).includes(value));
}

function InProgressContent() {
  const searchParams = useSearchParams();
  const { user, permissions, hasPerm } = useCurrentUser();
  const { locale, t } = useLanguage();
  const canViewNonActive = hasPerm('documents:view_non_active');
  const canCreate = hasPerm('documents:create');

  const statusQueryParam = searchParams.get('status');
  const initialStatus: '' | PreActiveStatus = isValidPreActiveStatus(statusQueryParam)
    ? statusQueryParam
    : '';

  const [selectedStatus, setSelectedStatus] = useState<'' | PreActiveStatus>(initialStatus);
  const [q, setQ] = useState('');
  const [docType, setDocType] = useState('');
  const [category, setCategory] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);

  const [items, setItems] = useState<PublicDocumentRevision[]>([]);
  const [statusCounts, setStatusCounts] = useState<Record<string, number>>({});
  const [total, setTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const lastSyncedQueryStatusRef = useRef(statusQueryParam);

  useEffect(() => {
    if (statusQueryParam !== lastSyncedQueryStatusRef.current) {
      lastSyncedQueryStatusRef.current = statusQueryParam;
      setSelectedStatus(isValidPreActiveStatus(statusQueryParam) ? statusQueryParam : '');
      setPage(1);
    }
  }, [statusQueryParam]);

  const authUserLike = useMemo<AuthUser | null>(() => {
    if (!user) return null;
    return {
      id: user.id,
      username: user.username,
      fullName: user.fullName,
      email: user.email ?? null,
      department: user.department ?? null,
      role: user.role,
      roleName: user.roleName ?? user.role,
      canDownload: user.canDownload,
      isActive: user.isActive ?? true,
      mustChangePassword: user.mustChangePassword,
      permissions: permissions as PermissionCode[],
    };
  }, [user, permissions]);

  const loadDocuments = useCallback(async () => {
    if (!canViewNonActive) return;

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setLoading(true);
    setErrorMsg(null);
    try {
      const params = new URLSearchParams({
        mode: 'all',
        status: selectedStatus || PRE_ACTIVE_STATUS_PARAM,
        includeStatusCounts: 'true',
        sortBy: 'lastEditedAt',
        sortDir: 'desc',
        page: String(page),
        pageSize: String(pageSize),
      });
      if (q.trim()) params.set('q', q.trim());
      if (docType) params.set('docType', docType);
      if (category) params.set('category', category);

      const res = await fetch(`/api/documents?${params.toString()}`, {
        cache: 'no-store',
        signal: controller.signal,
      });
      const data = await res.json().catch(() => null);
      if (controller.signal.aborted) return;

      if (!res.ok || !data) {
        setErrorMsg(
          data?.error ??
            t(
              'ไม่สามารถโหลดรายการเอกสารระหว่างดำเนินการได้',
              'Unable to load in-progress documents'
            )
        );
        setItems([]);
      } else {
        setItems(Array.isArray(data.items) ? data.items : []);
        setStatusCounts(
          data.statusCounts && typeof data.statusCounts === 'object' ? data.statusCounts : {}
        );
        setTotal(Number(data.total ?? 0));
        setTotalPages(Math.max(1, Number(data.totalPages ?? 1)));
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      if (controller.signal.aborted) return;
      setErrorMsg(
        t(
          'ไม่สามารถเชื่อมต่อเซิร์ฟเวอร์เพื่อโหลดรายการเอกสารระหว่างดำเนินการได้',
          'Unable to connect to the server to load in-progress documents'
        )
      );
      setItems([]);
    } finally {
      if (!controller.signal.aborted) {
        setLoading(false);
      }
    }
  }, [canViewNonActive, selectedStatus, q, docType, category, page, pageSize, t]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadDocuments();
    }, 100);
    return () => window.clearTimeout(timer);
  }, [loadDocuments]);

  useEffect(() => {
    return () => abortRef.current?.abort();
  }, []);

  if (!canViewNonActive) {
    return <AccessDeniedCard />;
  }

  const totalPreActiveCount = PRE_ACTIVE_STATUSES.reduce(
    (sum, st) => sum + Number(statusCounts[st] ?? 0),
    0
  );

  const hasActiveFilters = Boolean(selectedStatus || q.trim() || docType || category);

  const handleClearFilters = () => {
    setSelectedStatus('');
    setQ('');
    setDocType('');
    setCategory('');
    setPage(1);
  };

  return (
    <div className="space-y-5">
      {/* Header Card */}
      <section className="dp-glass rounded-2xl p-5 sm:p-6">
        <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
          <div className="min-w-0">
            <h1 className="flex items-center gap-2 text-xl font-bold text-[var(--dp-text-primary)] sm:text-2xl">
              <ClipboardList className="h-6 w-6 shrink-0 text-[var(--dp-accent)]" aria-hidden="true" />
              <span>
                {t(
                  'ทะเบียนเอกสารระหว่างดำเนินการ (ก่อนประกาศใช้)',
                  'In-Progress Documents (Pre-Active)'
                )}
              </span>
            </h1>
            <p className="mt-1 text-xs text-[var(--dp-text-muted)]">
              {t(
                'ติดตามเอกสารทุกฉบับตั้งแต่ฉบับร่าง รอทบทวน ทบทวนแล้ว รออนุมัติ อนุมัติแล้ว และตีกลับแก้ไข พร้อมคำแนะนำขั้นตอนถัดไป',
                'Track every draft, pending review, reviewed, pending approval, approved, and rejected revision with next-step guidance.'
              )}
            </p>
          </div>

          {canCreate && (
            <Link
              href="/documents/new"
              className="dp-btn-primary inline-flex shrink-0 items-center justify-center gap-1.5 rounded-2xl px-4 py-2.5 text-xs font-semibold sm:text-sm"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              <span>{t('สร้างเอกสารใหม่', 'New Document')}</span>
            </Link>
          )}
        </div>

        {/* Stage Summary Filter Pills */}
        <div
          role="group"
          aria-label={t('กรองตามขั้นตอนก่อนประกาศใช้', 'Filter by pre-active stage')}
          className="mt-4 flex flex-wrap gap-2"
        >
          <button
            type="button"
            onClick={() => {
              setSelectedStatus('');
              setPage(1);
            }}
            aria-pressed={selectedStatus === ''}
            className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-semibold transition ${
              selectedStatus === ''
                ? 'border-[var(--dp-accent)] bg-[var(--dp-accent)] text-[var(--dp-on-accent)] shadow-sm'
                : 'border-[var(--dp-glass-border)] bg-[var(--dp-glass-subtle)] text-[var(--dp-text-secondary)] hover:border-[var(--dp-accent)]'
            }`}
          >
            <span>{t('ทั้งหมดก่อนใช้งาน', 'All Pre-Active')}</span>
            <span
              className={`dp-tabular rounded-full px-1.5 py-0.5 text-xs font-bold ${
                selectedStatus === ''
                  ? 'bg-white/25 text-current dark:bg-black/20'
                  : 'bg-[var(--dp-glass-border)] text-[var(--dp-text-primary)]'
              }`}
            >
              {totalPreActiveCount}
            </span>
          </button>

          {PRE_ACTIVE_STATUSES.map((st) => {
            const count = Number(statusCounts[st] ?? 0);
            const active = selectedStatus === st;
            return (
              <button
                key={st}
                type="button"
                onClick={() => {
                  setSelectedStatus(st);
                  setPage(1);
                }}
                aria-pressed={active}
                className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-semibold transition ${
                  active
                    ? 'border-[var(--dp-accent)] bg-[var(--dp-accent)] text-[var(--dp-on-accent)] shadow-sm'
                    : 'border-[var(--dp-glass-border)] bg-[var(--dp-glass-subtle)] text-[var(--dp-text-secondary)] hover:border-[var(--dp-accent)]'
                }`}
              >
                <span>{getStatusLabel(st, locale)}</span>
                <span
                  className={`dp-tabular rounded-full px-1.5 py-0.5 text-xs font-bold ${
                    active
                      ? 'bg-white/25 text-current dark:bg-black/20'
                      : st === 'REJECTED' && count > 0
                        ? 'bg-[var(--dp-danger-bg)] text-[var(--dp-danger)]'
                        : 'bg-[var(--dp-glass-border)] text-[var(--dp-text-primary)]'
                  }`}
                >
                  {count}
                </span>
              </button>
            );
          })}
        </div>
      </section>

      {/* Filters & Results */}
      <section className="dp-glass overflow-hidden rounded-2xl">
        <div className="border-b border-[var(--dp-glass-border)] p-4 sm:px-5">
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-12">
            <div className="relative sm:col-span-6">
              <Search
                className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--dp-text-muted)]"
                aria-hidden="true"
              />
              <input
                type="text"
                value={q}
                onChange={(e) => {
                  setQ(e.target.value);
                  setPage(1);
                }}
                aria-label={t('ค้นหาเอกสารระหว่างดำเนินการ', 'Search in-progress documents')}
                placeholder={t(
                  'ค้นหารหัสเอกสาร, ชื่อเรื่อง, ผู้จัดทำ...',
                  'Search doc no., title, author...'
                )}
                className="dp-input w-full rounded-2xl py-2 pl-9 pr-3 text-xs sm:text-sm"
              />
            </div>

            <div className="sm:col-span-3">
              <select
                value={docType}
                onChange={(e) => {
                  setDocType(e.target.value);
                  setPage(1);
                }}
                aria-label={t('กรองตามประเภทเอกสาร', 'Filter by document type')}
                className="dp-input w-full rounded-2xl px-3 py-2 text-xs sm:text-sm"
              >
                <option value="">{t('ทุกประเภทเอกสาร', 'All document types')}</option>
                {DOC_TYPES.map((code) => (
                  <option key={code} value={code}>
                    {getDocTypeLabel(code, locale, DOC_TYPE_LABELS[code].th)}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex items-center gap-2 sm:col-span-3">
              <select
                value={category}
                onChange={(e) => {
                  setCategory(e.target.value);
                  setPage(1);
                }}
                aria-label={t('กรองตามหมวดหมู่', 'Filter by category')}
                className="dp-input w-full rounded-2xl px-3 py-2 text-xs sm:text-sm"
              >
                <option value="">{t('ทุกหมวดหมู่', 'All categories')}</option>
                {DOC_CATEGORIES.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
              </select>

              {hasActiveFilters && (
                <button
                  type="button"
                  onClick={handleClearFilters}
                  aria-label={t('ล้างตัวกรองทั้งหมด', 'Clear all filters')}
                  title={t('ล้างตัวกรอง', 'Clear filters')}
                  className="dp-glass-subtle shrink-0 rounded-xl p-2 text-[var(--dp-danger)] hover:border-[var(--dp-danger-border)]"
                >
                  <FilterX className="h-4 w-4" aria-hidden="true" />
                </button>
              )}
            </div>
          </div>
        </div>

        {loading ? (
          <TableSkeleton rows={6} />
        ) : errorMsg ? (
          <div className="p-4">
            <ErrorRetryCard message={errorMsg} onRetry={loadDocuments} />
          </div>
        ) : items.length === 0 ? (
          <div className="p-10 text-center">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-[var(--dp-accent-soft)] text-[var(--dp-accent-strong)]">
              <ClipboardList className="h-6 w-6" aria-hidden="true" />
            </div>
            <p className="mt-3 text-sm font-bold text-[var(--dp-text-primary)]">
              {t('ไม่พบเอกสารระหว่างดำเนินการ', 'No in-progress documents found')}
            </p>
            <p className="mx-auto mt-1 max-w-md text-xs text-[var(--dp-text-muted)]">
              {t(
                'ลองเปลี่ยนตัวกรองสถานะ หรือกดปุ่มสร้างเอกสารใหม่เพื่อขึ้นทะเบียนเอกสารฉบับร่าง',
                'Try changing the status filter or create a new draft document.'
              )}
            </p>
            <div className="mt-4">
              {hasActiveFilters ? (
                <button
                  type="button"
                  onClick={handleClearFilters}
                  className="dp-btn-primary rounded-xl px-4 py-2 text-xs font-semibold"
                >
                  {t('ล้างตัวกรองทั้งหมด', 'Clear All Filters')}
                </button>
              ) : canCreate ? (
                <Link
                  href="/documents/new"
                  className="dp-btn-primary inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold"
                >
                  <Plus className="h-4 w-4" aria-hidden="true" />
                  <span>{t('สร้างเอกสารใหม่', 'New Document')}</span>
                </Link>
              ) : null}
            </div>
          </div>
        ) : (
          <>
            {/* Desktop Table */}
            <div className="dp-table-sticky hidden overflow-x-auto md:block">
              <table className="w-full text-left text-sm">
                <thead style={{ backgroundColor: 'var(--dp-table-header)' }}>
                  <tr className="text-xs font-semibold text-[var(--dp-text-secondary)]">
                    <th className="px-4 py-3">{t('รหัส / Rev', 'Doc No. / Rev')}</th>
                    <th className="px-4 py-3">{t('ชื่อเอกสาร / หมวดหมู่', 'Title / Category')}</th>
                    <th className="px-4 py-3">{t('สถานะปัจจุบัน', 'Current Status')}</th>
                    <th className="px-4 py-3">{t('ขั้นตอนถัดไป / การดำเนินการ', 'Next Step / Action')}</th>
                    <th className="px-4 py-3">{t('ผู้จัดทำ / แก้ไขล่าสุด', 'Author / Last Edited')}</th>
                    <th className="px-4 py-3 text-right">{t('จัดการ', 'Action')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--dp-glass-border)]">
                  {items.map((doc) => {
                    const guidance = getNextStepGuidance(doc, authUserLike, locale);
                    return (
                      <tr
                        key={doc.id}
                        className="transition hover:bg-[var(--dp-table-row-hover)]"
                      >
                        <td className="px-4 py-3.5 whitespace-nowrap">
                          <Link
                            href={`/documents/${doc.id}`}
                            className="dp-tabular font-bold text-[var(--dp-accent-strong)] hover:underline"
                          >
                            {doc.docNumber}
                          </Link>
                          <div className="dp-tabular text-xs font-semibold text-[var(--dp-text-muted)]">
                            Rev {doc.revisionNo}
                          </div>
                        </td>
                        <td className="px-4 py-3.5">
                          <Link
                            href={`/documents/${doc.id}`}
                            className="line-clamp-2 font-semibold text-[var(--dp-text-primary)] hover:text-[var(--dp-accent)]"
                          >
                            {doc.title}
                          </Link>
                          <p className="mt-0.5 text-xs text-[var(--dp-text-muted)]">
                            {getDocTypeLabel(doc.docType, locale, doc.docTypeLabelTh ?? doc.docType)}
                            {doc.docSubtype ? ` · ${doc.docSubtype}` : ''} · {doc.category}
                          </p>
                        </td>
                        <td className="px-4 py-3.5 whitespace-nowrap">
                          <StatusPill status={doc.status} />
                        </td>
                        <td className="px-4 py-3.5">
                          <span
                            className={`inline-block rounded-xl border px-2.5 py-1 text-xs font-semibold ${TONE_BADGE_CLASSES[guidance.tone]}`}
                          >
                            {guidance.hintText}
                          </span>
                          {guidance.detailNote && (
                            <p className="mt-1 line-clamp-1 text-xs text-[var(--dp-danger)]">
                              {t(`เหตุผล: ${guidance.detailNote}`, `Reason: ${guidance.detailNote}`)}
                            </p>
                          )}
                        </td>
                        <td className="px-4 py-3.5 text-xs text-[var(--dp-text-secondary)]">
                          <div className="font-medium">{doc.recordedByName}</div>
                          <div className="dp-tabular text-xs text-[var(--dp-text-muted)]">
                            {doc.lastEditedAtTh}
                          </div>
                        </td>
                        <td className="px-4 py-3.5 text-right whitespace-nowrap">
                          <Link
                            href={`/documents/${doc.id}`}
                            className="dp-btn-primary inline-flex items-center gap-1 rounded-xl px-3 py-1.5 text-xs font-semibold"
                          >
                            <span>{guidance.actionLabel}</span>
                            <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                          </Link>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Mobile Cards */}
            <div className="divide-y divide-[var(--dp-glass-border)] md:hidden">
              {items.map((doc) => {
                const guidance = getNextStepGuidance(doc, authUserLike, locale);
                return (
                  <div key={doc.id} className="space-y-2.5 p-4">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <Link
                          href={`/documents/${doc.id}`}
                          className="dp-tabular text-sm font-bold text-[var(--dp-accent-strong)]"
                        >
                          {doc.docNumber} (Rev {doc.revisionNo})
                        </Link>
                        <p className="mt-0.5 text-sm font-semibold text-[var(--dp-text-primary)]">
                          {doc.title}
                        </p>
                      </div>
                      <StatusPill status={doc.status} />
                    </div>

                    <div className="space-y-1">
                      <span
                        className={`inline-block rounded-xl border px-2.5 py-1 text-xs font-semibold ${TONE_BADGE_CLASSES[guidance.tone]}`}
                      >
                        {guidance.hintText}
                      </span>
                      {guidance.detailNote && (
                        <p className="text-xs text-[var(--dp-danger)]">
                          {t(`เหตุผล: ${guidance.detailNote}`, `Reason: ${guidance.detailNote}`)}
                        </p>
                      )}
                    </div>

                    <div className="flex items-center justify-between pt-1">
                      <span className="dp-tabular text-xs text-[var(--dp-text-muted)]">
                        {doc.recordedByName} · {doc.lastEditedAtTh}
                      </span>
                      <Link
                        href={`/documents/${doc.id}`}
                        className="dp-btn-primary inline-flex items-center gap-1 rounded-xl px-3 py-1.5 text-xs font-semibold"
                      >
                        <span>{guidance.actionLabel}</span>
                        <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                      </Link>
                    </div>
                  </div>
                );
              })}
            </div>

            <PaginationBar
              page={page}
              pageSize={pageSize}
              total={total}
              totalPages={totalPages}
              onPageChange={setPage}
              onPageSizeChange={(next) => {
                setPageSize(next);
                setPage(1);
              }}
            />
          </>
        )}
      </section>
    </div>
  );
}

export default function InProgressDocumentsPage() {
  return (
    <Suspense
      fallback={
        <div className="dp-glass rounded-2xl p-5">
          <TableSkeleton rows={6} />
        </div>
      }
    >
      <InProgressContent />
    </Suspense>
  );
}
