'use client';

import React, { useCallback, useEffect, useState } from 'react';
import {
  KeyRound,
  Plus,
  Search,
  Trash2,
  Unlock,
  UserCog,
  Users,
  X,
} from 'lucide-react';
import { useCurrentUser } from '@/components/AppShell';
import { useLanguage } from '@/components/LanguageProvider';
import { useToast } from '@/components/ToastProvider';
import { AccessDeniedCard, ErrorRetryCard, TableSkeleton } from '@/components/WorkflowUiShared';
import { USER_ROLES } from '@/lib/domain';
import { getRoleDisplayLabel } from '@/lib/i18n';

interface AdminUserRow {
  id: string;
  username: string;
  fullName: string;
  email: string | null;
  department: string | null;
  role: string;
  roleName: string;
  canDownload: boolean;
  isActive: boolean;
  mustChangePassword: boolean;
  failedLoginAttempts: number;
  lockedUntil: string | null;
  createdAtTh: string;
}

interface RoleOption {
  code: string;
  name: string;
}

type UserModalState =
  | { mode: 'closed' }
  | { mode: 'create' }
  | { mode: 'edit'; user: AdminUserRow }
  | { mode: 'resetPassword'; user: AdminUserRow };

const SYSTEM_ROLE_LABELS: Record<string, string> = {
  ADMIN: 'ผู้ดูแลระบบ (ADMIN)',
  APPROVER: 'ผู้อนุมัติ (APPROVER)',
  EDITOR_REVIEWER: 'ผู้จัดทำและทบทวน (EDITOR_REVIEWER)',
  VIEWER: 'ผู้ดูเอกสาร (VIEWER)',
};

export default function AdminUsersPage() {
  const { user: currentUser, hasPerm } = useCurrentUser();
  const { locale, t } = useLanguage();
  const { showToast } = useToast();
  const canManageUsers = hasPerm('users:manage');

  const [users, setUsers] = useState<AdminUserRow[]>([]);
  const [roleOptions, setRoleOptions] = useState<RoleOption[]>(
    USER_ROLES.map((code) => ({ code, name: SYSTEM_ROLE_LABELS[code] ?? code }))
  );

  const [q, setQ] = useState('');
  const [roleFilter, setRoleFilter] = useState('');
  const [activeFilter, setActiveFilter] = useState<'all' | 'true' | 'false'>('all');

  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [modal, setModal] = useState<UserModalState>({ mode: 'closed' });

  // Form states
  const [username, setUsername] = useState('');
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [department, setDepartment] = useState('');
  const [role, setRole] = useState('VIEWER');
  const [canDownload, setCanDownload] = useState(false);
  const [isActive, setIsActive] = useState(true);
  const [password, setPassword] = useState('');
  const [modalError, setModalError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<AdminUserRow | null>(null);
  const [deleting, setDeleting] = useState(false);

  const loadData = useCallback(async () => {
    if (!canManageUsers) return;
    setLoading(true);
    setErrorMsg(null);
    try {
      const params = new URLSearchParams();
      if (q.trim()) params.set('q', q.trim());
      if (roleFilter) params.set('role', roleFilter);
      if (activeFilter !== 'all') params.set('isActive', activeFilter);

      const [usersRes, rolesRes] = await Promise.all([
        fetch(`/api/admin/users?${params.toString()}`, { cache: 'no-store' }),
        fetch('/api/admin/roles', { cache: 'no-store' }),
      ]);

      const usersData = await usersRes.json().catch(() => null);
      if (!usersRes.ok || !Array.isArray(usersData?.users)) {
        setErrorMsg(
          usersData?.error ??
            t('ไม่สามารถโหลดรายชื่อผู้ใช้งานได้', 'Unable to load user directory')
        );
        setUsers([]);
      } else {
        setUsers(usersData.users as AdminUserRow[]);
      }

      if (rolesRes.ok) {
        const rolesData = await rolesRes.json().catch(() => null);
        if (Array.isArray(rolesData?.roles) && rolesData.roles.length > 0) {
          setRoleOptions(
            (rolesData.roles as Array<{ code: string; name: string }>).map((r) => ({
              code: r.code,
              name: r.name,
            }))
          );
        }
      } else if (Array.isArray(usersData?.users)) {
        // Fallback when user has users:manage without rbac:manage
        const map = new Map<string, RoleOption>();
        for (const code of USER_ROLES) {
          map.set(code, { code, name: SYSTEM_ROLE_LABELS[code] ?? code });
        }
        for (const u of usersData.users as AdminUserRow[]) {
          if (!map.has(u.role)) {
            map.set(u.role, { code: u.role, name: u.roleName || u.role });
          }
        }
        setRoleOptions(Array.from(map.values()));
      }
    } catch {
      setErrorMsg(
        t(
          'ไม่สามารถเชื่อมต่อเซิร์ฟเวอร์เพื่อโหลดข้อมูลผู้ใช้งานได้',
          'Unable to connect to the server to load users'
        )
      );
      setUsers([]);
    } finally {
      setLoading(false);
    }
  }, [canManageUsers, q, roleFilter, activeFilter, t]);

  useEffect(() => {
    const t = window.setTimeout(() => {
      void loadData();
    }, 100);
    return () => window.clearTimeout(t);
  }, [loadData]);

  if (!canManageUsers) {
    return <AccessDeniedCard />;
  }

  const openCreateModal = () => {
    setUsername('');
    setFullName('');
    setEmail('');
    setDepartment('');
    setRole(
      roleOptions.find((r) => r.code === 'VIEWER')?.code ?? roleOptions[0]?.code ?? 'VIEWER'
    );
    setCanDownload(false);
    setIsActive(true);
    setPassword('');
    setModalError(null);
    setModal({ mode: 'create' });
  };

  const openEditModal = (u: AdminUserRow) => {
    setUsername(u.username);
    setFullName(u.fullName);
    setEmail(u.email ?? '');
    setDepartment(u.department ?? '');
    setRole(u.role);
    setCanDownload(u.canDownload);
    setIsActive(u.isActive);
    setPassword('');
    setModalError(null);
    setModal({ mode: 'edit', user: u });
  };

  const openResetPasswordModal = (u: AdminUserRow) => {
    setPassword('');
    setModalError(null);
    setModal({ mode: 'resetPassword', user: u });
  };

  const handleModalSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting || modal.mode === 'closed') return;
    setModalError(null);
    setSubmitting(true);

    try {
      if (modal.mode === 'create') {
        const res = await fetch('/api/admin/users', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            username: username.trim(),
            fullName: fullName.trim(),
            email: email.trim() || null,
            department: department.trim() || null,
            role,
            canDownload,
            isActive,
            password,
          }),
        });
        const data = await res.json().catch(() => null);
        if (!res.ok) {
          setModalError(
            data?.error ?? t('ไม่สามารถสร้างบัญชีผู้ใช้งานได้', 'Failed to create user account')
          );
          return;
        }
        showToast({
          title: t('สร้างบัญชีผู้ใช้งานสำเร็จ', 'User account created'),
          description: username.trim(),
          variant: 'success',
        });
      } else if (modal.mode === 'edit') {
        const res = await fetch(`/api/admin/users/${encodeURIComponent(modal.user.id)}`, {
          method: 'PATCH',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            fullName: fullName.trim(),
            email: email.trim() || null,
            department: department.trim() || null,
            role,
            canDownload,
            isActive,
          }),
        });
        const data = await res.json().catch(() => null);
        if (!res.ok) {
          setModalError(
            data?.error ?? t('ไม่สามารถแก้ไขข้อมูลผู้ใช้งานได้', 'Failed to update user account')
          );
          return;
        }
        showToast({
          title: t('บันทึกข้อมูลผู้ใช้งานแล้ว', 'User account updated'),
          description: modal.user.username,
          variant: 'success',
        });
      } else if (modal.mode === 'resetPassword') {
        const res = await fetch(`/api/admin/users/${encodeURIComponent(modal.user.id)}`, {
          method: 'PATCH',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ password }),
        });
        const data = await res.json().catch(() => null);
        if (!res.ok) {
          setModalError(data?.error ?? t('ไม่สามารถรีเซ็ตรหัสผ่านได้', 'Failed to reset password'));
          return;
        }
        showToast({
          title: t('รีเซ็ตรหัสผ่านสำเร็จ', 'Password reset'),
          description: t(
            'ผู้ใช้จะต้องเปลี่ยนรหัสผ่านเมื่อเข้าสู่ระบบครั้งถัดไป',
            'User will be required to change password on next sign-in'
          ),
          variant: 'success',
        });
      }

      setModal({ mode: 'closed' });
      await loadData();
    } catch {
      setModalError(t('ไม่สามารถเชื่อมต่อเซิร์ฟเวอร์ได้', 'Unable to connect to server'));
    } finally {
      setSubmitting(false);
    }
  };

  const handleQuickPatch = async (
    u: AdminUserRow,
    patch: Record<string, unknown>,
    successTitle: string
  ) => {
    try {
      const res = await fetch(`/api/admin/users/${encodeURIComponent(u.id)}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(patch),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        showToast({
          title: t('ดำเนินการไม่สำเร็จ', 'Action failed'),
          description: data?.error ?? t('กรุณาลองใหม่อีกครั้ง', 'Please try again'),
          variant: 'error',
        });
        return;
      }
      showToast({ title: successTitle, description: u.username, variant: 'success' });
      await loadData();
    } catch {
      showToast({
        title: t('เชื่อมต่อไม่สำเร็จ', 'Connection error'),
        description: t('ไม่สามารถอัปเดตบัญชีผู้ใช้งานได้', 'Unable to update user account'),
        variant: 'error',
      });
    }
  };

  const handleConfirmDeleteUser = async () => {
    if (!deleteTarget || deleting) return;
    setDeleting(true);
    try {
      const res = await fetch(`/api/admin/users/${encodeURIComponent(deleteTarget.id)}`, {
        method: 'DELETE',
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        showToast({
          title:
            res.status === 409
              ? t(
                  'ไม่สามารถลบบัญชีที่มีประวัติเอกสารได้',
                  'Cannot delete user with document history'
                )
              : t('ลบบัญชีไม่สำเร็จ', 'Failed to delete user'),
          description:
            data?.error ??
            t('กรุณาระงับการใช้งานบัญชีแทนการลบ', 'Please deactivate the account instead'),
          variant: res.status === 409 ? 'warning' : 'error',
        });
        setDeleteTarget(null);
        return;
      }
      showToast({
        title: t('ลบบัญชีผู้ใช้งานแล้ว', 'User account deleted'),
        description: deleteTarget.username,
        variant: 'success',
      });
      setDeleteTarget(null);
      await loadData();
    } catch {
      showToast({
        title: t('เชื่อมต่อไม่สำเร็จ', 'Connection error'),
        description: t('ไม่สามารถลบบัญชีผู้ใช้งานได้', 'Unable to delete user account'),
        variant: 'error',
      });
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="space-y-5">
      <section className="dp-glass flex flex-col justify-between gap-4 rounded-2xl p-5 sm:flex-row sm:items-center sm:p-6">
        <div className="min-w-0">
          <h1 className="flex items-center gap-2 text-xl font-bold text-[var(--dp-text-primary)] sm:text-2xl">
            <Users className="h-6 w-6 shrink-0 text-[var(--dp-accent)]" aria-hidden="true" />
            <span>{t('จัดการผู้ใช้งานระบบ', 'User Management')}</span>
          </h1>
          <p className="mt-1 text-xs text-[var(--dp-text-muted)]">
            {t(
              'สร้าง แก้ไข ระงับบัญชี รีเซ็ตรหัสผ่าน กำหนดบทบาท (Role) และควบคุมสิทธิ์การดาวน์โหลดไฟล์ต้นฉบับ',
              'Create, edit, deactivate accounts, reset passwords, assign roles, and control source file download permissions.'
            )}
          </p>
        </div>

        <button
          type="button"
          onClick={openCreateModal}
          className="dp-btn-primary inline-flex items-center gap-1.5 self-start rounded-2xl px-4 py-2.5 text-xs font-semibold"
        >
          <Plus className="h-4 w-4" aria-hidden="true" />
          <span>{t('เพิ่มผู้ใช้งาน', 'Add User')}</span>
        </button>
      </section>

      <section className="dp-glass rounded-2xl p-4 sm:p-5">
        <div className="grid gap-3 md:grid-cols-12">
          <div className="relative md:col-span-6">
            <Search
              className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--dp-text-muted)]"
              aria-hidden="true"
            />
            <input
              type="text"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              aria-label={t('ค้นหาผู้ใช้งาน', 'Search users')}
              placeholder={t(
                'ค้นหาชื่อผู้ใช้, ชื่อ-นามสกุล, อีเมล, แผนก...',
                'Search username, full name, email, department...'
              )}
              className="dp-input w-full rounded-2xl py-2 pl-10 pr-3.5 text-xs sm:text-sm"
            />
          </div>

          <div className="md:col-span-3">
            <select
              value={roleFilter}
              onChange={(e) => setRoleFilter(e.target.value)}
              aria-label={t('กรองตามบทบาท', 'Filter by role')}
              className="dp-input w-full rounded-2xl px-3 py-2 text-xs sm:text-sm"
            >
              <option value="">{t('ทุกบทบาท (Role)', 'All Roles')}</option>
              {roleOptions.map((r) => (
                <option key={r.code} value={r.code}>
                  {getRoleDisplayLabel(r.code, r.name, locale)} ({r.code})
                </option>
              ))}
            </select>
          </div>

          <div className="md:col-span-3">
            <select
              value={activeFilter}
              onChange={(e) => setActiveFilter(e.target.value as 'all' | 'true' | 'false')}
              aria-label={t('กรองตามสถานะบัญชี', 'Filter by account status')}
              className="dp-input w-full rounded-2xl px-3 py-2 text-xs sm:text-sm"
            >
              <option value="all">{t('ทุกสถานะบัญชี', 'All account statuses')}</option>
              <option value="true">{t('ใช้งานอยู่', 'Active')}</option>
              <option value="false">{t('ระงับการใช้งาน', 'Inactive')}</option>
            </select>
          </div>
        </div>
      </section>

      <section className="dp-glass overflow-hidden rounded-2xl">
        {loading ? (
          <TableSkeleton />
        ) : errorMsg ? (
          <ErrorRetryCard message={errorMsg} onRetry={loadData} />
        ) : users.length === 0 ? (
          <div className="p-10 text-center text-xs text-[var(--dp-text-muted)]">
            {t('ไม่พบผู้ใช้งานที่ตรงกับเงื่อนไข', 'No matching user accounts found')}
          </div>
        ) : (
          <div className="dp-table-sticky overflow-x-auto">
            <table className="w-full min-w-[920px] border-collapse text-left text-xs sm:text-[13px]">
              <thead>
                <tr
                  className="border-b border-[var(--dp-glass-border)] text-xs font-bold text-[var(--dp-text-secondary)]"
                  style={{ backgroundColor: 'var(--dp-table-header)' }}
                >
                  <th className="px-4 py-3.5">{t('ชื่อผู้ใช้งาน', 'Username')}</th>
                  <th className="px-4 py-3.5">{t('ชื่อ-นามสกุล', 'Full Name')}</th>
                  <th className="px-4 py-3.5">{t('แผนก / อีเมล', 'Department / Email')}</th>
                  <th className="px-4 py-3.5">{t('บทบาท (Role)', 'Role')}</th>
                  <th className="px-4 py-3.5">{t('สิทธิ์ดาวน์โหลด', 'Download Access')}</th>
                  <th className="px-4 py-3.5">{t('สถานะบัญชี', 'Account Status')}</th>
                  <th className="px-4 py-3.5 text-right">{t('จัดการ', 'Actions')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--dp-glass-border)]">
                {users.map((u) => {
                  const isSelf = currentUser?.id === u.id;
                  const lockedUntilMs = u.lockedUntil ? Date.parse(u.lockedUntil) : NaN;
                  const isLocked = Number.isFinite(lockedUntilMs) && lockedUntilMs > Date.now();
                  return (
                    <tr key={u.id} className="transition hover:bg-[var(--dp-table-row-hover)]">
                      <td className="dp-tabular px-4 py-3.5 font-bold text-[var(--dp-text-primary)]">
                        {u.username}
                      </td>
                      <td className="px-4 py-3.5 font-medium text-[var(--dp-text-primary)]">
                        {u.fullName}
                      </td>
                      <td className="px-4 py-3.5 text-[var(--dp-text-muted)]">
                        <div>{u.department || '—'}</div>
                        {u.email && <div className="text-xs">{u.email}</div>}
                      </td>
                      <td className="px-4 py-3.5">
                        <span className="rounded-xl border border-[var(--dp-accent)]/35 bg-[var(--dp-accent-soft)] px-2.5 py-0.5 text-xs font-semibold text-[var(--dp-accent-strong)]">
                          {getRoleDisplayLabel(u.role, u.roleName, locale)}
                        </span>
                      </td>
                      <td className="px-4 py-3.5">
                        <button
                          type="button"
                          onClick={() =>
                            void handleQuickPatch(
                              u,
                              { canDownload: !u.canDownload },
                              u.canDownload
                                ? t('ปิดสิทธิ์ดาวน์โหลดแล้ว', 'Download permission disabled')
                                : t('เปิดสิทธิ์ดาวน์โหลดแล้ว', 'Download permission enabled')
                            )
                          }
                          className={`rounded-full border px-2.5 py-0.5 text-xs font-semibold transition ${
                            u.canDownload
                              ? 'border-[var(--dp-accent)]/40 bg-[var(--dp-accent-soft)] text-[var(--dp-accent-strong)]'
                              : 'border-[var(--dp-danger-border)] bg-[var(--dp-danger-bg)] text-[var(--dp-danger)]'
                          }`}
                        >
                          {u.canDownload
                            ? t('ดาวน์โหลดได้', 'Download Allowed')
                            : t('ดูในระบบเท่านั้น', 'View Only')}
                        </button>
                      </td>
                      <td className="px-4 py-3.5">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span
                            className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                              u.isActive
                                ? 'bg-[var(--dp-accent-soft)] text-[var(--dp-accent-strong)]'
                                : 'bg-[var(--dp-glass-subtle)] text-[var(--dp-text-muted)]'
                            }`}
                          >
                            {u.isActive ? t('ใช้งานอยู่', 'Active') : t('ระงับ', 'Inactive')}
                          </span>
                          {isLocked && (
                            <span className="rounded-full bg-[var(--dp-danger-bg)] px-2 py-0.5 text-xs font-bold text-[var(--dp-danger)]">
                              {t('ล็อกชั่วคราว', 'Locked')}
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="px-4 py-3.5 text-right">
                        <div className="inline-flex flex-wrap justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={() => openEditModal(u)}
                            title={t('แก้ไขข้อมูลผู้ใช้', 'Edit user')}
                            className="dp-glass-subtle inline-flex items-center gap-1 rounded-xl px-2.5 py-1.5 text-xs font-semibold text-[var(--dp-text-primary)]"
                          >
                            <UserCog className="h-3.5 w-3.5 text-[var(--dp-accent)]" aria-hidden="true" />
                            <span>{t('แก้ไข', 'Edit')}</span>
                          </button>

                          <button
                            type="button"
                            onClick={() => openResetPasswordModal(u)}
                            title={t('รีเซ็ตรหัสผ่าน', 'Reset password')}
                            className="dp-glass-subtle inline-flex items-center gap-1 rounded-xl px-2.5 py-1.5 text-xs font-semibold text-[var(--dp-text-primary)]"
                          >
                            <KeyRound className="h-3.5 w-3.5 text-[var(--dp-info)]" aria-hidden="true" />
                            <span>{t('รีเซ็ตรหัส', 'Reset PW')}</span>
                          </button>

                          {isLocked && (
                            <button
                              type="button"
                              onClick={() =>
                                void handleQuickPatch(
                                  u,
                                  { unlock: true },
                                  t('ปลดล็อกบัญชีแล้ว', 'Account unlocked')
                                )
                              }
                              className="dp-glass-subtle inline-flex items-center gap-1 rounded-xl px-2.5 py-1.5 text-xs font-semibold text-[var(--dp-accent-strong)]"
                            >
                              <Unlock className="h-3.5 w-3.5" aria-hidden="true" />
                              <span>{t('ปลดล็อก', 'Unlock')}</span>
                            </button>
                          )}

                          {!isSelf && (
                            <button
                              type="button"
                              onClick={() => setDeleteTarget(u)}
                              aria-label={t(`ลบบัญชีผู้ใช้ ${u.username}`, `Delete user ${u.username}`)}
                              title={t('ลบบัญชีผู้ใช้', 'Delete user')}
                              className="rounded-xl border border-[var(--dp-danger-border)] bg-[var(--dp-danger-bg)] p-1.5 text-[var(--dp-danger)]"
                            >
                              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {modal.mode !== 'closed' && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          style={{ backgroundColor: 'var(--dp-backdrop)' }}
          onClick={() => setModal({ mode: 'closed' })}
        >
          <div
            role="dialog"
            aria-modal="true"
            onClick={(e) => e.stopPropagation()}
            className="dp-glass-elevated w-full max-w-lg rounded-2xl p-6"
          >
            <div className="flex items-center justify-between border-b border-[var(--dp-glass-border)] pb-3">
              <h2 className="text-base font-bold text-[var(--dp-text-primary)]">
                {modal.mode === 'create' && t('เพิ่มผู้ใช้งานใหม่', 'Add New User')}
                {modal.mode === 'edit' &&
                  t(`แก้ไขผู้ใช้งาน: ${modal.user.username}`, `Edit User: ${modal.user.username}`)}
                {modal.mode === 'resetPassword' &&
                  t(
                    `รีเซ็ตรหัสผ่าน: ${modal.user.username}`,
                    `Reset Password: ${modal.user.username}`
                  )}
              </h2>
              <button
                type="button"
                onClick={() => setModal({ mode: 'closed' })}
                aria-label={t('ปิดหน้าต่าง', 'Close dialog')}
                className="rounded-xl p-1 text-[var(--dp-text-muted)]"
              >
                <X className="h-5 w-5" aria-hidden="true" />
              </button>
            </div>

            <form onSubmit={handleModalSubmit} className="mt-4 space-y-4">
              {modalError && (
                <div className="rounded-2xl border border-[var(--dp-danger-border)] bg-[var(--dp-danger-bg)] px-3.5 py-2.5 text-xs font-semibold text-[var(--dp-danger)]">
                  {modalError}
                </div>
              )}

              {modal.mode !== 'resetPassword' ? (
                <>
                  {modal.mode === 'create' && (
                    <div>
                      <label
                        htmlFor="user-username"
                        className="mb-1 block text-xs font-semibold text-[var(--dp-text-primary)]"
                      >
                        {t('ชื่อผู้ใช้งาน (Username)', 'Username')}{' '}
                        <span className="text-[var(--dp-danger)]">*</span>
                      </label>
                      <input
                        id="user-username"
                        type="text"
                        value={username}
                        onChange={(e) => setUsername(e.target.value)}
                        placeholder={t('เช่น qa.officer1', 'e.g. qa.officer1')}
                        className="dp-input w-full rounded-2xl px-3.5 py-2 text-sm"
                      />
                    </div>
                  )}

                  <div>
                    <label
                      htmlFor="user-fullname"
                      className="mb-1 block text-xs font-semibold text-[var(--dp-text-primary)]"
                    >
                      {t('ชื่อ-นามสกุล', 'Full Name')} <span className="text-[var(--dp-danger)]">*</span>
                    </label>
                    <input
                      id="user-fullname"
                      type="text"
                      value={fullName}
                      onChange={(e) => setFullName(e.target.value)}
                      className="dp-input w-full rounded-2xl px-3.5 py-2 text-sm"
                    />
                  </div>

                  <div className="grid gap-3 sm:grid-cols-2">
                    <div>
                      <label
                        htmlFor="user-dept"
                        className="mb-1 block text-xs font-semibold text-[var(--dp-text-primary)]"
                      >
                        {t('แผนก', 'Department')}
                      </label>
                      <input
                        id="user-dept"
                        type="text"
                        value={department}
                        onChange={(e) => setDepartment(e.target.value)}
                        className="dp-input w-full rounded-2xl px-3.5 py-2 text-sm"
                      />
                    </div>
                    <div>
                      <label
                        htmlFor="user-email"
                        className="mb-1 block text-xs font-semibold text-[var(--dp-text-primary)]"
                      >
                        {t('อีเมล', 'Email')}
                      </label>
                      <input
                        id="user-email"
                        type="email"
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        className="dp-input w-full rounded-2xl px-3.5 py-2 text-sm"
                      />
                    </div>
                  </div>

                  <div>
                    <label
                      htmlFor="user-role"
                      className="mb-1 block text-xs font-semibold text-[var(--dp-text-primary)]"
                    >
                      {t('บทบาทผู้ใช้งาน (Role)', 'User Role')}{' '}
                      <span className="text-[var(--dp-danger)]">*</span>
                    </label>
                    <select
                      id="user-role"
                      value={role}
                      onChange={(e) => setRole(e.target.value)}
                      className="dp-input w-full rounded-2xl px-3.5 py-2 text-sm"
                    >
                      {roleOptions.map((r) => (
                        <option key={r.code} value={r.code}>
                          {getRoleDisplayLabel(r.code, r.name, locale)} ({r.code})
                        </option>
                      ))}
                    </select>
                  </div>

                  {modal.mode === 'create' && (
                    <div>
                      <label
                        htmlFor="user-password"
                        className="mb-1 block text-xs font-semibold text-[var(--dp-text-primary)]"
                      >
                        {t(
                          'รหัสผ่านเริ่มต้น (อย่างน้อย 8 ตัวอักษร)',
                          'Initial Password (at least 8 characters)'
                        )}{' '}
                        <span className="text-[var(--dp-danger)]">*</span>
                      </label>
                      <input
                        id="user-password"
                        type="password"
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        className="dp-input w-full rounded-2xl px-3.5 py-2 text-sm"
                      />
                    </div>
                  )}

                  <div className="flex flex-wrap gap-4 pt-1 text-xs font-semibold text-[var(--dp-text-primary)]">
                    <label className="flex cursor-pointer items-center gap-2">
                      <input
                        type="checkbox"
                        checked={canDownload}
                        onChange={(e) => setCanDownload(e.target.checked)}
                        className="h-4 w-4 accent-[var(--dp-accent)]"
                      />
                      <span>
                        {t('อนุญาตให้ดาวน์โหลดไฟล์ต้นฉบับ', 'Allow source file downloads')}
                      </span>
                    </label>

                    <label className="flex cursor-pointer items-center gap-2">
                      <input
                        type="checkbox"
                        checked={isActive}
                        onChange={(e) => setIsActive(e.target.checked)}
                        className="h-4 w-4 accent-[var(--dp-accent)]"
                      />
                      <span>{t('เปิดใช้งานบัญชี', 'Account Active')}</span>
                    </label>
                  </div>
                </>
              ) : (
                <div>
                  <label
                    htmlFor="reset-password"
                    className="mb-1 block text-xs font-semibold text-[var(--dp-text-primary)]"
                  >
                    {t(
                      'รหัสผ่านใหม่ชั่วคราว (อย่างน้อย 8 ตัวอักษร)',
                      'New Temporary Password (at least 8 characters)'
                    )}{' '}
                    <span className="text-[var(--dp-danger)]">*</span>
                  </label>
                  <input
                    id="reset-password"
                    type="password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    className="dp-input w-full rounded-2xl px-3.5 py-2 text-sm"
                  />
                  <p className="mt-1.5 text-xs text-[var(--dp-text-muted)]">
                    {t(
                      'เซสชันเดิมของผู้ใช้งานจะถูกยกเลิกทันที และระบบจะบังคับเปลี่ยนรหัสผ่านเมื่อเข้าสู่ระบบครั้งถัดไป',
                      'Existing user sessions are revoked immediately and the user must change password on next sign-in.'
                    )}
                  </p>
                </div>
              )}

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setModal({ mode: 'closed' })}
                  className="dp-glass-subtle rounded-xl px-4 py-2 text-xs font-semibold text-[var(--dp-text-primary)]"
                >
                  {t('ยกเลิก', 'Cancel')}
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="dp-btn-primary rounded-xl px-4 py-2 text-xs font-semibold"
                >
                  {submitting ? t('กำลังบันทึก...', 'Saving...') : t('บันทึก', 'Save')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {deleteTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          style={{ backgroundColor: 'var(--dp-backdrop)' }}
          onClick={() => !deleting && setDeleteTarget(null)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label={t('ยืนยันการลบบัญชีผู้ใช้งาน', 'Confirm delete user account')}
            onClick={(e) => e.stopPropagation()}
            className="dp-glass-elevated w-full max-w-md rounded-2xl p-6"
          >
            <div className="flex items-center justify-between border-b border-[var(--dp-glass-border)] pb-3">
              <h2 className="text-base font-bold text-[var(--dp-text-primary)]">
                {t('ยืนยันการลบบัญชีผู้ใช้งาน', 'Confirm Delete User Account')}
              </h2>
              <button
                type="button"
                disabled={deleting}
                onClick={() => setDeleteTarget(null)}
                aria-label={t('ปิดหน้าต่าง', 'Close dialog')}
                className="rounded-xl p-1 text-[var(--dp-text-muted)]"
              >
                <X className="h-5 w-5" aria-hidden="true" />
              </button>
            </div>

            <div className="mt-4 space-y-3 text-xs leading-relaxed text-[var(--dp-text-secondary)]">
              <p>
                {t('คุณต้องการลบบัญชีผู้ใช้', 'Are you sure you want to delete user')}{' '}
                <span className="dp-tabular font-bold text-[var(--dp-text-primary)]">
                  {deleteTarget.username}
                </span>{' '}
                ({deleteTarget.fullName}) {t('ใช่หรือไม่?', '?')}
              </p>
              <div className="rounded-2xl border border-[var(--dp-danger-border)] bg-[var(--dp-danger-bg)] p-3 text-[var(--dp-danger)]">
                {t(
                  'การลบบัญชีไม่สามารถกู้คืนได้ หากผู้ใช้งานมีประวัติการสร้าง แก้ไข หรืออนุมัติเอกสาร ระบบจะไม่อนุญาตให้ลบ (แนะนำให้ใช้วิธีระงับการใช้งานแทน)',
                  'Deleting an account cannot be undone. Accounts linked to document history cannot be deleted (deactivate the account instead).'
                )}
              </div>
            </div>

            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                disabled={deleting}
                onClick={() => setDeleteTarget(null)}
                className="dp-glass-subtle rounded-xl px-4 py-2 text-xs font-semibold text-[var(--dp-text-primary)]"
              >
                {t('ยกเลิก', 'Cancel')}
              </button>
              <button
                type="button"
                disabled={deleting}
                onClick={() => void handleConfirmDeleteUser()}
                className="rounded-xl bg-[var(--dp-danger)] px-4 py-2 text-xs font-semibold text-white transition hover:brightness-105 disabled:opacity-60"
              >
                {deleting ? t('กำลังลบบัญชี...', 'Deleting...') : t('ยืนยันลบบัญชี', 'Delete User')}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
