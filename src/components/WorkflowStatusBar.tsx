'use client';

import React from 'react';
import { Check, ChevronRight } from 'lucide-react';
import { STATUS_LABELS_TH, type WorkflowStatus } from '@/lib/domain';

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
    pill: 'bg-[#142B46] text-white border-[#142B46] ring-2 ring-[#142B46]/20 shadow-sm dark:bg-[#E8EDF2] dark:text-[#091728] dark:border-white dark:ring-white/25',
    dot: 'bg-white dark:bg-[#091728]',
  },
  PENDING_REVIEW: {
    pill: 'bg-amber-500 text-white border-amber-600 ring-2 ring-amber-400/35 shadow-sm dark:bg-amber-400 dark:text-[#091728] dark:border-amber-300 dark:ring-amber-400/35',
    dot: 'bg-white dark:bg-[#091728]',
  },
  REVIEWED: {
    pill: 'bg-[#2E6BC6] text-white border-[#2E6BC6] ring-2 ring-[#2E6BC6]/25 shadow-sm dark:bg-[#2E6BC6] dark:text-white dark:border-[#7DB0FF] dark:ring-[#2E6BC6]/40',
    dot: 'bg-white',
  },
  PENDING_APPROVED: {
    pill: 'bg-[#C32B83] text-white border-[#C32B83] ring-2 ring-[#C32B83]/25 shadow-sm dark:bg-[#C32B83] dark:text-white dark:border-[#F7B7D4] dark:ring-[#C32B83]/40',
    dot: 'bg-white',
  },
  APPROVED: {
    pill: 'bg-[#0B8E8E] text-white border-[#0B8E8E] ring-2 ring-[#28C8C8]/30 shadow-sm dark:bg-[#12A6A0] dark:text-white dark:border-[#28C8C8] dark:ring-[#28C8C8]/35',
    dot: 'bg-white',
  },
  ACTIVE: {
    pill: 'bg-gradient-to-r from-[#12A6A0] to-[#0B8E8E] text-white border-[#0B8E8E] ring-2 ring-[#12A6A0]/30 shadow-sm dark:from-[#12A6A0] dark:to-[#28C8C8] dark:text-[#091728] dark:border-[#28C8C8] dark:ring-[#28C8C8]/40',
    dot: 'bg-white dark:bg-[#091728]',
  },
  REJECTED: {
    pill: 'bg-[#C32B83] text-white border-[#C32B83] ring-2 ring-[#C32B83]/25 shadow-sm dark:bg-[#C32B83] dark:text-white dark:border-[#F7B7D4] dark:ring-[#C32B83]/40',
    dot: 'bg-white',
  },
  CANCELLED: {
    pill: 'bg-[#39516E] text-white border-[#142B46] ring-2 ring-[#142B46]/20 shadow-sm dark:bg-[#5C738D] dark:text-white dark:border-[#9DB2C7] dark:ring-[#9DB2C7]/25',
    dot: 'bg-white',
  },
  DESTROYED: {
    pill: 'bg-[#142B46] text-white border-[#C32B83] ring-2 ring-[#C32B83]/35 shadow-sm dark:bg-[#091728] dark:text-[#F7B7D4] dark:border-[#C32B83] dark:ring-[#C32B83]/45',
    dot: 'bg-[#C32B83] dark:bg-[#F7B7D4]',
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
}: {
  step: WorkflowStatus;
  state: StepState;
}) {
  const label = STATUS_LABELS_TH[step];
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
        className="inline-flex items-center gap-1 whitespace-nowrap rounded-full border border-[#12A6A0]/30 bg-[#12A6A0]/10 px-2.5 py-0.5 text-[11.5px] font-semibold leading-tight text-[#0B8E8E] dark:border-[#28C8C8]/30 dark:bg-[#12A6A0]/15 dark:text-[#28C8C8]"
      >
        <Check className="h-3 w-3 shrink-0" aria-hidden="true" />
        <span>{label}</span>
      </span>
    );
  }

  return (
    <span
      data-status={step}
      data-step-state="upcoming"
      className="inline-flex items-center whitespace-nowrap rounded-full border border-transparent px-2.5 py-0.5 text-[11.5px] font-medium leading-tight text-[#5C738D]/75 dark:text-[#9DB2C7]/60"
    >
      <span>{label}</span>
    </span>
  );
}

export function WorkflowStatusBar({ status, className = '' }: WorkflowStatusBarProps) {
  const isKnown = status in STATUS_LABELS_TH;

  return (
    <nav
      aria-label="สถานะเอกสารทั้งหมด"
      className={`flex flex-wrap items-center gap-1.5 rounded-2xl border border-[var(--dp-glass-border)] bg-[var(--dp-glass-subtle)] px-3 py-2.5 ${className}`}
    >
      {MAIN_WORKFLOW_STEPS.map((step, idx) => {
        const state = getStepState(step, status);
        const arrowHighlight = state === 'completed';
        return (
          <React.Fragment key={step}>
            <StepBadge step={step} state={state} />
            {idx < MAIN_WORKFLOW_STEPS.length - 1 && (
              <ChevronRight
                className={`h-3.5 w-3.5 shrink-0 ${
                  arrowHighlight
                    ? 'text-[#12A6A0] dark:text-[#28C8C8]'
                    : 'text-[#5C738D]/45 dark:text-[#9DB2C7]/35'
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
        <StepBadge key={step} step={step} state={getStepState(step, status)} />
      ))}

      {!isKnown && (
        <span
          data-status={status}
          data-step-state="current"
          aria-current="step"
          className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border border-[#142B46] bg-[#142B46] px-3 py-1 text-xs font-bold leading-tight text-white"
        >
          <span>{status}</span>
        </span>
      )}
    </nav>
  );
}
