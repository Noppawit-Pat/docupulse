'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import {
  AlertTriangle,
  ArrowLeft,
  BadgeCheck,
  Ban,
  CheckCircle2,
  Copy,
  Edit3,
  FileUp,
  GitBranchPlus,
  History,
  RotateCcw,
  Send,
  X,
} from 'lucide-react';
import { useCurrentUser } from '@/components/AppShell';
import { BuddhistDateInput } from '@/components/BuddhistDateInput';
import { DocumentForm, validateClientUploadFile } from '@/components/DocumentForm';
import { DocumentViewer } from '@/components/DocumentViewer';
import { StatusPill } from '@/components/StatusPill';
import { WorkflowStatusBar } from '@/components/WorkflowStatusBar';
import { useToast } from '@/components/ToastProvider';
import { ErrorRetryCard } from '@/components/WorkflowUiShared';
import type { AuthUser } from '@/lib/auth';
import { addYearsIso } from '@/lib/dates';
import { DEFAULT_APP_SETTINGS, type PermissionCode, type WorkflowAction, type WorkflowStatus } from '@/lib/domain';
import { canPerformAction } from '@/lib/rbac';
import type { PublicDocumentRevision } from '@/lib/workflow';

interface ControlledCopyItem {
  id: string;
  copyNumber: string;
  copyCount: number;
  departmentOrLocation: string;
  recipientName: string;
  copiedAtTh: string;
  isActive: boolean;
  notes: string | null;
}

interface WorkflowLogItem {
  id: string;
  action: string;
  actionLabelTh: string;
  fromStatus: string | null;
  fromStatusLabelTh: string | null;
  toStatus: string;
  toStatusLabelTh: string;
  actorName: string;
  comment: string | null;
  createdAtTh: string;
}

interface DocumentDetailResponse {
  document: PublicDocumentRevision;
  copyDepartments: string[];
  copies: ControlledCopyItem[];
  revisionHistory: PublicDocumentRevision[];
  workflowLogs: WorkflowLogItem[];
}

type ModalMode = null | 'REJECT' | 'PUBLISH_ACTIVE' | 'CONFIRM_NO_CHANGE' | 'MANUAL_CANCEL';

export default function DocumentDetailPage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const { user, permissions, hasPerm } = useCurrentUser();
  const { showToast } = useToast();

  const documentId = typeof params?.id === 'string' ? params.id : '';

  const [detail, setDetail] = useState<DocumentDetailResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [editingDraft, setEditingDraft] = useState(false);
  const [uploadingFile, setUploadingFile] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [viewerRefreshKey, setViewerRefreshKey] = useState(0);
  const [maxUploadSizeMb, setMaxUploadSizeMb] = useState(DEFAULT_APP_SETTINGS.maxUploadSizeMb);

  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [modalMode, setModalMode] = useState<ModalMode>(null);
  const [modalComment, setModalComment] = useState('');
  const [modalEffectiveDate, setModalEffectiveDate] = useState('');
  const [modalNextReviewDate, setModalNextReviewDate] = useState('');
  const [modalError, setModalError] = useState<string | null>(null);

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

  const loadDetail = useCallback(async () => {
    if (!documentId) return;
    setLoading(true);
    setErrorMsg(null);
    try {
      const res = await fetch(`/api/documents/${encodeURIComponent(documentId)}`, {
        method: 'GET',
        cache: 'no-store',
      });
      const payload = await res.json().catch(() => null);
      if (!res.ok || !payload?.document) {
        setErrorMsg(payload?.error ?? 'ไม่สามารถโหลดรายละเอียดเอกสารได้');
        setDetail(null);
      } else {
        setDetail(payload as DocumentDetailResponse);
      }
    } catch {
      setErrorMsg('ไม่สามารถเชื่อมต่อเซิร์ฟเวอร์เพื่อโหลดรายละเอียดเอกสารได้');
      setDetail(null);
    } finally {
      setLoading(false);
    }
  }, [documentId]);

  useEffect(() => {
    void loadDetail();
  }, [loadDetail]);

  useEffect(() => {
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
  }, []);

  const executeTransition = async (
    targetAction: WorkflowAction,
    extraBody?: {
      comment?: string;
      cancellationReason?: string;
      effectiveDate?: string;
      nextReviewDate?: string;
    },
    successTitle?: string
  ) => {
    if (!detail || busyAction) return;
    setBusyAction(targetAction);
    setModalError(null);
    try {
      const res = await fetch(
        `/api/documents/${encodeURIComponent(detail.document.id)}/transition`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            targetAction,
            ...extraBody,
          }),
        }
      );
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        const msg = data?.error ?? 'ไม่สามารถเปลี่ยนสถานะเอกสารได้';
        if (modalMode) {
          setModalError(msg);
        } else {
          showToast({ title: 'ดำเนินการไม่สำเร็จ', description: msg, variant: 'error' });
        }
        return;
      }
      setModalMode(null);
      setModalComment('');
      showToast({
        title: successTitle ?? 'อัปเดตสถานะเอกสารสำเร็จ',
        description: `${detail.document.docNumber} Rev ${detail.document.revisionNo}`,
        variant: 'success',
      });
      await loadDetail();
    } catch {
      const msg = 'ไม่สามารถเชื่อมต่อเซิร์ฟเวอร์เพื่อดำเนินการได้';
      if (modalMode) {
        setModalError(msg);
      } else {
        showToast({ title: 'เชื่อมต่อไม่สำเร็จ', description: msg, variant: 'error' });
      }
    } finally {
      setBusyAction(null);
    }
  };

  const handleCreateNewRevision = async () => {
    if (!detail || busyAction) return;
    setBusyAction('CREATE_REVISION');
    try {
      const res = await fetch(
        `/api/documents/${encodeURIComponent(detail.document.id)}/revise`,
        { method: 'POST' }
      );
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.document?.id) {
        showToast({
          title: 'สร้าง Revision ใหม่ไม่สำเร็จ',
          description: data?.error ?? 'กรุณาตรวจสอบว่าไม่มีฉบับร่างค้างอยู่',
          variant: 'error',
        });
        return;
      }
      showToast({
        title: 'สร้าง Revision ใหม่สำเร็จ',
        description: `เปิดฉบับร่าง Rev ${data.document.revisionNo} แล้ว`,
        variant: 'success',
      });
      router.push(`/documents/${data.document.id}`);
    } catch {
      showToast({
        title: 'เชื่อมต่อไม่สำเร็จ',
        description: 'ไม่สามารถสร้าง Revision ใหม่ได้ในขณะนี้',
        variant: 'error',
      });
    } finally {
      setBusyAction(null);
    }
  };

  const handleUploadFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !detail || uploadingFile) return;

    const precheckError = validateClientUploadFile(file, maxUploadSizeMb);
    if (precheckError) {
      setUploadError(precheckError);
      return;
    }

    setUploadError(null);
    setUploadingFile(true);
    try {
      const formData = new FormData();
      formData.append('file', file);
      const res = await fetch(
        `/api/documents/${encodeURIComponent(detail.document.id)}/upload`,
        {
          method: 'POST',
          body: formData,
        }
      );
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        setUploadError(data?.error ?? 'อัปโหลดไฟล์ไม่สำเร็จ');
        return;
      }
      showToast({
        title: 'อัปโหลดไฟล์เอกสารสำเร็จ',
        description: file.name,
        variant: 'success',
      });
      setViewerRefreshKey((k) => k + 1);
      await loadDetail();
    } catch {
      setUploadError('ไม่สามารถเชื่อมต่อเซิร์ฟเวอร์เพื่ออัปโหลดไฟล์ได้');
    } finally {
      setUploadingFile(false);
    }
  };

  const openModal = (mode: Exclude<ModalMode, null>) => {
    if (!detail) return;
    setModalError(null);
    setModalComment('');
    if (mode === 'PUBLISH_ACTIVE') {
      setModalEffectiveDate(detail.document.effectiveDate);
      setModalNextReviewDate(detail.document.nextReviewDate);
    } else if (mode === 'CONFIRM_NO_CHANGE') {
      try {
        setModalNextReviewDate(addYearsIso(detail.document.nextReviewDate, 1));
      } catch {
        setModalNextReviewDate('');
      }
    }
    setModalMode(mode);
  };

  const handleModalSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!modalMode) return;
    if (modalMode === 'REJECT') {
      if (!modalComment.trim()) {
        setModalError('กรุณาระบุเหตุผลในการตีกลับหรือไม่อนุมัติเอกสาร');
        return;
      }
      void executeTransition('REJECT', { comment: modalComment.trim() }, 'ตีกลับเอกสารแล้ว');
    } else if (modalMode === 'MANUAL_CANCEL') {
      if (!modalComment.trim()) {
        setModalError('กรุณาระบุเหตุผลในการยกเลิกเอกสาร');
        return;
      }
      void executeTransition(
        'MANUAL_CANCEL',
        { cancellationReason: modalComment.trim() },
        'ยกเลิกเอกสารแล้ว'
      );
    } else if (modalMode === 'PUBLISH_ACTIVE') {
      if (!modalEffectiveDate) {
        setModalError('กรุณาระบุวันที่เริ่มใช้เอกสาร');
        return;
      }
      if (!modalNextReviewDate) {
        setModalError('กรุณาระบุวันที่ทบทวนเอกสารครั้งถัดไป');
        return;
      }
      if (modalNextReviewDate <= modalEffectiveDate) {
        setModalError('วันครบกำหนดทบทวนต้องมากกว่าวันที่เริ่มใช้เอกสาร');
        return;
      }
      void executeTransition(
        'PUBLISH_ACTIVE',
        {
          effectiveDate: modalEffectiveDate,
          nextReviewDate: modalNextReviewDate,
          comment: modalComment.trim() || undefined,
        },
        'ประกาศใช้เอกสาร (ACTIVE) สำเร็จ'
      );
    } else if (modalMode === 'CONFIRM_NO_CHANGE') {
      if (!modalNextReviewDate) {
        setModalError('กรุณาระบุวันที่ทบทวนเอกสารครั้งถัดไป');
        return;
      }
      if (detail && modalNextReviewDate <= detail.document.effectiveDate) {
        setModalError('วันครบกำหนดทบทวนต้องมากกว่าวันที่เริ่มใช้เอกสาร');
        return;
      }
      void executeTransition(
        'CONFIRM_NO_CHANGE',
        {
          nextReviewDate: modalNextReviewDate,
          comment: modalComment.trim() || undefined,
        },
        'ยืนยันคงใช้เอกสารต่อแล้ว'
      );
    }
  };

  if (loading) {
    return (
      <div className="space-y-5">
        <div className="dp-glass h-28 rounded-3xl p-6">
          <div className="dp-skeleton h-6 w-64 rounded-xl" />
          <div className="dp-skeleton mt-3 h-4 w-96 rounded-xl" />
        </div>
        <div className="dp-glass h-80 rounded-3xl p-6">
          <div className="dp-skeleton h-full rounded-2xl" />
        </div>
      </div>
    );
  }

  if (errorMsg || !detail) {
    return <ErrorRetryCard message={errorMsg ?? 'ไม่พบเอกสารที่ระบุ'} onRetry={loadDetail} />;
  }

  const doc = detail.document;
  const target = {
    recordedById: doc.recordedById,
    status: doc.status as WorkflowStatus,
  };

  const canEditDraft = authUserLike ? canPerformAction(authUserLike, 'EDIT_DRAFT', target) : false;
  const canSubmitReview = authUserLike ? canPerformAction(authUserLike, 'SUBMIT_REVIEW', target) : false;
  const canReviewPass = authUserLike ? canPerformAction(authUserLike, 'REVIEW_PASS', target) : false;
  const canReject = authUserLike ? canPerformAction(authUserLike, 'REJECT', target) : false;
  const canSubmitApprove = authUserLike ? canPerformAction(authUserLike, 'SUBMIT_APPROVE', target) : false;
  const canApprove = authUserLike ? canPerformAction(authUserLike, 'APPROVE', target) : false;
  const canReopenDraft = authUserLike ? canPerformAction(authUserLike, 'REOPEN_DRAFT', target) : false;
  const canPublish = authUserLike ? canPerformAction(authUserLike, 'PUBLISH_ACTIVE', target) : false;
  const canRevise = authUserLike ? canPerformAction(authUserLike, 'CREATE_REVISION', target) : false;
  const canConfirmContinue = authUserLike
    ? canPerformAction(authUserLike, 'CONFIRM_NO_CHANGE', target)
    : false;
  const canManualCancel = authUserLike ? canPerformAction(authUserLike, 'MANUAL_CANCEL', target) : false;

  const isSelfReviewBlocked =
    doc.status === 'PENDING_REVIEW' &&
    Boolean(user) &&
    hasPerm('documents:review') &&
    doc.recordedById === user?.id &&
    user?.role !== 'ADMIN';

  return (
    <div className="space-y-5">
      {/* Header & Workflow Actions */}
      <section className="dp-glass rounded-3xl p-5 sm:p-6">
        <div className="flex flex-col justify-between gap-4 lg:flex-row lg:items-start">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2.5">
              <Link
                href="/master-list"
                className="dp-glass-subtle inline-flex items-center gap-1 rounded-xl px-2.5 py-1 text-xs font-semibold text-[#39516E] hover:border-[#12A6A0] dark:text-[#E8EDF2]"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                <span>ทะเบียนเอกสาร</span>
              </Link>
              <span className="dp-tabular rounded-xl bg-[#12A6A0]/15 px-3 py-1 text-xs font-extrabold text-[#0B8E8E] dark:text-[#28C8C8]">
                {doc.docNumber}
              </span>
              <span className="dp-tabular rounded-xl bg-[#142B46]/8 px-2.5 py-1 text-xs font-bold text-[#142B46] dark:bg-white/10 dark:text-white">
                Rev {doc.revisionNo}
              </span>
            </div>

            <h1 className="mt-3 text-xl font-bold text-[#142B46] sm:text-2xl dark:text-white">
              {doc.title}
            </h1>
            <p className="mt-1 text-xs text-[#5C738D] dark:text-[#9DB2C7]">
              {doc.docTypeLabelTh}
              {doc.docSubtype ? ` · ${doc.docSubtype}` : ''} · หมวดหมู่ {doc.category}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {canEditDraft && (
              <button
                type="button"
                onClick={() => setEditingDraft((v) => !v)}
                className="dp-glass-subtle inline-flex items-center gap-1.5 rounded-2xl px-3.5 py-2 text-xs font-semibold text-[#142B46] hover:border-[#12A6A0] dark:text-white"
              >
                <Edit3 className="h-4 w-4 text-[#12A6A0]" />
                <span>{editingDraft ? 'ปิดหน้าแก้ไข' : 'แก้ไขข้อมูลฉบับร่าง'}</span>
              </button>
            )}

            {canSubmitReview && (
              <button
                type="button"
                disabled={!doc.hasFile || busyAction !== null}
                onClick={() =>
                  void executeTransition('SUBMIT_REVIEW', undefined, 'ส่งเอกสารเข้าสู่การทบทวนแล้ว')
                }
                title={!doc.hasFile ? 'กรุณาอัปโหลดไฟล์เอกสารก่อนส่งทบทวน' : undefined}
                className="dp-btn-primary inline-flex items-center gap-1.5 rounded-2xl px-4 py-2 text-xs font-semibold"
              >
                <Send className="h-4 w-4" />
                <span>ส่งทบทวน</span>
              </button>
            )}

            {canReviewPass && (
              <button
                type="button"
                disabled={busyAction !== null}
                onClick={() =>
                  void executeTransition('REVIEW_PASS', undefined, 'บันทึกผลการทบทวนผ่านแล้ว')
                }
                className="dp-btn-primary inline-flex items-center gap-1.5 rounded-2xl px-4 py-2 text-xs font-semibold"
              >
                <CheckCircle2 className="h-4 w-4" />
                <span>ทบทวนผ่าน</span>
              </button>
            )}

            {canSubmitApprove && (
              <button
                type="button"
                disabled={busyAction !== null}
                onClick={() =>
                  void executeTransition('SUBMIT_APPROVE', undefined, 'ส่งเอกสารขออนุมัติแล้ว')
                }
                className="dp-btn-primary inline-flex items-center gap-1.5 rounded-2xl px-4 py-2 text-xs font-semibold"
              >
                <Send className="h-4 w-4" />
                <span>ส่งอนุมัติ</span>
              </button>
            )}

            {canApprove && (
              <button
                type="button"
                disabled={busyAction !== null}
                onClick={() => void executeTransition('APPROVE', undefined, 'อนุมัติเอกสารแล้ว')}
                className="dp-btn-primary inline-flex items-center gap-1.5 rounded-2xl px-4 py-2 text-xs font-semibold"
              >
                <BadgeCheck className="h-4 w-4" />
                <span>อนุมัติเอกสาร</span>
              </button>
            )}

            {canReject && (
              <button
                type="button"
                disabled={busyAction !== null}
                onClick={() => openModal('REJECT')}
                className="inline-flex items-center gap-1.5 rounded-2xl border border-[#C32B83]/45 bg-[#F7B7D4]/25 px-4 py-2 text-xs font-semibold text-[#C32B83] transition hover:bg-[#F7B7D4]/40 dark:text-[#F7B7D4]"
              >
                <X className="h-4 w-4" />
                <span>{doc.status === 'PENDING_APPROVED' ? 'ไม่อนุมัติ / ตีกลับ' : 'ตีกลับแก้ไข'}</span>
              </button>
            )}

            {canReopenDraft && (
              <button
                type="button"
                disabled={busyAction !== null}
                onClick={() =>
                  void executeTransition('REOPEN_DRAFT', undefined, 'นำเอกสารกลับเป็นฉบับร่างแล้ว')
                }
                className="dp-btn-primary inline-flex items-center gap-1.5 rounded-2xl px-4 py-2 text-xs font-semibold"
              >
                <RotateCcw className="h-4 w-4" />
                <span>นำกลับแก้ไขเป็นร่าง</span>
              </button>
            )}

            {canPublish && (
              <button
                type="button"
                disabled={busyAction !== null}
                onClick={() => openModal('PUBLISH_ACTIVE')}
                className="dp-btn-primary inline-flex items-center gap-1.5 rounded-2xl px-4 py-2 text-xs font-semibold"
              >
                <BadgeCheck className="h-4 w-4" />
                <span>ประกาศใช้ (ACTIVE)</span>
              </button>
            )}

            {canRevise && (
              <button
                type="button"
                disabled={busyAction !== null}
                onClick={() => void handleCreateNewRevision()}
                className="dp-btn-primary inline-flex items-center gap-1.5 rounded-2xl px-4 py-2 text-xs font-semibold"
              >
                <GitBranchPlus className="h-4 w-4" />
                <span>สร้าง Revision ใหม่</span>
              </button>
            )}

            {canConfirmContinue && (
              <button
                type="button"
                disabled={busyAction !== null}
                onClick={() => openModal('CONFIRM_NO_CHANGE')}
                className="dp-glass-subtle inline-flex items-center gap-1.5 rounded-2xl px-3.5 py-2 text-xs font-semibold text-[#0B8E8E] hover:border-[#12A6A0] dark:text-[#28C8C8]"
              >
                <CheckCircle2 className="h-4 w-4" />
                <span>ยืนยันคงใช้ต่อ</span>
              </button>
            )}

            {canManualCancel && (
              <button
                type="button"
                disabled={busyAction !== null}
                onClick={() => openModal('MANUAL_CANCEL')}
                className="inline-flex items-center gap-1.5 rounded-2xl border border-[#C32B83]/45 bg-[#F7B7D4]/20 px-3.5 py-2 text-xs font-semibold text-[#C32B83] transition hover:bg-[#F7B7D4]/35 dark:text-[#F7B7D4]"
              >
                <Ban className="h-4 w-4" />
                <span>ยกเลิกเอกสาร</span>
              </button>
            )}
          </div>
        </div>

        <WorkflowStatusBar status={doc.status} className="mt-4" />

        {/* Contextual Workflow Guidance */}
        {doc.status === 'DRAFT' && !doc.hasFile && (
          <div className="mt-4 rounded-2xl border border-amber-400/40 bg-amber-50/75 px-4 py-2.5 text-xs font-medium text-amber-800 dark:bg-amber-500/15 dark:text-amber-200">
            กรุณาอัปโหลดไฟล์เอกสาร (PDF, Word, Excel หรือรูปภาพ) ด้านล่างก่อนกดส่งทบทวน
          </div>
        )}

        {isSelfReviewBlocked && (
          <div className="mt-4 rounded-2xl border border-[#C32B83]/35 bg-[#F7B7D4]/20 px-4 py-2.5 text-xs font-medium text-[#C32B83] dark:text-[#F7B7D4]">
            ผู้จัดทำเอกสารไม่สามารถทบทวนเอกสารของตนเองได้ กรุณาให้ผู้ทบทวนท่านอื่นดำเนินการ
          </div>
        )}

        {doc.rejectionReason && (
          <div className="mt-4 flex items-start gap-2.5 rounded-2xl border border-[#C32B83]/40 bg-[#F7B7D4]/20 px-4 py-3 text-xs text-[#C32B83] dark:text-[#F7B7D4]">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            <div>
              <span className="font-bold">เหตุผลที่ถูกตีกลับ / ไม่อนุมัติ: </span>
              <span>{doc.rejectionReason}</span>
            </div>
          </div>
        )}
      </section>

      {/* Inline Draft Edit Form */}
      {editingDraft && doc.status === 'DRAFT' && canEditDraft && (
        <section className="dp-glass rounded-3xl p-5 sm:p-6">
          <h2 className="mb-4 text-sm font-bold text-[#142B46] dark:text-white">
            แก้ไขข้อมูลเอกสารฉบับร่าง
          </h2>
          <DocumentForm
            mode="edit"
            initialValues={{
              id: doc.id,
              docNumber: doc.docNumber,
              title: doc.title,
              docType: doc.docType,
              docSubtype: doc.docSubtype,
              category: doc.category,
              effectiveDate: doc.effectiveDate,
              nextReviewDate: doc.nextReviewDate,
              notes: doc.notes,
              isRevision: Boolean(doc.previousRevisionId),
            }}
            maxUploadSizeMb={maxUploadSizeMb}
            onCancel={() => setEditingDraft(false)}
            onSuccess={() => {
              setEditingDraft(false);
              void loadDetail();
            }}
          />
        </section>
      )}

      {/* Draft File Upload Panel */}
      {doc.status === 'DRAFT' && canEditDraft && (
        <section className="dp-glass rounded-3xl p-5">
          <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
            <div>
              <h2 className="text-sm font-bold text-[#142B46] dark:text-white">
                ไฟล์เอกสารแนบ (เข้ารหัส AES-256-GCM บนเซิร์ฟเวอร์)
              </h2>
              <p className="mt-0.5 text-xs text-[#5C738D] dark:text-[#9DB2C7]">
                {doc.originalFileName
                  ? `ไฟล์ปัจจุบัน: ${doc.originalFileName}`
                  : `รองรับ PDF, DOC/DOCX, XLS/XLSX, JPG/PNG สูงสุด ${maxUploadSizeMb} MB`}
              </p>
            </div>

            <label className="dp-btn-primary inline-flex cursor-pointer items-center gap-2 self-start rounded-2xl px-4 py-2 text-xs font-semibold">
              <FileUp className="h-4 w-4" />
              <span>
                {uploadingFile
                  ? 'กำลังอัปโหลด...'
                  : doc.hasFile
                    ? 'อัปโหลดไฟล์ใหม่แทนที่'
                    : 'อัปโหลดไฟล์เอกสาร'}
              </span>
              <input
                type="file"
                accept=".pdf,.doc,.docx,.xls,.xlsx,.jpg,.jpeg,.png"
                onChange={handleUploadFile}
                disabled={uploadingFile}
                className="sr-only"
              />
            </label>
          </div>
          {uploadError && (
            <p className="mt-2 text-xs font-medium text-[#C32B83] dark:text-[#F7B7D4]">
              {uploadError}
            </p>
          )}
        </section>
      )}

      {/* Full Metadata Grid (20 fields) */}
      <section className="dp-glass rounded-3xl p-5 sm:p-6">
        <h2 className="mb-4 text-sm font-bold text-[#142B46] dark:text-white">
          ข้อมูลทะเบียนและรายละเอียดเอกสารควบคุม
        </h2>

        <dl className="grid gap-4 text-xs sm:grid-cols-2 lg:grid-cols-4">
          <div>
            <dt className="font-semibold text-[#5C738D] dark:text-[#9DB2C7]">เลขที่เอกสาร</dt>
            <dd className="dp-tabular mt-1 font-bold text-[#142B46] dark:text-white">
              {doc.docNumber}
            </dd>
          </div>
          <div>
            <dt className="font-semibold text-[#5C738D] dark:text-[#9DB2C7]">ครั้งที่แก้ไข (Rev)</dt>
            <dd className="dp-tabular mt-1 font-bold text-[#142B46] dark:text-white">
              Rev {doc.revisionNo}
            </dd>
          </div>
          <div>
            <dt className="font-semibold text-[#5C738D] dark:text-[#9DB2C7]">ประเภทเอกสารหลัก</dt>
            <dd className="mt-1 font-semibold text-[#142B46] dark:text-white">
              {doc.docTypeLabelTh}
            </dd>
          </div>
          <div>
            <dt className="font-semibold text-[#5C738D] dark:text-[#9DB2C7]">ประเภทย่อย</dt>
            <dd className="mt-1 font-semibold text-[#142B46] dark:text-white">
              {doc.docSubtype || '—'}
            </dd>
          </div>
          <div>
            <dt className="font-semibold text-[#5C738D] dark:text-[#9DB2C7]">หมวดหมู่</dt>
            <dd className="mt-1 font-semibold text-[#142B46] dark:text-white">{doc.category}</dd>
          </div>
          <div>
            <dt className="font-semibold text-[#5C738D] dark:text-[#9DB2C7]">
              วันประกาศใช้ / เริ่มใช้ (พ.ศ.)
            </dt>
            <dd className="dp-tabular mt-1 font-bold text-[#0B8E8E] dark:text-[#28C8C8]">
              {doc.effectiveDateTh}
            </dd>
          </div>
          <div>
            <dt className="font-semibold text-[#5C738D] dark:text-[#9DB2C7]">
              วันครบกำหนดทบทวน (พ.ศ.)
            </dt>
            <dd className="dp-tabular mt-1 font-bold text-[#142B46] dark:text-white">
              {doc.nextReviewDateTh}
            </dd>
          </div>
          <div>
            <dt className="font-semibold text-[#5C738D] dark:text-[#9DB2C7]">ชื่อไฟล์แนบ</dt>
            <dd className="mt-1 truncate font-semibold text-[#142B46] dark:text-white">
              {doc.originalFileName || '—'}
            </dd>
          </div>
          <div>
            <dt className="font-semibold text-[#5C738D] dark:text-[#9DB2C7]">ผู้จัดทำ / วันที่บันทึก</dt>
            <dd className="mt-1 text-[#142B46] dark:text-white">
              {doc.recordedByName}{' '}
              <span className="dp-tabular text-[#5C738D] dark:text-[#9DB2C7]">
                ({doc.recordedAtTh})
              </span>
            </dd>
          </div>
          <div>
            <dt className="font-semibold text-[#5C738D] dark:text-[#9DB2C7]">ผู้ทบทวน / วันที่ทบทวน</dt>
            <dd className="mt-1 text-[#142B46] dark:text-white">
              {doc.reviewedByName ? (
                <>
                  {doc.reviewedByName}{' '}
                  <span className="dp-tabular text-[#5C738D] dark:text-[#9DB2C7]">
                    ({doc.reviewedAtTh})
                  </span>
                </>
              ) : (
                '—'
              )}
            </dd>
          </div>
          <div>
            <dt className="font-semibold text-[#5C738D] dark:text-[#9DB2C7]">ผู้อนุมัติ / วันที่อนุมัติ</dt>
            <dd className="mt-1 text-[#142B46] dark:text-white">
              {doc.approvedByName ? (
                <>
                  {doc.approvedByName}{' '}
                  <span className="dp-tabular text-[#5C738D] dark:text-[#9DB2C7]">
                    ({doc.approvedAtTh})
                  </span>
                </>
              ) : (
                '—'
              )}
            </dd>
          </div>
          <div>
            <dt className="font-semibold text-[#5C738D] dark:text-[#9DB2C7]">แก้ไขล่าสุดโดย</dt>
            <dd className="mt-1 text-[#142B46] dark:text-white">
              {doc.lastEditedByName}{' '}
              <span className="dp-tabular text-[#5C738D] dark:text-[#9DB2C7]">
                ({doc.lastEditedAtTh})
              </span>
            </dd>
          </div>
          <div className="sm:col-span-2">
            <dt className="font-semibold text-[#5C738D] dark:text-[#9DB2C7]">
              แผนกที่มีสำเนาเอกสารควบคุม
            </dt>
            <dd className="mt-1.5 flex flex-wrap gap-1.5">
              {detail.copyDepartments.length > 0 ? (
                detail.copyDepartments.map((dept) => (
                  <span
                    key={dept}
                    className="rounded-full border border-[#12A6A0]/35 bg-[#12A6A0]/10 px-2.5 py-0.5 text-[11px] font-semibold text-[#0B8E8E] dark:text-[#28C8C8]"
                  >
                    {dept}
                  </span>
                ))
              ) : (
                <span className="text-[#5C738D] dark:text-[#9DB2C7]">ยังไม่มีสำเนาที่ใช้งานอยู่</span>
              )}
            </dd>
          </div>
          <div className="sm:col-span-2">
            <dt className="font-semibold text-[#5C738D] dark:text-[#9DB2C7]">หมายเหตุ</dt>
            <dd className="mt-1 text-[#142B46] dark:text-white">{doc.notes || '—'}</dd>
          </div>
        </dl>
      </section>

      {/* Secure In-App Document Viewer */}
      <DocumentViewer
        documentId={doc.id}
        status={doc.status}
        canDownload={Boolean(user?.canDownload)}
        hasFile={doc.hasFile}
        showAcknowledge={doc.status === 'ACTIVE' && doc.hasFile}
        refreshKey={viewerRefreshKey}
        destructionMeta={{
          originalFileName: doc.originalFileName,
          fileSha256: doc.fileSha256,
          destroyedAtTh: doc.destroyedAtTh,
          destructionNotes: doc.destructionNotes,
        }}
      />

      {/* Revision History & Workflow Timeline */}
      <section className="grid gap-4 lg:grid-cols-2">
        <div className="dp-glass rounded-3xl p-5">
          <div className="mb-3.5 flex items-center justify-between gap-2">
            <h2 className="flex items-center gap-2 text-sm font-bold text-[#142B46] dark:text-white">
              <History className="h-4 w-4 text-[#12A6A0]" />
              <span>ประวัติฉบับเอกสาร (Revisions)</span>
            </h2>
            {hasPerm('copies:manage') && doc.status === 'ACTIVE' && (
              <Link
                href={`/copies?docNumber=${encodeURIComponent(doc.docNumber)}`}
                className="inline-flex items-center gap-1 text-xs font-semibold text-[#0B8E8E] hover:underline dark:text-[#28C8C8]"
              >
                <Copy className="h-3.5 w-3.5" />
                <span>จัดการสำเนา</span>
              </Link>
            )}
          </div>

          <ul className="space-y-2">
            {detail.revisionHistory.map((rev) => (
              <li key={rev.id}>
                <Link
                  href={`/documents/${rev.id}`}
                  className={`flex items-center justify-between gap-3 rounded-2xl border px-3.5 py-2.5 text-xs transition ${
                    rev.id === doc.id
                      ? 'border-[#12A6A0] bg-[#12A6A0]/10 dark:bg-[#12A6A0]/20'
                      : 'border-[var(--dp-glass-border)] bg-[var(--dp-glass-subtle)] hover:border-[#12A6A0]'
                  }`}
                >
                  <div>
                    <span className="dp-tabular font-bold text-[#142B46] dark:text-white">
                      Rev {rev.revisionNo}
                    </span>
                    <span className="dp-tabular ml-2 text-[#5C738D] dark:text-[#9DB2C7]">
                      มีผล {rev.effectiveDateTh}
                    </span>
                  </div>
                  <StatusPill status={rev.status} />
                </Link>
              </li>
            ))}
          </ul>
        </div>

        <div className="dp-glass rounded-3xl p-5">
          <h2 className="mb-3.5 text-sm font-bold text-[#142B46] dark:text-white">
            บันทึกการดำเนินงาน (Workflow Timeline)
          </h2>

          {detail.workflowLogs.length === 0 ? (
            <p className="text-xs text-[#5C738D] dark:text-[#9DB2C7]">ยังไม่มีประวัติการดำเนินงาน</p>
          ) : (
            <ul className="space-y-2.5">
              {detail.workflowLogs.map((log) => (
                <li
                  key={log.id}
                  className="dp-glass-subtle rounded-2xl px-3.5 py-2.5 text-xs"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-bold text-[#142B46] dark:text-white">
                      {log.actionLabelTh}
                    </span>
                    <span className="dp-tabular text-[11px] text-[#5C738D] dark:text-[#9DB2C7]">
                      {log.createdAtTh}
                    </span>
                  </div>
                  <p className="mt-0.5 text-[11.5px] text-[#39516E] dark:text-[#E8EDF2]">
                    โดย {log.actorName} ·{' '}
                    {log.fromStatusLabelTh ? `${log.fromStatusLabelTh} → ` : ''}
                    {log.toStatusLabelTh}
                  </p>
                  {log.comment && (
                    <p className="mt-1 text-[11px] text-[#5C738D] dark:text-[#9DB2C7]">
                      หมายเหตุ: {log.comment}
                    </p>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>

      {/* Workflow Action Modal */}
      {modalMode && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          style={{ backgroundColor: 'var(--dp-backdrop)' }}
          onClick={() => setModalMode(null)}
        >
          <div
            role="dialog"
            aria-modal="true"
            onClick={(e) => e.stopPropagation()}
            className="dp-glass-elevated w-full max-w-lg rounded-3xl p-6"
          >
            <div className="flex items-center justify-between border-b border-[var(--dp-glass-border)] pb-3">
              <h3 className="text-base font-bold text-[#142B46] dark:text-white">
                {modalMode === 'REJECT' && 'ตีกลับ / ไม่อนุมัติเอกสาร'}
                {modalMode === 'MANUAL_CANCEL' && 'ยกเลิกเอกสารควบคุม'}
                {modalMode === 'PUBLISH_ACTIVE' && 'บันทึกประกาศใช้เอกสาร (ACTIVE)'}
                {modalMode === 'CONFIRM_NO_CHANGE' && 'ยืนยันคงใช้เอกสารต่อ'}
              </h3>
              <button
                type="button"
                onClick={() => setModalMode(null)}
                aria-label="ปิดหน้าต่าง"
                className="rounded-xl p-1 text-[#5C738D] hover:bg-[#142B46]/5 dark:text-[#9DB2C7]"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <form onSubmit={handleModalSubmit} className="mt-4 space-y-4">
              {modalError && (
                <div className="rounded-2xl border border-[#C32B83]/40 bg-[#F7B7D4]/20 px-3.5 py-2.5 text-xs font-semibold text-[#C32B83] dark:text-[#F7B7D4]">
                  {modalError}
                </div>
              )}

              {modalMode === 'PUBLISH_ACTIVE' && (
                <>
                  <p className="text-xs text-[#5C738D] dark:text-[#9DB2C7]">
                    เมื่อประกาศใช้ฉบับนี้ ระบบจะยกเลิกฉบับที่ใช้งานอยู่ก่อนหน้าและปิดสถานะสำเนาของฉบับเดิมให้อัตโนมัติ
                  </p>
                  <BuddhistDateInput
                    label="วันประกาศใช้ / วันเริ่มมีผล"
                    valueIso={modalEffectiveDate}
                    onChangeIso={setModalEffectiveDate}
                    required
                  />
                  <BuddhistDateInput
                    label="กำหนดวันที่ทบทวนครั้งถัดไป"
                    valueIso={modalNextReviewDate}
                    onChangeIso={setModalNextReviewDate}
                    required
                  />
                </>
              )}

              {modalMode === 'CONFIRM_NO_CHANGE' && (
                <BuddhistDateInput
                  label="กำหนดวันที่ทบทวนครั้งถัดไป"
                  valueIso={modalNextReviewDate}
                  onChangeIso={setModalNextReviewDate}
                  required
                />
              )}

              <div>
                <label className="mb-1.5 block text-xs font-semibold text-[#142B46] dark:text-[#E8EDF2]">
                  {modalMode === 'REJECT' || modalMode === 'MANUAL_CANCEL'
                    ? 'เหตุผลประกอบ (จำเป็น)'
                    : 'หมายเหตุ (ถ้ามี)'}
                </label>
                <textarea
                  rows={3}
                  value={modalComment}
                  onChange={(e) => setModalComment(e.target.value)}
                  placeholder="ระบุเหตุผลหรือรายละเอียดเพิ่มเติม..."
                  className="dp-input w-full rounded-2xl px-3.5 py-2.5 text-sm"
                />
              </div>

              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setModalMode(null)}
                  className="dp-glass-subtle rounded-xl px-4 py-2 text-xs font-semibold text-[#142B46] dark:text-white"
                >
                  ยกเลิก
                </button>
                <button
                  type="submit"
                  disabled={busyAction !== null}
                  className="dp-btn-primary rounded-xl px-4 py-2 text-xs font-semibold"
                >
                  {busyAction ? 'กำลังบันทึก...' : 'ยืนยันดำเนินการ'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
