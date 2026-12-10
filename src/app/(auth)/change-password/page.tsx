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
import { useTheme } from '@/components/ThemeProvider';
import { useToast } from '@/components/ToastProvider';

export default function ChangePasswordPage() {
  const router = useRouter();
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
      setErrorMsg('กรุณาระบุรหัสผ่านปัจจุบัน');
      return;
    }
    if (newPassword.length < 8) {
      setErrorMsg('รหัสผ่านใหม่ต้องมีอย่างน้อย 8 ตัวอักษร');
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
        router.push('/login');
        return;
      }
      if (!res.ok) {
        setErrorMsg(data?.error ?? 'ไม่สามารถเปลี่ยนรหัสผ่านได้ กรุณาตรวจสอบข้อมูลอีกครั้ง');
        return;
      }

      showToast({
        title: 'เปลี่ยนรหัสผ่านสำเร็จ',
        description: 'กำลังเข้าสู่ระบบ DocuPulse',
        variant: 'success',
      });
      router.push('/');
      router.refresh();
    } catch {
      setErrorMsg('ไม่สามารถเชื่อมต่อเซิร์ฟเวอร์ได้ กรุณาลองใหม่อีกครั้ง');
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
    <div className="dp-canvas relative flex min-h-dvh flex-col items-center justify-center px-4 py-10">
      <div className="absolute right-4 top-4 sm:right-6 sm:top-6">
        <button
          type="button"
          onClick={toggleTheme}
          aria-label={
            theme === 'light'
              ? 'สลับโหมดสีเป็น Dark Mode'
              : 'สลับโหมดสีเป็น Light Mode'
          }
          className="dp-btn-secondary inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-semibold"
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
            <span>กำหนดรหัสผ่านใหม่</span>
          </div>
          <h1 className="mt-3 text-lg font-bold text-[var(--dp-text-primary)]">
            เปลี่ยนรหัสผ่านเพื่อความปลอดภัย
          </h1>
          <p className="mt-1 text-xs leading-relaxed text-[var(--dp-text-muted)]">
            {userLabel
              ? `บัญชีผู้ใช้: ${userLabel}`
              : 'กรุณาตั้งรหัสผ่านใหม่ความยาวอย่างน้อย 8 ตัวอักษร ก่อนเข้าใช้งานระบบ'}
          </p>
        </div>

        <form onSubmit={handleSubmit} className="mt-6 space-y-4" noValidate>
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
              htmlFor="current-password"
              className="mb-1.5 block text-xs font-semibold text-[var(--dp-text-primary)]"
            >
              รหัสผ่านปัจจุบัน
            </label>
            <div className="relative">
              <input
                id="current-password"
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
              htmlFor="new-password"
              className="mb-1.5 block text-xs font-semibold text-[var(--dp-text-primary)]"
            >
              รหัสผ่านใหม่ (อย่างน้อย 8 ตัวอักษร)
            </label>
            <div className="relative">
              <input
                id="new-password"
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
              htmlFor="confirm-password"
              className="mb-1.5 block text-xs font-semibold text-[var(--dp-text-primary)]"
            >
              ยืนยันรหัสผ่านใหม่
            </label>
            <div className="relative">
              <input
                id="confirm-password"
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

          <button
            type="submit"
            disabled={submitting}
            className="dp-btn-primary flex w-full items-center justify-center gap-2 rounded-xl px-4 py-3 text-sm font-bold"
          >
            <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
            <span>{submitting ? 'กำลังบันทึกรหัสผ่าน...' : 'บันทึกรหัสผ่านใหม่'}</span>
          </button>
        </form>

        <div className="mt-5 flex justify-center border-t border-[var(--dp-glass-border)] pt-4">
          <button
            type="button"
            onClick={handleLogout}
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--dp-text-muted)] transition hover:text-[#C32B83] dark:hover:text-[#F7B7D4]"
          >
            <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
            <span>ออกจากระบบ</span>
          </button>
        </div>
      </div>
    </div>
  );
}
