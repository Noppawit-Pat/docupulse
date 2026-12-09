'use client';

import React, { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { AlertCircle, CheckCircle2, Eye, EyeOff, KeyRound, ShieldCheck, X } from 'lucide-react';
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

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showCurrent, setShowCurrent] = useState(false);
  const [showNew, setShowNew] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!open) {
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setShowCurrent(false);
      setShowNew(false);
      setShowConfirm(false);
      setSubmitting(false);
      setErrorMsg(null);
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
        className="dp-glass-elevated max-h-[90vh] w-full max-w-md overflow-y-auto rounded-3xl p-6"
      >
        <div className="flex items-start justify-between gap-3 border-b border-[var(--dp-glass-border)] pb-4">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-[#12A6A0]/15 text-[#0B8E8E] dark:bg-[#12A6A0]/25 dark:text-[#28C8C8]">
              <KeyRound className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <h2 className="text-base font-bold text-[#142B46] dark:text-white">
                เปลี่ยนรหัสผ่าน
              </h2>
              <p className="truncate text-xs text-[#5C738D] dark:text-[#9DB2C7]">
                {user.fullName} (@{user.username})
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={handleClose}
            disabled={submitting}
            aria-label="ปิดหน้าต่างเปลี่ยนรหัสผ่าน"
            className="rounded-xl p-1.5 text-[#5C738D] transition hover:bg-[#142B46]/5 disabled:opacity-50 dark:text-[#9DB2C7]"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="dp-glass-subtle mt-4 flex items-start gap-2.5 rounded-2xl p-3 text-xs leading-relaxed text-[#39516E] dark:text-[#E8EDF2]">
          <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-[#12A6A0]" />
          <p>
            รหัสผ่านใหม่ต้องมี 8–256 ตัวอักษรและไม่ซ้ำกับรหัสผ่านปัจจุบัน
            เมื่อบันทึกสำเร็จระบบจะออกจากอุปกรณ์อื่นให้อัตโนมัติ โดยเครื่องนี้ยังใช้งานต่อได้ทันที
          </p>
        </div>

        <form onSubmit={handleSubmit} className="mt-4 space-y-4" noValidate>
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
              htmlFor="modal-current-password"
              className="mb-1.5 block text-xs font-semibold text-[#142B46] dark:text-[#E8EDF2]"
            >
              รหัสผ่านปัจจุบัน
            </label>
            <div className="relative">
              <input
                id="modal-current-password"
                type={showCurrent ? 'text' : 'password'}
                autoComplete="current-password"
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                placeholder="กรอกรหัสผ่านปัจจุบัน"
                className="dp-input w-full rounded-2xl py-2.5 pl-3.5 pr-10 text-sm"
                disabled={submitting}
              />
              <button
                type="button"
                onClick={() => setShowCurrent((prev) => !prev)}
                aria-label={showCurrent ? 'ซ่อนรหัสผ่านปัจจุบัน' : 'แสดงรหัสผ่านปัจจุบัน'}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-lg p-1 text-[#5C738D] transition hover:text-[#142B46] dark:text-[#9DB2C7] dark:hover:text-white"
              >
                {showCurrent ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
          </div>

          <div>
            <label
              htmlFor="modal-new-password"
              className="mb-1.5 block text-xs font-semibold text-[#142B46] dark:text-[#E8EDF2]"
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
                className="dp-input w-full rounded-2xl py-2.5 pl-3.5 pr-10 text-sm"
                disabled={submitting}
              />
              <button
                type="button"
                onClick={() => setShowNew((prev) => !prev)}
                aria-label={showNew ? 'ซ่อนรหัสผ่านใหม่' : 'แสดงรหัสผ่านใหม่'}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-lg p-1 text-[#5C738D] transition hover:text-[#142B46] dark:text-[#9DB2C7] dark:hover:text-white"
              >
                {showNew ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
          </div>

          <div>
            <label
              htmlFor="modal-confirm-password"
              className="mb-1.5 block text-xs font-semibold text-[#142B46] dark:text-[#E8EDF2]"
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
                className="dp-input w-full rounded-2xl py-2.5 pl-3.5 pr-10 text-sm"
                disabled={submitting}
              />
              <button
                type="button"
                onClick={() => setShowConfirm((prev) => !prev)}
                aria-label={
                  showConfirm ? 'ซ่อนยืนยันรหัสผ่านใหม่' : 'แสดงยืนยันรหัสผ่านใหม่'
                }
                className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-lg p-1 text-[#5C738D] transition hover:text-[#142B46] dark:text-[#9DB2C7] dark:hover:text-white"
              >
                {showConfirm ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
          </div>

          <div className="flex items-center justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={handleClose}
              disabled={submitting}
              className="dp-glass-subtle rounded-xl px-4 py-2 text-xs font-semibold text-[#39516E] transition hover:border-[#12A6A0] disabled:opacity-50 dark:text-[#E8EDF2]"
            >
              ยกเลิก
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="dp-btn-primary inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-bold"
            >
              <CheckCircle2 className="h-4 w-4" />
              <span>{submitting ? 'กำลังบันทึกรหัสผ่าน...' : 'บันทึกรหัสผ่านใหม่'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
