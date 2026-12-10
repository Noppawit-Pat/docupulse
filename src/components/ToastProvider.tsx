'use client';

import React, { createContext, useCallback, useContext, useState } from 'react';
import { AlertTriangle, CheckCircle2, Info, X, XCircle } from 'lucide-react';
import { useLanguage } from '@/components/LanguageProvider';

export type ToastVariant = 'success' | 'error' | 'info' | 'warning';

export interface ToastInput {
  title: string;
  description?: string;
  variant?: ToastVariant;
  durationMs?: number;
}

interface ToastItem extends Required<Pick<ToastInput, 'title' | 'variant'>> {
  id: string;
  description?: string;
}

interface ToastContextValue {
  showToast: (input: ToastInput) => void;
  dismissToast: (id: string) => void;
}

const ToastContext = createContext<ToastContextValue>({
  showToast: () => {},
  dismissToast: () => {},
});

const VARIANT_STYLES: Record<
  ToastVariant,
  { border: string; iconWrap: string; Icon: typeof Info }
> = {
  success: {
    border: 'border-[#0D9488]/35 dark:border-[#2DD4BF]/35',
    iconWrap: 'bg-[#0D9488]/12 text-[#0F766E] dark:bg-[#14B8A6]/20 dark:text-[#2DD4BF]',
    Icon: CheckCircle2,
  },
  error: {
    border: 'border-[#C32B83]/40 dark:border-[#F7B7D4]/35',
    iconWrap: 'bg-[#C32B83]/12 text-[#BE185D] dark:bg-[#C32B83]/25 dark:text-[#F7B7D4]',
    Icon: XCircle,
  },
  warning: {
    border: 'border-amber-500/40 dark:border-amber-400/35',
    iconWrap: 'bg-amber-500/15 text-amber-700 dark:bg-amber-500/20 dark:text-amber-300',
    Icon: AlertTriangle,
  },
  info: {
    border: 'border-[#2563EB]/35 dark:border-blue-400/35',
    iconWrap: 'bg-[#2563EB]/12 text-[#1D4ED8] dark:bg-blue-500/20 dark:text-blue-300',
    Icon: Info,
  },
};

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const { t } = useLanguage();
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const showToast = useCallback(
    ({ title, description, variant = 'info', durationMs = 4500 }: ToastInput) => {
      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      setToasts((prev) => [...prev.slice(-3), { id, title, description, variant }]);
      if (durationMs > 0 && typeof window !== 'undefined') {
        window.setTimeout(() => {
          setToasts((prev) => prev.filter((item) => item.id !== id));
        }, durationMs);
      }
    },
    []
  );

  return (
    <ToastContext.Provider value={{ showToast, dismissToast }}>
      {children}
      <div
        aria-live="polite"
        aria-atomic="true"
        className="pointer-events-none fixed right-4 top-4 z-50 flex w-full max-w-sm flex-col gap-2.5 sm:right-6 sm:top-6"
      >
        {toasts.map((item) => {
          const style = VARIANT_STYLES[item.variant];
          const Icon = style.Icon;
          return (
            <div
              key={item.id}
              role="status"
              className={`dp-glass-elevated pointer-events-auto flex items-start gap-3 rounded-2xl border p-3.5 transition-all ${style.border}`}
            >
              <span
                className={`mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl ${style.iconWrap}`}
              >
                <Icon className="h-4 w-4" aria-hidden="true" />
              </span>
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold text-[var(--dp-text-primary)]">{item.title}</p>
                {item.description && (
                  <p className="mt-0.5 text-xs leading-relaxed text-[var(--dp-text-secondary)]">
                    {item.description}
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={() => dismissToast(item.id)}
                aria-label={t('ปิดการแจ้งเตือน', 'Dismiss notification')}
                className="rounded-lg p-1 text-[var(--dp-text-muted)] transition hover:bg-[var(--dp-surface-hover)] hover:text-[var(--dp-text-primary)]"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          );
        })}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast(): ToastContextValue {
  return useContext(ToastContext);
}
