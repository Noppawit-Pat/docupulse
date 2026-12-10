'use client';

import React, { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  AlertCircle,
  CheckCircle2,
  Circle,
  Eye,
  EyeOff,
  KeyRound,
  LogOut,
  Moon,
  Sun,
} from 'lucide-react';
import { DocuPulseLogo } from '@/components/DocuPulseLogo';
import { useLanguage } from '@/components/LanguageProvider';
import { LanguageSwitcher } from '@/components/LanguageSwitcher';
import { useTheme } from '@/components/ThemeProvider';
import { useToast } from '@/components/ToastProvider';

export default function ChangePasswordPage() {
  const router = useRouter();
  const { t } = useLanguage();
  const { theme, toggleTheme } = useTheme();
  const { showToast } = useToast();

  const [userLabel, setUserLabel] = useState<string | null>(null);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showCurrent, setShowCurrent] = useState(false);
  const [showNew, setShowNew] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    fetch('/api/auth/me', { method: 'GET', cache: 'no-store' })
      .then(async (res) => {
        if (!active) return;
        if (res.status === 401) {
          router.push('/login');
          return;
        }
        const data = await res.json().catch(() => null);
        if (data?.user?.fullName) {
          setUserLabel(`${data.user.fullName} (@${data.user.username})`);
        }
      })
      .catch(() => {
        // Keep form usable on transient offline checks
      });
    return () => {
      active = false;
    };
  }, [router]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    if (!currentPassword) {
      setErrorMsg(t('กรุณาระบุรหัสผ่านปัจจุบัน', 'Please enter your current password'));
      return;
    }
    if (newPassword.length < 8) {
      setErrorMsg(
        t('รหัสผ่านใหม่ต้องมีอย่างน้อย 8 ตัวอักษร', 'New password must be at least 8 characters')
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
        router.push('/login');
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
        description: t('กำลังเข้าสู่ระบบ DocuPulse', 'Entering DocuPulse workspace'),
        variant: 'success',
      });
      router.push('/');
      router.refresh();
    } catch {
      setErrorMsg(
        t('ไม่สามารถเชื่อมต่อเซิร์ฟเวอร์ได้ กรุณาลองใหม่อีกครั้ง', 'Cannot connect to server. Please try again.')
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleLogout = async () => {
    await fetch('/api/auth/logout', { method: 'POST' }).catch(() => {});
    router.push('/login');
    router.refresh();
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
    <div className="dp-canvas relative flex min-h-dvh flex-col items-center justify-center px-4 py-10">
      <div className="absolute right-4 top-4 flex items-center gap-2 sm:right-6 sm:top-6">
        <LanguageSwitcher />
        <button
          type="button"
          onClick={toggleTheme}
          aria-label={
            theme === 'light'
              ? t('สลับโหมดสีเป็น Dark Mode', 'Switch color mode to Dark Mode')
              : t('สลับโหมดสีเป็น Light Mode', 'Switch color mode to Light Mode')
          }
          className="dp-btn-secondary inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold"
        >
          {theme === 'light' ? (
            <>
              <Moon className="h-4 w-4" aria-hidden="true" />
              <span>Dark Mode</span>
            </>
          ) : (
            <>
              <Sun className="h-4 w-4 text-[var(--dp-accent-strong)]" aria-hidden="true" />
              <span>Light Mode</span>
            </>
          )}
        </button>
      </div>

      <div className="dp-glass-elevated w-full max-w-md rounded-2xl p-7 sm:p-8">
        <div className="flex flex-col items-center text-center">
          <DocuPulseLogo size="md" showSubtitle={false} />
          <div className="mt-4 inline-flex items-center gap-1.5 rounded-full border border-[#0D9488]/35 bg-[#0D9488]/10 px-3 py-1 text-xs font-semibold text-[var(--dp-accent-strong)]">
            <KeyRound className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{t('กำหนดรหัสผ่านใหม่', 'Password Setup')}</span>
          </div>
          <h1 className="mt-3 text-lg font-bold text-[var(--dp-text-primary)]">
            {t('เปลี่ยนรหัสผ่านเพื่อความปลอดภัย', 'Update Your Password')}
          </h1>
          <p className="mt-1 text-xs leading-relaxed text-[var(--dp-text-muted)]">
            {userLabel
              ? `${t('บัญชีผู้ใช้', 'Account')}: ${userLabel}`
              : t(
                  'กรุณาตั้งรหัสผ่านใหม่ความยาวอย่างน้อย 8 ตัวอักษร ก่อนเข้าใช้งานระบบ',
                  'Set a new password of at least 8 characters before continuing.'
                )}
          </p>
        </div>

        <form onSubmit={handleSubmit} className="mt-6 space-y-4" noValidate>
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
              htmlFor="current-password"
              className="mb-1.5 block text-xs font-semibold text-[var(--dp-text-primary)]"
            >
              {t('รหัสผ่านปัจจุบัน', 'Current Password')}
            </label>
            <div className="relative">
              <input
                id="current-password"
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
              htmlFor="new-password"
              className="mb-1.5 block text-xs font-semibold text-[var(--dp-text-primary)]"
            >
              {t('รหัสผ่านใหม่ (อย่างน้อย 8 ตัวอักษร)', 'New Password (min 8 characters)')}
            </label>
            <div className="relative">
              <input
                id="new-password"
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
              htmlFor="confirm-password"
              className="mb-1.5 block text-xs font-semibold text-[var(--dp-text-primary)]"
            >
              {t('ยืนยันรหัสผ่านใหม่', 'Confirm New Password')}
            </label>
            <div className="relative">
              <input
                id="confirm-password"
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

          <button
            type="submit"
            disabled={submitting}
            className="dp-btn-primary flex w-full items-center justify-center gap-2 rounded-xl px-4 py-3 text-sm font-bold"
          >
            <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
            <span>
              {submitting
                ? t('กำลังบันทึกรหัสผ่าน...', 'Saving password...')
                : t('บันทึกรหัสผ่านใหม่', 'Save New Password')}
            </span>
          </button>
        </form>

        <div className="mt-5 flex justify-center border-t border-[var(--dp-glass-border)] pt-4">
          <button
            type="button"
            onClick={handleLogout}
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--dp-text-muted)] transition hover:text-[var(--dp-danger)]"
          >
            <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{t('ออกจากระบบ', 'Sign Out')}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
