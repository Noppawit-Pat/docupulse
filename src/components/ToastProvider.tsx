'use client';

import React, { createContext, useCallback, useContext, useState } from 'react';
import { AlertTriangle, CheckCircle2, Info, X, XCircle } from 'lucide-react';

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

const VARIANT_STYLES: Record<ToastVariant, { border: string; iconClass: string; Icon: typeof Info }> = {
  success: {
    border: 'border-[#12A6A0]/45',
    iconClass: 'text-[#12A6A0]',
    Icon: CheckCircle2,
  },
  error: {
    border: 'border-[#C32B83]/50',
    iconClass: 'text-[#C32B83]',
    Icon: XCircle,
  },
  warning: {
    border: 'border-amber-500/45',
    iconClass: 'text-amber-600 dark:text-amber-400',
    Icon: AlertTriangle,
  },
  info: {
    border: 'border-[#2E6BC6]/45',
    iconClass: 'text-[#2E6BC6] dark:text-[#68A2F7]',
    Icon: Info,
  },
};

export function ToastProvider({ children }: { children: React.ReactNode }) {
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
              <Icon className={`mt-0.5 h-5 w-5 shrink-0 ${style.iconClass}`} />
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold text-[#142B46] dark:text-white">{item.title}</p>
                {item.description && (
                  <p className="mt-0.5 text-xs text-[#415873] dark:text-[#E8EDF2]">
                    {item.description}
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={() => dismissToast(item.id)}
                aria-label="ปิดการแจ้งเตือน"
                className="rounded-lg p-1 text-[#5C738D] transition hover:bg-[#142B46]/5 hover:text-[#142B46] dark:text-[#9DB2C7] dark:hover:bg-white/10 dark:hover:text-white"
              >
                <X className="h-4 w-4" />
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
