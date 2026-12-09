'use client';

import React from 'react';
import { STATUS_LABELS_TH, type WorkflowStatus } from '@/lib/domain';

export interface StatusPillProps {
  status: WorkflowStatus | string;
  size?: 'sm' | 'md';
  className?: string;
}

const STATUS_STYLE_MAP: Record<
  WorkflowStatus,
  { badge: string; dot: string }
> = {
  DRAFT: {
    badge:
      'bg-[#E8EDF2]/80 text-[#39516E] border-[#C6D5E6] dark:bg-white/10 dark:text-[#E8EDF2] dark:border-white/20',
    dot: 'bg-[#5C738D] dark:bg-[#9DB2C7]',
  },
  PENDING_REVIEW: {
    badge:
      'bg-amber-50/95 text-amber-800 border-amber-300/80 dark:bg-amber-500/15 dark:text-amber-200 dark:border-amber-400/35',
    dot: 'bg-amber-500 dark:bg-amber-300',
  },
  REVIEWED: {
    badge:
      'bg-[#2E6BC6]/10 text-[#2E6BC6] border-[#2E6BC6]/30 dark:bg-[#2E6BC6]/25 dark:text-[#9FC2FA] dark:border-[#2E6BC6]/45',
    dot: 'bg-[#2E6BC6] dark:bg-[#7DB0FF]',
  },
  PENDING_APPROVED: {
    badge:
      'bg-[#F7B7D4]/35 text-[#C32B83] border-[#C32B83]/35 dark:bg-[#C32B83]/22 dark:text-[#F7B7D4] dark:border-[#C32B83]/45',
    dot: 'bg-[#C32B83] dark:bg-[#F7B7D4]',
  },
  APPROVED: {
    badge:
      'bg-[#28C8C8]/15 text-[#0B8E8E] border-[#12A6A0]/35 dark:bg-[#28C8C8]/15 dark:text-[#28C8C8] dark:border-[#28C8C8]/40',
    dot: 'bg-[#28C8C8]',
  },
  ACTIVE: {
    badge:
      'bg-[#12A6A0]/14 text-[#0B8E8E] border-[#12A6A0]/45 dark:bg-[#12A6A0]/25 dark:text-[#28C8C8] dark:border-[#28C8C8]/45',
    dot: 'bg-[#12A6A0] dark:bg-[#28C8C8]',
  },
  REJECTED: {
    badge:
      'bg-[#C32B83]/12 text-[#C32B83] border-[#C32B83]/40 dark:bg-[#C32B83]/25 dark:text-[#F7B7D4] dark:border-[#F7B7D4]/35',
    dot: 'bg-[#C32B83] dark:bg-[#F7B7D4]',
  },
  CANCELLED: {
    badge:
      'bg-[#142B46]/8 text-[#415873] border-[#142B46]/20 dark:bg-[#0D1F35]/80 dark:text-[#9DB2C7] dark:border-white/15',
    dot: 'bg-[#415873] dark:bg-[#9DB2C7]',
  },
  DESTROYED: {
    badge:
      'bg-[#142B46] text-white border-[#C32B83]/50 dark:bg-[#091728] dark:text-[#F7B7D4] dark:border-[#C32B83]/55',
    dot: 'bg-[#C32B83]',
  },
};

export function StatusPill({ status, size = 'sm', className = '' }: StatusPillProps) {
  const known = status in STATUS_LABELS_TH;
  const label = known ? STATUS_LABELS_TH[status as WorkflowStatus] : status;
  const style = known
    ? STATUS_STYLE_MAP[status as WorkflowStatus]
    : STATUS_STYLE_MAP.DRAFT;

  const sizeClass =
    size === 'md'
      ? 'px-3 py-1 text-xs font-semibold gap-2'
      : 'px-2.5 py-0.5 text-[11.5px] font-semibold gap-1.5';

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
