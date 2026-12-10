'use client';

import React from 'react';
import { Check, ChevronRight } from 'lucide-react';
import { useLanguage } from '@/components/LanguageProvider';
import { STATUS_LABELS_TH, type WorkflowStatus } from '@/lib/domain';
import { getStatusLabel } from '@/lib/i18n';

export const MAIN_WORKFLOW_STEPS: readonly WorkflowStatus[] = [
  'DRAFT',
  'PENDING_REVIEW',
  'REVIEWED',
  'PENDING_APPROVED',
  'APPROVED',
  'ACTIVE',
  'CANCELLED',
  'DESTROYED',
];

export const BRANCH_WORKFLOW_STATUSES: readonly WorkflowStatus[] = ['REJECTED'];

export interface WorkflowStatusBarProps {
  status: WorkflowStatus | string;
  className?: string;
}

type StepState = 'current' | 'completed' | 'upcoming';

const CURRENT_STYLE_MAP: Record<WorkflowStatus, { pill: string; dot: string }> = {
  DRAFT: {
    pill: 'bg-[#0F2744] text-white border-[#0F2744] ring-2 ring-[#0F2744]/20 shadow-sm dark:bg-slate-100 dark:text-[#07111F] dark:border-white dark:ring-white/25',
    dot: 'bg-white dark:bg-[#07111F]',
  },
  PENDING_REVIEW: {
    pill: 'bg-amber-600 text-white border-amber-700 ring-2 ring-amber-400/35 shadow-sm dark:bg-amber-400 dark:text-[#07111F] dark:border-amber-300 dark:ring-amber-400/35',
    dot: 'bg-white dark:bg-[#07111F]',
  },
  REVIEWED: {
    pill: 'bg-[#2563EB] text-white border-[#2563EB] ring-2 ring-[#2563EB]/25 shadow-sm dark:bg-blue-500 dark:text-white dark:border-blue-300 dark:ring-blue-400/40',
    dot: 'bg-white',
  },
  PENDING_APPROVED: {
    pill: 'bg-[#BE185D] text-white border-[#BE185D] ring-2 ring-[#C32B83]/25 shadow-sm dark:bg-[#C32B83] dark:text-white dark:border-[#F7B7D4] dark:ring-[#C32B83]/40',
    dot: 'bg-white',
  },
  APPROVED: {
    pill: 'bg-[#0F766E] text-white border-[#0F766E] ring-2 ring-[#14B8A6]/30 shadow-sm dark:bg-[#0D9488] dark:text-white dark:border-[#2DD4BF] dark:ring-[#2DD4BF]/35',
    dot: 'bg-white',
  },
  ACTIVE: {
    pill: 'bg-gradient-to-r from-[#0D9488] to-[#0F766E] text-white border-[#0F766E] ring-2 ring-[#0D9488]/30 shadow-sm dark:from-[#14B8A6] dark:to-[#2DD4BF] dark:text-[#07111F] dark:border-[#2DD4BF] dark:ring-[#2DD4BF]/40',
    dot: 'bg-white dark:bg-[#07111F]',
  },
  REJECTED: {
    pill: 'bg-[#BE185D] text-white border-[#BE185D] ring-2 ring-[#C32B83]/25 shadow-sm dark:bg-[#C32B83] dark:text-white dark:border-[#F7B7D4] dark:ring-[#C32B83]/40',
    dot: 'bg-white',
  },
  CANCELLED: {
    pill: 'bg-slate-700 text-white border-slate-800 ring-2 ring-slate-500/25 shadow-sm dark:bg-slate-600 dark:text-white dark:border-slate-400 dark:ring-slate-400/25',
    dot: 'bg-white',
  },
  DESTROYED: {
    pill: 'bg-[#0F2744] text-white border-[#C32B83] ring-2 ring-[#C32B83]/35 shadow-sm dark:bg-[#07111F] dark:text-[#F7B7D4] dark:border-[#F7B7D4] dark:ring-[#C32B83]/45',
    dot: 'bg-[#F472B6]',
  },
};

function getStepState(step: WorkflowStatus, currentStatus: WorkflowStatus | string): StepState {
  if (step === currentStatus) return 'current';
  if (currentStatus === 'REJECTED') {
    return step === 'DRAFT' ? 'completed' : 'upcoming';
  }
  const currentIdx = MAIN_WORKFLOW_STEPS.indexOf(currentStatus as WorkflowStatus);
  const stepIdx = MAIN_WORKFLOW_STEPS.indexOf(step);
  if (currentIdx >= 0 && stepIdx >= 0 && stepIdx < currentIdx) {
    return 'completed';
  }
  return 'upcoming';
}

function StepBadge({
  step,
  state,
  label,
}: {
  step: WorkflowStatus;
  state: StepState;
  label: string;
}) {
  if (state === 'current') {
    const activeStyle = CURRENT_STYLE_MAP[step];
    return (
      <span
        data-status={step}
        data-step-state="current"
        aria-current="step"
        className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border px-3 py-1 text-xs font-bold leading-tight transition ${activeStyle.pill}`}
      >
        <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${activeStyle.dot}`} aria-hidden="true" />
        <span>{label}</span>
      </span>
    );
  }

  if (state === 'completed') {
    return (
      <span
        data-status={step}
        data-step-state="completed"
        className="inline-flex items-center gap-1 whitespace-nowrap rounded-full border border-[#0D9488]/30 bg-[#0D9488]/10 px-2.5 py-0.5 text-xs font-semibold leading-tight text-[#0F766E] dark:border-[#2DD4BF]/30 dark:bg-[#14B8A6]/15 dark:text-[#2DD4BF]"
      >
        <Check className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        <span>{label}</span>
      </span>
    );
  }

  return (
    <span
      data-status={step}
      data-step-state="upcoming"
      className="inline-flex items-center whitespace-nowrap rounded-full border border-transparent px-2.5 py-0.5 text-xs font-medium leading-tight text-[var(--dp-text-muted)]"
    >
      <span>{label}</span>
    </span>
  );
}

export function WorkflowStatusBar({ status, className = '' }: WorkflowStatusBarProps) {
  const { locale, t } = useLanguage();
  const isKnown = status in STATUS_LABELS_TH;

  return (
    <nav
      aria-label={t('สถานะเอกสารทั้งหมด', 'All document workflow statuses')}
      className={`dp-glass-subtle flex flex-wrap items-center gap-1.5 rounded-2xl px-3.5 py-3 ${className}`}
    >
      {MAIN_WORKFLOW_STEPS.map((step, idx) => {
        const state = getStepState(step, status);
        const arrowHighlight = state === 'completed';
        return (
          <React.Fragment key={step}>
            <StepBadge step={step} state={state} label={getStatusLabel(step, locale)} />
            {idx < MAIN_WORKFLOW_STEPS.length - 1 && (
              <ChevronRight
                className={`h-3.5 w-3.5 shrink-0 ${
                  arrowHighlight
                    ? 'text-[var(--dp-accent)]'
                    : 'text-[var(--dp-text-muted)] opacity-50'
                }`}
                aria-hidden="true"
              />
            )}
          </React.Fragment>
        );
      })}

      <span
        className="mx-1 hidden h-4 w-px bg-[var(--dp-glass-border-strong)] sm:inline-block"
        aria-hidden="true"
      />

      {BRANCH_WORKFLOW_STATUSES.map((step) => (
        <StepBadge
          key={step}
          step={step}
          state={getStepState(step, status)}
          label={getStatusLabel(step, locale)}
        />
      ))}

      {!isKnown && (
        <span
          data-status={status}
          data-step-state="current"
          aria-current="step"
          className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border border-[#0F2744] bg-[#0F2744] px-3 py-1 text-xs font-bold leading-tight text-white"
        >
          <span>{status}</span>
        </span>
      )}
    </nav>
  );
}
