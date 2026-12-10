'use client';

import React, { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  AlertCircle,
  CheckCircle2,
  Circle,
  Eye,
  EyeOff,
  KeyRound,
  ShieldCheck,
  X,
} from 'lucide-react';
import { useToast } from '@/components/ToastProvider';

export interface ChangePasswordModalProps {
  open: boolean;
  onClose: () => void;
  user: {
    fullName: string;
    username: string;
  };
}

export function ChangePasswordModal({ open, onClose, user }: ChangePasswordModalProps) {
  const router = useRouter();
  const { showToast } = useToast();
  const currentInputRef = useRef<HTMLInputElement>(null);
  const openerRef = useRef<HTMLElement | null>(null);
  const wasOpenRef = useRef(false);

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showCurrent, setShowCurrent] = useState(false);
  const [showNew, setShowNew] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (open && !wasOpenRef.current) {
      openerRef.current =
        typeof document !== 'undefined' ? (document.activeElement as HTMLElement | null) : null;
      wasOpenRef.current = true;
      const timer = window.setTimeout(() => {
        currentInputRef.current?.focus();
      }, 10);
      return () => window.clearTimeout(timer);
    }

    if (!open) {
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setShowCurrent(false);
      setShowNew(false);
      setShowConfirm(false);
      setSubmitting(false);
      setErrorMsg(null);
      if (wasOpenRef.current) {
        wasOpenRef.current = false;
        const opener = openerRef.current;
        openerRef.current = null;
        if (opener && typeof opener.focus === 'function' && document.contains(opener)) {
          opener.focus();
        }
      }
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !submitting) {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, submitting, onClose]);

  if (!open) {
    return null;
  }

  const handleClose = () => {
    if (submitting) return;
    onClose();
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    if (!currentPassword) {
      setErrorMsg('กรุณาระบุรหัสผ่านปัจจุบัน');
      return;
    }
    if (currentPassword.length > 256) {
      setErrorMsg('รหัสผ่านปัจจุบันต้องมีความยาวไม่เกิน 256 ตัวอักษร');
      return;
    }
    if (newPassword.length < 8) {
      setErrorMsg('รหัสผ่านใหม่ต้องมีอย่างน้อย 8 ตัวอักษร');
      return;
    }
    if (newPassword.length > 256) {
      setErrorMsg('รหัสผ่านใหม่ต้องมีความยาวไม่เกิน 256 ตัวอักษร');
      return;
    }
    if (newPassword.trim().length === 0) {
      setErrorMsg('รหัสผ่านใหม่ต้องไม่เป็นช่องว่างทั้งหมด');
      return;
    }
    if (newPassword === currentPassword) {
      setErrorMsg('รหัสผ่านใหม่ต้องแตกต่างจากรหัสผ่านปัจจุบัน');
      return;
    }
    if (newPassword !== confirmPassword) {
      setErrorMsg('รหัสผ่านใหม่และการยืนยันรหัสผ่านไม่ตรงกัน');
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch('/api/auth/change-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ currentPassword, newPassword }),
      });

      const data = await res.json().catch(() => ({}));
      if (res.status === 401) {
        onClose();
        router.push('/login');
        router.refresh();
        return;
      }
      if (!res.ok) {
        setErrorMsg(data?.error ?? 'ไม่สามารถเปลี่ยนรหัสผ่านได้ กรุณาตรวจสอบข้อมูลอีกครั้ง');
        return;
      }

      showToast({
        title: 'เปลี่ยนรหัสผ่านสำเร็จ',
        description: 'บันทึกการเปลี่ยนรหัสผ่านเรียบร้อยแล้ว และออกจากระบบบนอุปกรณ์อื่นให้อัตโนมัติ',
        variant: 'success',
      });
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      onClose();
      router.refresh();
    } catch {
      setErrorMsg('ไม่สามารถเชื่อมต่อเซิร์ฟเวอร์ได้ กรุณาลองใหม่อีกครั้ง');
    } finally {
      setSubmitting(false);
    }
  };

  const passwordRules = [
    {
      label: 'ความยาวอย่างน้อย 8 ตัวอักษร',
      passed: newPassword.length >= 8 && newPassword.length <= 256,
    },
    {
      label: 'ไม่เป็นช่องว่างทั้งหมด',
      passed: newPassword.trim().length > 0,
    },
    {
      label: 'แตกต่างจากรหัสผ่านปัจจุบัน',
      passed: Boolean(newPassword) && newPassword !== currentPassword,
    },
    {
      label: 'ยืนยันรหัสผ่านใหม่ตรงกัน',
      passed: Boolean(confirmPassword) && newPassword === confirmPassword,
    },
  ];

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{ backgroundColor: 'var(--dp-backdrop)' }}
      onClick={handleClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="เปลี่ยนรหัสผ่าน"
        onClick={(e) => e.stopPropagation()}
        className="dp-glass-elevated max-h-[90dvh] w-full max-w-md overflow-y-auto rounded-2xl p-6"
      >
        <div className="flex items-start justify-between gap-3 border-b border-[var(--dp-glass-border)] pb-4">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#0D9488]/15 text-[var(--dp-accent-strong)] dark:bg-[#14B8A6]/20">
              <KeyRound className="h-5 w-5" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <h2 className="text-base font-bold text-[var(--dp-text-primary)]">
                เปลี่ยนรหัสผ่าน
              </h2>
              <p className="truncate text-xs text-[var(--dp-text-muted)]">
                {user.fullName} (@{user.username})
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={handleClose}
            disabled={submitting}
            aria-label="ปิดหน้าต่างเปลี่ยนรหัสผ่าน"
            className="rounded-xl p-1.5 text-[var(--dp-text-muted)] transition hover:bg-[var(--dp-surface-hover)] hover:text-[var(--dp-text-primary)] disabled:opacity-50"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        <div className="dp-glass-subtle mt-4 flex items-start gap-2.5 rounded-xl p-3 text-xs leading-relaxed text-[var(--dp-text-secondary)]">
          <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-[var(--dp-accent)]" aria-hidden="true" />
          <p>
            รหัสผ่านใหม่ต้องมี 8–256 ตัวอักษรและไม่ซ้ำกับรหัสผ่านปัจจุบัน
            เมื่อบันทึกสำเร็จระบบจะออกจากอุปกรณ์อื่นให้อัตโนมัติ โดยเครื่องนี้ยังใช้งานต่อได้ทันที
          </p>
        </div>

        <form onSubmit={handleSubmit} className="mt-4 space-y-4" noValidate>
          {errorMsg && (
            <div
              role="alert"
              className="flex items-start gap-2.5 rounded-xl border border-[#C32B83]/40 bg-[#F7B7D4]/25 px-3.5 py-3 text-xs font-medium text-[#9D174D] dark:bg-[#C32B83]/20 dark:text-[#F7B7D4]"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{errorMsg}</span>
            </div>
          )}

          <div>
            <label
              htmlFor="modal-current-password"
              className="mb-1.5 block text-xs font-semibold text-[var(--dp-text-primary)]"
            >
              รหัสผ่านปัจจุบัน
            </label>
            <div className="relative">
              <input
                ref={currentInputRef}
                id="modal-current-password"
                type={showCurrent ? 'text' : 'password'}
                autoComplete="current-password"
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                placeholder="กรอกรหัสผ่านปัจจุบัน"
                className="dp-input w-full rounded-xl py-2.5 pl-3.5 pr-10 text-base sm:text-sm"
                disabled={submitting}
              />
              <button
                type="button"
                onClick={() => setShowCurrent((prev) => !prev)}
                aria-label={showCurrent ? 'ซ่อนอักขระรหัสเดิม' : 'แสดงอักขระรหัสเดิม'}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-lg p-1.5 text-[var(--dp-text-muted)] transition hover:text-[var(--dp-text-primary)]"
              >
                {showCurrent ? (
                  <EyeOff className="h-4 w-4" aria-hidden="true" />
                ) : (
                  <Eye className="h-4 w-4" aria-hidden="true" />
                )}
              </button>
            </div>
          </div>

          <div>
            <label
              htmlFor="modal-new-password"
              className="mb-1.5 block text-xs font-semibold text-[var(--dp-text-primary)]"
            >
              รหัสผ่านใหม่ (อย่างน้อย 8 ตัวอักษร)
            </label>
            <div className="relative">
              <input
                id="modal-new-password"
                type={showNew ? 'text' : 'password'}
                autoComplete="new-password"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="กำหนดรหัสผ่านใหม่"
                className="dp-input w-full rounded-xl py-2.5 pl-3.5 pr-10 text-base sm:text-sm"
                disabled={submitting}
              />
              <button
                type="button"
                onClick={() => setShowNew((prev) => !prev)}
                aria-label={showNew ? 'ซ่อนอักขระรหัสตั้งใหม่' : 'แสดงอักขระรหัสตั้งใหม่'}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-lg p-1.5 text-[var(--dp-text-muted)] transition hover:text-[var(--dp-text-primary)]"
              >
                {showNew ? (
                  <EyeOff className="h-4 w-4" aria-hidden="true" />
                ) : (
                  <Eye className="h-4 w-4" aria-hidden="true" />
                )}
              </button>
            </div>
          </div>

          <div>
            <label
              htmlFor="modal-confirm-password"
              className="mb-1.5 block text-xs font-semibold text-[var(--dp-text-primary)]"
            >
              ยืนยันรหัสผ่านใหม่
            </label>
            <div className="relative">
              <input
                id="modal-confirm-password"
                type={showConfirm ? 'text' : 'password'}
                autoComplete="new-password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder="กรอกรหัสผ่านใหม่อีกครั้ง"
                className="dp-input w-full rounded-xl py-2.5 pl-3.5 pr-10 text-base sm:text-sm"
                disabled={submitting}
              />
              <button
                type="button"
                onClick={() => setShowConfirm((prev) => !prev)}
                aria-label={showConfirm ? 'ซ่อนอักขระยืนยัน' : 'แสดงอักขระยืนยัน'}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-lg p-1.5 text-[var(--dp-text-muted)] transition hover:text-[var(--dp-text-primary)]"
              >
                {showConfirm ? (
                  <EyeOff className="h-4 w-4" aria-hidden="true" />
                ) : (
                  <Eye className="h-4 w-4" aria-hidden="true" />
                )}
              </button>
            </div>
          </div>

          <ul
            data-testid="password-checklist"
            aria-label="เกณฑ์ความปลอดภัยรหัสผ่าน"
            className="dp-glass-subtle grid grid-cols-1 gap-1.5 rounded-xl p-3 sm:grid-cols-2"
          >
            {passwordRules.map((rule) => (
              <li
                key={rule.label}
                className={`flex items-center gap-1.5 text-xs ${
                  rule.passed
                    ? 'font-semibold text-[var(--dp-accent-strong)]'
                    : 'text-[var(--dp-text-muted)]'
                }`}
              >
                {rule.passed ? (
                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-[var(--dp-accent)]" aria-hidden="true" />
                ) : (
                  <Circle className="h-3.5 w-3.5 shrink-0 opacity-50" aria-hidden="true" />
                )}
                <span>{rule.label}</span>
              </li>
            ))}
          </ul>

          <div className="flex items-center justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={handleClose}
              disabled={submitting}
              className="dp-btn-secondary rounded-xl px-4 py-2 text-xs font-semibold"
            >
              ยกเลิก
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="dp-btn-primary inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-bold"
            >
              <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
              <span>{submitting ? 'กำลังบันทึกรหัสผ่าน...' : 'บันทึกรหัสผ่านใหม่'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
