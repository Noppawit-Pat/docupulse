'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import {
  AlertTriangle,
  ArchiveX,
  ArrowRight,
  BadgeCheck,
  BellRing,
  BookOpenCheck,
  CalendarDays,
  CheckCircle2,
  ClipboardList,
  Clock,
  FileText,
  FolderKanban,
  Plus,
  RefreshCw,
} from 'lucide-react';
import { useCurrentUser } from '@/components/AppShell';
import { useLanguage } from '@/components/LanguageProvider';
import { StatusPill } from '@/components/StatusPill';
import { formatBuddhistDate } from '@/lib/dates';
import { getDocTypeLabel } from '@/lib/i18n';

interface DashboardDocItem {
  id: string;
  docNumber: string;
  title: string;
  revisionNo: string;
  docType: string;
  category: string;
  status: string;
  effectiveDateTh: string;
  nextReviewDateTh: string;
  lastEditedAtTh: string;
  recordedByName: string;
}

interface DashboardReviewDueItem extends DashboardDocItem {
  daysRemaining: number;
  isOverdue: boolean;
}

interface DashboardResponse {
  kpis: {
    totalDocuments: number;
    activeDocuments: number;
    pendingApproval: number;
    reviewDue: number;
    cancelledDocuments: number;
  };
  typeBreakdown: Array<{
    docType: string;
    labelEn: string;
    labelTh: string;
    activeCount: number;
    totalCount: number;
  }>;
  queues: {
    pendingApprovals: DashboardDocItem[];
    pendingReviews: DashboardDocItem[];
    readyToPublish: DashboardDocItem[];
    reviewDue: DashboardReviewDueItem[];
  };
}

const TYPE_SEGMENT_COLORS: Record<string, { bar: string; dot: string }> = {
  QM: { bar: 'bg-[var(--dp-text-primary)]', dot: 'bg-[var(--dp-text-primary)]' },
  PM: { bar: 'bg-[var(--dp-accent)]', dot: 'bg-[var(--dp-accent)]' },
  WI: { bar: 'bg-[var(--dp-info)]', dot: 'bg-[var(--dp-info)]' },
  SD: { bar: 'bg-[var(--dp-warning)]', dot: 'bg-[var(--dp-warning)]' },
  FM: { bar: 'bg-[var(--dp-danger)]', dot: 'bg-[var(--dp-danger)]' },
  Other: { bar: 'bg-[var(--dp-text-muted)]', dot: 'bg-[var(--dp-text-muted)]' },
};

export default function DashboardPage() {
  const { user, hasPerm } = useCurrentUser();
  const { locale, t } = useLanguage();
  const [data, setData] = useState<DashboardResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const loadDashboard = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const res = await fetch('/api/dashboard', { method: 'GET', cache: 'no-store' });
      const payload = await res.json().catch(() => null);
      if (!res.ok || !payload) {
        setErrorMsg(
          payload?.error ??
            t('ไม่สามารถโหลดข้อมูลแดชบอร์ดได้ในขณะนี้', 'Unable to load dashboard data right now')
        );
        setData(null);
      } else {
        setData(payload as DashboardResponse);
      }
    } catch {
      setErrorMsg(
        t(
          'ไม่สามารถเชื่อมต่อเซิร์ฟเวอร์เพื่อโหลดข้อมูลแดชบอร์ดได้',
          'Unable to connect to the server to load dashboard data'
        )
      );
      setData(null);
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => {
    void loadDashboard();
  }, [loadDashboard]);

  const canViewNonActive = hasPerm('documents:view_non_active');
  const canCreate = hasPerm('documents:create');

  if (loading) {
    return (
      <div className="space-y-5" aria-busy="true">
        <div className="dp-glass h-24 rounded-2xl p-5">
          <div className="dp-skeleton h-5 w-48 rounded-lg" />
          <div className="dp-skeleton mt-2 h-4 w-72 rounded-lg" />
        </div>
        <div className="grid grid-cols-2 gap-3.5 sm:grid-cols-3 lg:grid-cols-5">
          {[0, 1, 2, 3, 4].map((i) => (
            <div key={i} className="dp-glass h-28 rounded-2xl p-4">
              <div className="dp-skeleton h-4 w-24 rounded" />
              <div className="dp-skeleton mt-4 h-8 w-16 rounded" />
            </div>
          ))}
        </div>
        <div className="grid gap-4 lg:grid-cols-2">
          <div className="dp-glass h-64 rounded-2xl p-5">
            <div className="dp-skeleton h-full rounded-xl" />
          </div>
          <div className="dp-glass h-64 rounded-2xl p-5">
            <div className="dp-skeleton h-full rounded-xl" />
          </div>
        </div>
      </div>
    );
  }

  if (errorMsg || !data) {
    return (
      <div className="dp-glass rounded-2xl p-8 text-center">
        <AlertTriangle className="mx-auto h-10 w-10 text-[var(--dp-danger)]" aria-hidden="true" />
        <h1 className="mt-3 text-base font-bold text-[var(--dp-text-primary)]">
          {t('ไม่สามารถแสดงข้อมูลแดชบอร์ดได้', 'Unable to Display Dashboard')}
        </h1>
        <p className="mt-1 text-sm text-[var(--dp-text-muted)]">
          {errorMsg ?? t('กรุณาลองโหลดใหม่อีกครั้ง', 'Please try reloading')}
        </p>
        <button
          type="button"
          onClick={() => void loadDashboard()}
          className="dp-btn-primary mt-5 inline-flex items-center gap-2 rounded-xl px-4 py-2.5 text-xs font-semibold"
        >
          <RefreshCw className="h-4 w-4" aria-hidden="true" />
          <span>{t('โหลดข้อมูลใหม่', 'Reload')}</span>
        </button>
      </div>
    );
  }

  const todayBuddhist = formatBuddhistDate(new Date().toISOString());
  const totalActiveTypes = data.typeBreakdown.reduce((acc, item) => acc + item.activeCount, 0);
  const maxTypeActive = Math.max(1, ...data.typeBreakdown.map((item) => item.activeCount));

  const kpiCards = [
    {
      label: t('เอกสารทั้งหมด', 'Total Documents'),
      value: data.kpis.totalDocuments,
      href: '/master-list',
      icon: FolderKanban,
      iconBox: 'bg-[var(--dp-info-bg)] text-[var(--dp-info)]',
      cardBorder: 'border-[var(--dp-glass-border)]',
    },
    {
      label: t('ใช้งาน (ACTIVE)', 'Active'),
      value: data.kpis.activeDocuments,
      href: '/master-list',
      icon: CheckCircle2,
      iconBox: 'bg-[var(--dp-accent-soft)] text-[var(--dp-accent-strong)]',
      cardBorder: 'border-[var(--dp-glass-border)]',
    },
    {
      label: t('รออนุมัติ', 'Pending Approval'),
      value: data.kpis.pendingApproval,
      href: '/revisions',
      icon: Clock,
      iconBox:
        data.kpis.pendingApproval > 0
          ? 'bg-[var(--dp-danger-bg)] text-[var(--dp-danger)]'
          : 'bg-[var(--dp-glass-subtle)] text-[var(--dp-text-muted)]',
      cardBorder:
        data.kpis.pendingApproval > 0
          ? 'border-[var(--dp-danger-border)]'
          : 'border-[var(--dp-glass-border)]',
    },
    {
      label: t('ครบกำหนดทบทวน', 'Review Due'),
      value: data.kpis.reviewDue,
      href: '/review-due',
      icon: BellRing,
      iconBox:
        data.kpis.reviewDue > 0
          ? 'bg-[var(--dp-warning-bg)] text-[var(--dp-warning)]'
          : 'bg-[var(--dp-accent-soft)] text-[var(--dp-accent-strong)]',
      cardBorder:
        data.kpis.reviewDue > 0
          ? 'border-[var(--dp-warning-border)]'
          : 'border-[var(--dp-glass-border)]',
    },
    {
      label: t('ยกเลิก', 'Cancelled'),
      value: data.kpis.cancelledDocuments,
      href: '/cancellations',
      icon: ArchiveX,
      iconBox: 'bg-[var(--dp-glass-subtle)] text-[var(--dp-text-secondary)]',
      cardBorder: 'border-[var(--dp-glass-border)]',
    },
  ];

  const distributionSummaryAria =
    totalActiveTypes > 0
      ? t(
          `สัดส่วนเอกสารที่ใช้งานตามประเภท: ${data.typeBreakdown
            .map((item) => `${item.docType} ${Math.round((item.activeCount / totalActiveTypes) * 100)}%`)
            .join(', ')}`,
          `Active document distribution by type: ${data.typeBreakdown
            .map((item) => `${item.docType} ${Math.round((item.activeCount / totalActiveTypes) * 100)}%`)
            .join(', ')}`
        )
      : t(
          'ยังไม่มีเอกสารที่ใช้งาน (ACTIVE) สำหรับแสดงสัดส่วน',
          'No active documents yet to show distribution'
        );

  return (
    <div className="space-y-5">
      {/* Page Header */}
      <section className="dp-glass flex flex-col justify-between gap-4 rounded-2xl p-5 sm:flex-row sm:items-center sm:p-6">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="text-xl font-bold text-[var(--dp-text-primary)] sm:text-2xl">
              {t(`สวัสดีคุณ ${user?.fullName ?? 'ผู้ใช้งาน'}`, `Welcome, ${user?.fullName ?? 'User'}`)}
            </h1>
            <span className="dp-tabular inline-flex items-center gap-1 rounded-full border border-[var(--dp-glass-border)] bg-[var(--dp-glass-subtle)] px-2.5 py-0.5 text-xs font-semibold text-[var(--dp-text-secondary)]">
              <CalendarDays className="h-3.5 w-3.5 text-[var(--dp-accent)]" aria-hidden="true" />
              <span>{t(`วันที่ ${todayBuddhist}`, `Date ${todayBuddhist}`)}</span>
            </span>
          </div>
          <p className="mt-1 text-xs leading-relaxed text-[var(--dp-text-muted)]">
            {t(
              'ติดตามสถานะเอกสารควบคุม ทบทวนตามรอบ และเอกสารรอการพิจารณาได้จากหน้านี้',
              'Track controlled document status, scheduled reviews, and pending workflow items from this overview.'
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <Link
            href="/master-list"
            className="dp-btn-secondary inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2.5 text-xs font-semibold"
          >
            <BookOpenCheck className="h-4 w-4 text-[var(--dp-accent)]" aria-hidden="true" />
            <span>{t('เปิดทะเบียนเอกสาร', 'Open Master List')}</span>
          </Link>
          {canCreate && (
            <Link
              href="/documents/new"
              className="dp-btn-primary inline-flex items-center gap-1.5 rounded-xl px-4 py-2.5 text-xs font-semibold"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              <span>{t('สร้างเอกสารใหม่', 'New Document')}</span>
            </Link>
          )}
        </div>
      </section>

      {/* 5 Precision KPI Cards */}
      <section
        aria-label={t('ตัวชี้วัดเอกสาร', 'Document Metrics')}
        className="grid grid-cols-2 gap-3.5 sm:grid-cols-3 lg:grid-cols-5"
      >
        {kpiCards.map((kpi) => {
          const Icon = kpi.icon;
          return (
            <Link
              key={kpi.label}
              href={kpi.href}
              className={`dp-glass dp-card-interactive group rounded-2xl border p-4 ${kpi.cardBorder}`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-[var(--dp-text-muted)]">
                  {kpi.label}
                </span>
                <span
                  className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-xl ${kpi.iconBox}`}
                >
                  <Icon className="h-4 w-4" aria-hidden="true" />
                </span>
              </div>
              <div className="dp-tabular mt-3 text-2xl font-extrabold text-[var(--dp-text-primary)] sm:text-3xl">
                {kpi.value}
              </div>
              <div className="mt-1.5 flex items-center gap-1 text-xs font-medium text-[var(--dp-accent-strong)] opacity-90 group-hover:opacity-100">
                <span>{t('ดูรายละเอียด', 'View details')}</span>
                <ArrowRight
                  className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5"
                  aria-hidden="true"
                />
              </div>
            </Link>
          );
        })}
      </section>

      {/* 6 Quality Doc Types Breakdown + Proportional Distribution Chart */}
      <section className="dp-glass rounded-2xl p-5">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-bold text-[var(--dp-text-primary)]">
              {t('สรุปเอกสารแยกตามประเภทคุณภาพ (6 ประเภท)', 'Documents by Quality Type (6 Types)')}
            </h2>
            <p className="mt-0.5 text-xs text-[var(--dp-text-muted)]">
              {t(
                'สัดส่วนเอกสารสถานะใช้งาน (ACTIVE) และทางลัดกรองทะเบียนตามหมวดประเภท',
                'Active document share and quick filter links into the master list'
              )}
            </p>
          </div>
          <Link
            href="/master-list"
            className="text-xs font-semibold text-[var(--dp-accent-strong)] hover:underline"
          >
            {t('ดูทั้งหมดใน Master List', 'View All in Master List')}
          </Link>
        </div>

        {/* Accessible Proportional Distribution Bar */}
        <div
          data-testid="type-distribution-chart"
          role="img"
          aria-label={distributionSummaryAria}
          className="dp-glass-subtle mb-4 rounded-xl p-3.5"
        >
          {totalActiveTypes > 0 ? (
            <>
              <div className="flex h-3 w-full overflow-hidden rounded-full bg-[var(--dp-glass-border)]">
                {data.typeBreakdown.map((item) => {
                  if (item.activeCount <= 0) return null;
                  const pct = (item.activeCount / totalActiveTypes) * 100;
                  const color = TYPE_SEGMENT_COLORS[item.docType] ?? TYPE_SEGMENT_COLORS.Other;
                  return (
                    <div
                      key={item.docType}
                      style={{ width: `${pct}%` }}
                      title={`${item.docType}: ${Math.round(pct)}%`}
                      className={`h-full transition-all ${color.bar}`}
                    />
                  );
                })}
              </div>
              <div className="mt-2.5 flex flex-wrap items-center gap-x-4 gap-y-1.5">
                {data.typeBreakdown.map((item) => {
                  const pct = Math.round((item.activeCount / totalActiveTypes) * 100);
                  const color = TYPE_SEGMENT_COLORS[item.docType] ?? TYPE_SEGMENT_COLORS.Other;
                  return (
                    <span
                      key={item.docType}
                      className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--dp-text-secondary)]"
                    >
                      <span className={`h-2 w-2 rounded-full ${color.dot}`} aria-hidden="true" />
                      <span className="font-bold">{item.docType}</span>
                      <span className="dp-tabular text-[var(--dp-text-muted)]">{pct}%</span>
                    </span>
                  );
                })}
              </div>
            </>
          ) : (
            <div className="flex items-center justify-between gap-3">
              <div className="h-2.5 flex-1 rounded-full bg-[var(--dp-glass-border)]" />
              <span className="text-xs font-medium text-[var(--dp-text-muted)]">
                {t('ยังไม่มีเอกสารใช้งาน (ACTIVE)', 'No active documents yet')}
              </span>
            </div>
          )}
        </div>

        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
          {data.typeBreakdown.map((item) => {
            const fillPct =
              item.activeCount > 0 ? Math.max(8, Math.round((item.activeCount / maxTypeActive) * 100)) : 0;
            const color = TYPE_SEGMENT_COLORS[item.docType] ?? TYPE_SEGMENT_COLORS.Other;
            const typeDisplayLabel = getDocTypeLabel(item.docType, locale, item.labelTh);
            return (
              <Link
                key={item.docType}
                href={`/master-list?docType=${encodeURIComponent(item.docType)}`}
                className="dp-glass-subtle dp-card-interactive group flex flex-col justify-between rounded-xl p-3.5"
              >
                <div className="flex items-center justify-between gap-1.5">
                  <span className="dp-tabular rounded-lg bg-[var(--dp-glass-border)] px-2 py-0.5 text-xs font-bold text-[var(--dp-text-primary)]">
                    {item.docType}
                  </span>
                  <ArrowRight
                    className="h-3.5 w-3.5 text-[var(--dp-text-muted)] transition group-hover:translate-x-0.5 group-hover:text-[var(--dp-accent)]"
                    aria-hidden="true"
                  />
                </div>
                <div className="mt-2.5">
                  <p className="truncate text-xs font-semibold text-[var(--dp-text-secondary)]">
                    {typeDisplayLabel}
                  </p>
                  <div className="mt-1 flex items-baseline gap-2">
                    <span className="dp-tabular text-lg font-extrabold text-[var(--dp-accent-strong)]">
                      {item.activeCount}
                    </span>
                    <span className="text-xs text-[var(--dp-text-muted)]">
                      {t('ใช้งาน', 'active')}
                      {canViewNonActive
                        ? t(` / รวม ${item.totalCount}`, ` / ${item.totalCount} total`)
                        : ''}
                    </span>
                  </div>
                  <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-[var(--dp-glass-border)]">
                    <div
                      style={{ width: `${fillPct}%` }}
                      className={`h-full rounded-full ${color.bar}`}
                    />
                  </div>
                </div>
              </Link>
            );
          })}
        </div>
      </section>

      {/* Action Queues & Review Alerts */}
      <section className="grid gap-4 lg:grid-cols-2">
        {/* Review Due Queue */}
        <div className="dp-glass rounded-2xl p-5">
          <div className="mb-3.5 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <BellRing className="h-4 w-4 text-[var(--dp-danger)]" aria-hidden="true" />
              <h2 className="text-sm font-bold text-[var(--dp-text-primary)]">
                {t('เอกสารครบกำหนด / ใกล้ครบกำหนดทบทวน', 'Due / Upcoming Review')}
              </h2>
            </div>
            <Link
              href="/review-due"
              className="text-xs font-semibold text-[var(--dp-accent-strong)] hover:underline"
            >
              {t('จัดการทบทวน', 'Manage Reviews')}
            </Link>
          </div>

          {data.queues.reviewDue.length === 0 ? (
            <div className="dp-glass-subtle rounded-xl p-6 text-center">
              <CheckCircle2 className="mx-auto h-7 w-7 text-[var(--dp-accent)]" aria-hidden="true" />
              <p className="mt-2 text-xs font-semibold text-[var(--dp-text-primary)]">
                {t('ไม่มีเอกสารครบกำหนดทบทวนในระยะแจ้งเตือน', 'No documents due within the reminder window')}
              </p>
            </div>
          ) : (
            <ul className="space-y-2">
              {data.queues.reviewDue.map((item) => (
                <li key={item.id}>
                  <Link
                    href={`/documents/${item.id}`}
                    className={`dp-glass-subtle flex items-center justify-between gap-3 rounded-xl border px-3.5 py-2.5 transition hover:border-[var(--dp-accent)] ${
                      item.isOverdue
                        ? 'border-[var(--dp-danger-border)]'
                        : 'border-[var(--dp-warning-border)]'
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span className="dp-tabular text-xs font-bold text-[var(--dp-accent-strong)]">
                          {item.docNumber}
                        </span>
                        <span className="dp-tabular text-xs font-semibold text-[var(--dp-text-muted)]">
                          Rev {item.revisionNo}
                        </span>
                      </div>
                      <p className="mt-0.5 truncate text-xs font-medium text-[var(--dp-text-primary)]">
                        {item.title}
                      </p>
                    </div>
                    <div className="shrink-0 text-right">
                      <span
                        className={`inline-block rounded-full px-2.5 py-0.5 text-xs font-bold ${
                          item.isOverdue
                            ? 'bg-[var(--dp-danger-bg)] text-[var(--dp-danger)]'
                            : 'bg-[var(--dp-warning-bg)] text-[var(--dp-warning)]'
                        }`}
                      >
                        {item.isOverdue
                          ? t(`เกินกำหนด ${Math.abs(item.daysRemaining)} วัน`, `Overdue ${Math.abs(item.daysRemaining)}d`)
                          : t(`อีก ${item.daysRemaining} วัน`, `In ${item.daysRemaining}d`)}
                      </span>
                      <div className="dp-tabular mt-0.5 text-xs text-[var(--dp-text-muted)]">
                        {t(`ครบกำหนด ${item.nextReviewDateTh}`, `Due ${item.nextReviewDateTh}`)}
                      </div>
                    </div>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </div>

        {/* Workflow Queues (scoped by role / permissions) */}
        <div className="dp-glass rounded-2xl p-5">
          {!canViewNonActive ? (
            <div>
              <div className="mb-3.5 flex items-center gap-2">
                <FileText className="h-4 w-4 text-[var(--dp-accent)]" aria-hidden="true" />
                <h2 className="text-sm font-bold text-[var(--dp-text-primary)]">
                  {t('เมนูด่วนสำหรับผู้ใช้งาน', 'Quick Links')}
                </h2>
              </div>
              <div className="space-y-2.5">
                <Link
                  href="/master-list"
                  className="dp-glass-subtle flex items-center justify-between rounded-xl px-4 py-3 text-xs font-semibold text-[var(--dp-text-primary)] transition hover:border-[var(--dp-accent)]"
                >
                  <span>{t('ค้นหาเอกสารคุณภาพที่ใช้งานอยู่ (ACTIVE)', 'Search Active Quality Documents')}</span>
                  <ArrowRight className="h-4 w-4 text-[var(--dp-accent)]" aria-hidden="true" />
                </Link>
                <Link
                  href="/reports"
                  className="dp-glass-subtle flex items-center justify-between rounded-xl px-4 py-3 text-xs font-semibold text-[var(--dp-text-primary)] transition hover:border-[var(--dp-accent)]"
                >
                  <span>{t('ส่งออกรายงานทะเบียนเอกสาร (PDF)', 'Export Master List Report (PDF)')}</span>
                  <ArrowRight className="h-4 w-4 text-[var(--dp-accent)]" aria-hidden="true" />
                </Link>
              </div>
            </div>
          ) : (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <BadgeCheck className="h-4 w-4 text-[var(--dp-accent)]" aria-hidden="true" />
                  <h2 className="text-sm font-bold text-[var(--dp-text-primary)]">
                    {t('รายการรอดำเนินการใน Workflow', 'Pending Workflow Actions')}
                  </h2>
                </div>
                <div className="flex items-center gap-3">
                  <Link
                    href="/in-progress"
                    className="inline-flex items-center gap-1 text-xs font-semibold text-[var(--dp-text-secondary)] hover:text-[var(--dp-accent-strong)] hover:underline"
                  >
                    <ClipboardList className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{t('ดูทั้งหมด', 'View All')}</span>
                  </Link>
                  <Link
                    href="/publications"
                    className="text-xs font-semibold text-[var(--dp-accent-strong)] hover:underline"
                  >
                    {t(`บันทึกประกาศใช้ (${data.queues.readyToPublish.length})`, `Publish (${data.queues.readyToPublish.length})`)}
                  </Link>
                </div>
              </div>

              {data.queues.pendingApprovals.length === 0 &&
              data.queues.pendingReviews.length === 0 &&
              data.queues.readyToPublish.length === 0 ? (
                <div className="dp-glass-subtle rounded-xl p-6 text-center">
                  <CheckCircle2
                    className="mx-auto h-7 w-7 text-[var(--dp-accent)]"
                    aria-hidden="true"
                  />
                  <p className="mt-2 text-xs font-semibold text-[var(--dp-text-primary)]">
                    {t(
                      'ไม่มีเอกสารค้างรอการทบทวน อนุมัติ หรือประกาศใช้',
                      'No documents pending review, approval, or publication'
                    )}
                  </p>
                </div>
              ) : (
                <ul className="space-y-2">
                  {[
                    ...data.queues.pendingApprovals,
                    ...data.queues.pendingReviews,
                    ...data.queues.readyToPublish,
                  ]
                    .slice(0, 8)
                    .map((doc) => (
                      <li key={doc.id}>
                        <Link
                          href={`/documents/${doc.id}`}
                          className="dp-glass-subtle flex items-center justify-between gap-3 rounded-xl px-3.5 py-2.5 transition hover:border-[var(--dp-accent)]"
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-2">
                              <span className="dp-tabular text-xs font-bold text-[var(--dp-accent-strong)]">
                                {doc.docNumber}
                              </span>
                              <span className="dp-tabular text-xs font-semibold text-[var(--dp-text-muted)]">
                                Rev {doc.revisionNo}
                              </span>
                            </div>
                            <p className="mt-0.5 truncate text-xs font-medium text-[var(--dp-text-primary)]">
                              {doc.title}
                            </p>
                          </div>
                          <div className="shrink-0 text-right">
                            <StatusPill status={doc.status} />
                            <div className="dp-tabular mt-0.5 text-xs text-[var(--dp-text-muted)]">
                              {doc.lastEditedAtTh}
                            </div>
                          </div>
                        </Link>
                      </li>
                    ))}
                </ul>
              )}
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
