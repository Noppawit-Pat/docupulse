'use client';

import React, { useState } from 'react';
import { useRouter } from 'next/navigation';
import { AlertCircle, Eye, EyeOff, Lock, Moon, ShieldCheck, Sun, User } from 'lucide-react';
import { DocuPulseLogo } from '@/components/DocuPulseLogo';
import { useTheme } from '@/components/ThemeProvider';
import { useToast } from '@/components/ToastProvider';

export default function LoginPage() {
  const router = useRouter();
  const { theme, toggleTheme } = useTheme();
  const { showToast } = useToast();

  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    if (!username.trim()) {
      setErrorMsg('กรุณาระบุชื่อผู้ใช้งาน');
      return;
    }
    if (!password) {
      setErrorMsg('กรุณาระบุรหัสผ่าน');
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: username.trim(), password }),
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setErrorMsg(data?.error ?? 'ชื่อผู้ใช้งานหรือรหัสผ่านไม่ถูกต้อง');
        return;
      }

      const mustChange = Boolean(data?.user?.mustChangePassword);
      showToast({
        title: 'เข้าสู่ระบบสำเร็จ',
        description: mustChange
          ? 'กรุณาเปลี่ยนรหัสผ่านก่อนเริ่มใช้งาน'
          : `ยินดีต้อนรับ ${data?.user?.fullName ?? ''}`.trim(),
        variant: mustChange ? 'info' : 'success',
      });

      router.push(mustChange ? '/change-password' : '/');
      router.refresh();
    } catch {
      setErrorMsg('ไม่สามารถเชื่อมต่อเซิร์ฟเวอร์ได้ กรุณาลองใหม่อีกครั้ง');
    } finally {
      setSubmitting(false);
    }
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
          <DocuPulseLogo size="lg" showSubtitle={false} />
          <h1 className="mt-4 text-xl font-bold text-[#142B46] dark:text-white">
            เข้าสู่ระบบควบคุมเอกสาร
          </h1>
          <p className="mt-1 text-xs text-[#5C738D] dark:text-[#9DB2C7]">
            Quality Document Control System สำหรับห้องปฏิบัติการทางการแพทย์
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
              htmlFor="login-username"
              className="mb-1.5 block text-xs font-semibold text-[#142B46] dark:text-[#E8EDF2]"
            >
              ชื่อผู้ใช้งาน
            </label>
            <div className="relative">
              <User className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#5C738D] dark:text-[#9DB2C7]" />
              <input
                id="login-username"
                type="text"
                autoComplete="username"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="กรอกชื่อผู้ใช้งาน"
                className="dp-input w-full rounded-2xl py-2.5 pl-10 pr-4 text-sm"
                disabled={submitting}
              />
            </div>
          </div>

          <div>
            <label
              htmlFor="login-password"
              className="mb-1.5 block text-xs font-semibold text-[#142B46] dark:text-[#E8EDF2]"
            >
              รหัสผ่าน
            </label>
            <div className="relative">
              <Lock className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#5C738D] dark:text-[#9DB2C7]" />
              <input
                id="login-password"
                type={showPassword ? 'text' : 'password'}
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="กรอกรหัสผ่าน"
                className="dp-input w-full rounded-2xl py-2.5 pl-10 pr-11 text-sm"
                disabled={submitting}
              />
              <button
                type="button"
                onClick={() => setShowPassword((prev) => !prev)}
                aria-label={showPassword ? 'ซ่อนรหัสผ่าน' : 'แสดงรหัสผ่าน'}
                className="absolute right-3 top-1/2 -translate-y-1/2 rounded-lg p-1 text-[#5C738D] hover:text-[#142B46] dark:text-[#9DB2C7] dark:hover:text-white"
              >
                {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
          </div>

          <button
            type="submit"
            disabled={submitting}
            className="dp-btn-primary mt-2 flex w-full items-center justify-center gap-2 rounded-2xl px-4 py-3 text-sm font-bold"
          >
            {submitting ? 'กำลังตรวจสอบสิทธิ์...' : 'เข้าสู่ระบบ'}
          </button>
        </form>

        <div className="mt-6 flex items-center justify-center gap-2 border-t border-[var(--dp-glass-border)] pt-4 text-[11.5px] text-[#5C738D] dark:text-[#9DB2C7]">
          <ShieldCheck className="h-4 w-4 shrink-0 text-[#12A6A0]" />
          <span>การเข้าถึงเอกสารและไฟล์ทั้งหมดถูกเข้ารหัสและบันทึก Audit Log</span>
        </div>
      </div>
    </div>
  );
}
