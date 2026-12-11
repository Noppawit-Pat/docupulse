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
import { useLanguage } from '@/components/LanguageProvider';
import { StatusPill } from '@/components/StatusPill';
import { WorkflowStatusBar } from '@/components/WorkflowStatusBar';
import { useToast } from '@/components/ToastProvider';
import { ErrorRetryCard } from '@/components/WorkflowUiShared';
import type { AuthUser } from '@/lib/auth';
import { addYearsIso } from '@/lib/dates';
import { DEFAULT_APP_SETTINGS, type PermissionCode, type WorkflowAction, type WorkflowStatus } from '@/lib/domain';
import { getDocTypeLabel, getStatusLabel, getWorkflowActionLabel } from '@/lib/i18n';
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
  const { user, permissions, hasPerm, refreshNavCounts } = useCurrentUser();
  const { locale, t } = useLanguage();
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
        setErrorMsg(
          payload?.error ?? t('ไม่สามารถโหลดรายละเอียดเอกสารได้', 'Unable to load document details')
        );
        setDetail(null);
      } else {
        setDetail(payload as DocumentDetailResponse);
      }
    } catch {
      setErrorMsg(
        t(
          'ไม่สามารถเชื่อมต่อเซิร์ฟเวอร์เพื่อโหลดรายละเอียดเอกสารได้',
          'Unable to connect to the server to load document details'
        )
      );
      setDetail(null);
    } finally {
      setLoading(false);
    }
  }, [documentId, t]);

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
        const msg = data?.error ?? t('ไม่สามารถเปลี่ยนสถานะเอกสารได้', 'Unable to update document status');
        if (modalMode) {
          setModalError(msg);
        } else {
          showToast({
            title: t('ดำเนินการไม่สำเร็จ', 'Action failed'),
            description: msg,
            variant: 'error',
          });
        }
        return;
      }
      setModalMode(null);
      setModalComment('');
      showToast({
        title: successTitle ?? t('อัปเดตสถานะเอกสารสำเร็จ', 'Document status updated'),
        description: `${detail.document.docNumber} Rev ${detail.document.revisionNo}`,
        variant: 'success',
      });
      void refreshNavCounts();
      await loadDetail();
    } catch {
      const msg = t('ไม่สามารถเชื่อมต่อเซิร์ฟเวอร์เพื่อดำเนินการได้', 'Unable to connect to the server');
      if (modalMode) {
        setModalError(msg);
      } else {
        showToast({
          title: t('เชื่อมต่อไม่สำเร็จ', 'Connection error'),
          description: msg,
          variant: 'error',
        });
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
          title: t('สร้าง Revision ใหม่ไม่สำเร็จ', 'Failed to create new revision'),
          description:
            data?.error ?? t('กรุณาตรวจสอบว่าไม่มีฉบับร่างค้างอยู่', 'Ensure no draft revision already exists'),
          variant: 'error',
        });
        return;
      }
      showToast({
        title: t('สร้าง Revision ใหม่สำเร็จ', 'New revision created'),
        description: t(
          `เปิดฉบับร่าง Rev ${data.document.revisionNo} แล้ว`,
          `Opened draft Rev ${data.document.revisionNo}`
        ),
        variant: 'success',
      });
      void refreshNavCounts();
      router.push(`/documents/${data.document.id}`);
    } catch {
      showToast({
        title: t('เชื่อมต่อไม่สำเร็จ', 'Connection error'),
        description: t('ไม่สามารถสร้าง Revision ใหม่ได้ในขณะนี้', 'Unable to create a new revision right now'),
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

    const precheckError = validateClientUploadFile(file, maxUploadSizeMb, locale);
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
        setUploadError(data?.error ?? t('อัปโหลดไฟล์ไม่สำเร็จ', 'File upload failed'));
        return;
      }
      showToast({
        title: t('อัปโหลดไฟล์เอกสารสำเร็จ', 'Document file uploaded'),
        description: file.name,
        variant: 'success',
      });
      setViewerRefreshKey((k) => k + 1);
      await loadDetail();
    } catch {
      setUploadError(
        t('ไม่สามารถเชื่อมต่อเซิร์ฟเวอร์เพื่ออัปโหลดไฟล์ได้', 'Unable to connect to the server to upload file')
      );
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
        setModalError(
          t('กรุณาระบุเหตุผลในการตีกลับหรือไม่อนุมัติเอกสาร', 'Please enter a rejection reason')
        );
        return;
      }
      void executeTransition(
        'REJECT',
        { comment: modalComment.trim() },
        t('ตีกลับเอกสารแล้ว', 'Document rejected')
      );
    } else if (modalMode === 'MANUAL_CANCEL') {
      if (!modalComment.trim()) {
        setModalError(t('กรุณาระบุเหตุผลในการยกเลิกเอกสาร', 'Please enter a cancellation reason'));
        return;
      }
      void executeTransition(
        'MANUAL_CANCEL',
        { cancellationReason: modalComment.trim() },
        t('ยกเลิกเอกสารแล้ว', 'Document cancelled')
      );
    } else if (modalMode === 'PUBLISH_ACTIVE') {
      if (!modalEffectiveDate) {
        setModalError(t('กรุณาระบุวันที่เริ่มใช้เอกสาร', 'Please select an effective date'));
        return;
      }
      if (!modalNextReviewDate) {
        setModalError(
          t('กรุณาระบุวันที่ทบทวนเอกสารครั้งถัดไป', 'Please select the next review date')
        );
        return;
      }
      if (modalNextReviewDate <= modalEffectiveDate) {
        setModalError(
          t(
            'วันครบกำหนดทบทวนต้องมากกว่าวันที่เริ่มใช้เอกสาร',
            'Next review date must be after the effective date'
          )
        );
        return;
      }
      void executeTransition(
        'PUBLISH_ACTIVE',
        {
          effectiveDate: modalEffectiveDate,
          nextReviewDate: modalNextReviewDate,
          comment: modalComment.trim() || undefined,
        },
        t('ประกาศใช้เอกสาร (ACTIVE) สำเร็จ', 'Document published (ACTIVE)')
      );
    } else if (modalMode === 'CONFIRM_NO_CHANGE') {
      if (!modalNextReviewDate) {
        setModalError(
          t('กรุณาระบุวันที่ทบทวนเอกสารครั้งถัดไป', 'Please select the next review date')
        );
        return;
      }
      if (detail && modalNextReviewDate <= detail.document.effectiveDate) {
        setModalError(
          t(
            'วันครบกำหนดทบทวนต้องมากกว่าวันที่เริ่มใช้เอกสาร',
            'Next review date must be after the effective date'
          )
        );
        return;
      }
      void executeTransition(
        'CONFIRM_NO_CHANGE',
        {
          nextReviewDate: modalNextReviewDate,
          comment: modalComment.trim() || undefined,
        },
        t('ยืนยันคงใช้เอกสารต่อแล้ว', 'Continued use confirmed')
      );
    }
  };

  if (loading) {
    return (
      <div className="space-y-5">
        <div className="dp-glass h-28 rounded-2xl p-6">
          <div className="dp-skeleton h-6 w-64 rounded-xl" />
          <div className="dp-skeleton mt-3 h-4 w-96 rounded-xl" />
        </div>
        <div className="dp-glass h-80 rounded-2xl p-6">
          <div className="dp-skeleton h-full rounded-2xl" />
        </div>
      </div>
    );
  }

  if (errorMsg || !detail) {
    return (
      <ErrorRetryCard
        message={errorMsg ?? t('ไม่พบเอกสารที่ระบุ', 'Requested document was not found')}
        onRetry={loadDetail}
      />
    );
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
      <section className="dp-glass rounded-2xl p-5 sm:p-6">
        <div className="flex flex-col justify-between gap-4 lg:flex-row lg:items-start">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2.5">
              <Link
                href="/master-list"
                className="dp-glass-subtle inline-flex items-center gap-1 rounded-xl px-2.5 py-1 text-xs font-semibold text-[var(--dp-text-secondary)] hover:border-[var(--dp-accent)]"
              >
                <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{t('ทะเบียนเอกสาร', 'Master List')}</span>
              </Link>
              <span className="dp-tabular rounded-xl bg-[var(--dp-accent-soft)] px-3 py-1 text-xs font-extrabold text-[var(--dp-accent-strong)]">
                {doc.docNumber}
              </span>
              <span className="dp-tabular rounded-xl bg-[var(--dp-glass-border)] px-2.5 py-1 text-xs font-bold text-[var(--dp-text-primary)]">
                Rev {doc.revisionNo}
              </span>
            </div>

            <h1 className="mt-3 text-xl font-bold text-[var(--dp-text-primary)] sm:text-2xl">
              {doc.title}
            </h1>
            <p className="mt-1 text-xs text-[var(--dp-text-muted)]">
              {getDocTypeLabel(doc.docType, locale, doc.docTypeLabelTh)}
              {doc.docSubtype ? ` · ${doc.docSubtype}` : ''} ·{' '}
              {t(`หมวดหมู่ ${doc.category}`, `Category ${doc.category}`)}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {canEditDraft && (
              <button
                type="button"
                onClick={() => setEditingDraft((v) => !v)}
                className="dp-glass-subtle inline-flex items-center gap-1.5 rounded-2xl px-3.5 py-2 text-xs font-semibold text-[var(--dp-text-primary)] hover:border-[var(--dp-accent)]"
              >
                <Edit3 className="h-4 w-4 text-[var(--dp-accent)]" aria-hidden="true" />
                <span>
                  {editingDraft
                    ? t('ปิดหน้าแก้ไข', 'Close Editor')
                    : t('แก้ไขข้อมูลฉบับร่าง', 'Edit Draft Details')}
                </span>
              </button>
            )}

            {canSubmitReview && (
              <button
                type="button"
                disabled={!doc.hasFile || busyAction !== null}
                onClick={() =>
                  void executeTransition(
                    'SUBMIT_REVIEW',
                    undefined,
                    t('ส่งเอกสารเข้าสู่การทบทวนแล้ว', 'Submitted for review')
                  )
                }
                title={
                  !doc.hasFile
                    ? t('กรุณาอัปโหลดไฟล์เอกสารก่อนส่งทบทวน', 'Please upload a file before submitting')
                    : undefined
                }
                className="dp-btn-primary inline-flex items-center gap-1.5 rounded-2xl px-4 py-2 text-xs font-semibold"
              >
                <Send className="h-4 w-4" aria-hidden="true" />
                <span>{t('ส่งทบทวน', 'Submit for Review')}</span>
              </button>
            )}

            {canReviewPass && (
              <button
                type="button"
                disabled={busyAction !== null}
                onClick={() =>
                  void executeTransition(
                    'REVIEW_PASS',
                    undefined,
                    t('บันทึกผลการทบทวนผ่านแล้ว', 'Marked as reviewed')
                  )
                }
                className="dp-btn-primary inline-flex items-center gap-1.5 rounded-2xl px-4 py-2 text-xs font-semibold"
              >
                <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                <span>{t('ทบทวนผ่าน', 'Pass Review')}</span>
              </button>
            )}

            {canSubmitApprove && (
              <button
                type="button"
                disabled={busyAction !== null}
                onClick={() =>
                  void executeTransition(
                    'SUBMIT_APPROVE',
                    undefined,
                    t('ส่งเอกสารขออนุมัติแล้ว', 'Submitted for approval')
                  )
                }
                className="dp-btn-primary inline-flex items-center gap-1.5 rounded-2xl px-4 py-2 text-xs font-semibold"
              >
                <Send className="h-4 w-4" aria-hidden="true" />
                <span>{t('ส่งอนุมัติ', 'Submit for Approval')}</span>
              </button>
            )}

            {canApprove && (
              <button
                type="button"
                disabled={busyAction !== null}
                onClick={() =>
                  void executeTransition(
                    'APPROVE',
                    undefined,
                    t('อนุมัติเอกสารแล้ว', 'Document approved')
                  )
                }
                className="dp-btn-primary inline-flex items-center gap-1.5 rounded-2xl px-4 py-2 text-xs font-semibold"
              >
                <BadgeCheck className="h-4 w-4" aria-hidden="true" />
                <span>{t('อนุมัติเอกสาร', 'Approve Document')}</span>
              </button>
            )}

            {canReject && (
              <button
                type="button"
                disabled={busyAction !== null}
                onClick={() => openModal('REJECT')}
                className="inline-flex items-center gap-1.5 rounded-2xl border border-[var(--dp-danger-border)] bg-[var(--dp-danger-bg)] px-4 py-2 text-xs font-semibold text-[var(--dp-danger)] transition hover:opacity-90"
              >
                <X className="h-4 w-4" aria-hidden="true" />
                <span>
                  {doc.status === 'PENDING_APPROVED'
                    ? t('ไม่อนุมัติ / ตีกลับ', 'Disapprove / Reject')
                    : t('ตีกลับแก้ไข', 'Reject for Revision')}
                </span>
              </button>
            )}

            {canReopenDraft && (
              <button
                type="button"
                disabled={busyAction !== null}
                onClick={() =>
                  void executeTransition(
                    'REOPEN_DRAFT',
                    undefined,
                    t('นำเอกสารกลับเป็นฉบับร่างแล้ว', 'Returned to draft')
                  )
                }
                className="dp-btn-primary inline-flex items-center gap-1.5 rounded-2xl px-4 py-2 text-xs font-semibold"
              >
                <RotateCcw className="h-4 w-4" aria-hidden="true" />
                <span>{t('นำกลับแก้ไขเป็นร่าง', 'Return to Draft')}</span>
              </button>
            )}

            {canPublish && (
              <button
                type="button"
                disabled={busyAction !== null}
                onClick={() => openModal('PUBLISH_ACTIVE')}
                className="dp-btn-primary inline-flex items-center gap-1.5 rounded-2xl px-4 py-2 text-xs font-semibold"
              >
                <BadgeCheck className="h-4 w-4" aria-hidden="true" />
                <span>{t('ประกาศใช้ (ACTIVE)', 'Publish (ACTIVE)')}</span>
              </button>
            )}

            {canRevise && (
              <button
                type="button"
                disabled={busyAction !== null}
                onClick={() => void handleCreateNewRevision()}
                className="dp-btn-primary inline-flex items-center gap-1.5 rounded-2xl px-4 py-2 text-xs font-semibold"
              >
                <GitBranchPlus className="h-4 w-4" aria-hidden="true" />
                <span>{t('สร้าง Revision ใหม่', 'Create New Revision')}</span>
              </button>
            )}

            {canConfirmContinue && (
              <button
                type="button"
                disabled={busyAction !== null}
                onClick={() => openModal('CONFIRM_NO_CHANGE')}
                className="dp-glass-subtle inline-flex items-center gap-1.5 rounded-2xl px-3.5 py-2 text-xs font-semibold text-[var(--dp-accent-strong)] hover:border-[var(--dp-accent)]"
              >
                <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                <span>{t('ยืนยันคงใช้ต่อ', 'Confirm No Change')}</span>
              </button>
            )}

            {canManualCancel && (
              <button
                type="button"
                disabled={busyAction !== null}
                onClick={() => openModal('MANUAL_CANCEL')}
                className="inline-flex items-center gap-1.5 rounded-2xl border border-[var(--dp-danger-border)] bg-[var(--dp-danger-bg)] px-3.5 py-2 text-xs font-semibold text-[var(--dp-danger)] transition hover:opacity-90"
              >
                <Ban className="h-4 w-4" aria-hidden="true" />
                <span>{t('ยกเลิกเอกสาร', 'Cancel Document')}</span>
              </button>
            )}
          </div>
        </div>

        <WorkflowStatusBar status={doc.status} className="mt-4" />

        {/* Contextual Workflow Guidance */}
        {doc.status === 'DRAFT' && !doc.hasFile && (
          <div className="mt-4 rounded-2xl border border-[var(--dp-warning-border)] bg-[var(--dp-warning-bg)] px-4 py-2.5 text-xs font-medium text-[var(--dp-warning)]">
            {t(
              'กรุณาอัปโหลดไฟล์เอกสาร (PDF, Word, Excel หรือรูปภาพ) ด้านล่างก่อนกดส่งทบทวน',
              'Please upload a document file (PDF, Word, Excel, or image) below before submitting for review.'
            )}
          </div>
        )}

        {isSelfReviewBlocked && (
          <div className="mt-4 rounded-2xl border border-[var(--dp-danger-border)] bg-[var(--dp-danger-bg)] px-4 py-2.5 text-xs font-medium text-[var(--dp-danger)]">
            {t(
              'ผู้จัดทำเอกสารไม่สามารถทบทวนเอกสารของตนเองได้ กรุณาให้ผู้ทบทวนท่านอื่นดำเนินการ',
              'The document creator cannot review their own document. Another reviewer must perform the review.'
            )}
          </div>
        )}

        {doc.rejectionReason && (
          <div className="mt-4 flex items-start gap-2.5 rounded-2xl border border-[var(--dp-danger-border)] bg-[var(--dp-danger-bg)] px-4 py-3 text-xs text-[var(--dp-danger)]">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <div>
              <span className="font-bold">
                {t('เหตุผลที่ถูกตีกลับ / ไม่อนุมัติ: ', 'Rejection / Disapproval Reason: ')}
              </span>
              <span>{doc.rejectionReason}</span>
            </div>
          </div>
        )}
      </section>

      {/* Inline Draft Edit Form */}
      {editingDraft && doc.status === 'DRAFT' && canEditDraft && (
        <section className="dp-glass rounded-2xl p-5 sm:p-6">
          <h2 className="mb-4 text-sm font-bold text-[var(--dp-text-primary)]">
            {t('แก้ไขข้อมูลเอกสารฉบับร่าง', 'Edit Draft Document Details')}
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
        <section className="dp-glass rounded-2xl p-5">
          <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
            <div>
              <h2 className="text-sm font-bold text-[var(--dp-text-primary)]">
                {t(
                  'ไฟล์เอกสารแนบ (เข้ารหัส AES-256-GCM บนเซิร์ฟเวอร์)',
                  'Document Attachment (AES-256-GCM encrypted on server)'
                )}
              </h2>
              <p className="mt-0.5 text-xs text-[var(--dp-text-muted)]">
                {doc.originalFileName
                  ? t(`ไฟล์ปัจจุบัน: ${doc.originalFileName}`, `Current file: ${doc.originalFileName}`)
                  : t(
                      `รองรับ PDF, DOC/DOCX, XLS/XLSX, JPG/PNG สูงสุด ${maxUploadSizeMb} MB`,
                      `Supports PDF, DOC/DOCX, XLS/XLSX, JPG/PNG up to ${maxUploadSizeMb} MB`
                    )}
              </p>
            </div>

            <label className="dp-btn-primary inline-flex cursor-pointer items-center gap-2 self-start rounded-2xl px-4 py-2 text-xs font-semibold">
              <FileUp className="h-4 w-4" aria-hidden="true" />
              <span>
                {uploadingFile
                  ? t('กำลังอัปโหลด...', 'Uploading...')
                  : doc.hasFile
                    ? t('อัปโหลดไฟล์ใหม่แทนที่', 'Replace File')
                    : t('อัปโหลดไฟล์เอกสาร', 'Upload File')}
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
            <p className="mt-2 text-xs font-medium text-[var(--dp-danger)]">{uploadError}</p>
          )}
        </section>
      )}

      {/* Full Metadata Grid (20 fields) */}
      <section className="dp-glass rounded-2xl p-5 sm:p-6">
        <h2 className="mb-4 text-sm font-bold text-[var(--dp-text-primary)]">
          {t('ข้อมูลทะเบียนและรายละเอียดเอกสารควบคุม', 'Document Registry Metadata & Control Details')}
        </h2>

        <dl className="grid gap-4 text-xs sm:grid-cols-2 lg:grid-cols-4">
          <div>
            <dt className="font-semibold text-[var(--dp-text-muted)]">
              {t('เลขที่เอกสาร', 'Document No.')}
            </dt>
            <dd className="dp-tabular mt-1 font-bold text-[var(--dp-text-primary)]">
              {doc.docNumber}
            </dd>
          </div>
          <div>
            <dt className="font-semibold text-[var(--dp-text-muted)]">
              {t('ครั้งที่แก้ไข (Rev)', 'Revision')}
            </dt>
            <dd className="dp-tabular mt-1 font-bold text-[var(--dp-text-primary)]">
              Rev {doc.revisionNo}
            </dd>
          </div>
          <div>
            <dt className="font-semibold text-[var(--dp-text-muted)]">
              {t('ประเภทเอกสารหลัก', 'Document Type')}
            </dt>
            <dd className="mt-1 font-semibold text-[var(--dp-text-primary)]">
              {getDocTypeLabel(doc.docType, locale, doc.docTypeLabelTh)}
            </dd>
          </div>
          <div>
            <dt className="font-semibold text-[var(--dp-text-muted)]">
              {t('ประเภทย่อย', 'Subtype')}
            </dt>
            <dd className="mt-1 font-semibold text-[var(--dp-text-primary)]">
              {doc.docSubtype || '—'}
            </dd>
          </div>
          <div>
            <dt className="font-semibold text-[var(--dp-text-muted)]">
              {t('หมวดหมู่', 'Category')}
            </dt>
            <dd className="mt-1 font-semibold text-[var(--dp-text-primary)]">{doc.category}</dd>
          </div>
          <div>
            <dt className="font-semibold text-[var(--dp-text-muted)]">
              {t('วันประกาศใช้ / เริ่มใช้ (พ.ศ.)', 'Effective Date (B.E.)')}
            </dt>
            <dd className="dp-tabular mt-1 font-bold text-[var(--dp-accent-strong)]">
              {doc.effectiveDateTh}
            </dd>
          </div>
          <div>
            <dt className="font-semibold text-[var(--dp-text-muted)]">
              {t('วันครบกำหนดทบทวน (พ.ศ.)', 'Next Review Date (B.E.)')}
            </dt>
            <dd className="dp-tabular mt-1 font-bold text-[var(--dp-text-primary)]">
              {doc.nextReviewDateTh}
            </dd>
          </div>
          <div>
            <dt className="font-semibold text-[var(--dp-text-muted)]">
              {t('ชื่อไฟล์แนบ', 'Attachment File')}
            </dt>
            <dd className="mt-1 truncate font-semibold text-[var(--dp-text-primary)]">
              {doc.originalFileName || '—'}
            </dd>
          </div>
          <div>
            <dt className="font-semibold text-[var(--dp-text-muted)]">
              {t('ผู้จัดทำ / วันที่บันทึก', 'Author / Recorded At')}
            </dt>
            <dd className="mt-1 text-[var(--dp-text-primary)]">
              {doc.recordedByName}{' '}
              <span className="dp-tabular text-[var(--dp-text-muted)]">
                ({doc.recordedAtTh})
              </span>
            </dd>
          </div>
          <div>
            <dt className="font-semibold text-[var(--dp-text-muted)]">
              {t('ผู้ทบทวน / วันที่ทบทวน', 'Reviewer / Reviewed At')}
            </dt>
            <dd className="mt-1 text-[var(--dp-text-primary)]">
              {doc.reviewedByName ? (
                <>
                  {doc.reviewedByName}{' '}
                  <span className="dp-tabular text-[var(--dp-text-muted)]">
                    ({doc.reviewedAtTh})
                  </span>
                </>
              ) : (
                '—'
              )}
            </dd>
          </div>
          <div>
            <dt className="font-semibold text-[var(--dp-text-muted)]">
              {t('ผู้อนุมัติ / วันที่อนุมัติ', 'Approver / Approved At')}
            </dt>
            <dd className="mt-1 text-[var(--dp-text-primary)]">
              {doc.approvedByName ? (
                <>
                  {doc.approvedByName}{' '}
                  <span className="dp-tabular text-[var(--dp-text-muted)]">
                    ({doc.approvedAtTh})
                  </span>
                </>
              ) : (
                '—'
              )}
            </dd>
          </div>
          <div>
            <dt className="font-semibold text-[var(--dp-text-muted)]">
              {t('แก้ไขล่าสุดโดย', 'Last Edited By')}
            </dt>
            <dd className="mt-1 text-[var(--dp-text-primary)]">
              {doc.lastEditedByName}{' '}
              <span className="dp-tabular text-[var(--dp-text-muted)]">
                ({doc.lastEditedAtTh})
              </span>
            </dd>
          </div>
          <div className="sm:col-span-2">
            <dt className="font-semibold text-[var(--dp-text-muted)]">
              {t('แผนกที่มีสำเนาเอกสารควบคุม', 'Departments Holding Controlled Copies')}
            </dt>
            <dd className="mt-1.5 flex flex-wrap gap-1.5">
              {detail.copyDepartments.length > 0 ? (
                detail.copyDepartments.map((dept) => (
                  <span
                    key={dept}
                    className="rounded-full border border-[var(--dp-accent)]/35 bg-[var(--dp-accent-soft)] px-2.5 py-0.5 text-xs font-semibold text-[var(--dp-accent-strong)]"
                  >
                    {dept}
                  </span>
                ))
              ) : (
                <span className="text-[var(--dp-text-muted)]">
                  {t('ยังไม่มีสำเนาที่ใช้งานอยู่', 'No active controlled copies')}
                </span>
              )}
            </dd>
          </div>
          <div className="sm:col-span-2">
            <dt className="font-semibold text-[var(--dp-text-muted)]">{t('หมายเหตุ', 'Notes')}</dt>
            <dd className="mt-1 text-[var(--dp-text-primary)]">{doc.notes || '—'}</dd>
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
        <div className="dp-glass rounded-2xl p-5">
          <div className="mb-3.5 flex items-center justify-between gap-2">
            <h2 className="flex items-center gap-2 text-sm font-bold text-[var(--dp-text-primary)]">
              <History className="h-4 w-4 text-[var(--dp-accent)]" aria-hidden="true" />
              <span>{t('ประวัติฉบับเอกสาร (Revisions)', 'Revision History')}</span>
            </h2>
            {hasPerm('copies:manage') && doc.status === 'ACTIVE' && (
              <Link
                href={`/copies?docNumber=${encodeURIComponent(doc.docNumber)}`}
                className="inline-flex items-center gap-1 text-xs font-semibold text-[var(--dp-accent-strong)] hover:underline"
              >
                <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{t('จัดการสำเนา', 'Manage Copies')}</span>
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
                      ? 'border-[var(--dp-accent)] bg-[var(--dp-accent-soft)]'
                      : 'border-[var(--dp-glass-border)] bg-[var(--dp-glass-subtle)] hover:border-[var(--dp-accent)]'
                  }`}
                >
                  <div>
                    <span className="dp-tabular font-bold text-[var(--dp-text-primary)]">
                      Rev {rev.revisionNo}
                    </span>
                    <span className="dp-tabular ml-2 text-[var(--dp-text-muted)]">
                      {t(`มีผล ${rev.effectiveDateTh}`, `Effective ${rev.effectiveDateTh}`)}
                    </span>
                  </div>
                  <StatusPill status={rev.status} />
                </Link>
              </li>
            ))}
          </ul>
        </div>

        <div className="dp-glass rounded-2xl p-5">
          <h2 className="mb-3.5 text-sm font-bold text-[var(--dp-text-primary)]">
            {t('บันทึกการดำเนินงาน (Workflow Timeline)', 'Workflow Timeline')}
          </h2>

          {detail.workflowLogs.length === 0 ? (
            <p className="text-xs text-[var(--dp-text-muted)]">
              {t('ยังไม่มีประวัติการดำเนินงาน', 'No workflow history recorded yet')}
            </p>
          ) : (
            <ul className="space-y-2.5">
              {detail.workflowLogs.map((log) => (
                <li
                  key={log.id}
                  className="dp-glass-subtle rounded-2xl px-3.5 py-2.5 text-xs"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-bold text-[var(--dp-text-primary)]">
                      {locale === 'en'
                        ? getWorkflowActionLabel(log.action, 'en')
                        : log.actionLabelTh}
                    </span>
                    <span className="dp-tabular text-xs text-[var(--dp-text-muted)]">
                      {log.createdAtTh}
                    </span>
                  </div>
                  <p className="mt-0.5 text-xs text-[var(--dp-text-secondary)]">
                    {t(`โดย ${log.actorName}`, `By ${log.actorName}`)} ·{' '}
                    {log.fromStatus
                      ? `${locale === 'en' ? getStatusLabel(log.fromStatus, 'en') : (log.fromStatusLabelTh ?? log.fromStatus)} → `
                      : ''}
                    {locale === 'en'
                      ? getStatusLabel(log.toStatus, 'en')
                      : log.toStatusLabelTh}
                  </p>
                  {log.comment && (
                    <p className="mt-1 text-xs text-[var(--dp-text-muted)]">
                      {t(`หมายเหตุ: ${log.comment}`, `Note: ${log.comment}`)}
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
            className="dp-glass-elevated w-full max-w-lg rounded-2xl p-6"
          >
            <div className="flex items-center justify-between border-b border-[var(--dp-glass-border)] pb-3">
              <h3 className="text-base font-bold text-[var(--dp-text-primary)]">
                {modalMode === 'REJECT' && t('ตีกลับ / ไม่อนุมัติเอกสาร', 'Reject / Return Document')}
                {modalMode === 'MANUAL_CANCEL' && t('ยกเลิกเอกสารควบคุม', 'Cancel Controlled Document')}
                {modalMode === 'PUBLISH_ACTIVE' && t('บันทึกประกาศใช้เอกสาร (ACTIVE)', 'Publish Document (ACTIVE)')}
                {modalMode === 'CONFIRM_NO_CHANGE' && t('ยืนยันคงใช้เอกสารต่อ', 'Confirm Continued Use')}
              </h3>
              <button
                type="button"
                onClick={() => setModalMode(null)}
                aria-label={t('ปิดหน้าต่าง', 'Close dialog')}
                className="rounded-xl p-1 text-[var(--dp-text-muted)] hover:bg-[var(--dp-glass-subtle)]"
              >
                <X className="h-5 w-5" aria-hidden="true" />
              </button>
            </div>

            <form onSubmit={handleModalSubmit} className="mt-4 space-y-4">
              {modalError && (
                <div className="rounded-2xl border border-[var(--dp-danger-border)] bg-[var(--dp-danger-bg)] px-3.5 py-2.5 text-xs font-semibold text-[var(--dp-danger)]">
                  {modalError}
                </div>
              )}

              {modalMode === 'PUBLISH_ACTIVE' && (
                <>
                  <p className="text-xs text-[var(--dp-text-muted)]">
                    {t(
                      'เมื่อประกาศใช้ฉบับนี้ ระบบจะยกเลิกฉบับที่ใช้งานอยู่ก่อนหน้าและปิดสถานะสำเนาของฉบับเดิมให้อัตโนมัติ',
                      'Publishing this revision will automatically obsolete the previous active revision and deactivate its copies.'
                    )}
                  </p>
                  <BuddhistDateInput
                    label={t('วันประกาศใช้ / วันเริ่มมีผล', 'Effective Date')}
                    valueIso={modalEffectiveDate}
                    onChangeIso={setModalEffectiveDate}
                    required
                  />
                  <BuddhistDateInput
                    label={t('กำหนดวันที่ทบทวนครั้งถัดไป', 'Next Review Date')}
                    valueIso={modalNextReviewDate}
                    onChangeIso={setModalNextReviewDate}
                    required
                  />
                </>
              )}

              {modalMode === 'CONFIRM_NO_CHANGE' && (
                <BuddhistDateInput
                  label={t('กำหนดวันที่ทบทวนครั้งถัดไป', 'Next Review Date')}
                  valueIso={modalNextReviewDate}
                  onChangeIso={setModalNextReviewDate}
                  required
                />
              )}

              <div>
                <label className="mb-1.5 block text-xs font-semibold text-[var(--dp-text-primary)]">
                  {modalMode === 'REJECT' || modalMode === 'MANUAL_CANCEL'
                    ? t('เหตุผลประกอบ (จำเป็น)', 'Reason (Required)')
                    : t('หมายเหตุ (ถ้ามี)', 'Notes (Optional)')}
                </label>
                <textarea
                  rows={3}
                  value={modalComment}
                  onChange={(e) => setModalComment(e.target.value)}
                  placeholder={t(
                    'ระบุเหตุผลหรือรายละเอียดเพิ่มเติม...',
                    'Enter reason or additional details...'
                  )}
                  className="dp-input w-full rounded-2xl px-3.5 py-2.5 text-sm"
                />
              </div>

              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setModalMode(null)}
                  className="dp-glass-subtle rounded-xl px-4 py-2 text-xs font-semibold text-[var(--dp-text-primary)]"
                >
                  {t('ยกเลิก', 'Cancel')}
                </button>
                <button
                  type="submit"
                  disabled={busyAction !== null}
                  className="dp-btn-primary rounded-xl px-4 py-2 text-xs font-semibold"
                >
                  {busyAction
                    ? t('กำลังบันทึก...', 'Saving...')
                    : t('ยืนยันดำเนินการ', 'Confirm')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
