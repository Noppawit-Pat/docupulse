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
  CheckCircle2,
  Clock,
  FileText,
  FolderKanban,
  Plus,
  RefreshCw,
} from 'lucide-react';
import { useCurrentUser } from '@/components/AppShell';
import { StatusPill } from '@/components/StatusPill';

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

export default function DashboardPage() {
  const { user, hasPerm } = useCurrentUser();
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
        setErrorMsg(payload?.error ?? 'ไม่สามารถโหลดข้อมูลแดชบอร์ดได้ในขณะนี้');
        setData(null);
      } else {
        setData(payload as DashboardResponse);
      }
    } catch {
      setErrorMsg('ไม่สามารถเชื่อมต่อเซิร์ฟเวอร์เพื่อโหลดข้อมูลแดชบอร์ดได้');
      setData(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadDashboard();
  }, [loadDashboard]);

  const canViewNonActive = hasPerm('documents:view_non_active');
  const canCreate = hasPerm('documents:create');

  if (loading) {
    return (
      <div className="space-y-6">
        <div className="dp-glass h-20 rounded-3xl p-5">
          <div className="dp-skeleton h-5 w-48 rounded-lg" />
          <div className="dp-skeleton mt-2 h-4 w-72 rounded-lg" />
        </div>
        <div className="grid grid-cols-2 gap-4 md:grid-cols-5">
          {[0, 1, 2, 3, 4].map((i) => (
            <div key={i} className="dp-glass h-28 rounded-3xl p-4">
              <div className="dp-skeleton h-4 w-24 rounded" />
              <div className="dp-skeleton mt-4 h-8 w-16 rounded" />
            </div>
          ))}
        </div>
        <div className="grid gap-4 lg:grid-cols-2">
          <div className="dp-glass h-64 rounded-3xl p-5">
            <div className="dp-skeleton h-full rounded-2xl" />
          </div>
          <div className="dp-glass h-64 rounded-3xl p-5">
            <div className="dp-skeleton h-full rounded-2xl" />
          </div>
        </div>
      </div>
    );
  }

  if (errorMsg || !data) {
    return (
      <div className="dp-glass rounded-3xl p-8 text-center">
        <AlertTriangle className="mx-auto h-10 w-10 text-[#C32B83]" />
        <h2 className="mt-3 text-base font-bold text-[#142B46] dark:text-white">
          ไม่สามารถแสดงข้อมูลแดชบอร์ดได้
        </h2>
        <p className="mt-1 text-sm text-[#5C738D] dark:text-[#9DB2C7]">
          {errorMsg ?? 'กรุณาลองโหลดใหม่อีกครั้ง'}
        </p>
        <button
          type="button"
          onClick={() => void loadDashboard()}
          className="dp-btn-primary mt-5 inline-flex items-center gap-2 rounded-2xl px-4 py-2 text-xs font-semibold"
        >
          <RefreshCw className="h-4 w-4" />
          <span>โหลดข้อมูลใหม่</span>
        </button>
      </div>
    );
  }

  const kpiCards = [
    {
      label: 'เอกสารทั้งหมด',
      value: data.kpis.totalDocuments,
      href: '/master-list',
      icon: FolderKanban,
      accent: 'text-[#2E6BC6] dark:text-[#68A2F7]',
      ring: 'border-[#2E6BC6]/25',
    },
    {
      label: 'ใช้งาน (ACTIVE)',
      value: data.kpis.activeDocuments,
      href: '/master-list',
      icon: CheckCircle2,
      accent: 'text-[#12A6A0] dark:text-[#28C8C8]',
      ring: 'border-[#12A6A0]/35',
    },
    {
      label: 'รออนุมัติ',
      value: data.kpis.pendingApproval,
      href: '/revisions',
      icon: Clock,
      accent:
        data.kpis.pendingApproval > 0
          ? 'text-[#C32B83] dark:text-[#F7B7D4]'
          : 'text-[#5C738D] dark:text-[#9DB2C7]',
      ring: data.kpis.pendingApproval > 0 ? 'border-[#C32B83]/40' : 'border-[var(--dp-glass-border)]',
    },
    {
      label: 'ครบกำหนดทบทวน',
      value: data.kpis.reviewDue,
      href: '/review-due',
      icon: BellRing,
      accent:
        data.kpis.reviewDue > 0
          ? 'text-[#C32B83] dark:text-[#F7B7D4]'
          : 'text-[#0B8E8E] dark:text-[#28C8C8]',
      ring: data.kpis.reviewDue > 0 ? 'border-[#C32B83]/40' : 'border-[var(--dp-glass-border)]',
    },
    {
      label: 'ยกเลิก',
      value: data.kpis.cancelledDocuments,
      href: '/cancellations',
      icon: ArchiveX,
      accent: 'text-[#415873] dark:text-[#9DB2C7]',
      ring: 'border-[var(--dp-glass-border)]',
    },
  ];

  return (
    <div className="space-y-6">
      {/* Page Header */}
      <section className="dp-glass flex flex-col justify-between gap-4 rounded-3xl p-5 sm:flex-row sm:items-center sm:p-6">
        <div>
          <p className="text-xs font-semibold text-[#0B8E8E] dark:text-[#28C8C8]">
            ภาพรวมระบบควบคุมเอกสารคุณภาพ
          </p>
          <h1 className="mt-1 text-xl font-bold text-[#142B46] sm:text-2xl dark:text-white">
            สวัสดีคุณ {user?.fullName ?? 'ผู้ใช้งาน'}
          </h1>
          <p className="mt-1 text-xs text-[#5C738D] dark:text-[#9DB2C7]">
            ติดตามสถานะเอกสารควบคุม ทบทวนตามรอบ และเอกสารรอการพิจารณาได้จากหน้านี้
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <Link
            href="/master-list"
            className="dp-glass-subtle inline-flex items-center gap-1.5 rounded-2xl px-3.5 py-2 text-xs font-semibold text-[#142B46] transition hover:border-[#12A6A0] dark:text-white"
          >
            <BookOpenCheck className="h-4 w-4 text-[#12A6A0]" />
            <span>เปิดทะเบียนเอกสาร</span>
          </Link>
          {canCreate && (
            <Link
              href="/documents/new"
              className="dp-btn-primary inline-flex items-center gap-1.5 rounded-2xl px-4 py-2 text-xs font-semibold"
            >
              <Plus className="h-4 w-4" />
              <span>สร้างเอกสารใหม่</span>
            </Link>
          )}
        </div>
      </section>

      {/* 5 KPI Summary Cards */}
      <section aria-label="ตัวชี้วัดเอกสาร" className="grid grid-cols-2 gap-3.5 sm:grid-cols-3 lg:grid-cols-5">
        {kpiCards.map((kpi) => {
          const Icon = kpi.icon;
          return (
            <Link
              key={kpi.label}
              href={kpi.href}
              className={`dp-glass group rounded-3xl border p-4 transition hover:-translate-y-0.5 hover:border-[#12A6A0] ${kpi.ring}`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-[#5C738D] dark:text-[#9DB2C7]">
                  {kpi.label}
                </span>
                <Icon className={`h-4 w-4 shrink-0 ${kpi.accent}`} />
              </div>
              <div className="dp-tabular mt-3 text-2xl font-extrabold text-[#142B46] sm:text-3xl dark:text-white">
                {kpi.value}
              </div>
              <div className="mt-1 flex items-center gap-1 text-[11px] font-medium text-[#0B8E8E] opacity-85 group-hover:opacity-100 dark:text-[#28C8C8]">
                <span>ดูรายละเอียด</span>
                <ArrowRight className="h-3 w-3" />
              </div>
            </Link>
          );
        })}
      </section>

      {/* 6 Quality Doc Types Breakdown Strip */}
      <section className="dp-glass rounded-3xl p-5">
        <div className="mb-3.5 flex items-center justify-between gap-2">
          <h2 className="text-sm font-bold text-[#142B46] dark:text-white">
            สรุปเอกสารแยกตามประเภทคุณภาพ (6 ประเภท)
          </h2>
          <Link
            href="/master-list"
            className="text-xs font-semibold text-[#0B8E8E] hover:underline dark:text-[#28C8C8]"
          >
            ดูทั้งหมดใน Master List
          </Link>
        </div>

        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-6">
          {data.typeBreakdown.map((item) => (
            <Link
              key={item.docType}
              href={`/master-list?docType=${encodeURIComponent(item.docType)}`}
              className="dp-glass-subtle group flex flex-col justify-between rounded-2xl p-3.5 transition hover:border-[#12A6A0]"
            >
              <div className="flex items-center justify-between gap-1.5">
                <span className="dp-tabular rounded-lg bg-[#142B46]/8 px-2 py-0.5 text-xs font-bold text-[#142B46] dark:bg-white/10 dark:text-white">
                  {item.docType}
                </span>
                <ArrowRight className="h-3.5 w-3.5 text-[#5C738D] transition group-hover:translate-x-0.5 group-hover:text-[#12A6A0] dark:text-[#9DB2C7]" />
              </div>
              <div className="mt-2.5">
                <p className="truncate text-xs font-semibold text-[#39516E] dark:text-[#E8EDF2]">
                  {item.labelTh}
                </p>
                <div className="mt-1 flex items-baseline gap-2">
                  <span className="dp-tabular text-lg font-extrabold text-[#0B8E8E] dark:text-[#28C8C8]">
                    {item.activeCount}
                  </span>
                  <span className="text-[11px] text-[#5C738D] dark:text-[#9DB2C7]">
                    ใช้งาน{canViewNonActive ? ` / รวม ${item.totalCount}` : ''}
                  </span>
                </div>
              </div>
            </Link>
          ))}
        </div>
      </section>

      {/* Action Queues & Review Alerts */}
      <section className="grid gap-4 lg:grid-cols-2">
        {/* Review Due Queue (all authenticated users can inspect active review due items) */}
        <div className="dp-glass rounded-3xl p-5">
          <div className="mb-3.5 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <BellRing className="h-4 w-4 text-[#C32B83]" />
              <h2 className="text-sm font-bold text-[#142B46] dark:text-white">
                เอกสารครบกำหนด / ใกล้ครบกำหนดทบทวน
              </h2>
            </div>
            <Link
              href="/review-due"
              className="text-xs font-semibold text-[#0B8E8E] hover:underline dark:text-[#28C8C8]"
            >
              จัดการทบทวน
            </Link>
          </div>

          {data.queues.reviewDue.length === 0 ? (
            <div className="dp-glass-subtle rounded-2xl p-6 text-center">
              <CheckCircle2 className="mx-auto h-7 w-7 text-[#12A6A0]" />
              <p className="mt-2 text-xs font-semibold text-[#142B46] dark:text-white">
                ไม่มีเอกสารครบกำหนดทบทวนในระยะแจ้งเตือน
              </p>
            </div>
          ) : (
            <ul className="space-y-2">
              {data.queues.reviewDue.map((item) => (
                <li key={item.id}>
                  <Link
                    href={`/documents/${item.id}`}
                    className="dp-glass-subtle flex items-center justify-between gap-3 rounded-2xl px-3.5 py-2.5 transition hover:border-[#12A6A0]"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span className="dp-tabular text-xs font-bold text-[#0B8E8E] dark:text-[#28C8C8]">
                          {item.docNumber}
                        </span>
                        <span className="dp-tabular text-[11px] font-semibold text-[#5C738D] dark:text-[#9DB2C7]">
                          Rev {item.revisionNo}
                        </span>
                      </div>
                      <p className="mt-0.5 truncate text-xs font-medium text-[#142B46] dark:text-white">
                        {item.title}
                      </p>
                    </div>
                    <div className="shrink-0 text-right">
                      <span
                        className={`inline-block rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                          item.isOverdue
                            ? 'bg-[#C32B83]/15 text-[#C32B83] dark:bg-[#C32B83]/25 dark:text-[#F7B7D4]'
                            : 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                        }`}
                      >
                        {item.isOverdue
                          ? `เกินกำหนด ${Math.abs(item.daysRemaining)} วัน`
                          : `อีก ${item.daysRemaining} วัน`}
                      </span>
                      <div className="dp-tabular mt-0.5 text-[11px] text-[#5C738D] dark:text-[#9DB2C7]">
                        ครบกำหนด {item.nextReviewDateTh}
                      </div>
                    </div>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </div>

        {/* Workflow Queues (scoped by role / permissions) */}
        <div className="dp-glass rounded-3xl p-5">
          {!canViewNonActive ? (
            <div>
              <div className="mb-3.5 flex items-center gap-2">
                <FileText className="h-4 w-4 text-[#12A6A0]" />
                <h2 className="text-sm font-bold text-[#142B46] dark:text-white">
                  เมนูด่วนสำหรับผู้ใช้งาน
                </h2>
              </div>
              <div className="space-y-2.5">
                <Link
                  href="/master-list"
                  className="dp-glass-subtle flex items-center justify-between rounded-2xl px-4 py-3 text-xs font-semibold transition hover:border-[#12A6A0]"
                >
                  <span>ค้นหาเอกสารคุณภาพที่ใช้งานอยู่ (ACTIVE)</span>
                  <ArrowRight className="h-4 w-4 text-[#12A6A0]" />
                </Link>
                <Link
                  href="/reports"
                  className="dp-glass-subtle flex items-center justify-between rounded-2xl px-4 py-3 text-xs font-semibold transition hover:border-[#12A6A0]"
                >
                  <span>ส่งออกรายงานทะเบียนเอกสาร (PDF)</span>
                  <ArrowRight className="h-4 w-4 text-[#12A6A0]" />
                </Link>
              </div>
            </div>
          ) : (
            <div className="space-y-4">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <BadgeCheck className="h-4 w-4 text-[#12A6A0]" />
                  <h2 className="text-sm font-bold text-[#142B46] dark:text-white">
                    รายการรอดำเนินการใน Workflow
                  </h2>
                </div>
                <Link
                  href="/publications"
                  className="text-xs font-semibold text-[#0B8E8E] hover:underline dark:text-[#28C8C8]"
                >
                  บันทึกประกาศใช้ ({data.queues.readyToPublish.length})
                </Link>
              </div>

              {data.queues.pendingApprovals.length === 0 &&
              data.queues.pendingReviews.length === 0 &&
              data.queues.readyToPublish.length === 0 ? (
                <div className="dp-glass-subtle rounded-2xl p-6 text-center">
                  <CheckCircle2 className="mx-auto h-7 w-7 text-[#12A6A0]" />
                  <p className="mt-2 text-xs font-semibold text-[#142B46] dark:text-white">
                    ไม่มีเอกสารค้างรอการทบทวน อนุมัติ หรือประกาศใช้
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
                          className="dp-glass-subtle flex items-center justify-between gap-3 rounded-2xl px-3.5 py-2.5 transition hover:border-[#12A6A0]"
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-2">
                              <span className="dp-tabular text-xs font-bold text-[#0B8E8E] dark:text-[#28C8C8]">
                                {doc.docNumber}
                              </span>
                              <span className="dp-tabular text-[11px] font-semibold text-[#5C738D] dark:text-[#9DB2C7]">
                                Rev {doc.revisionNo}
                              </span>
                            </div>
                            <p className="mt-0.5 truncate text-xs font-medium text-[#142B46] dark:text-white">
                              {doc.title}
                            </p>
                          </div>
                          <div className="shrink-0 text-right">
                            <StatusPill status={doc.status} />
                            <div className="dp-tabular mt-0.5 text-[11px] text-[#5C738D] dark:text-[#9DB2C7]">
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
