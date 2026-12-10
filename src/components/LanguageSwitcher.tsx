'use client';

import React from 'react';
import { Globe } from 'lucide-react';
import { useLanguage } from '@/components/LanguageProvider';

export function LanguageSwitcher({ className = '' }: { className?: string }) {
  const { locale, toggleLocale } = useLanguage();

  return (
    <button
      type="button"
      data-testid="language-switcher"
      onClick={toggleLocale}
      aria-label={
        locale === 'th' ? 'สลับภาษาเป็นอังกฤษ (EN)' : 'Switch language to Thai (TH)'
      }
      title={locale === 'th' ? 'Switch to English (EN)' : 'สลับเป็นภาษาไทย (TH)'}
      className={`dp-btn-secondary inline-flex items-center gap-1.5 rounded-xl px-2.5 py-1.5 text-xs font-semibold ${className}`}
    >
      <Globe className="h-3.5 w-3.5 shrink-0 text-[var(--dp-accent)]" aria-hidden="true" />
      <span className="inline-flex items-center gap-1">
        <span
          className={`rounded-md px-1 py-0.5 leading-none transition ${
            locale === 'th'
              ? 'bg-[#0D9488]/15 font-bold text-[var(--dp-accent-strong)] dark:bg-[#14B8A6]/20'
              : 'text-[var(--dp-text-muted)]'
          }`}
        >
          TH
        </span>
        <span className="text-[var(--dp-text-muted)] opacity-50" aria-hidden="true">
          /
        </span>
        <span
          className={`rounded-md px-1 py-0.5 leading-none transition ${
            locale === 'en'
              ? 'bg-[#0D9488]/15 font-bold text-[var(--dp-accent-strong)] dark:bg-[#14B8A6]/20'
              : 'text-[var(--dp-text-muted)]'
          }`}
        >
          EN
        </span>
      </span>
    </button>
  );
}
