'use client';

import React, { Suspense, useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { AlertTriangle, Copy, Plus, Search } from 'lucide-react';
import { useCurrentUser } from '@/components/AppShell';
import { BuddhistDateInput } from '@/components/BuddhistDateInput';
import { useToast } from '@/components/ToastProvider';
import {
  AccessDeniedCard,
  ErrorRetryCard,
  PaginationBar,
  TableSkeleton,
} from '@/components/WorkflowUiShared';
import { todayBangkokIso } from '@/lib/dates';

interface CopyEntry {
  id: string;
  revisionId: string;
  docNumber: string;
  docTitle: string;
  revisionNo: string;
  copyNumber: string;
  copyCount: number;
  departmentOrLocation: string;
  recipientName: string;
  copiedAt: string;
  copiedAtTh: string;
  notes: string | null;
  isActive: boolean;
}

interface PendingRecallCopySnapshot {
  id: string;
  copyNumber: string;
  copyCount: number;
  departmentOrLocation: string;
  recipientName: string;
  copiedAtTh: string;
  notes: string | null;
}

interface PendingRecallReminder {
  revisionId: string;
  docNumber: string;
  title: string;
  revisionNo: string;
  previousRevisionNo: string;
  pendingRecallDepartments: string[];
  previousCopies: PendingRecallCopySnapshot[];
}

interface ActiveDocumentOption {
  id: string;
  docNumber: string;
  title: string;
  revisionNo: string;
}

function CopiesContent() {
  const searchParams = useSearchParams();
  const { hasPerm } = useCurrentUser();
  const { showToast } = useToast();
  const canManage = hasPerm('copies:manage');

  const formRef = useRef<HTMLFormElement | null>(null);
  const searchQueryKey = searchParams.toString();

  const [items, setItems] = useState<CopyEntry[]>([]);
  const [total, setTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const [pendingReminders, setPendingReminders] = useState<PendingRecallReminder[]>([]);
  const [activeDocs, setActiveDocs] = useState<ActiveDocumentOption[]>([]);
  const [docSearch, setDocSearch] = useState(() => searchParams.get('docNumber')?.trim() ?? '');

  const [q, setQ] = useState(() => searchParams.get('docNumber')?.trim() ?? '');
  const [activeFilter, setActiveFilter] = useState<'all' | 'true' | 'false'>('all');
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Form state
  const [revisionId, setRevisionId] = useState('');
  const [copyNumber, setCopyNumber] = useState('');
  const [copyCount, setCopyCount] = useState('1');
  const [departmentOrLocation, setDepartmentOrLocation] = useState('');
  const [recipientName, setRecipientName] = useState('');
  const [copiedAt, setCopiedAt] = useState(() => todayBangkokIso());
  const [notes, setNotes] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    const nextDocNumber = new URLSearchParams(searchQueryKey).get('docNumber')?.trim() ?? '';
    if (nextDocNumber) {
      setQ(nextDocNumber);
      setDocSearch(nextDocNumber);
      setPage(1);
    }
  }, [searchQueryKey]);

  const loadCopies = useCallback(async () => {
    if (!canManage) return;
    setLoading(true);
    setErrorMsg(null);
    try {
      const params = new URLSearchParams({
        page: String(page),
        pageSize: '20',
      });
      if (q.trim()) params.set('q', q.trim());
      if (activeFilter !== 'all') params.set('isActive', activeFilter);

      const copiesRes = await fetch(`/api/copies?${params.toString()}`, { cache: 'no-store' });
      const copiesData = await copiesRes.json().catch(() => null);

      if (!copiesRes.ok || !copiesData) {
        setErrorMsg(copiesData?.error ?? 'ไม่สามารถโหลดข้อมูลสำเนาควบคุมได้');
        setItems([]);
      } else {
        setItems(Array.isArray(copiesData.items) ? copiesData.items : []);
        setTotal(Number(copiesData.total ?? 0));
        setTotalPages(Number(copiesData.totalPages ?? 1));
        setPendingReminders(
          Array.isArray(copiesData.pendingRecallReminders) ? copiesData.pendingRecallReminders : []
        );
      }
    } catch {
      setErrorMsg('ไม่สามารถเชื่อมต่อเซิร์ฟเวอร์เพื่อโหลดข้อมูลสำเนาได้');
    } finally {
      setLoading(false);
    }
  }, [canManage, page, q, activeFilter]);

  const loadActiveDocs = useCallback(async () => {
    if (!canManage) return;
    try {
      const docParams = new URLSearchParams({
        mode: 'master-list',
        pageSize: '50',
      });
      const trimmedDocSearch = docSearch.trim();
      if (trimmedDocSearch) {
        docParams.set('q', trimmedDocSearch);
      }
      const docsRes = await fetch(`/api/documents?${docParams.toString()}`, {
        cache: 'no-store',
      });
      const docsData = await docsRes.json().catch(() => null);
      if (docsRes.ok && Array.isArray(docsData?.items)) {
        const docs = docsData.items as ActiveDocumentOption[];
        setActiveDocs(docs);
        const exactMatch = trimmedDocSearch
          ? docs.find((d) => d.docNumber.toLowerCase() === trimmedDocSearch.toLowerCase())
          : undefined;
        if (exactMatch) {
          setRevisionId(exactMatch.id);
        } else {
          setRevisionId((prev) => {
            if (prev && docs.some((d) => d.id === prev)) {
              return prev;
            }
            return docs[0]?.id || '';
          });
        }
      }
    } catch {
      // Non-fatal: activeDocs selector keeps existing options if network blips.
    }
  }, [canManage, docSearch]);

  useEffect(() => {
    const t = window.setTimeout(() => {
      void loadCopies();
    }, 100);
    return () => window.clearTimeout(t);
  }, [loadCopies]);

  useEffect(() => {
    const t = window.setTimeout(() => {
      void loadActiveDocs();
    }, 100);
    return () => window.clearTimeout(t);
  }, [loadActiveDocs]);

  if (!canManage) {
    return <AccessDeniedCard />;
  }

  const handlePrefillReplacement = (
    reminder: PendingRecallReminder,
    prevCopy: PendingRecallCopySnapshot
  ) => {
    setActiveDocs((prev) =>
      prev.some((d) => d.id === reminder.revisionId)
        ? prev
        : [
            {
              id: reminder.revisionId,
              docNumber: reminder.docNumber,
              title: reminder.title,
              revisionNo: reminder.revisionNo,
            },
            ...prev,
          ]
    );
    setRevisionId(reminder.revisionId);
    setCopyNumber(prevCopy.copyNumber);
    setCopyCount(String(prevCopy.copyCount));
    setDepartmentOrLocation(prevCopy.departmentOrLocation);
    setRecipientName(prevCopy.recipientName);
    setCopiedAt(todayBangkokIso());
    setNotes(`แจกทดแทนฉบับ Rev ${reminder.previousRevisionNo}`);
    setFormError(null);
    formRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
  };

  const handleCreateCopy = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setFormError(null);
    setSubmitting(true);

    try {
      const res = await fetch('/api/copies', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          revisionId,
          copyNumber,
          copyCount: Number(copyCount),
          departmentOrLocation,
          recipientName,
          copiedAt,
          notes,
        }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        setFormError(data?.error ?? 'ไม่สามารถบันทึกการทำสำเนาได้');
        return;
      }

      showToast({
        title: 'บันทึกการทำสำเนาควบคุมสำเร็จ',
        description: `${copyNumber} · ${departmentOrLocation}`,
        variant: 'success',
      });
      setCopyNumber('');
      setCopyCount('1');
      setDepartmentOrLocation('');
      setRecipientName('');
      setNotes('');
      await loadCopies();
    } catch {
      setFormError('ไม่สามารถเชื่อมต่อเซิร์ฟเวอร์เพื่อบันทึกการทำสำเนาได้');
    } finally {
      setSubmitting(false);
    }
  };

  const handleToggleActive = async (copy: CopyEntry) => {
    try {
      const res = await fetch(`/api/copies/${encodeURIComponent(copy.id)}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ isActive: !copy.isActive }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        showToast({
          title: 'อัปเดตสถานะสำเนาไม่สำเร็จ',
          description: data?.error ?? 'กรุณาลองใหม่อีกครั้ง',
          variant: 'error',
        });
        return;
      }
      showToast({
        title: !copy.isActive ? 'เปิดใช้งานสำเนาควบคุมแล้ว' : 'บันทึกเรียกคืน/ยกเลิกสำเนาแล้ว',
        variant: 'success',
      });
      await loadCopies();
    } catch {
      showToast({
        title: 'เชื่อมต่อไม่สำเร็จ',
        description: 'ไม่สามารถอัปเดตสถานะสำเนาได้',
        variant: 'error',
      });
    }
  };

  return (
    <div className="space-y-5">
      <section className="dp-glass rounded-3xl p-5 sm:p-6">
        <p className="text-xs font-semibold text-[#0B8E8E] dark:text-[#28C8C8]">
          Controlled Copies Registry · Master List Linked
        </p>
        <h1 className="mt-1 flex items-center gap-2 text-xl font-bold text-[#142B46] sm:text-2xl dark:text-white">
          <Copy className="h-6 w-6 text-[#12A6A0]" />
          <span>บันทึกการทำสำเนาเอกสารควบคุม</span>
        </h1>
        <p className="mt-1 text-xs text-[#5C738D] dark:text-[#9DB2C7]">
          บันทึกการแจกจ่ายสำเนาควบคุมให้แต่ละแผนก โดยรายชื่อแผนกที่ถือสำเนาจะอัปเดตบนทะเบียนเอกสาร (Master List) ทันที
        </p>
      </section>

      {/* Prior-revision Recall Banner */}
      {pendingReminders.length > 0 && (
        <section
          aria-label="แจ้งเตือนเรียกคืนและแจกสำเนาฉบับใหม่ทดแทน"
          className="dp-glass rounded-3xl border border-[#C32B83]/40 bg-[#F7B7D4]/15 p-5"
        >
          <div className="flex items-start gap-3">
            <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-[#C32B83]" />
            <div className="min-w-0 flex-1">
              <h2 className="text-sm font-bold text-[#142B46] dark:text-white">
                แผนกที่เคยถือสำเนาฉบับก่อนหน้า — รอเก็บคืนและแจกฉบับใหม่ทดแทน
              </h2>
              <p className="mt-0.5 text-xs text-[#39516E] dark:text-[#E8EDF2]">
                พบเอกสารฉบับแก้ไขใหม่ที่ประกาศใช้แล้วแต่ยังมีแผนกเดิมที่ยังไม่ได้รับแจกสำเนาฉบับล่าสุด
              </p>

              <div className="mt-3 space-y-3">
                {pendingReminders.map((rem) => (
                  <div
                    key={rem.revisionId}
                    className="dp-glass-subtle rounded-2xl p-3.5 text-xs"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="dp-tabular font-bold text-[#0B8E8E] dark:text-[#28C8C8]">
                        {rem.docNumber} Rev {rem.revisionNo} (แทน Rev {rem.previousRevisionNo}) —{' '}
                        {rem.title}
                      </span>
                      <span className="font-semibold text-[#C32B83] dark:text-[#F7B7D4]">
                        รอแจกทดแทน: {rem.pendingRecallDepartments.join(', ')}
                      </span>
                    </div>

                    <div className="mt-2.5 flex flex-wrap gap-2">
                      {rem.previousCopies.map((prev) => (
                        <button
                          key={prev.id}
                          type="button"
                          onClick={() => handlePrefillReplacement(rem, prev)}
                          className="inline-flex items-center gap-1.5 rounded-xl border border-[#12A6A0]/40 bg-[#12A6A0]/12 px-3 py-1.5 text-xs font-semibold text-[#0B8E8E] transition hover:bg-[#12A6A0]/20 dark:text-[#28C8C8]"
                        >
                          <Plus className="h-3.5 w-3.5" />
                          <span>
                            แจกฉบับใหม่ทดแทน ({prev.copyNumber} · {prev.departmentOrLocation} ·{' '}
                            {prev.recipientName})
                          </span>
                        </button>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </section>
      )}

      {/* Issue Copy Form */}
      <section className="dp-glass rounded-3xl p-5 sm:p-6">
        <h2 className="mb-4 text-sm font-bold text-[#142B46] dark:text-white">
          บันทึกการแจกจ่ายสำเนาฉบับใหม่ (เฉพาะเอกสาร ACTIVE)
        </h2>

        <form ref={formRef} onSubmit={handleCreateCopy} className="space-y-4">
          {formError && (
            <div className="rounded-2xl border border-[#C32B83]/40 bg-[#F7B7D4]/20 px-3.5 py-2.5 text-xs font-semibold text-[#C32B83] dark:text-[#F7B7D4]">
              {formError}
            </div>
          )}

          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <div className="lg:col-span-2">
              <label
                htmlFor="copy-revision"
                className="mb-1.5 block text-xs font-semibold text-[#142B46] dark:text-[#E8EDF2]"
              >
                เอกสารควบคุม (ACTIVE) <span className="text-[#C32B83]">*</span>
              </label>
              <div className="mb-2 relative">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#5C738D]" />
                <input
                  type="text"
                  value={docSearch}
                  onChange={(e) => setDocSearch(e.target.value)}
                  aria-label="ค้นหาเอกสารสำหรับทำสำเนา"
                  placeholder="ค้นหาเลขที่เอกสารหรือชื่อเพื่อเลือกเอกสาร ACTIVE..."
                  className="dp-input w-full rounded-2xl py-2 pl-9 pr-3 text-xs sm:text-sm"
                />
              </div>
              <select
                id="copy-revision"
                value={revisionId}
                onChange={(e) => setRevisionId(e.target.value)}
                className="dp-input w-full rounded-2xl px-3.5 py-2.5 text-sm"
              >
                <option value="">-- เลือกเอกสารควบคุม --</option>
                {activeDocs.map((doc) => (
                  <option key={doc.id} value={doc.id}>
                    {doc.docNumber} (Rev {doc.revisionNo}) — {doc.title}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label
                htmlFor="copy-number"
                className="mb-1.5 block text-xs font-semibold text-[#142B46] dark:text-[#E8EDF2]"
              >
                เลขที่สำเนา <span className="text-[#C32B83]">*</span>
              </label>
              <input
                id="copy-number"
                type="text"
                value={copyNumber}
                onChange={(e) => setCopyNumber(e.target.value)}
                placeholder="เช่น CP-01"
                className="dp-input dp-tabular w-full rounded-2xl px-3.5 py-2.5 text-sm"
              />
            </div>

            <div>
              <label
                htmlFor="copy-dept"
                className="mb-1.5 block text-xs font-semibold text-[#142B46] dark:text-[#E8EDF2]"
              >
                แผนกหรือที่อยู่ผู้รับสำเนา <span className="text-[#C32B83]">*</span>
              </label>
              <input
                id="copy-dept"
                type="text"
                value={departmentOrLocation}
                onChange={(e) => setDepartmentOrLocation(e.target.value)}
                placeholder="เช่น ห้องปฏิบัติการเคมีคลินิก"
                className="dp-input w-full rounded-2xl px-3.5 py-2.5 text-sm"
              />
            </div>

            <div>
              <label
                htmlFor="copy-recipient"
                className="mb-1.5 block text-xs font-semibold text-[#142B46] dark:text-[#E8EDF2]"
              >
                ผู้รับสำเนา <span className="text-[#C32B83]">*</span>
              </label>
              <input
                id="copy-recipient"
                type="text"
                value={recipientName}
                onChange={(e) => setRecipientName(e.target.value)}
                placeholder="ชื่อ-นามสกุลผู้รับ"
                className="dp-input w-full rounded-2xl px-3.5 py-2.5 text-sm"
              />
            </div>

            <div>
              <label
                htmlFor="copy-count"
                className="mb-1.5 block text-xs font-semibold text-[#142B46] dark:text-[#E8EDF2]"
              >
                จำนวนชุด <span className="text-[#C32B83]">*</span>
              </label>
              <input
                id="copy-count"
                type="number"
                min={1}
                value={copyCount}
                onChange={(e) => setCopyCount(e.target.value)}
                className="dp-input dp-tabular w-full rounded-2xl px-3.5 py-2.5 text-sm"
              />
            </div>

            <BuddhistDateInput
              label="วันที่ทำสำเนา"
              valueIso={copiedAt}
              onChangeIso={setCopiedAt}
              required
            />

            <div className="sm:col-span-2">
              <label
                htmlFor="copy-notes"
                className="mb-1.5 block text-xs font-semibold text-[#142B46] dark:text-[#E8EDF2]"
              >
                หมายเหตุ
              </label>
              <input
                id="copy-notes"
                type="text"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="หมายเหตุเพิ่มเติม (ถ้ามี)"
                className="dp-input w-full rounded-2xl px-3.5 py-2.5 text-sm"
              />
            </div>
          </div>

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={submitting}
              className="dp-btn-primary inline-flex items-center gap-1.5 rounded-2xl px-5 py-2.5 text-xs font-semibold"
            >
              <Plus className="h-4 w-4" />
              <span>{submitting ? 'กำลังบันทึก...' : 'บันทึกการทำสำเนา'}</span>
            </button>
          </div>
        </form>
      </section>

      {/* Filter & Registry Table */}
      <section className="dp-glass overflow-hidden rounded-3xl">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--dp-glass-border)] p-4 sm:px-5">
          <div className="relative w-full max-w-sm">
            <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#5C738D]" />
            <input
              type="text"
              value={q}
              onChange={(e) => {
                setQ(e.target.value);
                setPage(1);
              }}
              placeholder="ค้นหาเลขที่สำเนา, แผนก, ผู้รับ, เลขที่เอกสาร..."
              className="dp-input w-full rounded-2xl py-2 pl-10 pr-3.5 text-xs sm:text-sm"
            />
          </div>

          <select
            value={activeFilter}
            onChange={(e) => {
              setActiveFilter(e.target.value as 'all' | 'true' | 'false');
              setPage(1);
            }}
            aria-label="กรองตามสถานะสำเนา"
            className="dp-input rounded-2xl px-3 py-2 text-xs sm:text-sm"
          >
            <option value="all">สำเนาทั้งหมด</option>
            <option value="true">เฉพาะสำเนาที่ใช้งานอยู่</option>
            <option value="false">เฉพาะสำเนาที่ยกเลิกแล้ว</option>
          </select>
        </div>

        {loading ? (
          <TableSkeleton />
        ) : errorMsg ? (
          <ErrorRetryCard message={errorMsg} onRetry={loadCopies} />
        ) : items.length === 0 ? (
          <div className="p-10 text-center text-xs text-[#5C738D] dark:text-[#9DB2C7]">
            ยังไม่มีรายการบันทึกสำเนาควบคุม
          </div>
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[860px] border-collapse text-left text-xs sm:text-[13px]">
                <thead>
                  <tr
                    className="border-b border-[var(--dp-glass-border)] text-[11.5px] font-bold text-[#39516E] dark:text-[#E8EDF2]"
                    style={{ backgroundColor: 'var(--dp-table-header)' }}
                  >
                    <th className="px-4 py-3.5">เลขที่เอกสาร / Rev</th>
                    <th className="px-4 py-3.5">เลขที่สำเนา</th>
                    <th className="px-4 py-3.5">จำนวน</th>
                    <th className="px-4 py-3.5">แผนกหรือที่อยู่ผู้รับสำเนา</th>
                    <th className="px-4 py-3.5">ผู้รับ</th>
                    <th className="px-4 py-3.5">วันที่ทำสำเนา (พ.ศ.)</th>
                    <th className="px-4 py-3.5">สถานะ</th>
                    <th className="px-4 py-3.5 text-right">จัดการ</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--dp-glass-border)]">
                  {items.map((copy) => (
                    <tr key={copy.id} className="transition hover:bg-[var(--dp-table-row-hover)]">
                      <td className="px-4 py-3.5">
                        <Link
                          href={`/documents/${copy.revisionId}`}
                          className="dp-tabular font-bold text-[#0B8E8E] hover:underline dark:text-[#28C8C8]"
                        >
                          {copy.docNumber} Rev {copy.revisionNo}
                        </Link>
                      </td>
                      <td className="dp-tabular px-4 py-3.5 font-semibold text-[#142B46] dark:text-white">
                        {copy.copyNumber}
                      </td>
                      <td className="dp-tabular px-4 py-3.5">{copy.copyCount} ชุด</td>
                      <td className="px-4 py-3.5 font-medium text-[#142B46] dark:text-white">
                        {copy.departmentOrLocation}
                      </td>
                      <td className="px-4 py-3.5 text-[#39516E] dark:text-[#E8EDF2]">
                        {copy.recipientName}
                      </td>
                      <td className="dp-tabular px-4 py-3.5 text-[#5C738D] dark:text-[#9DB2C7]">
                        {copy.copiedAtTh}
                      </td>
                      <td className="px-4 py-3.5">
                        <span
                          className={`rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${
                            copy.isActive
                              ? 'border-[#12A6A0]/40 bg-[#12A6A0]/15 text-[#0B8E8E] dark:text-[#28C8C8]'
                              : 'border-[var(--dp-glass-border)] bg-[var(--dp-glass-subtle)] text-[#5C738D] dark:text-[#9DB2C7]'
                          }`}
                        >
                          {copy.isActive ? 'ใช้งานอยู่' : 'ยกเลิก / เก็บคืนแล้ว'}
                        </span>
                      </td>
                      <td className="px-4 py-3.5 text-right">
                        <button
                          type="button"
                          onClick={() => void handleToggleActive(copy)}
                          className="dp-glass-subtle rounded-xl px-2.5 py-1 text-xs font-semibold text-[#142B46] hover:border-[#12A6A0] dark:text-white"
                        >
                          {copy.isActive ? 'บันทึกเก็บคืน' : 'เปิดใช้งานใหม่'}
                        </button>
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
              onPageChange={setPage}
            />
          </>
        )}
      </section>
    </div>
  );
}

export default function CopiesPage() {
  return (
    <Suspense
      fallback={
        <div className="dp-glass rounded-3xl">
          <TableSkeleton />
        </div>
      }
    >
      <CopiesContent />
    </Suspense>
  );
}
