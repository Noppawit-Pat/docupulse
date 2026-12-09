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

const DESTROYED_DEFAULT_MESSAGE = 'เอกสารฉบับนี้ถูกทำลายตามรอบระยะเวลาการเก็บรักษาแล้ว';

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

  const isDestroyed = status === 'DESTROYED' || Boolean(destroyedNotice);
  const activePreview: ViewerPreviewPayload | null =
    previewData !== undefined ? previewData : fetched?.preview ?? null;

  const effectiveCanDownload = canDownload && (fetched ? fetched.canDownload : true);
  const effectiveWatermark =
    watermarkText !== undefined
      ? watermarkText
      : fetched?.watermarkText ?? 'เอกสารควบคุม · ห้ามดาวน์โหลดหรือเผยแพร่';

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
        setDestroyedNotice(payload?.error ?? DESTROYED_DEFAULT_MESSAGE);
        setFetched(null);
      } else if (!res.ok || !payload) {
        setErrorMsg(payload?.error ?? 'ไม่สามารถโหลดตัวอย่างเอกสารได้ในขณะนี้');
        setFetched(null);
      } else {
        setFetched(payload as PreviewApiResponse);
        setPdfPage(1);
        setActiveSheetIdx(0);
      }
    } catch (err) {
      if ((err as { name?: string })?.name !== 'AbortError') {
        setErrorMsg('ไม่สามารถเชื่อมต่อเซิร์ฟเวอร์เพื่อเปิดดูตัวอย่างเอกสารได้');
      }
    } finally {
      if (!controller.signal.aborted) {
        setLoading(false);
      }
    }
  }, [documentId, hasFile, previewData, status]);

  useEffect(() => {
    void loadPreview();
  }, [loadPreview, refreshKey]);

  // Render PDF binary onto <canvas> using offline worker (/pdf.worker.min.mjs)
  const pdfBase64 =
    activePreview && activePreview.kind === 'binary' && activePreview.ext === 'pdf'
      ? activePreview.base64
      : null;

  useEffect(() => {
    if (!pdfBase64 || isDestroyed) {
      return;
    }

    let cancelled = false;
    let loadingTask: { promise: Promise<unknown>; destroy?: () => Promise<void> | void } | null = null;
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
            setPdfError('ไม่สามารถแสดงผลไฟล์ PDF ในตัวแสดงผลได้');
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
  }, [pdfBase64, pdfPage, pdfScale, isDestroyed]);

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
          title: 'บันทึกการรับทราบไม่สำเร็จ',
          description: data?.error ?? 'กรุณาลองใหม่อีกครั้ง',
          variant: 'error',
        });
        return;
      }
      setAcknowledged(true);
      showToast({
        title: 'บันทึกการรับทราบเอกสารแล้ว',
        description: 'ระบบได้บันทึกการรับทราบเอกสารในประวัติการอ่านเรียบร้อย',
        variant: 'success',
      });
      onAcknowledged?.();
    } catch {
      showToast({
        title: 'เชื่อมต่อไม่สำเร็จ',
        description: 'ไม่สามารถบันทึกการรับทราบเอกสารได้ในขณะนี้',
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
        aria-label="ข้อมูลการทำลายเอกสาร"
        className="dp-glass rounded-3xl border border-[#C32B83]/35 p-6"
      >
        <div className="flex flex-col items-start gap-4 sm:flex-row sm:items-center">
          <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-[#C32B83]/15 text-[#C32B83] dark:text-[#F7B7D4]">
            <ShieldAlert className="h-6 w-6" />
          </div>
          <div className="min-w-0 flex-1">
            <h3 className="text-base font-bold text-[#142B46] dark:text-white">
              {destroyedNotice || DESTROYED_DEFAULT_MESSAGE}
            </h3>
            <p className="mt-1 text-xs text-[#5C738D] dark:text-[#9DB2C7]">
              ไฟล์ต้นฉบับที่เข้ารหัสบนดิสก์ถูกลบอย่างถาวรแล้ว ระบบยังคงหลักฐานทะเบียนและประวัติการตรวจสอบไว้ครบถ้วน
            </p>
          </div>
        </div>

        {destructionMeta && (
          <dl className="mt-5 grid gap-3 rounded-2xl border border-[var(--dp-glass-border)] bg-[var(--dp-glass-subtle)] p-4 text-xs sm:grid-cols-2">
            <div>
              <dt className="font-semibold text-[#5C738D] dark:text-[#9DB2C7]">ชื่อไฟล์เดิม</dt>
              <dd className="mt-0.5 font-semibold text-[#142B46] dark:text-white">
                {destructionMeta.originalFileName || '—'}
              </dd>
            </div>
            <div>
              <dt className="font-semibold text-[#5C738D] dark:text-[#9DB2C7]">วัน-เวลาที่ทำลาย (พ.ศ.)</dt>
              <dd className="dp-tabular mt-0.5 font-semibold text-[#142B46] dark:text-white">
                {destructionMeta.destroyedAtTh || '—'}
              </dd>
            </div>
            <div className="sm:col-span-2">
              <dt className="font-semibold text-[#5C738D] dark:text-[#9DB2C7]">ค่าแฮชไฟล์ (SHA-256)</dt>
              <dd className="dp-tabular mt-0.5 break-all font-mono text-[11px] text-[#39516E] dark:text-[#E8EDF2]">
                {destructionMeta.fileSha256 || '—'}
              </dd>
            </div>
            {destructionMeta.destructionNotes && (
              <div className="sm:col-span-2">
                <dt className="font-semibold text-[#5C738D] dark:text-[#9DB2C7]">หมายเหตุการทำลาย</dt>
                <dd className="mt-0.5 text-[#142B46] dark:text-white">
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
    <section className="dp-glass overflow-hidden rounded-3xl">
      {/* Viewer Action Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--dp-glass-border)] px-5 py-3.5">
        <div className="flex min-w-0 items-center gap-2.5">
          <FileText className="h-5 w-5 shrink-0 text-[#12A6A0]" />
          <div className="min-w-0">
            <h3 className="truncate text-sm font-bold text-[#142B46] dark:text-white">
              ตัวแสดงผลเอกสารปลอดภัยภายในระบบ
            </h3>
            {fetched?.originalFileName && (
              <p className="truncate text-[11px] text-[#5C738D] dark:text-[#9DB2C7]">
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
                  ? 'border border-[#12A6A0]/45 bg-[#12A6A0]/15 text-[#0B8E8E] dark:text-[#28C8C8]'
                  : 'dp-btn-primary'
              }`}
            >
              <CheckCircle2 className="h-4 w-4" />
              <span>
                {acknowledging
                  ? 'กำลังบันทึก...'
                  : acknowledged
                    ? 'รับทราบเอกสารแล้ว'
                    : 'รับทราบเอกสาร'}
              </span>
            </button>
          )}

          {effectiveCanDownload && hasFile && (
            <a
              href={`/api/documents/${encodeURIComponent(documentId)}/download`}
              className="dp-glass-subtle inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold text-[#142B46] transition hover:border-[#12A6A0] dark:text-white"
            >
              <Download className="h-4 w-4 text-[#12A6A0]" />
              <span>ดาวน์โหลดไฟล์ต้นฉบับ</span>
            </a>
          )}
        </div>
      </div>

      {/* Viewer Body */}
      {!hasFile && previewData === undefined ? (
        <div className="p-10 text-center">
          <FileText className="mx-auto h-10 w-10 text-[#5C738D]/60 dark:text-[#9DB2C7]/60" />
          <p className="mt-3 text-sm font-semibold text-[#142B46] dark:text-white">
            เอกสารนี้ยังไม่มีไฟล์แนบในระบบ
          </p>
          <p className="mt-1 text-xs text-[#5C738D] dark:text-[#9DB2C7]">
            หากเอกสารอยู่ในสถานะฉบับร่าง (DRAFT) สามารถอัปโหลดไฟล์ PDF, Word, Excel หรือรูปภาพได้
          </p>
        </div>
      ) : loading ? (
        <div className="space-y-3 p-6">
          <div className="dp-skeleton h-8 w-52 rounded-xl" />
          <div className="dp-skeleton h-96 rounded-2xl" />
        </div>
      ) : errorMsg ? (
        <div className="p-8 text-center">
          <AlertTriangle className="mx-auto h-9 w-9 text-[#C32B83]" />
          <p className="mt-3 text-sm font-semibold text-[#142B46] dark:text-white">{errorMsg}</p>
          <button
            type="button"
            onClick={() => void loadPreview()}
            className="dp-btn-primary mt-4 inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold"
          >
            <RefreshCw className="h-4 w-4" />
            <span>ลองโหลดใหม่</span>
          </button>
        </div>
      ) : !activePreview ? (
        <div className="p-8 text-center text-xs text-[#5C738D] dark:text-[#9DB2C7]">
          ไม่มีข้อมูลตัวอย่างเอกสาร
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
                    aria-label="หน้าก่อนหน้า"
                    className="rounded-lg border border-[var(--dp-glass-border)] px-2 py-1 font-semibold disabled:opacity-45"
                  >
                    <ChevronLeft className="h-4 w-4" />
                  </button>
                  <span className="dp-tabular font-semibold text-[#142B46] dark:text-white">
                    หน้า {pdfPage} / {pdfNumPages}
                  </span>
                  <button
                    type="button"
                    disabled={pdfPage >= pdfNumPages || pdfLoading}
                    onClick={() => setPdfPage((p) => Math.min(pdfNumPages, p + 1))}
                    aria-label="หน้าถัดไป"
                    className="rounded-lg border border-[var(--dp-glass-border)] px-2 py-1 font-semibold disabled:opacity-45"
                  >
                    <ChevronRight className="h-4 w-4" />
                  </button>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setPdfScale((s) => Math.max(0.6, Number((s - 0.15).toFixed(2))))}
                    aria-label="ย่อขนาด"
                    className="rounded-lg border border-[var(--dp-glass-border)] px-2 py-1"
                  >
                    <ZoomOut className="h-4 w-4" />
                  </button>
                  <span className="dp-tabular min-w-[46px] text-center font-semibold">
                    {Math.round(pdfScale * 100)}%
                  </span>
                  <button
                    type="button"
                    onClick={() => setPdfScale((s) => Math.min(2.2, Number((s + 0.15).toFixed(2))))}
                    aria-label="ขยายขนาด"
                    className="rounded-lg border border-[var(--dp-glass-border)] px-2 py-1"
                  >
                    <ZoomIn className="h-4 w-4" />
                  </button>
                </div>
              </div>

              {pdfError ? (
                <div className="rounded-2xl border border-[#C32B83]/35 bg-[#F7B7D4]/20 p-4 text-center text-xs font-medium text-[#C32B83] dark:text-[#F7B7D4]">
                  {pdfError}
                </div>
              ) : (
                <div className="overflow-auto rounded-2xl border border-[var(--dp-glass-border)] bg-white/80 p-3 text-center dark:bg-[#091728]/70">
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
                  alt={fetched?.originalFileName || 'ตัวอย่างเอกสารรูปภาพ'}
                  draggable={effectiveCanDownload}
                  className="max-h-[75vh] rounded-2xl border border-[var(--dp-glass-border)] object-contain shadow-sm"
                />
              </div>
            )}

          {/* Sanitized DOCX HTML Viewer */}
          {activePreview.kind === 'html' && (
            <div className="relative z-10 rounded-2xl border border-[var(--dp-glass-border)] bg-white/90 p-5 text-sm leading-relaxed text-[#142B46] dark:bg-[#091728]/85 dark:text-[#E8EDF2]">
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
                <div className="dp-glass-subtle rounded-2xl p-6 text-center text-xs text-[#5C738D] dark:text-[#9DB2C7]">
                  ไม่พบชีตข้อมูลในไฟล์สเปรดชีตนี้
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
                            ? 'border-[#12A6A0] bg-[#12A6A0]/15 text-[#0B8E8E] dark:text-[#28C8C8]'
                            : 'border-[var(--dp-glass-border)] bg-[var(--dp-glass-subtle)] text-[#39516E] dark:text-[#E8EDF2]'
                        }`}
                      >
                        <FileSpreadsheet className="h-3.5 w-3.5" />
                        <span>{sheet.name}</span>
                      </button>
                    ))}
                  </div>

                  {(() => {
                    const currentSheet = activePreview.sheets[activeSheetIdx] ?? activePreview.sheets[0];
                    if (!currentSheet) return null;
                    return (
                      <div className="overflow-x-auto rounded-2xl border border-[var(--dp-glass-border)]">
                        <table className="w-full border-collapse text-left text-xs">
                          <tbody>
                            {currentSheet.rows.map((row, rIdx) => (
                              <tr
                                key={rIdx}
                                className={
                                  rIdx === 0
                                    ? 'bg-[var(--dp-table-header)] font-bold text-[#142B46] dark:text-white'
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
                          <p className="border-t border-[var(--dp-glass-border)] bg-[var(--dp-glass-subtle)] px-3 py-2 text-[11px] text-[#5C738D] dark:text-[#9DB2C7]">
                            แสดงตัวอย่างเฉพาะ 500 แถวแรกของชีตนี้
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
              <p className="text-sm font-semibold text-[#142B46] dark:text-white">
                {activePreview.message}
              </p>
              {activePreview.extractedText && (
                <pre className="max-h-72 overflow-auto whitespace-pre-wrap rounded-xl border border-[var(--dp-glass-border)] bg-white/80 p-3 text-xs text-[#39516E] dark:bg-[#091728]/80 dark:text-[#E8EDF2]">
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
