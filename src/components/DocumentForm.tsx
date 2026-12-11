'use client';

import React, { useState } from 'react';
import { useRouter } from 'next/navigation';
import { FileUp, Save, X } from 'lucide-react';
import { useCurrentUser } from '@/components/AppShell';
import { BuddhistDateInput } from '@/components/BuddhistDateInput';
import { useLanguage } from '@/components/LanguageProvider';
import { useToast } from '@/components/ToastProvider';
import {
  DEFAULT_APP_SETTINGS,
  DOC_CATEGORIES,
  DOC_TYPES,
  FM_SUBTYPES,
  SD_SUBTYPES,
} from '@/lib/domain';
import { getDocTypeLabel, type AppLocale } from '@/lib/i18n';
import { documentMetadataSchema, formatZodErrorThai } from '@/lib/validation';
import type { PublicDocumentRevision } from '@/lib/workflow';

const ALLOWED_EXTENSIONS = new Set(['pdf', 'doc', 'docx', 'xls', 'xlsx', 'jpg', 'jpeg', 'png']);
const FILE_TYPE_ERROR_TH =
  'รองรับเฉพาะไฟล์ PDF, Word (DOC/DOCX), Excel (XLS/XLSX) และรูปภาพ (JPG/PNG) เท่านั้น';
const FILE_TYPE_ERROR_EN =
  'Only PDF, Word (DOC/DOCX), Excel (XLS/XLSX), and image (JPG/PNG) files are supported.';

export interface DocumentFormInitialValues {
  id?: string;
  docNumber?: string;
  title?: string;
  docType?: string;
  docSubtype?: string | null;
  category?: string;
  effectiveDate?: string;
  nextReviewDate?: string;
  notes?: string | null;
  isRevision?: boolean;
}

export interface DocumentFormProps {
  mode: 'create' | 'edit';
  initialValues?: DocumentFormInitialValues;
  maxUploadSizeMb?: number;
  onSuccess?: (doc: PublicDocumentRevision) => void;
  onCancel?: () => void;
}

export function validateClientUploadFile(
  file: File,
  maxUploadSizeMb: number = DEFAULT_APP_SETTINGS.maxUploadSizeMb,
  locale: AppLocale = 'th'
): string | null {
  const parts = file.name.trim().toLowerCase().split('.');
  const ext = parts.length > 1 ? parts[parts.length - 1] ?? '' : '';
  if (!ALLOWED_EXTENSIONS.has(ext)) {
    return locale === 'en' ? FILE_TYPE_ERROR_EN : FILE_TYPE_ERROR_TH;
  }
  const maxBytes = maxUploadSizeMb * 1024 * 1024;
  if (file.size > maxBytes) {
    return locale === 'en'
      ? `File size exceeds the maximum limit (${maxUploadSizeMb} MB)`
      : `ไฟล์มีขนาดใหญ่เกินกว่าที่ระบบกำหนด (สูงสุด ${maxUploadSizeMb} MB)`;
  }
  return null;
}

export function DocumentForm({
  mode,
  initialValues,
  maxUploadSizeMb = DEFAULT_APP_SETTINGS.maxUploadSizeMb,
  onSuccess,
  onCancel,
}: DocumentFormProps) {
  const router = useRouter();
  const { refreshNavCounts } = useCurrentUser();
  const { locale, t } = useLanguage();
  const { showToast } = useToast();

  const [docNumber, setDocNumber] = useState(initialValues?.docNumber ?? '');
  const [title, setTitle] = useState(initialValues?.title ?? '');
  const [docType, setDocType] = useState(initialValues?.docType ?? 'QM');
  const [docSubtype, setDocSubtype] = useState(initialValues?.docSubtype ?? '');
  const [category, setCategory] = useState(initialValues?.category ?? 'Management');
  const [effectiveDate, setEffectiveDate] = useState(initialValues?.effectiveDate ?? '');
  const [nextReviewDate, setNextReviewDate] = useState(initialValues?.nextReviewDate ?? '');
  const [notes, setNotes] = useState(initialValues?.notes ?? '');

  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const subtypeOptions =
    docType === 'SD' ? SD_SUBTYPES : docType === 'FM' ? FM_SUBTYPES : null;

  const handleDocTypeChange = (nextType: string) => {
    setDocType(nextType);
    if (nextType === 'SD') {
      if (!(SD_SUBTYPES as readonly string[]).includes(docSubtype)) {
        setDocSubtype('');
      }
    } else if (nextType === 'FM') {
      if (!(FM_SUBTYPES as readonly string[]).includes(docSubtype)) {
        setDocSubtype('');
      }
    } else {
      setDocSubtype('');
    }
    setFieldErrors((prev) => {
      const copy = { ...prev };
      delete copy.docSubtype;
      return copy;
    });
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0] ?? null;
    if (!file) {
      setSelectedFile(null);
      setFileError(null);
      return;
    }
    const err = validateClientUploadFile(file, maxUploadSizeMb, locale);
    if (err) {
      setSelectedFile(null);
      setFileError(err);
      return;
    }
    setFileError(null);
    setSelectedFile(file);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setSubmitError(null);

    if (fileError) {
      return;
    }

    const payload = {
      docNumber,
      title,
      docType,
      docSubtype: subtypeOptions ? docSubtype || null : null,
      category,
      effectiveDate,
      nextReviewDate,
      notes,
    };

    const parsed = documentMetadataSchema.safeParse(payload);
    const nextErrors: Record<string, string> = {};
    if (!parsed.success) {
      for (const issue of parsed.error.issues) {
        const key = String(issue.path[0] ?? 'form');
        if (!nextErrors[key]) {
          nextErrors[key] = issue.message;
        }
      }
    }
    if (
      subtypeOptions &&
      (!docSubtype ||
        !(
          (docType === 'SD' ? SD_SUBTYPES : FM_SUBTYPES) as readonly string[]
        ).includes(docSubtype))
    ) {
      nextErrors.docSubtype = t(
        'กรุณาเลือกประเภทย่อยสำหรับเอกสารประเภทนี้',
        'Please select a document subtype'
      );
    }

    if (!parsed.success || Object.keys(nextErrors).length > 0) {
      setFieldErrors(nextErrors);
      setSubmitError(
        Object.keys(nextErrors).length > 0
          ? t(
              'กรุณาตรวจสอบข้อมูลที่ระบุให้ครบถ้วนและถูกต้อง',
              'Please verify all required fields are filled out accurately'
            )
          : formatZodErrorThai(parsed.error!)
      );
      return;
    }

    setFieldErrors({});
    setSubmitting(true);

    try {
      const endpoint =
        mode === 'create'
          ? '/api/documents'
          : `/api/documents/${encodeURIComponent(initialValues?.id ?? '')}`;
      const method = mode === 'create' ? 'POST' : 'PATCH';

      const res = await fetch(endpoint, {
        method,
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(parsed.data),
      });
      const data = await res.json().catch(() => null);

      if (!res.ok || !data?.document) {
        setSubmitError(
          data?.error ??
            t(
              'ไม่สามารถบันทึกข้อมูลเอกสารได้ กรุณาตรวจสอบข้อมูลอีกครั้ง',
              'Failed to save document metadata. Please review your entries.'
            )
        );
        return;
      }

      let savedDoc = data.document as PublicDocumentRevision;

      if (mode === 'create' && selectedFile) {
        const formData = new FormData();
        formData.append('file', selectedFile);
        const uploadRes = await fetch(
          `/api/documents/${encodeURIComponent(savedDoc.id)}/upload`,
          {
            method: 'POST',
            body: formData,
          }
        );
        const uploadData = await uploadRes.json().catch(() => null);
        if (!uploadRes.ok) {
          showToast({
            title: t(
              'บันทึกฉบับร่างแล้ว แต่อัปโหลดไฟล์ไม่สำเร็จ',
              'Draft saved, but file upload failed'
            ),
            description:
              uploadData?.error ??
              t(
                'สามารถอัปโหลดไฟล์แนบอีกครั้งได้ในหน้ารายละเอียดเอกสาร',
                'You can re-upload the attachment on the document detail page.'
              ),
            variant: 'warning',
          });
          if (onSuccess) {
            onSuccess(savedDoc);
          } else {
            router.push(`/documents/${savedDoc.id}`);
          }
          return;
        }
        if (uploadData?.document) {
          savedDoc = uploadData.document as PublicDocumentRevision;
        }
      }

      showToast({
        title:
          mode === 'create'
            ? t('สร้างเอกสารฉบับร่างสำเร็จ', 'Draft document created')
            : t('บันทึกการแก้ไขฉบับร่างแล้ว', 'Draft updated'),
        description: `${savedDoc.docNumber} Rev ${savedDoc.revisionNo}`,
        variant: 'success',
      });

      void refreshNavCounts();
      if (onSuccess) {
        onSuccess(savedDoc);
      } else {
        router.push(`/documents/${savedDoc.id}`);
      }
    } catch {
      setSubmitError(
        t('ไม่สามารถเชื่อมต่อเซิร์ฟเวอร์เพื่อบันทึกข้อมูลได้', 'Cannot connect to server to save document')
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} noValidate className="space-y-5">
      {submitError && (
        <div
          role="alert"
          className="rounded-2xl border border-[#C32B83]/40 bg-[var(--dp-danger-soft)] px-4 py-3 text-xs font-semibold text-[var(--dp-danger)]"
        >
          {submitError}
        </div>
      )}

      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label
            htmlFor="doc-number"
            className="mb-1.5 block text-xs font-semibold text-[var(--dp-text-primary)]"
          >
            {t('เลขที่เอกสาร', 'Document Number')}{' '}
            <span className="text-[var(--dp-danger)]">*</span>
          </label>
          <input
            id="doc-number"
            type="text"
            value={docNumber}
            disabled={mode === 'edit' && Boolean(initialValues?.isRevision)}
            onChange={(e) => setDocNumber(e.target.value)}
            placeholder={t('เช่น QM-MGT-001', 'e.g. QM-MGT-001')}
            className={`dp-input dp-tabular w-full rounded-xl px-3.5 py-2.5 text-base sm:text-sm ${
              fieldErrors.docNumber ? 'border-[#C32B83]' : ''
            } ${mode === 'edit' && initialValues?.isRevision ? 'cursor-not-allowed opacity-65' : ''}`}
          />
          {fieldErrors.docNumber && (
            <p className="mt-1 px-1 text-xs font-medium text-[var(--dp-danger)]">
              {fieldErrors.docNumber}
            </p>
          )}
        </div>

        <div>
          <label
            htmlFor="doc-title"
            className="mb-1.5 block text-xs font-semibold text-[var(--dp-text-primary)]"
          >
            {t('ชื่อเอกสาร', 'Document Title')}{' '}
            <span className="text-[var(--dp-danger)]">*</span>
          </label>
          <input
            id="doc-title"
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder={t('ระบุชื่อเอกสารควบคุม', 'Enter controlled document title')}
            className={`dp-input w-full rounded-xl px-3.5 py-2.5 text-base sm:text-sm ${
              fieldErrors.title ? 'border-[#C32B83]' : ''
            }`}
          />
          {fieldErrors.title && (
            <p className="mt-1 px-1 text-xs font-medium text-[var(--dp-danger)]">
              {fieldErrors.title}
            </p>
          )}
        </div>

        <div>
          <label
            htmlFor="doc-type"
            className="mb-1.5 block text-xs font-semibold text-[var(--dp-text-primary)]"
          >
            {t('ประเภทเอกสารหลัก', 'Document Type')}{' '}
            <span className="text-[var(--dp-danger)]">*</span>
          </label>
          <select
            id="doc-type"
            value={docType}
            onChange={(e) => handleDocTypeChange(e.target.value)}
            className={`dp-input w-full rounded-xl px-3.5 py-2.5 text-base sm:text-sm ${
              fieldErrors.docType ? 'border-[#C32B83]' : ''
            }`}
          >
            {DOC_TYPES.map((code) => (
              <option key={code} value={code}>
                {getDocTypeLabel(code, locale)}
              </option>
            ))}
          </select>
          {fieldErrors.docType && (
            <p className="mt-1 px-1 text-xs font-medium text-[var(--dp-danger)]">
              {fieldErrors.docType}
            </p>
          )}
        </div>

        {subtypeOptions && (
          <div>
            <label
              htmlFor="doc-subtype"
              className="mb-1.5 block text-xs font-semibold text-[var(--dp-text-primary)]"
            >
              {t('ประเภทย่อย', 'Subtype')} <span className="text-[var(--dp-danger)]">*</span>
            </label>
            <select
              id="doc-subtype"
              value={docSubtype}
              onChange={(e) => setDocSubtype(e.target.value)}
              className={`dp-input w-full rounded-xl px-3.5 py-2.5 text-base sm:text-sm ${
                fieldErrors.docSubtype ? 'border-[#C32B83]' : ''
              }`}
            >
              <option value="">{t('-- เลือกประเภทย่อย --', '-- Select subtype --')}</option>
              {subtypeOptions.map((sub) => (
                <option key={sub} value={sub}>
                  {sub}
                </option>
              ))}
            </select>
            {fieldErrors.docSubtype && (
              <p className="mt-1 px-1 text-xs font-medium text-[var(--dp-danger)]">
                {fieldErrors.docSubtype}
              </p>
            )}
          </div>
        )}

        <div>
          <label
            htmlFor="doc-category"
            className="mb-1.5 block text-xs font-semibold text-[var(--dp-text-primary)]"
          >
            {t('หมวดหมู่', 'Category')} <span className="text-[var(--dp-danger)]">*</span>
          </label>
          <select
            id="doc-category"
            value={category}
            onChange={(e) => setCategory(e.target.value)}
            className={`dp-input w-full rounded-xl px-3.5 py-2.5 text-base sm:text-sm ${
              fieldErrors.category ? 'border-[#C32B83]' : ''
            }`}
          >
            {DOC_CATEGORIES.map((cat) => (
              <option key={cat} value={cat}>
                {cat}
              </option>
            ))}
          </select>
          {fieldErrors.category && (
            <p className="mt-1 px-1 text-xs font-medium text-[var(--dp-danger)]">
              {fieldErrors.category}
            </p>
          )}
        </div>

        <BuddhistDateInput
          label={t('วันที่เริ่มใช้ / วันประกาศใช้', 'Effective Date')}
          valueIso={effectiveDate}
          onChangeIso={setEffectiveDate}
          required
          error={fieldErrors.effectiveDate ?? null}
        />

        <BuddhistDateInput
          label={t('วันที่ทบทวนเอกสารครั้งถัดไป', 'Next Review Date')}
          valueIso={nextReviewDate}
          onChangeIso={setNextReviewDate}
          required
          error={fieldErrors.nextReviewDate ?? null}
        />

        <div className="sm:col-span-2">
          <label
            htmlFor="doc-notes"
            className="mb-1.5 block text-xs font-semibold text-[var(--dp-text-primary)]"
          >
            {t('หมายเหตุ', 'Notes')}
          </label>
          <textarea
            id="doc-notes"
            rows={3}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder={t(
              'รายละเอียดเพิ่มเติมหรือขอบเขตการใช้เอกสาร (ถ้ามี)',
              'Additional notes or document scope (optional)'
            )}
            className="dp-input w-full rounded-xl px-3.5 py-2.5 text-base sm:text-sm"
          />
        </div>

        {mode === 'create' && (
          <div className="sm:col-span-2">
            <label
              htmlFor="doc-upload-file"
              className="mb-1.5 block text-xs font-semibold text-[var(--dp-text-primary)]"
            >
              {t(
                `แนบไฟล์เอกสาร (PDF, DOC/DOCX, XLS/XLSX, JPG/PNG สูงสุด ${maxUploadSizeMb} MB)`,
                `Attach Document File (PDF, DOC/DOCX, XLS/XLSX, JPG/PNG up to ${maxUploadSizeMb} MB)`
              )}
            </label>
            <div className="dp-glass-subtle flex flex-wrap items-center justify-between gap-3 rounded-xl p-3.5">
              <div className="flex items-center gap-2.5">
                <FileUp className="h-5 w-5 text-[var(--dp-accent)]" aria-hidden="true" />
                <input
                  id="doc-upload-file"
                  type="file"
                  accept=".pdf,.doc,.docx,.xls,.xlsx,.jpg,.jpeg,.png"
                  onChange={handleFileChange}
                  className="text-xs text-[var(--dp-text-secondary)] file:mr-3 file:rounded-xl file:border-0 file:bg-[#0D9488]/15 file:px-3 file:py-1.5 file:text-xs file:font-semibold file:text-[var(--dp-accent-strong)]"
                />
              </div>
              {selectedFile && (
                <button
                  type="button"
                  onClick={() => {
                    setSelectedFile(null);
                    setFileError(null);
                  }}
                  className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium text-[var(--dp-danger)] hover:bg-[var(--dp-danger-soft)]"
                >
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{t('เอาไฟล์ออก', 'Remove file')}</span>
                </button>
              )}
            </div>
            {fileError && (
              <p className="mt-1 px-1 text-xs font-medium text-[var(--dp-danger)]">
                {fileError}
              </p>
            )}
          </div>
        )}
      </div>

      <div className="flex flex-wrap items-center justify-end gap-2.5 pt-2">
        {onCancel && (
          <button
            type="button"
            onClick={onCancel}
            className="dp-btn-secondary rounded-xl px-4 py-2.5 text-xs font-semibold"
          >
            {t('ยกเลิก', 'Cancel')}
          </button>
        )}
        <button
          type="submit"
          disabled={submitting}
          className="dp-btn-primary inline-flex items-center gap-2 rounded-xl px-5 py-2.5 text-xs font-semibold"
        >
          <Save className="h-4 w-4" aria-hidden="true" />
          <span>
            {submitting
              ? t('กำลังบันทึก...', 'Saving...')
              : mode === 'create'
                ? t('บันทึกฉบับร่าง', 'Save Draft')
                : t('บันทึกการแก้ไข', 'Save Changes')}
          </span>
        </button>
      </div>
    </form>
  );
}
