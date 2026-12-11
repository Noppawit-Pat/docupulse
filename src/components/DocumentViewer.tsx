'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Download,
  FileSpreadsheet,
  FileText,
  RefreshCw,
  ShieldAlert,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { useCurrentUser } from '@/components/AppShell';
import { useLanguage } from '@/components/LanguageProvider';
import { useToast } from '@/components/ToastProvider';
import type { PreviewPayload, PreviewSheet } from '@/lib/preview';

export type ViewerPreviewPayload =
  | PreviewPayload
  | { kind: 'html'; html: string; ext?: 'docx'; mime?: string; messages?: string[] }
  | {
      kind: 'binary';
      ext: 'pdf' | 'jpg' | 'png';
      mime?: string;
      base64: string;
      byteLength?: number;
    }
  | { kind: 'sheets'; ext?: 'xls' | 'xlsx'; mime?: string; sheets: PreviewSheet[] }
  | {
      kind: 'fallback';
      ext?: 'doc';
      mime?: string;
      extractedText: string | null;
      message: string;
    };

export interface DocumentDestructionMeta {
  originalFileName?: string | null;
  fileSha256?: string | null;
  destroyedAtTh?: string | null;
  destructionNotes?: string | null;
}

export interface DocumentViewerProps {
  documentId: string;
  status: string;
  canDownload: boolean;
  hasFile?: boolean;
  watermarkText?: string | null;
  previewData?: ViewerPreviewPayload | null;
  destructionMeta?: DocumentDestructionMeta | null;
  showAcknowledge?: boolean;
  onAcknowledged?: () => void;
  refreshKey?: number | string;
}

interface PreviewApiResponse {
  documentId: string;
  originalFileName: string | null;
  fileMimeType: string | null;
  fileSizeBytes: number | null;
  canDownload: boolean;
  watermarkText: string | null;
  preview: PreviewPayload;
}

function base64ToUint8Array(base64: string): Uint8Array {
  const binary = window.atob(base64);
  const len = binary.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function sanitizeClientHtml(html: string): string {
  return html
    .replace(/<script\b[^>]*>[\s\S]*?<\/script\s*>/gi, '')
    .replace(/<\/?(script|iframe|object|embed|svg|math|style)\b[^>]*>/gi, '')
    .replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/javascript\s*:/gi, '');
}

export function DocumentViewer({
  documentId,
  status,
  canDownload,
  hasFile = true,
  watermarkText,
  previewData,
  destructionMeta,
  showAcknowledge = true,
  onAcknowledged,
  refreshKey = 0,
}: DocumentViewerProps) {
  const { refreshNavCounts } = useCurrentUser();
  const { t } = useLanguage();
  const { showToast } = useToast();

  const [fetched, setFetched] = useState<PreviewApiResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [destroyedNotice, setDestroyedNotice] = useState<string | null>(null);
  const [acknowledging, setAcknowledging] = useState(false);
  const [acknowledged, setAcknowledged] = useState(false);

  // PDF state
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [pdfPage, setPdfPage] = useState(1);
  const [pdfNumPages, setPdfNumPages] = useState(1);
  const [pdfScale, setPdfScale] = useState(1.1);
  const [pdfError, setPdfError] = useState<string | null>(null);
  const [pdfLoading, setPdfLoading] = useState(false);

  // Spreadsheet tab state
  const [activeSheetIdx, setActiveSheetIdx] = useState(0);

  const destroyedDefaultMessage = t(
    'เอกสารฉบับนี้ถูกทำลายตามรอบระยะเวลาการเก็บรักษาแล้ว',
    'This document file has been permanently destroyed per retention policy'
  );

  const isDestroyed = status === 'DESTROYED' || Boolean(destroyedNotice);
  const activePreview: ViewerPreviewPayload | null =
    previewData !== undefined ? previewData : fetched?.preview ?? null;

  const effectiveCanDownload = canDownload && (fetched ? fetched.canDownload : true);
  const effectiveWatermark =
    watermarkText !== undefined
      ? watermarkText
      : fetched?.watermarkText ??
        t(
          'เอกสารควบคุม · ห้ามดาวน์โหลดหรือเผยแพร่',
          'CONTROLLED DOCUMENT · DO NOT DOWNLOAD OR DISTRIBUTE'
        );

  const loadPreview = useCallback(async () => {
    if (previewData !== undefined || status === 'DESTROYED' || !hasFile) {
      return;
    }

    const controller = new AbortController();
    setLoading(true);
    setErrorMsg(null);
    setDestroyedNotice(null);

    try {
      const res = await fetch(`/api/documents/${encodeURIComponent(documentId)}/preview`, {
        method: 'GET',
        cache: 'no-store',
        signal: controller.signal,
      });
      const payload = await res.json().catch(() => null);
      if (controller.signal.aborted) return;

      if (res.status === 410) {
        setDestroyedNotice(payload?.error ?? destroyedDefaultMessage);
        setFetched(null);
      } else if (!res.ok || !payload) {
        setErrorMsg(
          payload?.error ??
            t('ไม่สามารถโหลดตัวอย่างเอกสารได้ในขณะนี้', 'Unable to load document preview right now')
        );
        setFetched(null);
      } else {
        setFetched(payload as PreviewApiResponse);
        setPdfPage(1);
        setActiveSheetIdx(0);
      }
    } catch (err) {
      if ((err as { name?: string })?.name !== 'AbortError') {
        setErrorMsg(
          t(
            'ไม่สามารถเชื่อมต่อเซิร์ฟเวอร์เพื่อเปิดดูตัวอย่างเอกสารได้',
            'Cannot connect to server to load document preview'
          )
        );
      }
    } finally {
      if (!controller.signal.aborted) {
        setLoading(false);
      }
    }
  }, [destroyedDefaultMessage, documentId, hasFile, previewData, status, t]);

  useEffect(() => {
    void loadPreview();
  }, [loadPreview, refreshKey]);

  const pdfBase64 =
    activePreview && activePreview.kind === 'binary' && activePreview.ext === 'pdf'
      ? activePreview.base64
      : null;

  useEffect(() => {
    if (!pdfBase64 || isDestroyed) {
      return;
    }

    let cancelled = false;
    let loadingTask: { promise: Promise<unknown>; destroy?: () => Promise<void> | void } | null =
      null;
    let pdfDoc: {
      numPages: number;
      getPage: (n: number) => Promise<{
        getViewport: (opts: { scale: number }) => { width: number; height: number };
        render: (opts: {
          canvasContext: CanvasRenderingContext2D;
          viewport: { width: number; height: number };
        }) => { promise: Promise<void>; cancel?: () => void };
      }>;
      destroy?: () => Promise<void> | void;
    } | null = null;
    let renderTask: { promise: Promise<void>; cancel?: () => void } | null = null;

    async function renderPdf() {
      setPdfLoading(true);
      setPdfError(null);
      try {
        const pdfjs = await import('pdfjs-dist');
        pdfjs.GlobalWorkerOptions.workerSrc = '/pdf.worker.min.mjs';

        const bytes = base64ToUint8Array(pdfBase64!);
        loadingTask = pdfjs.getDocument({ data: bytes });
        const doc = (await loadingTask.promise) as typeof pdfDoc;
        if (cancelled || !doc) {
          await doc?.destroy?.();
          return;
        }
        pdfDoc = doc;
        setPdfNumPages(Math.max(1, doc.numPages));

        const targetPage = Math.min(Math.max(1, pdfPage), Math.max(1, doc.numPages));
        const page = await doc.getPage(targetPage);
        if (cancelled) return;

        const viewport = page.getViewport({ scale: pdfScale });
        const canvas = canvasRef.current;
        if (canvas) {
          canvas.width = Math.max(1, Math.floor(viewport.width));
          canvas.height = Math.max(1, Math.floor(viewport.height));
          const ctx = canvas.getContext('2d');
          if (ctx) {
            renderTask = page.render({ canvasContext: ctx, viewport });
            await renderTask.promise;
          }
        }
      } catch (err) {
        if (!cancelled) {
          const name = (err as { name?: string })?.name;
          if (name !== 'RenderingCancelledException') {
            setPdfError(
              t('ไม่สามารถแสดงผลไฟล์ PDF ในตัวแสดงผลได้', 'Unable to render PDF in viewer')
            );
          }
        }
      } finally {
        if (!cancelled) {
          setPdfLoading(false);
        }
      }
    }

    void renderPdf();

    return () => {
      cancelled = true;
      renderTask?.cancel?.();
      void loadingTask?.destroy?.();
      void pdfDoc?.destroy?.();
    };
  }, [pdfBase64, pdfPage, pdfScale, isDestroyed, t]);

  const handleAcknowledge = async () => {
    if (acknowledging || isDestroyed) return;
    setAcknowledging(true);
    try {
      const res = await fetch('/api/reads', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ revisionId: documentId, actionType: 'ACKNOWLEDGE' }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        showToast({
          title: t('บันทึกการรับทราบไม่สำเร็จ', 'Failed to record acknowledgment'),
          description: data?.error ?? t('กรุณาลองใหม่อีกครั้ง', 'Please try again'),
          variant: 'error',
        });
        return;
      }
      setAcknowledged(true);
      showToast({
        title: t('บันทึกการรับทราบเอกสารแล้ว', 'Document acknowledged'),
        description: t(
          'ระบบได้บันทึกการรับทราบเอกสารในประวัติการอ่านเรียบร้อย',
          'Your acknowledgment was recorded in the read log.'
        ),
        variant: 'success',
      });
      void refreshNavCounts();
      onAcknowledged?.();
    } catch {
      showToast({
        title: t('เชื่อมต่อไม่สำเร็จ', 'Connection error'),
        description: t(
          'ไม่สามารถบันทึกการรับทราบเอกสารได้ในขณะนี้',
          'Unable to save acknowledgment right now'
        ),
        variant: 'error',
      });
    } finally {
      setAcknowledging(false);
    }
  };

  const sanitizedHtml = useMemo(() => {
    if (activePreview?.kind === 'html') {
      return sanitizeClientHtml(activePreview.html);
    }
    return '';
  }, [activePreview]);

  if (isDestroyed) {
    return (
      <section
        aria-label={t('ข้อมูลการทำลายเอกสาร', 'Document destruction record')}
        className="dp-glass rounded-2xl border border-[#C32B83]/35 p-6"
      >
        <div className="flex flex-col items-start gap-4 sm:flex-row sm:items-center">
          <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-[var(--dp-danger-soft)] text-[var(--dp-danger)]">
            <ShieldAlert className="h-6 w-6" aria-hidden="true" />
          </div>
          <div className="min-w-0 flex-1">
            <h3 className="text-base font-bold text-[var(--dp-text-primary)]">
              {destroyedNotice || destroyedDefaultMessage}
            </h3>
            <p className="mt-1 text-xs leading-relaxed text-[var(--dp-text-muted)]">
              {t(
                'ไฟล์ต้นฉบับที่เข้ารหัสบนดิสก์ถูกลบอย่างถาวรแล้ว ระบบยังคงหลักฐานทะเบียนและประวัติการตรวจสอบไว้ครบถ้วน',
                'The encrypted source file on disk was permanently deleted. Registry metadata and audit proof remain intact.'
              )}
            </p>
          </div>
        </div>

        {destructionMeta && (
          <dl className="mt-5 grid gap-3 rounded-2xl border border-[var(--dp-glass-border)] bg-[var(--dp-glass-subtle)] p-4 text-xs sm:grid-cols-2">
            <div>
              <dt className="font-semibold text-[var(--dp-text-muted)]">
                {t('ชื่อไฟล์เดิม', 'Original Filename')}
              </dt>
              <dd className="mt-0.5 font-semibold text-[var(--dp-text-primary)]">
                {destructionMeta.originalFileName || '—'}
              </dd>
            </div>
            <div>
              <dt className="font-semibold text-[var(--dp-text-muted)]">
                {t('วัน-เวลาที่ทำลาย (พ.ศ.)', 'Destroyed At (B.E.)')}
              </dt>
              <dd className="dp-tabular mt-0.5 font-semibold text-[var(--dp-text-primary)]">
                {destructionMeta.destroyedAtTh || '—'}
              </dd>
            </div>
            <div className="sm:col-span-2">
              <dt className="font-semibold text-[var(--dp-text-muted)]">
                {t('ค่าแฮชไฟล์ (SHA-256)', 'File Hash (SHA-256)')}
              </dt>
              <dd className="dp-tabular mt-0.5 break-all font-mono text-xs text-[var(--dp-text-secondary)]">
                {destructionMeta.fileSha256 || '—'}
              </dd>
            </div>
            {destructionMeta.destructionNotes && (
              <div className="sm:col-span-2">
                <dt className="font-semibold text-[var(--dp-text-muted)]">
                  {t('หมายเหตุการทำลาย', 'Destruction Notes')}
                </dt>
                <dd className="mt-0.5 text-[var(--dp-text-primary)]">
                  {destructionMeta.destructionNotes}
                </dd>
              </div>
            )}
          </dl>
        )}
      </section>
    );
  }

  return (
    <section className="dp-glass overflow-hidden rounded-2xl">
      {/* Viewer Action Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--dp-glass-border)] px-5 py-3.5">
        <div className="flex min-w-0 items-center gap-2.5">
          <FileText className="h-5 w-5 shrink-0 text-[var(--dp-accent)]" aria-hidden="true" />
          <div className="min-w-0">
            <h3 className="truncate text-sm font-bold text-[var(--dp-text-primary)]">
              {t('ตัวแสดงผลเอกสารปลอดภัยภายในระบบ', 'Secure In-App Document Viewer')}
            </h3>
            {fetched?.originalFileName && (
              <p className="truncate text-xs text-[var(--dp-text-muted)]">
                {fetched.originalFileName}
              </p>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {showAcknowledge && status === 'ACTIVE' && hasFile && (
            <button
              type="button"
              onClick={handleAcknowledge}
              disabled={acknowledging}
              className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold transition ${
                acknowledged
                  ? 'border border-[#0D9488]/45 bg-[#0D9488]/15 text-[var(--dp-accent-strong)]'
                  : 'dp-btn-primary'
              }`}
            >
              <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
              <span>
                {acknowledging
                  ? t('กำลังบันทึก...', 'Saving...')
                  : acknowledged
                    ? t('รับทราบเอกสารแล้ว', 'Acknowledged')
                    : t('รับทราบเอกสาร', 'Acknowledge Document')}
              </span>
            </button>
          )}

          {effectiveCanDownload && hasFile && (
            <a
              href={`/api/documents/${encodeURIComponent(documentId)}/download`}
              className="dp-btn-secondary inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold"
            >
              <Download className="h-4 w-4 text-[var(--dp-accent)]" aria-hidden="true" />
              <span>{t('ดาวน์โหลดไฟล์ต้นฉบับ', 'Download Source File')}</span>
            </a>
          )}
        </div>
      </div>

      {/* Viewer Body */}
      {!hasFile && previewData === undefined ? (
        <div className="p-10 text-center">
          <FileText
            className="mx-auto h-10 w-10 text-[var(--dp-text-muted)] opacity-60"
            aria-hidden="true"
          />
          <p className="mt-3 text-sm font-semibold text-[var(--dp-text-primary)]">
            {t('เอกสารนี้ยังไม่มีไฟล์แนบในระบบ', 'No attachment uploaded for this document yet')}
          </p>
          <p className="mt-1 text-xs text-[var(--dp-text-muted)]">
            {t(
              'หากเอกสารอยู่ในสถานะฉบับร่าง (DRAFT) สามารถอัปโหลดไฟล์ PDF, Word, Excel หรือรูปภาพได้',
              'In DRAFT status, you can upload PDF, Word, Excel, or image files.'
            )}
          </p>
        </div>
      ) : loading ? (
        <div className="space-y-3 p-6" aria-busy="true">
          <div className="dp-skeleton h-8 w-52 rounded-xl" />
          <div className="dp-skeleton h-96 rounded-2xl" />
        </div>
      ) : errorMsg ? (
        <div className="p-8 text-center">
          <AlertTriangle className="mx-auto h-9 w-9 text-[var(--dp-danger)]" aria-hidden="true" />
          <p className="mt-3 text-sm font-semibold text-[var(--dp-text-primary)]">{errorMsg}</p>
          <button
            type="button"
            onClick={() => void loadPreview()}
            className="dp-btn-primary mt-4 inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold"
          >
            <RefreshCw className="h-4 w-4" aria-hidden="true" />
            <span>{t('ลองโหลดใหม่', 'Reload Preview')}</span>
          </button>
        </div>
      ) : !activePreview ? (
        <div className="p-8 text-center text-xs text-[var(--dp-text-muted)]">
          {t('ไม่มีข้อมูลตัวอย่างเอกสาร', 'No preview available')}
        </div>
      ) : (
        <div
          onContextMenu={!effectiveCanDownload ? (e) => e.preventDefault() : undefined}
          onDragStart={!effectiveCanDownload ? (e) => e.preventDefault() : undefined}
          className={`relative min-h-[320px] overflow-hidden p-4 sm:p-6 ${
            !effectiveCanDownload ? 'select-none' : ''
          }`}
        >
          {/* Diagonal translucent watermark overlay when canDownload=false */}
          {!effectiveCanDownload && (
            <div
              data-testid="viewer-watermark"
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 z-20 flex flex-wrap items-center justify-around gap-12 overflow-hidden p-8 opacity-25"
            >
              {[0, 1, 2, 3, 4, 5].map((idx) => (
                <span
                  key={idx}
                  className="-rotate-24 whitespace-nowrap text-xs font-bold tracking-wide text-[#C32B83] sm:text-sm dark:text-[#F7B7D4]"
                >
                  {effectiveWatermark}
                </span>
              ))}
            </div>
          )}

          {/* PDF.js Canvas Viewer */}
          {activePreview.kind === 'binary' && activePreview.ext === 'pdf' && (
            <div className="relative z-10 space-y-3">
              <div className="dp-glass-subtle flex flex-wrap items-center justify-between gap-2 rounded-2xl px-3.5 py-2 text-xs">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={pdfPage <= 1 || pdfLoading}
                    onClick={() => setPdfPage((p) => Math.max(1, p - 1))}
                    aria-label={t('หน้าก่อนหน้า', 'Previous page')}
                    className="dp-btn-secondary rounded-lg px-2 py-1 font-semibold"
                  >
                    <ChevronLeft className="h-4 w-4" aria-hidden="true" />
                  </button>
                  <span className="dp-tabular font-semibold text-[var(--dp-text-primary)]">
                    {t(`หน้า ${pdfPage} / ${pdfNumPages}`, `Page ${pdfPage} / ${pdfNumPages}`)}
                  </span>
                  <button
                    type="button"
                    disabled={pdfPage >= pdfNumPages || pdfLoading}
                    onClick={() => setPdfPage((p) => Math.min(pdfNumPages, p + 1))}
                    aria-label={t('หน้าถัดไป', 'Next page')}
                    className="dp-btn-secondary rounded-lg px-2 py-1 font-semibold"
                  >
                    <ChevronRight className="h-4 w-4" aria-hidden="true" />
                  </button>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      setPdfScale((s) => Math.max(0.6, Number((s - 0.15).toFixed(2))))
                    }
                    aria-label={t('ย่อขนาด', 'Zoom out')}
                    className="dp-btn-secondary rounded-lg px-2 py-1"
                  >
                    <ZoomOut className="h-4 w-4" aria-hidden="true" />
                  </button>
                  <span className="dp-tabular min-w-[46px] text-center font-semibold text-[var(--dp-text-primary)]">
                    {Math.round(pdfScale * 100)}%
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      setPdfScale((s) => Math.min(2.2, Number((s + 0.15).toFixed(2))))
                    }
                    aria-label={t('ขยายขนาด', 'Zoom in')}
                    className="dp-btn-secondary rounded-lg px-2 py-1"
                  >
                    <ZoomIn className="h-4 w-4" aria-hidden="true" />
                  </button>
                </div>
              </div>

              {pdfError ? (
                <div className="rounded-2xl border border-[#C32B83]/35 bg-[var(--dp-danger-soft)] p-4 text-center text-xs font-medium text-[var(--dp-danger)]">
                  {pdfError}
                </div>
              ) : (
                <div className="overflow-auto rounded-2xl border border-[var(--dp-glass-border)] bg-white/80 p-3 text-center dark:bg-[#07111F]/70">
                  <canvas
                    ref={canvasRef}
                    data-testid="pdf-canvas"
                    className="mx-auto max-w-full shadow-sm"
                  />
                </div>
              )}
            </div>
          )}

          {/* Image Viewer */}
          {activePreview.kind === 'binary' &&
            (activePreview.ext === 'jpg' || activePreview.ext === 'png') && (
              <div className="relative z-10 flex justify-center">
                <img
                  src={`data:${
                    activePreview.mime || (activePreview.ext === 'png' ? 'image/png' : 'image/jpeg')
                  };base64,${activePreview.base64}`}
                  alt={fetched?.originalFileName || t('ตัวอย่างเอกสารรูปภาพ', 'Image document preview')}
                  draggable={effectiveCanDownload}
                  className="max-h-[75dvh] rounded-2xl border border-[var(--dp-glass-border)] object-contain shadow-sm"
                />
              </div>
            )}

          {/* Sanitized DOCX HTML Viewer */}
          {activePreview.kind === 'html' && (
            <div className="relative z-10 rounded-2xl border border-[var(--dp-glass-border)] bg-white/95 p-5 text-sm leading-relaxed text-[#0F2744] dark:bg-[#07111F]/90 dark:text-[#E2E8F0]">
              <div
                className="space-y-2.5 [&_h1]:text-lg [&_h1]:font-bold [&_h2]:text-base [&_h2]:font-bold [&_ol]:list-decimal [&_ol]:pl-5 [&_table]:w-full [&_table]:border-collapse [&_td]:border [&_td]:border-[var(--dp-glass-border)] [&_td]:p-2 [&_th]:border [&_th]:border-[var(--dp-glass-border)] [&_th]:bg-[var(--dp-table-header)] [&_th]:p-2 [&_ul]:list-disc [&_ul]:pl-5"
                dangerouslySetInnerHTML={{ __html: sanitizedHtml }}
              />
            </div>
          )}

          {/* Tabbed XLSX/XLS Table Viewer */}
          {activePreview.kind === 'sheets' && (
            <div className="relative z-10 space-y-3">
              {activePreview.sheets.length === 0 ? (
                <div className="dp-glass-subtle rounded-2xl p-6 text-center text-xs text-[var(--dp-text-muted)]">
                  {t('ไม่พบชีตข้อมูลในไฟล์สเปรดชีตนี้', 'No worksheets found in this spreadsheet')}
                </div>
              ) : (
                <>
                  <div className="flex flex-wrap gap-2">
                    {activePreview.sheets.map((sheet, idx) => (
                      <button
                        key={sheet.name}
                        type="button"
                        onClick={() => setActiveSheetIdx(idx)}
                        className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-semibold transition ${
                          idx === activeSheetIdx
                            ? 'border-[var(--dp-accent)] bg-[#0D9488]/15 text-[var(--dp-accent-strong)]'
                            : 'border-[var(--dp-glass-border)] bg-[var(--dp-glass-subtle)] text-[var(--dp-text-secondary)]'
                        }`}
                      >
                        <FileSpreadsheet className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>{sheet.name}</span>
                      </button>
                    ))}
                  </div>

                  {(() => {
                    const currentSheet =
                      activePreview.sheets[activeSheetIdx] ?? activePreview.sheets[0];
                    if (!currentSheet) return null;
                    return (
                      <div className="dp-table-sticky overflow-x-auto rounded-2xl border border-[var(--dp-glass-border)]">
                        <table className="w-full border-collapse text-left text-xs">
                          <tbody>
                            {currentSheet.rows.map((row, rIdx) => (
                              <tr
                                key={rIdx}
                                className={
                                  rIdx === 0
                                    ? 'bg-[var(--dp-table-header)] font-bold text-[var(--dp-text-primary)]'
                                    : 'border-t border-[var(--dp-glass-border)]'
                                }
                              >
                                {row.map((cell, cIdx) => (
                                  <td
                                    key={cIdx}
                                    className="border-r border-[var(--dp-glass-border)] px-3 py-2 last:border-r-0"
                                  >
                                    {cell || '\u00A0'}
                                  </td>
                                ))}
                              </tr>
                            ))}
                          </tbody>
                        </table>
                        {currentSheet.truncated && (
                          <p className="border-t border-[var(--dp-glass-border)] bg-[var(--dp-glass-subtle)] px-3 py-2 text-xs text-[var(--dp-text-muted)]">
                            {t(
                              'แสดงตัวอย่างเฉพาะ 500 แถวแรกของชีตนี้',
                              'Showing preview of first 500 rows in this sheet'
                            )}
                          </p>
                        )}
                      </div>
                    );
                  })()}
                </>
              )}
            </div>
          )}

          {/* Legacy .doc Fallback */}
          {activePreview.kind === 'fallback' && (
            <div className="relative z-10 space-y-3 rounded-2xl border border-[var(--dp-glass-border)] bg-[var(--dp-glass-subtle)] p-5">
              <p className="text-sm font-semibold text-[var(--dp-text-primary)]">
                {activePreview.message}
              </p>
              {activePreview.extractedText && (
                <pre className="max-h-72 overflow-auto whitespace-pre-wrap rounded-xl border border-[var(--dp-glass-border)] bg-white/80 p-3 text-xs text-[var(--dp-text-secondary)] dark:bg-[#07111F]/80">
                  {activePreview.extractedText}
                </pre>
              )}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
