'use client';

import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Calendar, ChevronLeft, ChevronRight } from 'lucide-react';
import { useLanguage } from '@/components/LanguageProvider';
import { formatBuddhistDate, parseBuddhistDateToIso, todayBangkokIso } from '@/lib/dates';
import {
  CALENDAR_MONTHS_EN,
  CALENDAR_MONTHS_TH,
  CALENDAR_WEEKDAYS_EN,
  CALENDAR_WEEKDAYS_TH,
} from '@/lib/i18n';

const BUDDHIST_OFFSET = 543;

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function parseIsoParts(iso: string): { year: number; month: number; day: number } | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso.trim());
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  if (!Number.isInteger(year) || month < 1 || month > 12 || day < 1 || day > 31) {
    return null;
  }
  const probe = new Date(Date.UTC(year, month - 1, day));
  if (
    probe.getUTCFullYear() !== year ||
    probe.getUTCMonth() !== month - 1 ||
    probe.getUTCDate() !== day
  ) {
    return null;
  }
  return { year, month, day };
}

function toIsoString(year: number, month: number, day: number): string {
  return `${String(year).padStart(4, '0')}-${pad2(month)}-${pad2(day)}`;
}

function daysInUtcMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

interface BuddhistCalendarPopoverProps {
  selectedIso: string;
  align?: 'left' | 'right';
  containerRef: React.RefObject<HTMLDivElement | null>;
  onSelectIso: (iso: string) => void;
  onClose: () => void;
}

function BuddhistCalendarPopover({
  selectedIso,
  align = 'left',
  containerRef,
  onSelectIso,
  onClose,
}: BuddhistCalendarPopoverProps) {
  const { locale, t } = useLanguage();
  const todayIso = useMemo(() => todayBangkokIso(), []);
  const todayParts = useMemo(
    () => parseIsoParts(todayIso) ?? { year: 2026, month: 12, day: 9 },
    [todayIso]
  );

  const initialAnchor = useMemo(
    () => parseIsoParts(selectedIso) ?? todayParts,
    [selectedIso, todayParts]
  );

  const [viewYear, setViewYear] = useState<number>(initialAnchor.year);
  const [viewMonth, setViewMonth] = useState<number>(initialAnchor.month);

  useEffect(() => {
    const nextAnchor = parseIsoParts(selectedIso);
    if (nextAnchor) {
      setViewYear(nextAnchor.year);
      setViewMonth(nextAnchor.month);
    }
  }, [selectedIso]);

  useEffect(() => {
    const handleMouseDown = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        onClose();
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    document.addEventListener('mousedown', handleMouseDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleMouseDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [containerRef, onClose]);

  const yearOptions = useMemo(() => {
    const minYear = Math.min(todayParts.year - 30, viewYear);
    const maxYear = Math.max(todayParts.year + 20, viewYear);
    const list: number[] = [];
    for (let y = minYear; y <= maxYear; y++) {
      list.push(y);
    }
    return list;
  }, [todayParts.year, viewYear]);

  const firstWeekday = new Date(Date.UTC(viewYear, viewMonth - 1, 1)).getUTCDay();
  const totalDays = daysInUtcMonth(viewYear, viewMonth);

  const months = locale === 'en' ? CALENDAR_MONTHS_EN : CALENDAR_MONTHS_TH;
  const weekdays = locale === 'en' ? CALENDAR_WEEKDAYS_EN : CALENDAR_WEEKDAYS_TH;

  const handlePrevMonth = () => {
    if (viewMonth === 1) {
      setViewYear((y) => y - 1);
      setViewMonth(12);
    } else {
      setViewMonth((m) => m - 1);
    }
  };

  const handleNextMonth = () => {
    if (viewMonth === 12) {
      setViewYear((y) => y + 1);
      setViewMonth(1);
    } else {
      setViewMonth((m) => m + 1);
    }
  };

  const handleDaySelect = (iso: string) => {
    onSelectIso(iso);
    onClose();
  };

  return (
    <div
      role="dialog"
      aria-label={t('ปฏิทินเลือกวันที่ (พ.ศ.)', 'Buddhist Era Date Picker (B.E.)')}
      className={`dp-glass-elevated absolute top-full z-50 mt-1.5 w-[288px] rounded-2xl p-3 shadow-xl ${
        align === 'right' ? 'right-0' : 'left-0'
      }`}
    >
      <div className="flex items-center justify-between gap-1.5">
        <button
          type="button"
          onClick={handlePrevMonth}
          aria-label={t('เดือนก่อนหน้า', 'Previous month')}
          className="dp-btn-secondary flex h-7 w-7 shrink-0 items-center justify-center rounded-lg"
        >
          <ChevronLeft className="h-4 w-4" aria-hidden="true" />
        </button>

        <div className="flex min-w-0 flex-1 items-center justify-center gap-1">
          <select
            aria-label={t('เลือกเดือน', 'Select month')}
            value={viewMonth}
            onChange={(e) => setViewMonth(Number(e.target.value))}
            className="dp-input min-w-0 flex-1 rounded-lg px-1.5 py-1 text-xs font-semibold"
          >
            {months.map((name, idx) => (
              <option key={name} value={idx + 1}>
                {name}
              </option>
            ))}
          </select>

          <select
            aria-label={t('เลือกปี พ.ศ.', 'Select B.E. year')}
            value={viewYear}
            onChange={(e) => setViewYear(Number(e.target.value))}
            className="dp-input dp-tabular rounded-lg px-1.5 py-1 text-xs font-semibold"
          >
            {yearOptions.map((ceYear) => (
              <option key={ceYear} value={ceYear}>
                {t(`พ.ศ. ${ceYear + BUDDHIST_OFFSET}`, `B.E. ${ceYear + BUDDHIST_OFFSET}`)}
              </option>
            ))}
          </select>
        </div>

        <button
          type="button"
          onClick={handleNextMonth}
          aria-label={t('เดือนถัดไป', 'Next month')}
          className="dp-btn-secondary flex h-7 w-7 shrink-0 items-center justify-center rounded-lg"
        >
          <ChevronRight className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>

      <div className="mt-2.5 grid grid-cols-7 gap-1 text-center">
        {weekdays.map((wd) => (
          <div key={wd} className="py-1 text-xs font-bold text-[var(--dp-text-muted)]">
            {wd}
          </div>
        ))}

        {Array.from({ length: firstWeekday }).map((_, idx) => (
          <span key={`empty-${idx}`} aria-hidden="true" className="h-8" />
        ))}

        {Array.from({ length: totalDays }).map((_, idx) => {
          const dayNum = idx + 1;
          const iso = toIsoString(viewYear, viewMonth, dayNum);
          const beLabel = `${pad2(dayNum)}/${pad2(viewMonth)}/${viewYear + BUDDHIST_OFFSET}`;
          const isSelected = selectedIso === iso;
          const isToday = todayIso === iso;

          let cellClass = 'text-[var(--dp-text-primary)] hover:bg-[var(--dp-surface-hover)]';
          if (isSelected) {
            cellClass =
              'bg-[#0D9488] font-bold text-white shadow-sm hover:bg-[#0F766E] dark:bg-[#14B8A6] dark:text-[#07111F] dark:hover:bg-[#2DD4BF]';
          } else if (isToday) {
            cellClass =
              'font-bold text-[var(--dp-accent-strong)] ring-1 ring-[#0D9488]/65 hover:bg-[var(--dp-surface-hover)] dark:ring-[#2DD4BF]/60';
          }

          return (
            <button
              key={iso}
              type="button"
              onClick={() => handleDaySelect(iso)}
              aria-label={t(`เลือกวันที่ ${beLabel}`, `Select date ${beLabel}`)}
              aria-pressed={isSelected}
              className={`dp-tabular flex h-8 w-full items-center justify-center rounded-lg text-xs transition ${cellClass}`}
            >
              {dayNum}
            </button>
          );
        })}
      </div>

      <div className="mt-2.5 flex items-center justify-between border-t border-[var(--dp-glass-border)] pt-2">
        <button
          type="button"
          onClick={() => handleDaySelect(todayIso)}
          className="rounded-lg px-2.5 py-1 text-xs font-semibold text-[var(--dp-accent-strong)] hover:bg-[var(--dp-surface-hover)]"
        >
          {t('วันนี้', 'Today')}
        </button>
        <button
          type="button"
          onClick={() => handleDaySelect('')}
          className="rounded-lg px-2.5 py-1 text-xs font-semibold text-[var(--dp-text-muted)] hover:bg-[var(--dp-danger-soft)] hover:text-[var(--dp-danger)]"
        >
          {t('ล้างค่า', 'Clear')}
        </button>
      </div>
    </div>
  );
}

export interface BuddhistDateInputProps {
  id?: string;
  name?: string;
  label?: string;
  valueIso: string;
  onChangeIso: (isoDate: string) => void;
  required?: boolean;
  disabled?: boolean;
  placeholder?: string;
  error?: string | null;
  helperText?: string;
  align?: 'left' | 'right';
  className?: string;
}

export function BuddhistDateInput({
  id,
  name,
  label,
  valueIso,
  onChangeIso,
  required = false,
  disabled = false,
  placeholder,
  error = null,
  helperText,
  align = 'left',
  className = '',
}: BuddhistDateInputProps) {
  const { t } = useLanguage();
  const autoId = useId();
  const inputId = id ?? autoId;
  const containerRef = useRef<HTMLDivElement>(null);

  const [text, setText] = useState<string>(() => (valueIso ? formatBuddhistDate(valueIso) : ''));
  const [internalError, setInternalError] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const lastSyncedIsoRef = useRef<string>(valueIso);

  useEffect(() => {
    if (valueIso !== lastSyncedIsoRef.current) {
      lastSyncedIsoRef.current = valueIso;
      setText(valueIso ? formatBuddhistDate(valueIso) : '');
      setInternalError(null);
    }
  }, [valueIso]);

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const raw = e.target.value;
    setText(raw);

    const trimmed = raw.trim();
    if (!trimmed) {
      setInternalError(null);
      lastSyncedIsoRef.current = '';
      onChangeIso('');
      return;
    }

    const parsedIso = parseBuddhistDateToIso(trimmed);
    if (parsedIso) {
      setInternalError(null);
      lastSyncedIsoRef.current = parsedIso;
      onChangeIso(parsedIso);
    } else {
      setInternalError(
        t('รูปแบบวันที่ไม่ถูกต้อง (ตัวอย่าง 09/12/2569)', 'Invalid date format (e.g. 09/12/2569)')
      );
      lastSyncedIsoRef.current = '';
      onChangeIso('');
    }
  };

  const handleBlur = () => {
    const trimmed = text.trim();
    if (!trimmed) {
      return;
    }
    const parsedIso = parseBuddhistDateToIso(trimmed);
    if (parsedIso) {
      setText(formatBuddhistDate(parsedIso));
      setInternalError(null);
    }
  };

  const handleCalendarSelect = (iso: string) => {
    setInternalError(null);
    lastSyncedIsoRef.current = iso;
    setText(iso ? formatBuddhistDate(iso) : '');
    onChangeIso(iso);
  };

  const activeError = error || internalError;
  const resolvedSelectedIso = valueIso || parseBuddhistDateToIso(text) || '';
  const resolvedPlaceholder = placeholder ?? t('DD/MM/BBBB เช่น 09/12/2569', 'DD/MM/BBBB e.g. 09/12/2569');

  return (
    <div className={className}>
      {label && (
        <label
          htmlFor={inputId}
          className="mb-1.5 block text-xs font-semibold text-[var(--dp-text-primary)]"
        >
          <span>{label}</span>
          {required && <span className="ml-1 text-[var(--dp-danger)]">*</span>}
        </label>
      )}

      <div ref={containerRef} className="relative flex items-center">
        <button
          type="button"
          disabled={disabled}
          onClick={() => !disabled && setOpen((v) => !v)}
          aria-label={t('เปิดปฏิทินเลือกวันที่', 'Open calendar picker')}
          aria-expanded={open}
          title={t('เลือกจากปฏิทิน', 'Pick from calendar')}
          className={`absolute left-2 z-10 flex h-7 w-7 items-center justify-center rounded-lg text-[var(--dp-accent)] transition hover:bg-[var(--dp-surface-hover)] ${
            disabled ? 'cursor-not-allowed opacity-50' : ''
          }`}
        >
          <Calendar className="h-4 w-4" aria-hidden="true" />
        </button>

        <input
          id={inputId}
          name={name}
          type="text"
          inputMode="numeric"
          value={text}
          onChange={handleChange}
          onBlur={handleBlur}
          disabled={disabled}
          placeholder={resolvedPlaceholder}
          aria-invalid={Boolean(activeError)}
          className={`dp-input dp-tabular w-full rounded-xl py-2.5 pl-10 pr-14 text-base sm:text-sm ${
            activeError ? 'border-[#C32B83]' : ''
          } ${disabled ? 'cursor-not-allowed opacity-65' : ''}`}
        />
        <span className="pointer-events-none absolute right-3 rounded-lg bg-slate-200/80 px-2 py-0.5 text-xs font-bold text-[var(--dp-text-secondary)] dark:bg-white/10">
          {t('พ.ศ.', 'B.E.')}
        </span>

        {open && !disabled && (
          <BuddhistCalendarPopover
            selectedIso={resolvedSelectedIso}
            align={align}
            containerRef={containerRef}
            onSelectIso={handleCalendarSelect}
            onClose={() => setOpen(false)}
          />
        )}
      </div>

      {activeError ? (
        <p className="mt-1 px-1 text-xs font-medium text-[var(--dp-danger)]">{activeError}</p>
      ) : helperText ? (
        <p className="mt-1 px-1 text-xs text-[var(--dp-text-muted)]">{helperText}</p>
      ) : null}
    </div>
  );
}

export interface BuddhistDateFilterInputProps {
  value: string;
  onChange: (nextText: string) => void;
  placeholder?: string;
  ariaLabel?: string;
  invalid?: boolean;
  disabled?: boolean;
  align?: 'left' | 'right';
  className?: string;
}

export function BuddhistDateFilterInput({
  value,
  onChange,
  placeholder = 'DD/MM/BBBB',
  ariaLabel,
  invalid = false,
  disabled = false,
  align = 'left',
  className = '',
}: BuddhistDateFilterInputProps) {
  const { t } = useLanguage();
  const containerRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);

  const selectedIso = parseBuddhistDateToIso(value) ?? '';

  return (
    <div ref={containerRef} className={`relative flex items-center ${className}`}>
      <button
        type="button"
        disabled={disabled}
        onClick={() => !disabled && setOpen((v) => !v)}
        aria-label={t('เปิดปฏิทินเลือกวันที่', 'Open calendar picker')}
        aria-expanded={open}
        title={t('เลือกจากปฏิทิน', 'Pick from calendar')}
        className={`absolute left-1.5 z-10 flex h-7 w-7 items-center justify-center rounded-lg text-[var(--dp-accent)] transition hover:bg-[var(--dp-surface-hover)] ${
          disabled ? 'cursor-not-allowed opacity-50' : ''
        }`}
      >
        <Calendar className="h-3.5 w-3.5" aria-hidden="true" />
      </button>

      <input
        type="text"
        inputMode="numeric"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        aria-label={ariaLabel}
        aria-invalid={invalid}
        disabled={disabled}
        className={`dp-input dp-tabular w-full rounded-xl py-2.5 pl-9 pr-3 text-base sm:text-sm ${
          invalid ? 'border-[#C32B83]' : ''
        } ${disabled ? 'cursor-not-allowed opacity-65' : ''}`}
      />

      {open && !disabled && (
        <BuddhistCalendarPopover
          selectedIso={selectedIso}
          align={align}
          containerRef={containerRef}
          onSelectIso={(iso) => onChange(iso ? formatBuddhistDate(iso) : '')}
          onClose={() => setOpen(false)}
        />
      )}
    </div>
  );
}
