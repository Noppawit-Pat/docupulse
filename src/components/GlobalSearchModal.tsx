'use client';

import React, { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowRight, FileText, Search, X } from 'lucide-react';
import { StatusPill } from '@/components/StatusPill';

interface SearchResultItem {
  id: string;
  docNumber: string;
  title: string;
  revisionNo: string;
  docType: string;
  category: string;
  status: string;
  effectiveDateTh: string;
}

export interface GlobalSearchModalProps {
  open: boolean;
  onClose: () => void;
  canCreate?: boolean;
}

export function GlobalSearchModal({ open, onClose, canCreate = false }: GlobalSearchModalProps) {
  const router = useRouter();
  const inputRef = useRef<HTMLInputElement>(null);
  const openerRef = useRef<HTMLElement | null>(null);
  const wasOpenRef = useRef(false);

  const [query, setQuery] = useState('');
  const [results, setResults] = useState<SearchResultItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [activeIndex, setActiveIndex] = useState(0);

  useEffect(() => {
    if (open && !wasOpenRef.current) {
      openerRef.current =
        typeof document !== 'undefined' ? (document.activeElement as HTMLElement | null) : null;
      setActiveIndex(0);
      const timer = window.setTimeout(() => {
        inputRef.current?.focus();
      }, 10);
      wasOpenRef.current = true;
      return () => window.clearTimeout(timer);
    }

    if (!open && wasOpenRef.current) {
      wasOpenRef.current = false;
      const opener = openerRef.current;
      openerRef.current = null;
      if (opener && typeof opener.focus === 'function' && document.contains(opener)) {
        opener.focus();
      }
    }
  }, [open]);

  useEffect(() => {
    if (!open) {
      return;
    }
    const trimmed = query.trim();
    if (!trimmed) {
      setResults([]);
      setLoading(false);
      setErrorMsg(null);
      return;
    }

    const controller = new AbortController();
    setLoading(true);
    setErrorMsg(null);

    const timer = window.setTimeout(async () => {
      try {
        const params = new URLSearchParams({
          q: trimmed,
          page: '1',
          pageSize: '8',
        });
        const res = await fetch(`/api/documents?${params.toString()}`, {
          method: 'GET',
          cache: 'no-store',
          signal: controller.signal,
        });
        if (controller.signal.aborted) {
          return;
        }
        const data = await res.json();
        if (controller.signal.aborted) {
          return;
        }
        if (!res.ok) {
          setErrorMsg(data?.error ?? 'ไม่สามารถค้นหาเอกสารได้ในขณะนี้');
          setResults([]);
        } else {
          setResults(Array.isArray(data?.items) ? data.items : []);
          setActiveIndex(0);
        }
      } catch (err) {
        if (!controller.signal.aborted && (err as { name?: string })?.name !== 'AbortError') {
          setErrorMsg('ไม่สามารถเชื่อมต่อระบบค้นหาเอกสารได้');
          setResults([]);
        }
      } finally {
        if (!controller.signal.aborted) {
          setLoading(false);
        }
      }
    }, 180);

    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [open, query]);

  const handleKeyDown = (e: React.KeyboardEvent | KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
    } else if (e.key === 'ArrowDown' && results.length > 0) {
      e.preventDefault();
      setActiveIndex((prev) => (prev + 1) % results.length);
    } else if (e.key === 'ArrowUp' && results.length > 0) {
      e.preventDefault();
      setActiveIndex((prev) => (prev - 1 + results.length) % results.length);
    } else if (
      e.key === 'Enter' &&
      results.length > 0 &&
      document.activeElement === inputRef.current
    ) {
      const selected = results[activeIndex];
      if (selected) {
        e.preventDefault();
        onClose();
        router.push(`/documents/${selected.id}`);
      }
    }
  };

  useEffect(() => {
    if (!open) {
      return;
    }
    const onWindowKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onWindowKeyDown);
    return () => window.removeEventListener('keydown', onWindowKeyDown);
  }, [open, onClose]);

  if (!open) {
    return null;
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center px-4 pt-16 sm:pt-24"
      style={{ backgroundColor: 'var(--dp-backdrop)' }}
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="ค้นหาเอกสารทั่วทั้งระบบ"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={handleKeyDown}
        className="dp-glass-elevated w-full max-w-2xl overflow-hidden rounded-2xl"
      >
        <div className="flex items-center gap-3 border-b border-[var(--dp-glass-border)] px-4 py-3.5">
          <Search className="h-5 w-5 shrink-0 text-[var(--dp-accent)]" aria-hidden="true" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="ค้นหาเลขที่เอกสาร, ชื่อเอกสาร, หมวดหมู่ หรือวันที่ พ.ศ. (เช่น 09/12/2569)..."
            aria-label="ช่องค้นหาเอกสารทั่วทั้งระบบ"
            className="w-full bg-transparent text-base text-[var(--dp-text-primary)] placeholder:text-[var(--dp-text-muted)] focus:outline-none sm:text-sm"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery('')}
              aria-label="ล้างคำค้นหา"
              className="rounded-lg p-1.5 text-[var(--dp-text-muted)] transition hover:bg-[var(--dp-surface-hover)] hover:text-[var(--dp-text-primary)]"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            aria-label="ปิดหน้าต่างค้นหา"
            className="dp-btn-secondary rounded-lg px-2.5 py-1 text-xs font-semibold text-[var(--dp-text-muted)]"
          >
            Esc
          </button>
        </div>

        <div className="max-h-[60vh] overflow-y-auto p-3">
          {!query.trim() ? (
            <div className="space-y-3 p-2">
              <p className="text-xs font-semibold text-[var(--dp-text-muted)]">
                คำแนะนำการค้นหาด่วน
              </p>
              <div className="grid gap-2 sm:grid-cols-2">
                <Link
                  href="/master-list"
                  onClick={onClose}
                  className="dp-glass-subtle flex items-center justify-between rounded-xl px-3.5 py-3 text-sm font-medium text-[var(--dp-text-primary)] transition hover:border-[var(--dp-accent)]"
                >
                  <span>เปิดทะเบียนเอกสาร (Master List)</span>
                  <ArrowRight className="h-4 w-4 text-[var(--dp-accent)]" aria-hidden="true" />
                </Link>
                <Link
                  href="/review-due"
                  onClick={onClose}
                  className="dp-glass-subtle flex items-center justify-between rounded-xl px-3.5 py-3 text-sm font-medium text-[var(--dp-text-primary)] transition hover:border-[var(--dp-accent)]"
                >
                  <span>ตรวจสอบเอกสารครบกำหนดทบทวน</span>
                  <ArrowRight className="h-4 w-4 text-[var(--dp-accent)]" aria-hidden="true" />
                </Link>
                {canCreate && (
                  <Link
                    href="/documents/new"
                    onClick={onClose}
                    className="dp-glass-subtle flex items-center justify-between rounded-xl px-3.5 py-3 text-sm font-medium text-[var(--dp-text-primary)] transition hover:border-[var(--dp-accent)] sm:col-span-2"
                  >
                    <span>สร้างเอกสารควบคุมใหม่</span>
                    <ArrowRight className="h-4 w-4 text-[var(--dp-accent)]" aria-hidden="true" />
                  </Link>
                )}
              </div>
            </div>
          ) : loading ? (
            <div className="space-y-2 p-2" aria-busy="true">
              {[0, 1, 2].map((idx) => (
                <div key={idx} className="dp-skeleton h-14 rounded-xl" />
              ))}
            </div>
          ) : errorMsg ? (
            <div className="rounded-xl border border-[#C32B83]/30 bg-[#F7B7D4]/20 p-4 text-center text-sm text-[#C32B83] dark:text-[#F7B7D4]">
              {errorMsg}
            </div>
          ) : results.length === 0 ? (
            <div className="py-10 text-center">
              <FileText
                className="mx-auto h-9 w-9 text-[var(--dp-text-muted)] opacity-60"
                aria-hidden="true"
              />
              <p className="mt-2 text-sm font-semibold text-[var(--dp-text-primary)]">
                ไม่พบเอกสารที่ตรงกับคำค้นหา
              </p>
              <p className="mt-1 text-xs text-[var(--dp-text-muted)]">
                ลองค้นหาด้วยเลขที่เอกสาร ชื่อเอกสาร หรือวันที่ พ.ศ. เช่น 2569
              </p>
            </div>
          ) : (
            <ul className="space-y-1.5">
              {results.map((item, idx) => {
                const isSelected = idx === activeIndex;
                return (
                  <li key={item.id}>
                    <Link
                      href={`/documents/${item.id}`}
                      onClick={onClose}
                      className={`flex items-center justify-between gap-3 rounded-xl border px-3.5 py-2.5 transition ${
                        isSelected
                          ? 'border-[var(--dp-accent)] bg-[#0D9488]/10 dark:bg-[#14B8A6]/18'
                          : 'border-transparent hover:border-[var(--dp-glass-border)] hover:bg-[var(--dp-surface-hover)]'
                      }`}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="dp-tabular text-xs font-bold text-[var(--dp-accent-strong)]">
                            {item.docNumber}
                          </span>
                          <span className="dp-tabular rounded-md bg-slate-200/70 px-1.5 py-0.5 text-xs font-semibold text-[var(--dp-text-secondary)] dark:bg-white/10">
                            Rev {item.revisionNo}
                          </span>
                          <span className="text-xs text-[var(--dp-text-muted)]">
                            {item.docType} • {item.category}
                          </span>
                        </div>
                        <p className="mt-0.5 truncate text-sm font-medium text-[var(--dp-text-primary)]">
                          {item.title}
                        </p>
                      </div>
                      <div className="flex shrink-0 flex-col items-end gap-1">
                        <StatusPill status={item.status} />
                        <span className="dp-tabular text-xs text-[var(--dp-text-muted)]">
                          {item.effectiveDateTh}
                        </span>
                      </div>
                    </Link>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        <div className="flex items-center justify-between border-t border-[var(--dp-glass-border)] bg-[var(--dp-glass-subtle)] px-4 py-2 text-xs text-[var(--dp-text-muted)]">
          <span>↑↓ เลือกรายการ · Enter เปิดเอกสาร</span>
          <span>Esc ปิดหน้าต่าง</span>
        </div>
      </div>
    </div>
  );
}
