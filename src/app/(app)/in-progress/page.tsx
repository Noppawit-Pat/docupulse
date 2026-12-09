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
  STATUS_LABELS_TH,
  type PermissionCode,
  type WorkflowStatus,
} from '@/lib/domain';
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
  teal: 'border-[#12A6A0]/35 bg-[#12A6A0]/10 text-[#0B8E8E] dark:border-[#28C8C8]/40 dark:bg-[#12A6A0]/20 dark:text-[#28C8C8]',
  amber:
    'border-amber-400/50 bg-amber-50/90 text-amber-800 dark:border-amber-400/35 dark:bg-amber-500/15 dark:text-amber-200',
  magenta:
    'border-[#C32B83]/40 bg-[#F7B7D4]/25 text-[#C32B83] dark:border-[#F7B7D4]/35 dark:bg-[#C32B83]/20 dark:text-[#F7B7D4]',
  neutral:
    'border-[var(--dp-glass-border-strong)] bg-[var(--dp-glass-subtle)] text-[#39516E] dark:text-[#E8EDF2]',
};

function getNextStepGuidance(
  doc: PublicDocumentRevision,
  authUserLike: AuthUser | null
): NextStepGuidance {
  const status = doc.status as WorkflowStatus;
  const target = {
    recordedById: doc.recordedById,
    status,
  };

  switch (status) {
    case 'DRAFT': {
      if (!doc.hasFile) {
        return {
          hintText: 'กรุณาอัปโหลดไฟล์แนบก่อนส่งทบทวน',
          actionLabel: 'อัปโหลดไฟล์',
          tone: 'amber',
        };
      }
      if (authUserLike && canPerformAction(authUserLike, 'SUBMIT_REVIEW', target)) {
        return {
          hintText: 'พร้อมส่งทบทวน',
          actionLabel: 'เปิดส่งทบทวน',
          tone: 'teal',
        };
      }
      return {
        hintText: 'ฉบับร่าง (รอส่งทบทวน)',
        actionLabel: 'เปิดดู',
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
          hintText: 'รอผู้ทบทวนท่านอื่น (ห้ามตรวจเอกสารตนเอง)',
          actionLabel: 'เปิดดู',
          tone: 'magenta',
        };
      }
      if (authUserLike && canPerformAction(authUserLike, 'REVIEW_PASS', target)) {
        return {
          hintText: 'รอคุณทบทวน (ผ่าน / ตีกลับ)',
          actionLabel: 'เข้าทบทวน',
          tone: 'teal',
        };
      }
      return {
        hintText: 'รอผู้ทบทวนตรวจสอบ',
        actionLabel: 'เปิดดู',
        tone: 'neutral',
      };
    }

    case 'REVIEWED': {
      if (authUserLike && canPerformAction(authUserLike, 'SUBMIT_APPROVE', target)) {
        return {
          hintText: 'พร้อมส่งขออนุมัติ',
          actionLabel: 'ส่งอนุมัติ',
          tone: 'teal',
        };
      }
      return {
        hintText: 'รอส่งขออนุมัติ',
        actionLabel: 'เปิดดู',
        tone: 'neutral',
      };
    }

    case 'PENDING_APPROVED': {
      if (authUserLike && canPerformAction(authUserLike, 'APPROVE', target)) {
        return {
          hintText: 'รอคุณพิจารณาอนุมัติ',
          actionLabel: 'พิจารณาอนุมัติ',
          tone: 'magenta',
        };
      }
      return {
        hintText: 'รอผู้อนุมัติพิจารณา',
        actionLabel: 'เปิดดู',
        tone: 'neutral',
      };
    }

    case 'APPROVED': {
      if (authUserLike && canPerformAction(authUserLike, 'PUBLISH_ACTIVE', target)) {
        return {
          hintText: 'พร้อมบันทึกประกาศใช้ (ACTIVE)',
          actionLabel: 'ประกาศใช้',
          tone: 'teal',
        };
      }
      return {
        hintText: 'รอบันทึกประกาศใช้',
        actionLabel: 'เปิดดู',
        tone: 'neutral',
      };
    }

    case 'REJECTED': {
      const reason = doc.rejectionReason?.trim();
      const shortReason =
        reason && reason.length > 72 ? `${reason.slice(0, 72)}...` : reason || null;
      return {
        hintText: 'ถูกตีกลับแก้ไข — นำกลับเป็นร่างเพื่อแก้ไข',
        actionLabel: 'เปิดแก้ไข',
        tone: 'magenta',
        detailNote: shortReason,
      };
    }

    default:
      return {
        hintText: STATUS_LABELS_TH[status] ?? doc.status,
        actionLabel: 'เปิดดู',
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
        setErrorMsg(data?.error ?? 'ไม่สามารถโหลดรายการเอกสารระหว่างดำเนินการได้');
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
      setErrorMsg('ไม่สามารถเชื่อมต่อเซิร์ฟเวอร์เพื่อโหลดรายการเอกสารระหว่างดำเนินการได้');
      setItems([]);
    } finally {
      if (!controller.signal.aborted) {
        setLoading(false);
      }
    }
  }, [canViewNonActive, selectedStatus, q, docType, category, page, pageSize]);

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
      <section className="dp-glass rounded-3xl p-5 sm:p-6">
        <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
          <div>
            <p className="text-xs font-semibold text-[#0B8E8E] dark:text-[#28C8C8]">
              Pre-Active Workflow Register · DRAFT → APPROVED
            </p>
            <h1 className="mt-1 flex items-center gap-2 text-xl font-bold text-[#142B46] sm:text-2xl dark:text-white">
              <ClipboardList className="h-6 w-6 text-[#12A6A0]" />
              <span>ทะเบียนเอกสารระหว่างดำเนินการ (ก่อนประกาศใช้)</span>
            </h1>
            <p className="mt-1 text-xs text-[#5C738D] dark:text-[#9DB2C7]">
              ติดตามเอกสารทุกฉบับตั้งแต่ฉบับร่าง รอทบทวน ทบทวนแล้ว รออนุมัติ อนุมัติแล้ว และตีกลับแก้ไข พร้อมคำแนะนำขั้นตอนถัดไป
            </p>
          </div>

          {canCreate && (
            <Link
              href="/documents/new"
              className="dp-btn-primary inline-flex shrink-0 items-center justify-center gap-1.5 rounded-2xl px-4 py-2.5 text-xs font-semibold sm:text-sm"
            >
              <Plus className="h-4 w-4" />
              <span>สร้างเอกสารใหม่</span>
            </Link>
          )}
        </div>

        {/* Stage Summary Filter Pills */}
        <div
          role="group"
          aria-label="กรองตามขั้นตอนก่อนประกาศใช้"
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
                ? 'border-[#12A6A0] bg-[#12A6A0] text-white shadow-sm dark:text-[#091728]'
                : 'border-[var(--dp-glass-border)] bg-[var(--dp-glass-subtle)] text-[#39516E] hover:border-[#12A6A0] dark:text-[#E8EDF2]'
            }`}
          >
            <span>ทั้งหมดก่อนใช้งาน</span>
            <span
              className={`dp-tabular rounded-full px-1.5 py-0.5 text-[10.5px] font-bold ${
                selectedStatus === ''
                  ? 'bg-white/25 text-white dark:bg-[#091728]/20 dark:text-[#091728]'
                  : 'bg-[#142B46]/8 text-[#142B46] dark:bg-white/10 dark:text-white'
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
                    ? 'border-[#12A6A0] bg-[#12A6A0] text-white shadow-sm dark:text-[#091728]'
                    : 'border-[var(--dp-glass-border)] bg-[var(--dp-glass-subtle)] text-[#39516E] hover:border-[#12A6A0] dark:text-[#E8EDF2]'
                }`}
              >
                <span>{STATUS_LABELS_TH[st]}</span>
                <span
                  className={`dp-tabular rounded-full px-1.5 py-0.5 text-[10.5px] font-bold ${
                    active
                      ? 'bg-white/25 text-white dark:bg-[#091728]/20 dark:text-[#091728]'
                      : st === 'REJECTED' && count > 0
                        ? 'bg-[#C32B83]/15 text-[#C32B83] dark:bg-[#C32B83]/30 dark:text-[#F7B7D4]'
                        : 'bg-[#142B46]/8 text-[#142B46] dark:bg-white/10 dark:text-white'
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
      <section className="dp-glass overflow-hidden rounded-3xl">
        <div className="border-b border-[var(--dp-glass-border)] p-4 sm:px-5">
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-12">
            <div className="relative sm:col-span-6">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#5C738D]" />
              <input
                type="text"
                value={q}
                onChange={(e) => {
                  setQ(e.target.value);
                  setPage(1);
                }}
                aria-label="ค้นหาเอกสารระหว่างดำเนินการ"
                placeholder="ค้นหารหัสเอกสาร, ชื่อเรื่อง, ผู้จัดทำ..."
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
                aria-label="กรองตามประเภทเอกสาร"
                className="dp-input w-full rounded-2xl px-3 py-2 text-xs sm:text-sm"
              >
                <option value="">ทุกประเภทเอกสาร</option>
                {DOC_TYPES.map((code) => (
                  <option key={code} value={code}>
                    {DOC_TYPE_LABELS[code].th}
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
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-[#12A6A0]/12 text-[#0B8E8E] dark:text-[#28C8C8]">
              <ClipboardList className="h-6 w-6" />
            </div>
            <p className="mt-3 text-sm font-bold text-[#142B46] dark:text-white">
              ไม่พบเอกสารระหว่างดำเนินการ
            </p>
            <p className="mx-auto mt-1 max-w-md text-xs text-[#5C738D] dark:text-[#9DB2C7]">
              ลองเปลี่ยนตัวกรองสถานะ หรือกดปุ่มสร้างเอกสารใหม่เพื่อขึ้นทะเบียนเอกสารฉบับร่าง
            </p>
            <div className="mt-4">
              {hasActiveFilters ? (
                <button
                  type="button"
                  onClick={handleClearFilters}
                  className="dp-btn-primary rounded-xl px-4 py-2 text-xs font-semibold"
                >
                  ล้างตัวกรองทั้งหมด
                </button>
              ) : canCreate ? (
                <Link
                  href="/documents/new"
                  className="dp-btn-primary inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold"
                >
                  <Plus className="h-4 w-4" />
                  <span>สร้างเอกสารใหม่</span>
                </Link>
              ) : null}
            </div>
          </div>
        ) : (
          <>
            {/* Desktop Table */}
            <div className="hidden overflow-x-auto md:block">
              <table className="w-full text-left text-sm">
                <thead style={{ backgroundColor: 'var(--dp-table-header)' }}>
                  <tr className="text-xs font-semibold text-[#39516E] dark:text-[#9DB2C7]">
                    <th className="px-4 py-3">รหัส / Rev</th>
                    <th className="px-4 py-3">ชื่อเอกสาร / หมวดหมู่</th>
                    <th className="px-4 py-3">สถานะปัจจุบัน</th>
                    <th className="px-4 py-3">ขั้นตอนถัดไป / การดำเนินการ</th>
                    <th className="px-4 py-3">ผู้จัดทำ / แก้ไขล่าสุด</th>
                    <th className="px-4 py-3 text-right">จัดการ</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--dp-glass-border)]">
                  {items.map((doc) => {
                    const guidance = getNextStepGuidance(doc, authUserLike);
                    return (
                      <tr
                        key={doc.id}
                        className="transition hover:bg-[var(--dp-table-row-hover)]"
                      >
                        <td className="px-4 py-3.5 whitespace-nowrap">
                          <Link
                            href={`/documents/${doc.id}`}
                            className="dp-tabular font-bold text-[#0B8E8E] hover:underline dark:text-[#28C8C8]"
                          >
                            {doc.docNumber}
                          </Link>
                          <div className="dp-tabular text-[11px] font-semibold text-[#5C738D] dark:text-[#9DB2C7]">
                            Rev {doc.revisionNo}
                          </div>
                        </td>
                        <td className="px-4 py-3.5">
                          <Link
                            href={`/documents/${doc.id}`}
                            className="line-clamp-2 font-semibold text-[#142B46] hover:text-[#12A6A0] dark:text-white"
                          >
                            {doc.title}
                          </Link>
                          <p className="mt-0.5 text-[11px] text-[#5C738D] dark:text-[#9DB2C7]">
                            {doc.docTypeLabelTh ?? doc.docType}
                            {doc.docSubtype ? ` · ${doc.docSubtype}` : ''} · {doc.category}
                          </p>
                        </td>
                        <td className="px-4 py-3.5 whitespace-nowrap">
                          <StatusPill status={doc.status} />
                        </td>
                        <td className="px-4 py-3.5">
                          <span
                            className={`inline-block rounded-xl border px-2.5 py-1 text-[11.5px] font-semibold ${TONE_BADGE_CLASSES[guidance.tone]}`}
                          >
                            {guidance.hintText}
                          </span>
                          {guidance.detailNote && (
                            <p className="mt-1 line-clamp-1 text-[11px] text-[#C32B83] dark:text-[#F7B7D4]">
                              เหตุผล: {guidance.detailNote}
                            </p>
                          )}
                        </td>
                        <td className="px-4 py-3.5 text-xs text-[#39516E] dark:text-[#E8EDF2]">
                          <div className="font-medium">{doc.recordedByName}</div>
                          <div className="dp-tabular text-[11px] text-[#5C738D] dark:text-[#9DB2C7]">
                            {doc.lastEditedAtTh}
                          </div>
                        </td>
                        <td className="px-4 py-3.5 text-right whitespace-nowrap">
                          <Link
                            href={`/documents/${doc.id}`}
                            className="dp-btn-primary inline-flex items-center gap-1 rounded-xl px-3 py-1.5 text-xs font-semibold"
                          >
                            <span>{guidance.actionLabel}</span>
                            <ArrowRight className="h-3.5 w-3.5" />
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
                const guidance = getNextStepGuidance(doc, authUserLike);
                return (
                  <div key={doc.id} className="space-y-2.5 p-4">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <Link
                          href={`/documents/${doc.id}`}
                          className="dp-tabular text-sm font-bold text-[#0B8E8E] dark:text-[#28C8C8]"
                        >
                          {doc.docNumber} (Rev {doc.revisionNo})
                        </Link>
                        <p className="mt-0.5 text-sm font-semibold text-[#142B46] dark:text-white">
                          {doc.title}
                        </p>
                      </div>
                      <StatusPill status={doc.status} />
                    </div>

                    <div className="space-y-1">
                      <span
                        className={`inline-block rounded-xl border px-2.5 py-1 text-[11.5px] font-semibold ${TONE_BADGE_CLASSES[guidance.tone]}`}
                      >
                        {guidance.hintText}
                      </span>
                      {guidance.detailNote && (
                        <p className="text-[11px] text-[#C32B83] dark:text-[#F7B7D4]">
                          เหตุผล: {guidance.detailNote}
                        </p>
                      )}
                    </div>

                    <div className="flex items-center justify-between pt-1">
                      <span className="dp-tabular text-[11px] text-[#5C738D] dark:text-[#9DB2C7]">
                        {doc.recordedByName} · {doc.lastEditedAtTh}
                      </span>
                      <Link
                        href={`/documents/${doc.id}`}
                        className="dp-btn-primary inline-flex items-center gap-1 rounded-xl px-3 py-1.5 text-xs font-semibold"
                      >
                        <span>{guidance.actionLabel}</span>
                        <ArrowRight className="h-3.5 w-3.5" />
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
        <div className="dp-glass rounded-3xl p-5">
          <TableSkeleton rows={6} />
        </div>
      }
    >
      <InProgressContent />
    </Suspense>
  );
}
