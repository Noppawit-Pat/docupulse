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
import { useToast } from '@/components/ToastProvider';
import { AccessDeniedCard, ErrorRetryCard, TableSkeleton } from '@/components/WorkflowUiShared';
import { USER_ROLES } from '@/lib/domain';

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
        setErrorMsg(usersData?.error ?? 'ไม่สามารถโหลดรายชื่อผู้ใช้งานได้');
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
      setErrorMsg('ไม่สามารถเชื่อมต่อเซิร์ฟเวอร์เพื่อโหลดข้อมูลผู้ใช้งานได้');
      setUsers([]);
    } finally {
      setLoading(false);
    }
  }, [canManageUsers, q, roleFilter, activeFilter]);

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
          setModalError(data?.error ?? 'ไม่สามารถสร้างบัญชีผู้ใช้งานได้');
          return;
        }
        showToast({
          title: 'สร้างบัญชีผู้ใช้งานสำเร็จ',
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
          setModalError(data?.error ?? 'ไม่สามารถแก้ไขข้อมูลผู้ใช้งานได้');
          return;
        }
        showToast({
          title: 'บันทึกข้อมูลผู้ใช้งานแล้ว',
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
          setModalError(data?.error ?? 'ไม่สามารถรีเซ็ตรหัสผ่านได้');
          return;
        }
        showToast({
          title: 'รีเซ็ตรหัสผ่านสำเร็จ',
          description: 'ผู้ใช้จะต้องเปลี่ยนรหัสผ่านเมื่อเข้าสู่ระบบครั้งถัดไป',
          variant: 'success',
        });
      }

      setModal({ mode: 'closed' });
      await loadData();
    } catch {
      setModalError('ไม่สามารถเชื่อมต่อเซิร์ฟเวอร์ได้');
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
          title: 'ดำเนินการไม่สำเร็จ',
          description: data?.error ?? 'กรุณาลองใหม่อีกครั้ง',
          variant: 'error',
        });
        return;
      }
      showToast({ title: successTitle, description: u.username, variant: 'success' });
      await loadData();
    } catch {
      showToast({
        title: 'เชื่อมต่อไม่สำเร็จ',
        description: 'ไม่สามารถอัปเดตบัญชีผู้ใช้งานได้',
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
          title: res.status === 409 ? 'ไม่สามารถลบบัญชีที่มีประวัติเอกสารได้' : 'ลบบัญชีไม่สำเร็จ',
          description: data?.error ?? 'กรุณาระงับการใช้งานบัญชีแทนการลบ',
          variant: res.status === 409 ? 'warning' : 'error',
        });
        setDeleteTarget(null);
        return;
      }
      showToast({
        title: 'ลบบัญชีผู้ใช้งานแล้ว',
        description: deleteTarget.username,
        variant: 'success',
      });
      setDeleteTarget(null);
      await loadData();
    } catch {
      showToast({
        title: 'เชื่อมต่อไม่สำเร็จ',
        description: 'ไม่สามารถลบบัญชีผู้ใช้งานได้',
        variant: 'error',
      });
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="space-y-5">
      <section className="dp-glass flex flex-col justify-between gap-4 rounded-3xl p-5 sm:flex-row sm:items-center sm:p-6">
        <div>
          <p className="text-xs font-semibold text-[#0B8E8E] dark:text-[#28C8C8]">
            User Management · Dynamic Roles & Download Access Control
          </p>
          <h1 className="mt-1 flex items-center gap-2 text-xl font-bold text-[#142B46] sm:text-2xl dark:text-white">
            <Users className="h-6 w-6 text-[#12A6A0]" />
            <span>จัดการผู้ใช้งานระบบ</span>
          </h1>
          <p className="mt-1 text-xs text-[#5C738D] dark:text-[#9DB2C7]">
            สร้าง แก้ไข ระงับบัญชี รีเซ็ตรหัสผ่าน กำหนดบทบาท (Role) และควบคุมสิทธิ์การดาวน์โหลดไฟล์ต้นฉบับ
          </p>
        </div>

        <button
          type="button"
          onClick={openCreateModal}
          className="dp-btn-primary inline-flex items-center gap-1.5 self-start rounded-2xl px-4 py-2.5 text-xs font-semibold"
        >
          <Plus className="h-4 w-4" />
          <span>เพิ่มผู้ใช้งาน</span>
        </button>
      </section>

      <section className="dp-glass rounded-3xl p-4 sm:p-5">
        <div className="grid gap-3 md:grid-cols-12">
          <div className="relative md:col-span-6">
            <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#5C738D]" />
            <input
              type="text"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="ค้นหาชื่อผู้ใช้, ชื่อ-นามสกุล, อีเมล, แผนก..."
              className="dp-input w-full rounded-2xl py-2 pl-10 pr-3.5 text-xs sm:text-sm"
            />
          </div>

          <div className="md:col-span-3">
            <select
              value={roleFilter}
              onChange={(e) => setRoleFilter(e.target.value)}
              aria-label="กรองตามบทบาท"
              className="dp-input w-full rounded-2xl px-3 py-2 text-xs sm:text-sm"
            >
              <option value="">ทุกบทบาท (Role)</option>
              {roleOptions.map((r) => (
                <option key={r.code} value={r.code}>
                  {r.name} ({r.code})
                </option>
              ))}
            </select>
          </div>

          <div className="md:col-span-3">
            <select
              value={activeFilter}
              onChange={(e) => setActiveFilter(e.target.value as 'all' | 'true' | 'false')}
              aria-label="กรองตามสถานะบัญชี"
              className="dp-input w-full rounded-2xl px-3 py-2 text-xs sm:text-sm"
            >
              <option value="all">ทุกสถานะบัญชี</option>
              <option value="true">ใช้งานอยู่</option>
              <option value="false">ระงับการใช้งาน</option>
            </select>
          </div>
        </div>
      </section>

      <section className="dp-glass overflow-hidden rounded-3xl">
        {loading ? (
          <TableSkeleton />
        ) : errorMsg ? (
          <ErrorRetryCard message={errorMsg} onRetry={loadData} />
        ) : users.length === 0 ? (
          <div className="p-10 text-center text-xs text-[#5C738D] dark:text-[#9DB2C7]">
            ไม่พบผู้ใช้งานที่ตรงกับเงื่อนไข
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[920px] border-collapse text-left text-xs sm:text-[13px]">
              <thead>
                <tr
                  className="border-b border-[var(--dp-glass-border)] text-[11.5px] font-bold text-[#39516E] dark:text-[#E8EDF2]"
                  style={{ backgroundColor: 'var(--dp-table-header)' }}
                >
                  <th className="px-4 py-3.5">ชื่อผู้ใช้งาน</th>
                  <th className="px-4 py-3.5">ชื่อ-นามสกุล</th>
                  <th className="px-4 py-3.5">แผนก / อีเมล</th>
                  <th className="px-4 py-3.5">บทบาท (Role)</th>
                  <th className="px-4 py-3.5">สิทธิ์ดาวน์โหลด</th>
                  <th className="px-4 py-3.5">สถานะบัญชี</th>
                  <th className="px-4 py-3.5 text-right">จัดการ</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--dp-glass-border)]">
                {users.map((u) => {
                  const isSelf = currentUser?.id === u.id;
                  const lockedUntilMs = u.lockedUntil ? Date.parse(u.lockedUntil) : NaN;
                  const isLocked = Number.isFinite(lockedUntilMs) && lockedUntilMs > Date.now();
                  return (
                    <tr key={u.id} className="transition hover:bg-[var(--dp-table-row-hover)]">
                      <td className="dp-tabular px-4 py-3.5 font-bold text-[#142B46] dark:text-white">
                        {u.username}
                      </td>
                      <td className="px-4 py-3.5 font-medium text-[#142B46] dark:text-white">
                        {u.fullName}
                      </td>
                      <td className="px-4 py-3.5 text-[#5C738D] dark:text-[#9DB2C7]">
                        <div>{u.department || '—'}</div>
                        {u.email && <div className="text-[11px]">{u.email}</div>}
                      </td>
                      <td className="px-4 py-3.5">
                        <span className="rounded-xl border border-[#12A6A0]/35 bg-[#12A6A0]/10 px-2.5 py-0.5 text-xs font-semibold text-[#0B8E8E] dark:text-[#28C8C8]">
                          {u.roleName}
                        </span>
                      </td>
                      <td className="px-4 py-3.5">
                        <button
                          type="button"
                          onClick={() =>
                            void handleQuickPatch(
                              u,
                              { canDownload: !u.canDownload },
                              u.canDownload ? 'ปิดสิทธิ์ดาวน์โหลดแล้ว' : 'เปิดสิทธิ์ดาวน์โหลดแล้ว'
                            )
                          }
                          className={`rounded-full border px-2.5 py-0.5 text-[11px] font-semibold transition ${
                            u.canDownload
                              ? 'border-[#12A6A0]/45 bg-[#12A6A0]/15 text-[#0B8E8E] dark:text-[#28C8C8]'
                              : 'border-[#C32B83]/35 bg-[#F7B7D4]/20 text-[#C32B83] dark:text-[#F7B7D4]'
                          }`}
                        >
                          {u.canDownload ? 'ดาวน์โหลดได้' : 'ดูในระบบเท่านั้น'}
                        </button>
                      </td>
                      <td className="px-4 py-3.5">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span
                            className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                              u.isActive
                                ? 'bg-[#12A6A0]/15 text-[#0B8E8E] dark:text-[#28C8C8]'
                                : 'bg-[#142B46]/10 text-[#5C738D] dark:bg-white/10 dark:text-[#9DB2C7]'
                            }`}
                          >
                            {u.isActive ? 'ใช้งานอยู่' : 'ระงับ'}
                          </span>
                          {isLocked && (
                            <span className="rounded-full bg-[#C32B83]/15 px-2 py-0.5 text-[10.5px] font-bold text-[#C32B83]">
                              ล็อกชั่วคราว
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="px-4 py-3.5 text-right">
                        <div className="inline-flex flex-wrap justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={() => openEditModal(u)}
                            title="แก้ไขข้อมูลผู้ใช้"
                            className="dp-glass-subtle inline-flex items-center gap-1 rounded-xl px-2.5 py-1.5 text-xs font-semibold text-[#142B46] dark:text-white"
                          >
                            <UserCog className="h-3.5 w-3.5 text-[#12A6A0]" />
                            <span>แก้ไข</span>
                          </button>

                          <button
                            type="button"
                            onClick={() => openResetPasswordModal(u)}
                            title="รีเซ็ตรหัสผ่าน"
                            className="dp-glass-subtle inline-flex items-center gap-1 rounded-xl px-2.5 py-1.5 text-xs font-semibold text-[#142B46] dark:text-white"
                          >
                            <KeyRound className="h-3.5 w-3.5 text-[#2E6BC6]" />
                            <span>รีเซ็ตรหัส</span>
                          </button>

                          {isLocked && (
                            <button
                              type="button"
                              onClick={() =>
                                void handleQuickPatch(u, { unlock: true }, 'ปลดล็อกบัญชีแล้ว')
                              }
                              className="dp-glass-subtle inline-flex items-center gap-1 rounded-xl px-2.5 py-1.5 text-xs font-semibold text-[#0B8E8E]"
                            >
                              <Unlock className="h-3.5 w-3.5" />
                              <span>ปลดล็อก</span>
                            </button>
                          )}

                          {!isSelf && (
                            <button
                              type="button"
                              onClick={() => setDeleteTarget(u)}
                              aria-label={`ลบบัญชีผู้ใช้ ${u.username}`}
                              title="ลบบัญชีผู้ใช้"
                              className="rounded-xl border border-[#C32B83]/35 bg-[#F7B7D4]/20 p-1.5 text-[#C32B83] dark:text-[#F7B7D4]"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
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
            className="dp-glass-elevated w-full max-w-lg rounded-3xl p-6"
          >
            <div className="flex items-center justify-between border-b border-[var(--dp-glass-border)] pb-3">
              <h2 className="text-base font-bold text-[#142B46] dark:text-white">
                {modal.mode === 'create' && 'เพิ่มผู้ใช้งานใหม่'}
                {modal.mode === 'edit' && `แก้ไขผู้ใช้งาน: ${modal.user.username}`}
                {modal.mode === 'resetPassword' && `รีเซ็ตรหัสผ่าน: ${modal.user.username}`}
              </h2>
              <button
                type="button"
                onClick={() => setModal({ mode: 'closed' })}
                aria-label="ปิดหน้าต่าง"
                className="rounded-xl p-1 text-[#5C738D]"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <form onSubmit={handleModalSubmit} className="mt-4 space-y-4">
              {modalError && (
                <div className="rounded-2xl border border-[#C32B83]/40 bg-[#F7B7D4]/20 px-3.5 py-2.5 text-xs font-semibold text-[#C32B83]">
                  {modalError}
                </div>
              )}

              {modal.mode !== 'resetPassword' ? (
                <>
                  {modal.mode === 'create' && (
                    <div>
                      <label
                        htmlFor="user-username"
                        className="mb-1 block text-xs font-semibold text-[#142B46] dark:text-[#E8EDF2]"
                      >
                        ชื่อผู้ใช้งาน (Username) <span className="text-[#C32B83]">*</span>
                      </label>
                      <input
                        id="user-username"
                        type="text"
                        value={username}
                        onChange={(e) => setUsername(e.target.value)}
                        placeholder="เช่น qa.officer1"
                        className="dp-input w-full rounded-2xl px-3.5 py-2 text-sm"
                      />
                    </div>
                  )}

                  <div>
                    <label
                      htmlFor="user-fullname"
                      className="mb-1 block text-xs font-semibold text-[#142B46] dark:text-[#E8EDF2]"
                    >
                      ชื่อ-นามสกุล <span className="text-[#C32B83]">*</span>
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
                        className="mb-1 block text-xs font-semibold text-[#142B46] dark:text-[#E8EDF2]"
                      >
                        แผนก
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
                        className="mb-1 block text-xs font-semibold text-[#142B46] dark:text-[#E8EDF2]"
                      >
                        อีเมล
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
                      className="mb-1 block text-xs font-semibold text-[#142B46] dark:text-[#E8EDF2]"
                    >
                      บทบาทผู้ใช้งาน (Role) <span className="text-[#C32B83]">*</span>
                    </label>
                    <select
                      id="user-role"
                      value={role}
                      onChange={(e) => setRole(e.target.value)}
                      className="dp-input w-full rounded-2xl px-3.5 py-2 text-sm"
                    >
                      {roleOptions.map((r) => (
                        <option key={r.code} value={r.code}>
                          {r.name} ({r.code})
                        </option>
                      ))}
                    </select>
                  </div>

                  {modal.mode === 'create' && (
                    <div>
                      <label
                        htmlFor="user-password"
                        className="mb-1 block text-xs font-semibold text-[#142B46] dark:text-[#E8EDF2]"
                      >
                        รหัสผ่านเริ่มต้น (อย่างน้อย 8 ตัวอักษร) <span className="text-[#C32B83]">*</span>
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

                  <div className="flex flex-wrap gap-4 pt-1 text-xs font-semibold">
                    <label className="flex cursor-pointer items-center gap-2">
                      <input
                        type="checkbox"
                        checked={canDownload}
                        onChange={(e) => setCanDownload(e.target.checked)}
                        className="h-4 w-4 accent-[#12A6A0]"
                      />
                      <span>อนุญาตให้ดาวน์โหลดไฟล์ต้นฉบับ</span>
                    </label>

                    <label className="flex cursor-pointer items-center gap-2">
                      <input
                        type="checkbox"
                        checked={isActive}
                        onChange={(e) => setIsActive(e.target.checked)}
                        className="h-4 w-4 accent-[#12A6A0]"
                      />
                      <span>เปิดใช้งานบัญชี</span>
                    </label>
                  </div>
                </>
              ) : (
                <div>
                  <label
                    htmlFor="reset-password"
                    className="mb-1 block text-xs font-semibold text-[#142B46] dark:text-[#E8EDF2]"
                  >
                    รหัสผ่านใหม่ชั่วคราว (อย่างน้อย 8 ตัวอักษร) <span className="text-[#C32B83]">*</span>
                  </label>
                  <input
                    id="reset-password"
                    type="password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    className="dp-input w-full rounded-2xl px-3.5 py-2 text-sm"
                  />
                  <p className="mt-1.5 text-[11px] text-[#5C738D] dark:text-[#9DB2C7]">
                    เซสชันเดิมของผู้ใช้งานจะถูกยกเลิกทันที และระบบจะบังคับเปลี่ยนรหัสผ่านเมื่อเข้าสู่ระบบครั้งถัดไป
                  </p>
                </div>
              )}

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setModal({ mode: 'closed' })}
                  className="dp-glass-subtle rounded-xl px-4 py-2 text-xs font-semibold text-[#142B46] dark:text-white"
                >
                  ยกเลิก
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="dp-btn-primary rounded-xl px-4 py-2 text-xs font-semibold"
                >
                  {submitting ? 'กำลังบันทึก...' : 'บันทึก'}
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
            aria-label="ยืนยันการลบบัญชีผู้ใช้งาน"
            onClick={(e) => e.stopPropagation()}
            className="dp-glass-elevated w-full max-w-md rounded-3xl p-6"
          >
            <div className="flex items-center justify-between border-b border-[var(--dp-glass-border)] pb-3">
              <h2 className="text-base font-bold text-[#142B46] dark:text-white">
                ยืนยันการลบบัญชีผู้ใช้งาน
              </h2>
              <button
                type="button"
                disabled={deleting}
                onClick={() => setDeleteTarget(null)}
                aria-label="ปิดหน้าต่าง"
                className="rounded-xl p-1 text-[#5C738D]"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="mt-4 space-y-3 text-xs leading-relaxed text-[#39516E] dark:text-[#E8EDF2]">
              <p>
                คุณต้องการลบบัญชีผู้ใช้{' '}
                <span className="dp-tabular font-bold text-[#142B46] dark:text-white">
                  {deleteTarget.username}
                </span>{' '}
                ({deleteTarget.fullName}) ใช่หรือไม่?
              </p>
              <div className="rounded-2xl border border-[#C32B83]/40 bg-[#F7B7D4]/20 p-3 text-[#C32B83] dark:text-[#F7B7D4]">
                การลบบัญชีไม่สามารถกู้คืนได้ หากผู้ใช้งานมีประวัติการสร้าง แก้ไข หรืออนุมัติเอกสาร ระบบจะไม่อนุญาตให้ลบ (แนะนำให้ใช้วิธีระงับการใช้งานแทน)
              </div>
            </div>

            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                disabled={deleting}
                onClick={() => setDeleteTarget(null)}
                className="dp-glass-subtle rounded-xl px-4 py-2 text-xs font-semibold text-[#142B46] dark:text-white"
              >
                ยกเลิก
              </button>
              <button
                type="button"
                disabled={deleting}
                onClick={() => void handleConfirmDeleteUser()}
                className="rounded-xl bg-[#C32B83] px-4 py-2 text-xs font-semibold text-white transition hover:brightness-105 disabled:opacity-60"
              >
                {deleting ? 'กำลังลบบัญชี...' : 'ยืนยันลบบัญชี'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
