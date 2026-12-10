'use client';

import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { LOCALE_STORAGE_KEY, type AppLocale } from '@/lib/i18n';

interface LanguageContextValue {
  locale: AppLocale;
  setLocale: (next: AppLocale) => void;
  toggleLocale: () => void;
  t: (th: string, en: string) => string;
}

const LanguageContext = createContext<LanguageContextValue>({
  locale: 'th',
  setLocale: () => {},
  toggleLocale: () => {},
  t: (th) => th,
});

function applyLocaleToDocument(locale: AppLocale): void {
  if (typeof document !== 'undefined') {
    document.documentElement.lang = locale;
    document.documentElement.setAttribute('data-locale', locale);
  }
}

export function LanguageProvider({ children }: { children: React.ReactNode }) {
  const [locale, setLocaleState] = useState<AppLocale>('th');

  useEffect(() => {
    let initial: AppLocale = 'th';
    try {
      const stored = window.localStorage.getItem(LOCALE_STORAGE_KEY);
      if (stored === 'en' || stored === 'th') {
        initial = stored;
      }
    } catch {
      initial = 'th';
    }
    setLocaleState(initial);
    applyLocaleToDocument(initial);
  }, []);

  const setLocale = useCallback((next: AppLocale) => {
    setLocaleState(next);
    applyLocaleToDocument(next);
    try {
      window.localStorage.setItem(LOCALE_STORAGE_KEY, next);
    } catch {
      // Ignore storage access restrictions
    }
  }, []);

  const toggleLocale = useCallback(() => {
    setLocaleState((prev) => {
      const next: AppLocale = prev === 'th' ? 'en' : 'th';
      applyLocaleToDocument(next);
      try {
        window.localStorage.setItem(LOCALE_STORAGE_KEY, next);
      } catch {
        // Ignore storage access restrictions
      }
      return next;
    });
  }, []);

  const t = useCallback(
    (th: string, en: string) => (locale === 'en' ? en : th),
    [locale]
  );

  return (
    <LanguageContext.Provider value={{ locale, setLocale, toggleLocale, t }}>
      {children}
    </LanguageContext.Provider>
  );
}

export function useLanguage(): LanguageContextValue {
  return useContext(LanguageContext);
}
