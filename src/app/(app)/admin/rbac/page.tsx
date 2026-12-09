'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Lock, Plus, RotateCcw, Save, ShieldCheck, Trash2, X } from 'lucide-react';
import { useCurrentUser } from '@/components/AppShell';
import { useToast } from '@/components/ToastProvider';
import { AccessDeniedCard, ErrorRetryCard, TableSkeleton } from '@/components/WorkflowUiShared';
import {
  PERMISSION_CATALOG,
  type PermissionCatalogItem,
  type PermissionCode,
} from '@/lib/domain';

interface AdminRole {
  code: string;
  name: string;
  description: string | null;
  isSystem: boolean;
  permissions: PermissionCode[];
  userCount: number;
  updatedAtTh: string;
}

const PROTECTED_ADMIN_PERMISSIONS = new Set<PermissionCode>(['rbac:manage', 'users:manage']);

export default function AdminRbacPage() {
  const { hasPerm } = useCurrentUser();
  const { showToast } = useToast();
  const canManageRbac = hasPerm('rbac:manage');

  const [roles, setRoles] = useState<AdminRole[]>([]);
  const [catalog, setCatalog] = useState<readonly PermissionCatalogItem[]>(PERMISSION_CATALOG);
  const [selectedCode, setSelectedCode] = useState<string>('ADMIN');
  const [draftName, setDraftName] = useState('');
  const [draftDescription, setDraftDescription] = useState('');
  const [draftPermissions, setDraftPermissions] = useState<PermissionCode[]>([]);

  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // Create Role Modal
  const [createOpen, setCreateOpen] = useState(false);
  const [newCode, setNewCode] = useState('');
  const [newName, setNewName] = useState('');
  const [newDescription, setNewDescription] = useState('');
  const [newPermissions, setNewPermissions] = useState<PermissionCode[]>([
    'documents:view_active',
  ]);
  const [createError, setCreateError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<AdminRole | null>(null);

  const loadRoles = useCallback(
    async (preferCode?: string) => {
      if (!canManageRbac) return;
      setLoading(true);
      setErrorMsg(null);
      try {
        const res = await fetch('/api/admin/roles', { cache: 'no-store' });
        const data = await res.json().catch(() => null);
        if (!res.ok || !Array.isArray(data?.roles)) {
          setErrorMsg(data?.error ?? 'ไม่สามารถโหลดข้อมูลบทบาทและสิทธิ์ได้');
          setRoles([]);
        } else {
          const loadedRoles = data.roles as AdminRole[];
          setRoles(loadedRoles);
          if (Array.isArray(data.permissionCatalog) && data.permissionCatalog.length > 0) {
            setCatalog(data.permissionCatalog as PermissionCatalogItem[]);
          }
          const targetCode = preferCode ?? selectedCode;
          const matched =
            loadedRoles.find((r) => r.code === targetCode) ?? loadedRoles[0] ?? null;
          if (matched) {
            setSelectedCode(matched.code);
            setDraftName(matched.name);
            setDraftDescription(matched.description ?? '');
            setDraftPermissions([...matched.permissions]);
          }
        }
      } catch {
        setErrorMsg('ไม่สามารถเชื่อมต่อเซิร์ฟเวอร์เพื่อโหลดข้อมูล RBAC ได้');
      } finally {
        setLoading(false);
      }
    },
    [canManageRbac, selectedCode]
  );

  useEffect(() => {
    void loadRoles();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canManageRbac]);

  const selectedRole = useMemo(
    () => roles.find((r) => r.code === selectedCode) ?? null,
    [roles, selectedCode]
  );

  const groupedCatalog = useMemo(() => {
    const groups: Array<{
      groupKey: string;
      groupLabelTh: string;
      items: PermissionCatalogItem[];
    }> = [];
    const byKey = new Map<string, PermissionCatalogItem[]>();
    for (const item of catalog) {
      let arr = byKey.get(item.group);
      if (!arr) {
        arr = [];
        byKey.set(item.group, arr);
        groups.push({
          groupKey: item.group,
          groupLabelTh: item.groupLabelTh,
          items: arr,
        });
      }
      arr.push(item);
    }
    return groups;
  }, [catalog]);

  if (!canManageRbac) {
    return <AccessDeniedCard />;
  }

  const selectRole = (role: AdminRole) => {
    setSelectedCode(role.code);
    setDraftName(role.name);
    setDraftDescription(role.description ?? '');
    setDraftPermissions([...role.permissions]);
  };

  const toggleDraftPermission = (code: PermissionCode) => {
    if (selectedRole?.code === 'ADMIN' && PROTECTED_ADMIN_PERMISSIONS.has(code)) {
      return;
    }
    setDraftPermissions((prev) =>
      prev.includes(code) ? prev.filter((c) => c !== code) : [...prev, code]
    );
  };

  const handleSaveRole = async () => {
    if (!selectedRole || saving) return;
    if (draftPermissions.length === 0) {
      showToast({
        title: 'กรุณาเลือกสิทธิ์อย่างน้อย 1 รายการ',
        variant: 'warning',
      });
      return;
    }
    setSaving(true);
    try {
      const res = await fetch(`/api/admin/roles/${encodeURIComponent(selectedRole.code)}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          name: draftName.trim(),
          description: draftDescription.trim() || null,
          permissions: draftPermissions,
        }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        showToast({
          title: 'บันทึกสิทธิ์ไม่สำเร็จ',
          description: data?.error ?? 'กรุณาตรวจสอบข้อมูลอีกครั้ง',
          variant: 'error',
        });
        return;
      }
      showToast({
        title: 'บันทึกสิทธิ์บทบาทสำเร็จ',
        description: `${selectedRole.code} (${draftName.trim()})`,
        variant: 'success',
      });
      await loadRoles(selectedRole.code);
    } catch {
      showToast({
        title: 'เชื่อมต่อไม่สำเร็จ',
        description: 'ไม่สามารถบันทึกสิทธิ์ Role ได้',
        variant: 'error',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleResetRole = async () => {
    if (!selectedRole || !selectedRole.isSystem || saving) return;
    setSaving(true);
    try {
      const res = await fetch(
        `/api/admin/roles/${encodeURIComponent(selectedRole.code)}/reset`,
        { method: 'POST' }
      );
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        showToast({
          title: 'คืนค่าเริ่มต้นไม่สำเร็จ',
          description: data?.error ?? 'กรุณาลองใหม่อีกครั้ง',
          variant: 'error',
        });
        return;
      }
      showToast({
        title: 'คืนค่าเริ่มต้นสิทธิ์แล้ว',
        description: selectedRole.code,
        variant: 'success',
      });
      await loadRoles(selectedRole.code);
    } catch {
      showToast({
        title: 'เชื่อมต่อไม่สำเร็จ',
        description: 'ไม่สามารถคืนค่าเริ่มต้น Role ได้',
        variant: 'error',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmDeleteRole = async () => {
    if (!deleteTarget || deleteTarget.isSystem || saving) return;
    setSaving(true);
    try {
      const res = await fetch(`/api/admin/roles/${encodeURIComponent(deleteTarget.code)}`, {
        method: 'DELETE',
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        showToast({
          title: res.status === 409 ? 'ไม่สามารถลบบทบาทที่กำลังใช้งานอยู่ได้' : 'ลบบทบาทไม่สำเร็จ',
          description: data?.error ?? 'กรุณาตรวจสอบผู้ใช้งานที่ถือบทบาทนี้ก่อนลบ',
          variant: res.status === 409 ? 'warning' : 'error',
        });
        setDeleteTarget(null);
        return;
      }
      showToast({
        title: 'ลบบทบาทสำเร็จ',
        description: deleteTarget.code,
        variant: 'success',
      });
      setDeleteTarget(null);
      await loadRoles('ADMIN');
    } catch {
      showToast({
        title: 'เชื่อมต่อไม่สำเร็จ',
        description: 'ไม่สามารถลบบทบาทได้',
        variant: 'error',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleCreateRole = async (e: React.FormEvent) => {
    e.preventDefault();
    if (creating) return;
    setCreateError(null);
    setCreating(true);
    try {
      const res = await fetch('/api/admin/roles', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          code: newCode.trim().toUpperCase(),
          name: newName.trim(),
          description: newDescription.trim() || null,
          permissions: newPermissions,
        }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.role) {
        setCreateError(data?.error ?? 'ไม่สามารถสร้างบทบาทใหม่ได้');
        return;
      }
      showToast({
        title: 'สร้างบทบาทใหม่สำเร็จ',
        description: `${data.role.code} (${data.role.name})`,
        variant: 'success',
      });
      setCreateOpen(false);
      setNewCode('');
      setNewName('');
      setNewDescription('');
      setNewPermissions(['documents:view_active']);
      await loadRoles(data.role.code);
    } catch {
      setCreateError('ไม่สามารถเชื่อมต่อเซิร์ฟเวอร์เพื่อสร้างบทบาทได้');
    } finally {
      setCreating(false);
    }
  };

  return (
    <div className="space-y-5">
      <section className="dp-glass flex flex-col justify-between gap-4 rounded-3xl p-5 sm:flex-row sm:items-center sm:p-6">
        <div>
          <p className="text-xs font-semibold text-[#0B8E8E] dark:text-[#28C8C8]">
            Dynamic RBAC Matrix · 22 Fine-Grained Capabilities
          </p>
          <h1 className="mt-1 flex items-center gap-2 text-xl font-bold text-[#142B46] sm:text-2xl dark:text-white">
            <ShieldCheck className="h-6 w-6 text-[#12A6A0]" />
            <span>จัดการสิทธิ์การใช้งานและบทบาท (RBAC)</span>
          </h1>
          <p className="mt-1 text-xs text-[#5C738D] dark:text-[#9DB2C7]">
            กำหนดสิทธิ์การเข้าถึง 22 ความสามารถให้แก่ Role มาตรฐานหรือสร้าง Role ใหม่เฉพาะองค์กร
          </p>
        </div>

        <button
          type="button"
          onClick={() => {
            setCreateError(null);
            setCreateOpen(true);
          }}
          className="dp-btn-primary inline-flex items-center gap-1.5 self-start rounded-2xl px-4 py-2.5 text-xs font-semibold"
        >
          <Plus className="h-4 w-4" />
          <span>+ สร้าง Role ใหม่</span>
        </button>
      </section>

      {loading ? (
        <div className="dp-glass rounded-3xl">
          <TableSkeleton rows={6} />
        </div>
      ) : errorMsg ? (
        <ErrorRetryCard message={errorMsg} onRetry={() => loadRoles()} />
      ) : (
        <div className="grid gap-5 lg:grid-cols-12">
          {/* Role List Sidebar */}
          <aside className="space-y-2.5 lg:col-span-4">
            {roles.map((role) => {
              const active = role.code === selectedCode;
              return (
                <button
                  key={role.code}
                  type="button"
                  onClick={() => selectRole(role)}
                  className={`dp-glass w-full rounded-3xl border p-4 text-left transition ${
                    active
                      ? 'border-[#12A6A0] ring-1 ring-[#12A6A0]/35'
                      : 'border-[var(--dp-glass-border)] hover:border-[#12A6A0]/50'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="dp-tabular text-xs font-extrabold text-[#0B8E8E] dark:text-[#28C8C8]">
                      {role.code}
                    </span>
                    <span
                      className={`rounded-full px-2 py-0.5 text-[10.5px] font-semibold ${
                        role.isSystem
                          ? 'bg-[#142B46]/10 text-[#39516E] dark:bg-white/10 dark:text-[#E8EDF2]'
                          : 'bg-[#2E6BC6]/15 text-[#2E6BC6] dark:text-[#9FC2FA]'
                      }`}
                    >
                      {role.isSystem ? 'ระบบ' : 'กำหนดเอง'}
                    </span>
                  </div>
                  <div className="mt-1 text-sm font-bold text-[#142B46] dark:text-white">
                    {role.name}
                  </div>
                  <div className="dp-tabular mt-1 text-[11px] text-[#5C738D] dark:text-[#9DB2C7]">
                    {role.permissions.length} สิทธิ์ · {role.userCount} บัญชีผู้ใช้
                  </div>
                </button>
              );
            })}
          </aside>

          {/* Permission Matrix Editor */}
          <section className="dp-glass rounded-3xl p-5 sm:p-6 lg:col-span-8">
            {selectedRole && (
              <div className="space-y-5">
                <div className="flex flex-col justify-between gap-3 border-b border-[var(--dp-glass-border)] pb-4 sm:flex-row sm:items-center">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="dp-tabular rounded-xl bg-[#12A6A0]/15 px-3 py-1 text-xs font-extrabold text-[#0B8E8E] dark:text-[#28C8C8]">
                        {selectedRole.code}
                      </span>
                      <span className="dp-tabular text-xs text-[#5C738D] dark:text-[#9DB2C7]">
                        ถือสิทธิ์โดย {selectedRole.userCount} บัญชี
                      </span>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {selectedRole.isSystem ? (
                      <button
                        type="button"
                        disabled={saving}
                        onClick={handleResetRole}
                        className="dp-glass-subtle inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-semibold text-[#142B46] hover:border-[#12A6A0] dark:text-white"
                      >
                        <RotateCcw className="h-3.5 w-3.5" />
                        <span>คืนค่าเริ่มต้น</span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() => setDeleteTarget(selectedRole)}
                        className="inline-flex items-center gap-1.5 rounded-xl border border-[#C32B83]/45 bg-[#F7B7D4]/20 px-3 py-2 text-xs font-semibold text-[#C32B83] dark:text-[#F7B7D4]"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        <span>ลบ Role</span>
                      </button>
                    )}

                    <button
                      type="button"
                      disabled={saving}
                      onClick={handleSaveRole}
                      className="dp-btn-primary inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold"
                    >
                      <Save className="h-3.5 w-3.5" />
                      <span>{saving ? 'กำลังบันทึก...' : 'บันทึกสิทธิ์ Role นี้'}</span>
                    </button>
                  </div>
                </div>

                {/* Role Name / Description */}
                <div className="grid gap-3 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-[#142B46] dark:text-[#E8EDF2]">
                      ชื่อบทบาท
                    </label>
                    <input
                      type="text"
                      value={draftName}
                      onChange={(e) => setDraftName(e.target.value)}
                      className="dp-input w-full rounded-2xl px-3.5 py-2 text-sm"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-[#142B46] dark:text-[#E8EDF2]">
                      คำอธิบายบทบาท
                    </label>
                    <input
                      type="text"
                      value={draftDescription}
                      onChange={(e) => setDraftDescription(e.target.value)}
                      placeholder="รายละเอียดบทบาทหน้าที่ (ถ้ามี)"
                      className="dp-input w-full rounded-2xl px-3.5 py-2 text-sm"
                    />
                  </div>
                </div>

                {/* Grouped 22-Permission Switches */}
                <div className="space-y-4">
                  {groupedCatalog.map((group) => (
                    <div
                      key={group.groupKey}
                      className="dp-glass-subtle rounded-2xl p-4"
                    >
                      <h2 className="mb-3 text-xs font-bold text-[#0B8E8E] dark:text-[#28C8C8]">
                        {group.groupLabelTh}
                      </h2>
                      <div className="grid gap-2.5 sm:grid-cols-2">
                        {group.items.map((perm) => {
                          const checked = draftPermissions.includes(perm.code);
                          const isLocked =
                            selectedRole.code === 'ADMIN' &&
                            PROTECTED_ADMIN_PERMISSIONS.has(perm.code);

                          return (
                            <label
                              key={perm.code}
                              className={`flex items-start gap-2.5 rounded-2xl border p-3 transition ${
                                checked
                                  ? 'border-[#12A6A0]/45 bg-[#12A6A0]/8 dark:bg-[#12A6A0]/15'
                                  : 'border-[var(--dp-glass-border)] bg-white/50 dark:bg-[#091728]/45'
                              } ${isLocked ? 'cursor-not-allowed opacity-90' : 'cursor-pointer'}`}
                            >
                              <input
                                type="checkbox"
                                checked={checked}
                                disabled={isLocked}
                                onChange={() => toggleDraftPermission(perm.code)}
                                className="mt-0.5 h-4 w-4 shrink-0 accent-[#12A6A0]"
                              />
                              <div className="min-w-0 flex-1">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span className="text-xs font-bold text-[#142B46] dark:text-white">
                                    {perm.labelTh}
                                  </span>
                                  {isLocked && (
                                    <span className="inline-flex items-center gap-1 rounded-full bg-[#C32B83]/15 px-2 py-0.5 text-[10px] font-bold text-[#C32B83] dark:text-[#F7B7D4]">
                                      <Lock className="h-2.5 w-2.5" />
                                      ล็อกสิทธิ์หลัก
                                    </span>
                                  )}
                                </div>
                                <p className="mt-0.5 text-[11px] leading-snug text-[#5C738D] dark:text-[#9DB2C7]">
                                  {perm.descriptionTh}
                                </p>
                              </div>
                            </label>
                          );
                        })}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </section>
        </div>
      )}

      {/* Create Custom Role Modal */}
      {createOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          style={{ backgroundColor: 'var(--dp-backdrop)' }}
          onClick={() => setCreateOpen(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="สร้างบทบาท (Role) ใหม่"
            onClick={(e) => e.stopPropagation()}
            className="dp-glass-elevated max-h-[85vh] w-full max-w-2xl overflow-y-auto rounded-3xl p-6"
          >
            <div className="flex items-center justify-between border-b border-[var(--dp-glass-border)] pb-3">
              <h2 className="text-base font-bold text-[#142B46] dark:text-white">
                สร้างบทบาท (Role) ใหม่
              </h2>
              <button
                type="button"
                onClick={() => setCreateOpen(false)}
                aria-label="ปิดหน้าต่าง"
                className="rounded-xl p-1 text-[#5C738D]"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <form onSubmit={handleCreateRole} className="mt-4 space-y-4">
              {createError && (
                <div className="rounded-2xl border border-[#C32B83]/40 bg-[#F7B7D4]/20 px-3.5 py-2.5 text-xs font-semibold text-[#C32B83]">
                  {createError}
                </div>
              )}

              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-[#142B46] dark:text-[#E8EDF2]">
                    รหัส Role (ภาษาอังกฤษพิมพ์ใหญ่) <span className="text-[#C32B83]">*</span>
                  </label>
                  <input
                    type="text"
                    value={newCode}
                    onChange={(e) => setNewCode(e.target.value.toUpperCase())}
                    placeholder="เช่น QA_OFFICER"
                    className="dp-input dp-tabular w-full rounded-2xl px-3.5 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-[#142B46] dark:text-[#E8EDF2]">
                    ชื่อ Role ที่แสดงผล <span className="text-[#C32B83]">*</span>
                  </label>
                  <input
                    type="text"
                    value={newName}
                    onChange={(e) => setNewName(e.target.value)}
                    placeholder="เช่น เจ้าหน้าที่ประกันคุณภาพ"
                    className="dp-input w-full rounded-2xl px-3.5 py-2 text-sm"
                  />
                </div>
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold text-[#142B46] dark:text-[#E8EDF2]">
                  คำอธิบาย (ถ้ามี)
                </label>
                <input
                  type="text"
                  value={newDescription}
                  onChange={(e) => setNewDescription(e.target.value)}
                  className="dp-input w-full rounded-2xl px-3.5 py-2 text-sm"
                />
              </div>

              <div>
                <p className="mb-2 text-xs font-semibold text-[#142B46] dark:text-[#E8EDF2]">
                  เลือกสิทธิ์การใช้งานเริ่มต้น
                </p>
                <div className="grid max-h-60 gap-2 overflow-y-auto rounded-2xl border border-[var(--dp-glass-border)] p-3 sm:grid-cols-2">
                  {catalog.map((perm) => (
                    <label key={perm.code} className="flex items-start gap-2 text-xs">
                      <input
                        type="checkbox"
                        checked={newPermissions.includes(perm.code)}
                        onChange={() =>
                          setNewPermissions((prev) =>
                            prev.includes(perm.code)
                              ? prev.filter((c) => c !== perm.code)
                              : [...prev, perm.code]
                          )
                        }
                        className="mt-0.5 accent-[#12A6A0]"
                      />
                      <span>{perm.labelTh}</span>
                    </label>
                  ))}
                </div>
              </div>

              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setCreateOpen(false)}
                  className="dp-glass-subtle rounded-xl px-4 py-2 text-xs font-semibold text-[#142B46] dark:text-white"
                >
                  ยกเลิก
                </button>
                <button
                  type="submit"
                  disabled={creating}
                  className="dp-btn-primary rounded-xl px-4 py-2 text-xs font-semibold"
                >
                  {creating ? 'กำลังสร้าง...' : 'สร้าง Role ใหม่'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Delete Custom Role Confirmation Modal */}
      {deleteTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          style={{ backgroundColor: 'var(--dp-backdrop)' }}
          onClick={() => !saving && setDeleteTarget(null)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="ยืนยันการลบบทบาท (Role)"
            onClick={(e) => e.stopPropagation()}
            className="dp-glass-elevated w-full max-w-md rounded-3xl p-6"
          >
            <div className="flex items-center justify-between border-b border-[var(--dp-glass-border)] pb-3">
              <h2 className="text-base font-bold text-[#142B46] dark:text-white">
                ยืนยันการลบบทบาท (Role)
              </h2>
              <button
                type="button"
                disabled={saving}
                onClick={() => setDeleteTarget(null)}
                aria-label="ปิดหน้าต่าง"
                className="rounded-xl p-1 text-[#5C738D]"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="mt-4 space-y-3 text-xs leading-relaxed text-[#39516E] dark:text-[#E8EDF2]">
              <p>
                คุณต้องการลบบทบาท{' '}
                <span className="dp-tabular font-bold text-[#142B46] dark:text-white">
                  {deleteTarget.code}
                </span>{' '}
                ({deleteTarget.name}) ใช่หรือไม่?
              </p>
              <div className="rounded-2xl border border-[#C32B83]/40 bg-[#F7B7D4]/20 p-3 text-[#C32B83] dark:text-[#F7B7D4]">
                หากยังมีบัญชีผู้ใช้งานที่ถือบทบาทนี้อยู่ ระบบจะไม่อนุญาตให้ลบจนกว่าจะเปลี่ยนบทบาทของผู้ใช้งานเหล่านั้นก่อน
              </div>
            </div>

            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                disabled={saving}
                onClick={() => setDeleteTarget(null)}
                className="dp-glass-subtle rounded-xl px-4 py-2 text-xs font-semibold text-[#142B46] dark:text-white"
              >
                ยกเลิก
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() => void handleConfirmDeleteRole()}
                className="rounded-xl bg-[#C32B83] px-4 py-2 text-xs font-semibold text-white transition hover:brightness-105 disabled:opacity-60"
              >
                {saving ? 'กำลังลบ...' : 'ยืนยันลบ Role'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
