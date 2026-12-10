'use client';

import React from 'react';
import { useLanguage } from '@/components/LanguageProvider';
import { type WorkflowStatus } from '@/lib/domain';
import { getStatusLabel } from '@/lib/i18n';

export interface StatusPillProps {
  status: WorkflowStatus | string;
  size?: 'sm' | 'md';
  className?: string;
}

const STATUS_STYLE_MAP: Record<WorkflowStatus, { badge: string; dot: string }> = {
  DRAFT: {
    badge:
      'bg-slate-100 text-slate-700 border-slate-300 dark:bg-slate-800/80 dark:text-slate-200 dark:border-slate-600/70',
    dot: 'bg-slate-500 dark:bg-slate-300',
  },
  PENDING_REVIEW: {
    badge:
      'bg-amber-50 text-amber-900 border-amber-300 dark:bg-amber-500/15 dark:text-amber-200 dark:border-amber-400/40',
    dot: 'bg-amber-600 dark:bg-amber-300',
  },
  REVIEWED: {
    badge:
      'bg-blue-50 text-blue-800 border-blue-300 dark:bg-blue-500/20 dark:text-blue-200 dark:border-blue-400/45',
    dot: 'bg-blue-600 dark:bg-blue-300',
  },
  PENDING_APPROVED: {
    badge:
      'bg-pink-50 text-[#9D174D] border-pink-300 dark:bg-[#C32B83]/22 dark:text-[#F7B7D4] dark:border-[#F7B7D4]/40',
    dot: 'bg-[#C32B83] dark:bg-[#F7B7D4]',
  },
  APPROVED: {
    badge:
      'bg-cyan-50 text-[#0F766E] border-teal-300 dark:bg-teal-500/20 dark:text-teal-200 dark:border-teal-400/45',
    dot: 'bg-[#0D9488] dark:bg-teal-300',
  },
  ACTIVE: {
    badge:
      'bg-teal-50 text-[#0F766E] border-[#0D9488]/45 dark:bg-teal-500/25 dark:text-[#2DD4BF] dark:border-[#2DD4BF]/45',
    dot: 'bg-[#0D9488] dark:bg-[#2DD4BF]',
  },
  REJECTED: {
    badge:
      'bg-rose-50 text-[#9D174D] border-rose-300 dark:bg-[#C32B83]/25 dark:text-[#F7B7D4] dark:border-[#F7B7D4]/40',
    dot: 'bg-[#C32B83] dark:bg-[#F7B7D4]',
  },
  CANCELLED: {
    badge:
      'bg-slate-200/80 text-slate-800 border-slate-300 dark:bg-slate-900/90 dark:text-slate-300 dark:border-slate-600/60',
    dot: 'bg-slate-600 dark:bg-slate-400',
  },
  DESTROYED: {
    badge:
      'bg-[#0F2744] text-white border-[#C32B83]/60 dark:bg-[#07111F] dark:text-[#F7B7D4] dark:border-[#F7B7D4]/45',
    dot: 'bg-[#F472B6]',
  },
};

export function StatusPill({ status, size = 'sm', className = '' }: StatusPillProps) {
  const { locale } = useLanguage();
  const known = status in STATUS_STYLE_MAP;
  const label = getStatusLabel(status, locale);
  const style = known
    ? STATUS_STYLE_MAP[status as WorkflowStatus]
    : STATUS_STYLE_MAP.DRAFT;

  const sizeClass =
    size === 'md'
      ? 'px-3 py-1 text-xs font-semibold gap-2'
      : 'px-2.5 py-0.5 text-xs font-semibold gap-1.5';

  return (
    <span
      data-status={status}
      className={`inline-flex items-center whitespace-nowrap rounded-full border leading-tight ${sizeClass} ${style.badge} ${className}`}
    >
      <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${style.dot}`} aria-hidden="true" />
      <span>{label}</span>
    </span>
  );
}
