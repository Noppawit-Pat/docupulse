'use client';

import React from 'react';

export interface DocuPulseLogoProps {
  collapsed?: boolean;
  showText?: boolean;
  showSubtitle?: boolean;
  size?: 'sm' | 'md' | 'lg';
}

const SIZE_CLASSES: Record<'sm' | 'md' | 'lg', string> = {
  sm: 'h-8 w-8',
  md: 'h-9 w-9',
  lg: 'h-11 w-11',
};

export function DocuPulseLogo({
  collapsed = false,
  showText = true,
  showSubtitle = true,
  size = 'md',
}: DocuPulseLogoProps) {
  return (
    <div className="flex min-w-0 max-w-full items-center gap-2.5 select-none">
      <svg
        viewBox="0 0 40 40"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        className={`${SIZE_CLASSES[size]} shrink-0 drop-shadow-sm`}
        aria-hidden="true"
      >
        <rect x="1.5" y="1.5" width="37" height="37" rx="10" fill="#0F2744" />
        <rect
          x="1.5"
          y="1.5"
          width="37"
          height="37"
          rx="10"
          stroke="#2DD4BF"
          strokeOpacity="0.35"
          strokeWidth="1.2"
        />

        <path
          d="M12.5 8.5H23.2L28.5 13.8V29.5C28.5 30.6046 27.6046 31.5 26.5 31.5H12.5C11.3954 31.5 10.5 30.6046 10.5 29.5V10.5C10.5 9.39543 11.3954 8.5 12.5 8.5Z"
          stroke="#E2E8F0"
          strokeWidth="1.8"
          strokeLinejoin="round"
        />
        <path
          d="M23 8.5V14H28.5"
          stroke="#E2E8F0"
          strokeWidth="1.6"
          strokeLinecap="round"
          strokeLinejoin="round"
        />

        <path
          d="M13 21.5H16.2L18 17.3L20.4 25.5L22.5 19.6L24 21.5H26.4"
          stroke="#2DD4BF"
          strokeWidth="2.1"
          strokeLinecap="round"
          strokeLinejoin="round"
        />

        <circle cx="26.5" cy="21.5" r="2.1" fill="#C32B83" />
      </svg>

      {!collapsed && showText && (
        <div className="min-w-0 leading-tight">
          <div className="text-[17px] font-extrabold tracking-tight text-[var(--dp-text-primary)]">
            DocuPulse
          </div>
          {showSubtitle && (
            <div className="truncate text-xs font-medium text-[var(--dp-text-muted)]">
              Quality Document Control
            </div>
          )}
        </div>
      )}
    </div>
  );
}
