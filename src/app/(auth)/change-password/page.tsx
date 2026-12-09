'use client';

import React, { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { AlertCircle, CheckCircle2, KeyRound, LogOut, Moon, Sun } from 'lucide-react';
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

  return (
    <div className="dp-canvas relative flex min-h-screen flex-col items-center justify-center px-4 py-10">
      <div className="absolute right-4 top-4 sm:right-6 sm:top-6">
        <button
          type="button"
          onClick={toggleTheme}
          aria-label={
            theme === 'light'
              ? 'สลับโหมดสีเป็น Dark Mode'
              : 'สลับโหมดสีเป็น Light Mode'
          }
          className="dp-glass inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-semibold text-[#142B46] transition hover:border-[#12A6A0] dark:text-white"
        >
          {theme === 'light' ? (
            <>
              <Moon className="h-4 w-4" />
              <span>Dark Mode</span>
            </>
          ) : (
            <>
              <Sun className="h-4 w-4 text-[#28C8C8]" />
              <span>Light Mode</span>
            </>
          )}
        </button>
      </div>

      <div className="dp-glass-elevated w-full max-w-md rounded-3xl p-7 sm:p-8">
        <div className="flex flex-col items-center text-center">
          <DocuPulseLogo size="md" showSubtitle={false} />
          <div className="mt-4 inline-flex items-center gap-1.5 rounded-full border border-[#12A6A0]/35 bg-[#12A6A0]/10 px-3 py-1 text-xs font-semibold text-[#0B8E8E] dark:text-[#28C8C8]">
            <KeyRound className="h-3.5 w-3.5" />
            <span>กำหนดรหัสผ่านใหม่</span>
          </div>
          <h1 className="mt-3 text-lg font-bold text-[#142B46] dark:text-white">
            เปลี่ยนรหัสผ่านเพื่อความปลอดภัย
          </h1>
          <p className="mt-1 text-xs text-[#5C738D] dark:text-[#9DB2C7]">
            {userLabel
              ? `บัญชีผู้ใช้: ${userLabel}`
              : 'กรุณาตั้งรหัสผ่านใหม่ความยาวอย่างน้อย 8 ตัวอักษร ก่อนเข้าใช้งานระบบ'}
          </p>
        </div>

        <form onSubmit={handleSubmit} className="mt-6 space-y-4" noValidate>
          {errorMsg && (
            <div
              role="alert"
              className="flex items-start gap-2.5 rounded-2xl border border-[#C32B83]/40 bg-[#F7B7D4]/25 px-3.5 py-3 text-xs font-medium text-[#C32B83] dark:bg-[#C32B83]/20 dark:text-[#F7B7D4]"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}

          <div>
            <label
              htmlFor="current-password"
              className="mb-1.5 block text-xs font-semibold text-[#142B46] dark:text-[#E8EDF2]"
            >
              รหัสผ่านปัจจุบัน
            </label>
            <input
              id="current-password"
              type="password"
              autoComplete="current-password"
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
              placeholder="กรอกรหัสผ่านปัจจุบัน"
              className="dp-input w-full rounded-2xl px-3.5 py-2.5 text-sm"
              disabled={submitting}
            />
          </div>

          <div>
            <label
              htmlFor="new-password"
              className="mb-1.5 block text-xs font-semibold text-[#142B46] dark:text-[#E8EDF2]"
            >
              รหัสผ่านใหม่ (อย่างน้อย 8 ตัวอักษร)
            </label>
            <input
              id="new-password"
              type="password"
              autoComplete="new-password"
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              placeholder="กำหนดรหัสผ่านใหม่"
              className="dp-input w-full rounded-2xl px-3.5 py-2.5 text-sm"
              disabled={submitting}
            />
          </div>

          <div>
            <label
              htmlFor="confirm-password"
              className="mb-1.5 block text-xs font-semibold text-[#142B46] dark:text-[#E8EDF2]"
            >
              ยืนยันรหัสผ่านใหม่
            </label>
            <input
              id="confirm-password"
              type="password"
              autoComplete="new-password"
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              placeholder="กรอกรหัสผ่านใหม่อีกครั้ง"
              className="dp-input w-full rounded-2xl px-3.5 py-2.5 text-sm"
              disabled={submitting}
            />
          </div>

          <button
            type="submit"
            disabled={submitting}
            className="dp-btn-primary flex w-full items-center justify-center gap-2 rounded-2xl px-4 py-3 text-sm font-bold"
          >
            <CheckCircle2 className="h-4 w-4" />
            <span>{submitting ? 'กำลังบันทึกรหัสผ่าน...' : 'บันทึกรหัสผ่านใหม่'}</span>
          </button>
        </form>

        <div className="mt-5 flex justify-center border-t border-[var(--dp-glass-border)] pt-4">
          <button
            type="button"
            onClick={handleLogout}
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#5C738D] transition hover:text-[#C32B83] dark:text-[#9DB2C7] dark:hover:text-[#F7B7D4]"
          >
            <LogOut className="h-3.5 w-3.5" />
            <span>ออกจากระบบ</span>
          </button>
        </div>
      </div>
    </div>
  );
}
