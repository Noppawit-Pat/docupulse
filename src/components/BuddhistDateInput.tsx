'use client';

import React, { useEffect, useId, useRef, useState } from 'react';
import { Calendar } from 'lucide-react';
import { formatBuddhistDate, parseBuddhistDateToIso } from '@/lib/dates';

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
  placeholder = 'DD/MM/BBBB เช่น 09/12/2569',
  error = null,
  helperText,
  className = '',
}: BuddhistDateInputProps) {
  const autoId = useId();
  const inputId = id ?? autoId;

  const [text, setText] = useState<string>(() => (valueIso ? formatBuddhistDate(valueIso) : ''));
  const [internalError, setInternalError] = useState<string | null>(null);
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
      setInternalError('รูปแบบวันที่ไม่ถูกต้อง (ตัวอย่าง 09/12/2569)');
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

  const activeError = error || internalError;

  return (
    <div className={className}>
      {label && (
        <label
          htmlFor={inputId}
          className="mb-1.5 block text-xs font-semibold text-[#142B46] dark:text-[#E8EDF2]"
        >
          <span>{label}</span>
          {required && <span className="ml-1 text-[#C32B83]">*</span>}
        </label>
      )}

      <div className="relative flex items-center">
        <Calendar
          aria-hidden="true"
          className="pointer-events-none absolute left-3.5 h-4 w-4 text-[#12A6A0]"
        />
        <input
          id={inputId}
          name={name}
          type="text"
          inputMode="numeric"
          value={text}
          onChange={handleChange}
          onBlur={handleBlur}
          disabled={disabled}
          placeholder={placeholder}
          aria-invalid={Boolean(activeError)}
          className={`dp-input dp-tabular w-full rounded-2xl py-2.5 pl-10 pr-14 text-sm ${
            activeError ? 'border-[#C32B83]' : ''
          } ${disabled ? 'cursor-not-allowed opacity-65' : ''}`}
        />
        <span className="pointer-events-none absolute right-3 rounded-lg bg-[#142B46]/8 px-2 py-0.5 text-[10.5px] font-bold text-[#39516E] dark:bg-white/10 dark:text-[#9DB2C7]">
          พ.ศ.
        </span>
      </div>

      {activeError ? (
        <p className="mt-1 px-1 text-[11.5px] font-medium text-[#C32B83] dark:text-[#F7B7D4]">
          {activeError}
        </p>
      ) : helperText ? (
        <p className="mt-1 px-1 text-[11px] text-[#5C738D] dark:text-[#9DB2C7]">{helperText}</p>
      ) : null}
    </div>
  );
}
