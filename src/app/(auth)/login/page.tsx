'use client';

import React, { useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  AlertCircle,
  CalendarCheck2,
  Eye,
  EyeOff,
  GitBranch,
  Lock,
  Moon,
  ShieldCheck,
  Sun,
  User,
} from 'lucide-react';
import { DocuPulseLogo } from '@/components/DocuPulseLogo';
import { useTheme } from '@/components/ThemeProvider';
import { useToast } from '@/components/ToastProvider';

const COMPLIANCE_HIGHLIGHTS = [
  {
    icon: GitBranch,
    title: 'วงจรชีวิตเอกสาร 9 สถานะ',
    description: 'ควบคุมตั้งแต่ฉบับร่าง ทบทวน อนุมัติ ประกาศใช้ จนถึงทำลายตามรอบอัตโนมัติ',
  },
  {
    icon: ShieldCheck,
    title: 'เข้ารหัสไฟล์ AES-256-GCM',
    description: 'แสดงตัวอย่างพร้อมลายน้ำระบุตัวตน ป้องกันการรั่วไหลของเอกสารควบคุม',
  },
  {
    icon: CalendarCheck2,
    title: 'Audit Log และปฏิทิน พ.ศ.',
    description: 'บันทึกประวัติการอ่านและการแก้ไขครบถ้วนตามมาตรฐานห้องปฏิบัติการ',
  },
];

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

      <div className="dp-glass-elevated grid w-full max-w-4xl overflow-hidden rounded-2xl lg:grid-cols-12">
        {/* Left Clinical Trust Panel */}
        <aside className="relative hidden flex-col justify-between bg-gradient-to-br from-[#0B1E36] via-[#0F2744] to-[#0F4C5C] p-8 text-white lg:col-span-5 lg:flex">
          <div className="relative z-10">
            <div className="inline-flex items-center gap-3">
              <DocuPulseLogo size="lg" showText={false} />
              <div>
                <div className="text-xl font-extrabold tracking-tight text-white">DocuPulse</div>
                <div className="text-xs font-medium text-teal-200/90">
                  Quality Document Control
                </div>
              </div>
            </div>

            <h2 className="mt-8 text-lg font-bold leading-snug text-white">
              ระบบควบคุมเอกสารคุณภาพสำหรับห้องปฏิบัติการทางการแพทย์
            </h2>
            <p className="mt-2 text-xs leading-relaxed text-slate-300">
              จัดการเอกสารมาตรฐาน ISO 15189 อย่างเป็นระบบ ตรวจสอบย้อนกลับได้ทุกขั้นตอน
            </p>
          </div>

          <ul className="relative z-10 mt-8 space-y-4">
            {COMPLIANCE_HIGHLIGHTS.map((item) => {
              const Icon = item.icon;
              return (
                <li key={item.title} className="flex items-start gap-3">
                  <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-teal-400/15 text-[#2DD4BF] ring-1 ring-teal-300/25">
                    <Icon className="h-4 w-4" aria-hidden="true" />
                  </span>
                  <div>
                    <div className="text-xs font-bold text-white">{item.title}</div>
                    <p className="mt-0.5 text-xs leading-relaxed text-slate-300">
                      {item.description}
                    </p>
                  </div>
                </li>
              );
            })}
          </ul>
        </aside>

        {/* Right Sign-in Form */}
        <div className="p-7 sm:p-9 lg:col-span-7">
          <div className="flex flex-col items-center text-center lg:items-start lg:text-left">
            <div className="mb-3 lg:hidden">
              <DocuPulseLogo size="lg" showSubtitle={false} />
            </div>
            <h1 className="text-xl font-bold text-[var(--dp-text-primary)] sm:text-2xl">
              เข้าสู่ระบบควบคุมเอกสาร
            </h1>
            <p className="mt-1 text-xs leading-relaxed text-[var(--dp-text-muted)]">
              Quality Document Control System สำหรับห้องปฏิบัติการทางการแพทย์
            </p>
          </div>

          <form onSubmit={handleSubmit} className="mt-6 space-y-4" noValidate>
            {errorMsg && (
              <div
                id="login-error"
                role="alert"
                className="flex items-start gap-2.5 rounded-xl border border-[#C32B83]/40 bg-[#F7B7D4]/25 px-3.5 py-3 text-xs font-medium text-[#9D174D] dark:bg-[#C32B83]/20 dark:text-[#F7B7D4]"
              >
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                <span>{errorMsg}</span>
              </div>
            )}

            <div>
              <label
                htmlFor="login-username"
                className="mb-1.5 block text-xs font-semibold text-[var(--dp-text-primary)]"
              >
                ชื่อผู้ใช้งาน
              </label>
              <div className="relative">
                <User
                  className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--dp-text-muted)]"
                  aria-hidden="true"
                />
                <input
                  id="login-username"
                  type="text"
                  autoComplete="username"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  aria-invalid={Boolean(errorMsg)}
                  aria-describedby={errorMsg ? 'login-error' : undefined}
                  placeholder="กรอกชื่อผู้ใช้งาน"
                  className="dp-input w-full rounded-xl py-2.5 pl-10 pr-4 text-base sm:text-sm"
                  disabled={submitting}
                />
              </div>
            </div>

            <div>
              <label
                htmlFor="login-password"
                className="mb-1.5 block text-xs font-semibold text-[var(--dp-text-primary)]"
              >
                รหัสผ่าน
              </label>
              <div className="relative">
                <Lock
                  className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--dp-text-muted)]"
                  aria-hidden="true"
                />
                <input
                  id="login-password"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  aria-invalid={Boolean(errorMsg)}
                  aria-describedby={errorMsg ? 'login-error' : undefined}
                  placeholder="กรอกรหัสผ่าน"
                  className="dp-input w-full rounded-xl py-2.5 pl-10 pr-11 text-base sm:text-sm"
                  disabled={submitting}
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((prev) => !prev)}
                  aria-label={showPassword ? 'ซ่อนอักขระที่กรอก' : 'แสดงอักขระที่กรอก'}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-lg p-1.5 text-[var(--dp-text-muted)] transition hover:text-[var(--dp-text-primary)]"
                >
                  {showPassword ? (
                    <EyeOff className="h-4 w-4" aria-hidden="true" />
                  ) : (
                    <Eye className="h-4 w-4" aria-hidden="true" />
                  )}
                </button>
              </div>
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="dp-btn-primary mt-2 flex w-full items-center justify-center gap-2 rounded-xl px-4 py-3 text-sm font-bold"
            >
              {submitting ? 'กำลังตรวจสอบสิทธิ์...' : 'เข้าสู่ระบบ'}
            </button>
          </form>

          <div className="mt-6 flex items-center justify-center gap-2 border-t border-[var(--dp-glass-border)] pt-4 text-xs text-[var(--dp-text-muted)] lg:justify-start">
            <ShieldCheck className="h-4 w-4 shrink-0 text-[var(--dp-accent)]" aria-hidden="true" />
            <span>การเข้าถึงเอกสารและไฟล์ทั้งหมดถูกเข้ารหัสและบันทึก Audit Log</span>
          </div>
        </div>
      </div>
    </div>
  );
}
