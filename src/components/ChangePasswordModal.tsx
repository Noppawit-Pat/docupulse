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
import { useLanguage } from '@/components/LanguageProvider';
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
  const { t } = useLanguage();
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
      setErrorMsg(t('กรุณาระบุรหัสผ่านปัจจุบัน', 'Please enter your current password'));
      return;
    }
    if (currentPassword.length > 256) {
      setErrorMsg(
        t(
          'รหัสผ่านปัจจุบันต้องมีความยาวไม่เกิน 256 ตัวอักษร',
          'Current password must be at most 256 characters'
        )
      );
      return;
    }
    if (newPassword.length < 8) {
      setErrorMsg(
        t('รหัสผ่านใหม่ต้องมีอย่างน้อย 8 ตัวอักษร', 'New password must be at least 8 characters')
      );
      return;
    }
    if (newPassword.length > 256) {
      setErrorMsg(
        t(
          'รหัสผ่านใหม่ต้องมีความยาวไม่เกิน 256 ตัวอักษร',
          'New password must be at most 256 characters'
        )
      );
      return;
    }
    if (newPassword.trim().length === 0) {
      setErrorMsg(
        t('รหัสผ่านใหม่ต้องไม่เป็นช่องว่างทั้งหมด', 'New password cannot contain only whitespace')
      );
      return;
    }
    if (newPassword === currentPassword) {
      setErrorMsg(
        t(
          'รหัสผ่านใหม่ต้องแตกต่างจากรหัสผ่านปัจจุบัน',
          'New password must differ from current password'
        )
      );
      return;
    }
    if (newPassword !== confirmPassword) {
      setErrorMsg(
        t('รหัสผ่านใหม่และการยืนยันรหัสผ่านไม่ตรงกัน', 'New password and confirmation do not match')
      );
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
        setErrorMsg(
          data?.error ??
            t(
              'ไม่สามารถเปลี่ยนรหัสผ่านได้ กรุณาตรวจสอบข้อมูลอีกครั้ง',
              'Unable to change password. Please verify your entries.'
            )
        );
        return;
      }

      showToast({
        title: t('เปลี่ยนรหัสผ่านสำเร็จ', 'Password updated'),
        description: t(
          'บันทึกการเปลี่ยนรหัสผ่านเรียบร้อยแล้ว และออกจากระบบบนอุปกรณ์อื่นให้อัตโนมัติ',
          'Your password was updated and other active device sessions were signed out.'
        ),
        variant: 'success',
      });
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      onClose();
      router.refresh();
    } catch {
      setErrorMsg(
        t('ไม่สามารถเชื่อมต่อเซิร์ฟเวอร์ได้ กรุณาลองใหม่อีกครั้ง', 'Cannot connect to server. Please try again.')
      );
    } finally {
      setSubmitting(false);
    }
  };

  const passwordRules = [
    {
      label: t('ความยาวอย่างน้อย 8 ตัวอักษร', 'At least 8 characters'),
      passed: newPassword.length >= 8 && newPassword.length <= 256,
    },
    {
      label: t('ไม่เป็นช่องว่างทั้งหมด', 'Not whitespace-only'),
      passed: newPassword.trim().length > 0,
    },
    {
      label: t('แตกต่างจากรหัสผ่านปัจจุบัน', 'Different from current'),
      passed: Boolean(newPassword) && newPassword !== currentPassword,
    },
    {
      label: t('ยืนยันรหัสผ่านใหม่ตรงกัน', 'Confirmation matches'),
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
        aria-label={t('เปลี่ยนรหัสผ่าน', 'Change Password')}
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
                {t('เปลี่ยนรหัสผ่าน', 'Change Password')}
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
            aria-label={t('ปิดหน้าต่างเปลี่ยนรหัสผ่าน', 'Close change password dialog')}
            className="rounded-xl p-1.5 text-[var(--dp-text-muted)] transition hover:bg-[var(--dp-surface-hover)] hover:text-[var(--dp-text-primary)] disabled:opacity-50"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        <div className="dp-glass-subtle mt-4 flex items-start gap-2.5 rounded-xl p-3 text-xs leading-relaxed text-[var(--dp-text-secondary)]">
          <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-[var(--dp-accent)]" aria-hidden="true" />
          <p>
            {t(
              'รหัสผ่านใหม่ต้องมี 8–256 ตัวอักษรและไม่ซ้ำกับรหัสผ่านปัจจุบัน เมื่อบันทึกสำเร็จระบบจะออกจากอุปกรณ์อื่นให้อัตโนมัติ โดยเครื่องนี้ยังใช้งานต่อได้ทันที',
              'Choose 8–256 characters different from your current password. Other device sessions will be signed out automatically while this session remains active.'
            )}
          </p>
        </div>

        <form onSubmit={handleSubmit} className="mt-4 space-y-4" noValidate>
          {errorMsg && (
            <div
              role="alert"
              className="flex items-start gap-2.5 rounded-xl border border-[#C32B83]/40 bg-[var(--dp-danger-soft)] px-3.5 py-3 text-xs font-medium text-[var(--dp-danger)]"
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
              {t('รหัสผ่านปัจจุบัน', 'Current Password')}
            </label>
            <div className="relative">
              <input
                ref={currentInputRef}
                id="modal-current-password"
                type={showCurrent ? 'text' : 'password'}
                autoComplete="current-password"
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                placeholder={t('กรอกรหัสผ่านปัจจุบัน', 'Enter current password')}
                className="dp-input w-full rounded-xl py-2.5 pl-3.5 pr-10 text-base sm:text-sm"
                disabled={submitting}
              />
              <button
                type="button"
                onClick={() => setShowCurrent((prev) => !prev)}
                aria-label={
                  showCurrent
                    ? t('ซ่อนอักขระรหัสเดิม', 'Hide current input')
                    : t('แสดงอักขระรหัสเดิม', 'Show current input')
                }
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
              {t('รหัสผ่านใหม่ (อย่างน้อย 8 ตัวอักษร)', 'New Password (min 8 characters)')}
            </label>
            <div className="relative">
              <input
                id="modal-new-password"
                type={showNew ? 'text' : 'password'}
                autoComplete="new-password"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder={t('กำหนดรหัสผ่านใหม่', 'Enter new password')}
                className="dp-input w-full rounded-xl py-2.5 pl-3.5 pr-10 text-base sm:text-sm"
                disabled={submitting}
              />
              <button
                type="button"
                onClick={() => setShowNew((prev) => !prev)}
                aria-label={
                  showNew
                    ? t('ซ่อนอักขระรหัสตั้งใหม่', 'Hide new input')
                    : t('แสดงอักขระรหัสตั้งใหม่', 'Show new input')
                }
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
              {t('ยืนยันรหัสผ่านใหม่', 'Confirm New Password')}
            </label>
            <div className="relative">
              <input
                id="modal-confirm-password"
                type={showConfirm ? 'text' : 'password'}
                autoComplete="new-password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder={t('กรอกรหัสผ่านใหม่อีกครั้ง', 'Re-enter new password')}
                className="dp-input w-full rounded-xl py-2.5 pl-3.5 pr-10 text-base sm:text-sm"
                disabled={submitting}
              />
              <button
                type="button"
                onClick={() => setShowConfirm((prev) => !prev)}
                aria-label={
                  showConfirm
                    ? t('ซ่อนอักขระยืนยัน', 'Hide confirm input')
                    : t('แสดงอักขระยืนยัน', 'Show confirm input')
                }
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
            aria-label={t('เกณฑ์ความปลอดภัยรหัสผ่าน', 'Password requirements')}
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
                  <CheckCircle2
                    className="h-3.5 w-3.5 shrink-0 text-[var(--dp-accent)]"
                    aria-hidden="true"
                  />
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
              {t('ยกเลิก', 'Cancel')}
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="dp-btn-primary inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-bold"
            >
              <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
              <span>
                {submitting
                  ? t('กำลังบันทึกรหัสผ่าน...', 'Saving...')
                  : t('บันทึกรหัสผ่านใหม่', 'Save New Password')}
              </span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
