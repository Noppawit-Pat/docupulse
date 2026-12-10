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
import { useLanguage } from '@/components/LanguageProvider';
import { LanguageSwitcher } from '@/components/LanguageSwitcher';
import { useTheme } from '@/components/ThemeProvider';
import { useToast } from '@/components/ToastProvider';

const COMPLIANCE_HIGHLIGHTS = [
  {
    icon: GitBranch,
    titleTh: 'วงจรชีวิตเอกสาร 9 สถานะ',
    titleEn: '9-State Controlled Lifecycle',
    descTh: 'ควบคุมตั้งแต่ฉบับร่าง ทบทวน อนุมัติ ประกาศใช้ จนถึงทำลายตามรอบอัตโนมัติ',
    descEn: 'Governed from draft, review, and approval through publication and scheduled destruction.',
  },
  {
    icon: ShieldCheck,
    titleTh: 'เข้ารหัสไฟล์ AES-256-GCM',
    titleEn: 'AES-256-GCM Encrypted Vault',
    descTh: 'แสดงตัวอย่างพร้อมลายน้ำระบุตัวตน ป้องกันการรั่วไหลของเอกสารควบคุม',
    descEn: 'Dynamic user-attributed watermarks protect controlled files viewed in-browser.',
  },
  {
    icon: CalendarCheck2,
    titleTh: 'Audit Log และปฏิทิน พ.ศ.',
    titleEn: 'Full Audit Trail & Dual Calendar',
    descTh: 'บันทึกประวัติการอ่านและการแก้ไขครบถ้วนตามมาตรฐานห้องปฏิบัติการ',
    descEn: 'Complete read receipts, revision tracking, and laboratory quality compliance logs.',
  },
];

export default function LoginPage() {
  const router = useRouter();
  const { t } = useLanguage();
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
      setErrorMsg(t('กรุณาระบุชื่อผู้ใช้งาน', 'Please enter your username'));
      return;
    }
    if (!password) {
      setErrorMsg(t('กรุณาระบุรหัสผ่าน', 'Please enter your password'));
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
        setErrorMsg(
          data?.error ?? t('ชื่อผู้ใช้งานหรือรหัสผ่านไม่ถูกต้อง', 'Invalid username or password')
        );
        return;
      }

      const mustChange = Boolean(data?.user?.mustChangePassword);
      showToast({
        title: t('เข้าสู่ระบบสำเร็จ', 'Signed in successfully'),
        description: mustChange
          ? t('กรุณาเปลี่ยนรหัสผ่านก่อนเริ่มใช้งาน', 'Please change your password before continuing')
          : `${t('ยินดีต้อนรับ', 'Welcome')} ${data?.user?.fullName ?? ''}`.trim(),
        variant: mustChange ? 'info' : 'success',
      });

      router.push(mustChange ? '/change-password' : '/');
      router.refresh();
    } catch {
      setErrorMsg(
        t(
          'ไม่สามารถเชื่อมต่อเซิร์ฟเวอร์ได้ กรุณาลองใหม่อีกครั้ง',
          'Cannot connect to server. Please try again.'
        )
      );
    } finally {
      setSubmitting(false);
    }
  };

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
              {t(
                'ระบบควบคุมเอกสารคุณภาพสำหรับห้องปฏิบัติการทางการแพทย์',
                'Quality Document Control System for Medical Laboratories'
              )}
            </h2>
            <p className="mt-2 text-xs leading-relaxed text-slate-300">
              {t(
                'จัดการเอกสารมาตรฐาน ISO 15189 อย่างเป็นระบบ ตรวจสอบย้อนกลับได้ทุกขั้นตอน',
                'Manage ISO 15189 controlled SOPs, manuals, and forms with end-to-end traceability.'
              )}
            </p>
          </div>

          <ul className="relative z-10 mt-8 space-y-4">
            {COMPLIANCE_HIGHLIGHTS.map((item) => {
              const Icon = item.icon;
              return (
                <li key={item.titleEn} className="flex items-start gap-3">
                  <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-teal-400/15 text-[#2DD4BF] ring-1 ring-teal-300/25">
                    <Icon className="h-4 w-4" aria-hidden="true" />
                  </span>
                  <div>
                    <div className="text-xs font-bold text-white">
                      {t(item.titleTh, item.titleEn)}
                    </div>
                    <p className="mt-0.5 text-xs leading-relaxed text-slate-300">
                      {t(item.descTh, item.descEn)}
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
              {t('เข้าสู่ระบบควบคุมเอกสาร', 'Sign in to Document Control')}
            </h1>
            <p className="mt-1 text-xs leading-relaxed text-[var(--dp-text-muted)]">
              {t(
                'Quality Document Control System สำหรับห้องปฏิบัติการทางการแพทย์',
                'Medical Laboratory Quality Document Control Workspace'
              )}
            </p>
          </div>

          <form onSubmit={handleSubmit} className="mt-6 space-y-4" noValidate>
            {errorMsg && (
              <div
                id="login-error"
                role="alert"
                className="flex items-start gap-2.5 rounded-xl border border-[#C32B83]/40 bg-[var(--dp-danger-soft)] px-3.5 py-3 text-xs font-medium text-[var(--dp-danger)]"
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
                {t('ชื่อผู้ใช้งาน', 'Username')}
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
                  placeholder={t('กรอกชื่อผู้ใช้งาน', 'Enter your username')}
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
                {t('รหัสผ่าน', 'Password')}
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
                  placeholder={t('กรอกรหัสผ่าน', 'Enter your password')}
                  className="dp-input w-full rounded-xl py-2.5 pl-10 pr-11 text-base sm:text-sm"
                  disabled={submitting}
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((prev) => !prev)}
                  aria-label={
                    showPassword
                      ? t('ซ่อนอักขระที่กรอก', 'Hide entered characters')
                      : t('แสดงอักขระที่กรอก', 'Show entered characters')
                  }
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
              {submitting
                ? t('กำลังตรวจสอบสิทธิ์...', 'Verifying credentials...')
                : t('เข้าสู่ระบบ', 'Sign In')}
            </button>
          </form>

          <div className="mt-6 flex items-center justify-center gap-2 border-t border-[var(--dp-glass-border)] pt-4 text-xs text-[var(--dp-text-muted)] lg:justify-start">
            <ShieldCheck className="h-4 w-4 shrink-0 text-[var(--dp-accent)]" aria-hidden="true" />
            <span>
              {t(
                'การเข้าถึงเอกสารและไฟล์ทั้งหมดถูกเข้ารหัสและบันทึก Audit Log',
                'All document access and encrypted files are tracked in the security audit log'
              )}
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}
