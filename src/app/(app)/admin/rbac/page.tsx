'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Lock, Plus, RotateCcw, Save, ShieldCheck, Trash2, X } from 'lucide-react';
import { useCurrentUser } from '@/components/AppShell';
import { useLanguage } from '@/components/LanguageProvider';
import { useToast } from '@/components/ToastProvider';
import { AccessDeniedCard, ErrorRetryCard, TableSkeleton } from '@/components/WorkflowUiShared';
import {
  PERMISSION_CATALOG,
  type PermissionCatalogItem,
  type PermissionCode,
  type PermissionGroupKey,
} from '@/lib/domain';
import {
  getPermissionDesc,
  getPermissionGroupLabel,
  getPermissionLabel,
  getRoleDisplayLabel,
} from '@/lib/i18n';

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
  const { locale, t } = useLanguage();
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
          setErrorMsg(
            data?.error ?? t('ไม่สามารถโหลดข้อมูลบทบาทและสิทธิ์ได้', 'Unable to load RBAC roles')
          );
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
        setErrorMsg(
          t(
            'ไม่สามารถเชื่อมต่อเซิร์ฟเวอร์เพื่อโหลดข้อมูล RBAC ได้',
            'Unable to connect to the server to load RBAC configuration'
          )
        );
      } finally {
        setLoading(false);
      }
    },
    [canManageRbac, selectedCode, t]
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
        title: t('กรุณาเลือกสิทธิ์อย่างน้อย 1 รายการ', 'Please select at least 1 permission'),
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
          title: t('บันทึกสิทธิ์ไม่สำเร็จ', 'Failed to save permissions'),
          description: data?.error ?? t('กรุณาตรวจสอบข้อมูลอีกครั้ง', 'Please check your inputs'),
          variant: 'error',
        });
        return;
      }
      showToast({
        title: t('บันทึกสิทธิ์บทบาทสำเร็จ', 'Role permissions updated'),
        description: `${selectedRole.code} (${draftName.trim()})`,
        variant: 'success',
      });
      await loadRoles(selectedRole.code);
    } catch {
      showToast({
        title: t('เชื่อมต่อไม่สำเร็จ', 'Connection error'),
        description: t('ไม่สามารถบันทึกสิทธิ์ Role ได้', 'Unable to save role permissions'),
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
          title: t('คืนค่าเริ่มต้นไม่สำเร็จ', 'Failed to reset defaults'),
          description: data?.error ?? t('กรุณาลองใหม่อีกครั้ง', 'Please try again'),
          variant: 'error',
        });
        return;
      }
      showToast({
        title: t('คืนค่าเริ่มต้นสิทธิ์แล้ว', 'Role permissions reset to default'),
        description: selectedRole.code,
        variant: 'success',
      });
      await loadRoles(selectedRole.code);
    } catch {
      showToast({
        title: t('เชื่อมต่อไม่สำเร็จ', 'Connection error'),
        description: t('ไม่สามารถคืนค่าเริ่มต้น Role ได้', 'Unable to reset role'),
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
          title:
            res.status === 409
              ? t('ไม่สามารถลบบทบาทที่กำลังใช้งานอยู่ได้', 'Cannot delete a role in use')
              : t('ลบบทบาทไม่สำเร็จ', 'Failed to delete role'),
          description:
            data?.error ??
            t('กรุณาตรวจสอบผู้ใช้งานที่ถือบทบาทนี้ก่อนลบ', 'Reassign users holding this role first'),
          variant: res.status === 409 ? 'warning' : 'error',
        });
        setDeleteTarget(null);
        return;
      }
      showToast({
        title: t('ลบบทบาทสำเร็จ', 'Role deleted'),
        description: deleteTarget.code,
        variant: 'success',
      });
      setDeleteTarget(null);
      await loadRoles('ADMIN');
    } catch {
      showToast({
        title: t('เชื่อมต่อไม่สำเร็จ', 'Connection error'),
        description: t('ไม่สามารถลบบทบาทได้', 'Unable to delete role'),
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
        setCreateError(data?.error ?? t('ไม่สามารถสร้างบทบาทใหม่ได้', 'Failed to create role'));
        return;
      }
      showToast({
        title: t('สร้างบทบาทใหม่สำเร็จ', 'Role created'),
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
      setCreateError(
        t('ไม่สามารถเชื่อมต่อเซิร์ฟเวอร์เพื่อสร้างบทบาทได้', 'Unable to connect to the server')
      );
    } finally {
      setCreating(false);
    }
  };

  return (
    <div className="space-y-5">
      <section className="dp-glass flex flex-col justify-between gap-4 rounded-2xl p-5 sm:flex-row sm:items-center sm:p-6">
        <div className="min-w-0">
          <h1 className="flex items-center gap-2 text-xl font-bold text-[var(--dp-text-primary)] sm:text-2xl">
            <ShieldCheck className="h-6 w-6 shrink-0 text-[var(--dp-accent)]" aria-hidden="true" />
            <span>
              {t('จัดการสิทธิ์การใช้งานและบทบาท (RBAC)', 'Role & Permission Management (RBAC)')}
            </span>
          </h1>
          <p className="mt-1 text-xs text-[var(--dp-text-muted)]">
            {t(
              'กำหนดสิทธิ์การเข้าถึง 22 ความสามารถให้แก่ Role มาตรฐานหรือสร้าง Role ใหม่เฉพาะองค์กร',
              'Configure 22 fine-grained capabilities for built-in or custom organizational roles.'
            )}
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
          <Plus className="h-4 w-4" aria-hidden="true" />
          <span>{t('+ สร้าง Role ใหม่', '+ Create New Role')}</span>
        </button>
      </section>

      {loading ? (
        <div className="dp-glass rounded-2xl">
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
                  className={`dp-glass w-full rounded-2xl border p-4 text-left transition ${
                    active
                      ? 'border-[var(--dp-accent)] ring-1 ring-[var(--dp-accent)]/35'
                      : 'border-[var(--dp-glass-border)] hover:border-[var(--dp-accent)]/50'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="dp-tabular text-xs font-extrabold text-[var(--dp-accent-strong)]">
                      {role.code}
                    </span>
                    <span
                      className={`rounded-full px-2 py-0.5 text-xs font-semibold ${
                        role.isSystem
                          ? 'bg-[var(--dp-glass-subtle)] text-[var(--dp-text-secondary)]'
                          : 'bg-[var(--dp-info-bg)] text-[var(--dp-info)]'
                      }`}
                    >
                      {role.isSystem ? t('ระบบ', 'System') : t('กำหนดเอง', 'Custom')}
                    </span>
                  </div>
                  <div className="mt-1 text-sm font-bold text-[var(--dp-text-primary)]">
                    {getRoleDisplayLabel(role.code, role.name, locale)}
                  </div>
                  <div className="dp-tabular mt-1 text-xs text-[var(--dp-text-muted)]">
                    {t(
                      `${role.permissions.length} สิทธิ์ · ${role.userCount} บัญชีผู้ใช้`,
                      `${role.permissions.length} permissions · ${role.userCount} user(s)`
                    )}
                  </div>
                </button>
              );
            })}
          </aside>

          {/* Permission Matrix Editor */}
          <section className="dp-glass rounded-2xl p-5 sm:p-6 lg:col-span-8">
            {selectedRole && (
              <div className="space-y-5">
                <div className="flex flex-col justify-between gap-3 border-b border-[var(--dp-glass-border)] pb-4 sm:flex-row sm:items-center">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="dp-tabular rounded-xl bg-[var(--dp-accent-soft)] px-3 py-1 text-xs font-extrabold text-[var(--dp-accent-strong)]">
                        {selectedRole.code}
                      </span>
                      <span className="dp-tabular text-xs text-[var(--dp-text-muted)]">
                        {t(
                          `ถือสิทธิ์โดย ${selectedRole.userCount} บัญชี`,
                          `Assigned to ${selectedRole.userCount} user(s)`
                        )}
                      </span>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {selectedRole.isSystem ? (
                      <button
                        type="button"
                        disabled={saving}
                        onClick={handleResetRole}
                        className="dp-glass-subtle inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-semibold text-[var(--dp-text-primary)] hover:border-[var(--dp-accent)]"
                      >
                        <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>{t('คืนค่าเริ่มต้น', 'Reset Defaults')}</span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() => setDeleteTarget(selectedRole)}
                        className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--dp-danger-border)] bg-[var(--dp-danger-bg)] px-3 py-2 text-xs font-semibold text-[var(--dp-danger)]"
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>{t('ลบ Role', 'Delete Role')}</span>
                      </button>
                    )}

                    <button
                      type="button"
                      disabled={saving}
                      onClick={handleSaveRole}
                      className="dp-btn-primary inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold"
                    >
                      <Save className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>
                        {saving
                          ? t('กำลังบันทึก...', 'Saving...')
                          : t('บันทึกสิทธิ์ Role นี้', 'Save Role Permissions')}
                      </span>
                    </button>
                  </div>
                </div>

                {/* Role Name / Description */}
                <div className="grid gap-3 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-[var(--dp-text-primary)]">
                      {t('ชื่อบทบาท', 'Role Name')}
                    </label>
                    <input
                      type="text"
                      value={draftName}
                      onChange={(e) => setDraftName(e.target.value)}
                      className="dp-input w-full rounded-2xl px-3.5 py-2 text-sm"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-[var(--dp-text-primary)]">
                      {t('คำอธิบายบทบาท', 'Role Description')}
                    </label>
                    <input
                      type="text"
                      value={draftDescription}
                      onChange={(e) => setDraftDescription(e.target.value)}
                      placeholder={t('รายละเอียดบทบาทหน้าที่ (ถ้ามี)', 'Role description (optional)')}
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
                      <h2 className="mb-3 text-xs font-bold text-[var(--dp-accent-strong)]">
                        {getPermissionGroupLabel(
                          group.groupKey as PermissionGroupKey,
                          locale,
                          group.groupLabelTh
                        )}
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
                                  ? 'border-[var(--dp-accent)]/45 bg-[var(--dp-accent-soft)]'
                                  : 'border-[var(--dp-glass-border)] bg-[var(--dp-glass-bg)]'
                              } ${isLocked ? 'cursor-not-allowed opacity-90' : 'cursor-pointer'}`}
                            >
                              <input
                                type="checkbox"
                                checked={checked}
                                disabled={isLocked}
                                onChange={() => toggleDraftPermission(perm.code)}
                                className="mt-0.5 h-4 w-4 shrink-0 accent-[var(--dp-accent)]"
                              />
                              <div className="min-w-0 flex-1">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span className="text-xs font-bold text-[var(--dp-text-primary)]">
                                    {getPermissionLabel(perm.code, locale, perm.labelTh)}
                                  </span>
                                  {isLocked && (
                                    <span className="inline-flex items-center gap-1 rounded-full bg-[var(--dp-danger-bg)] px-2 py-0.5 text-xs font-bold text-[var(--dp-danger)]">
                                      <Lock className="h-2.5 w-2.5" aria-hidden="true" />
                                      {t('ล็อกสิทธิ์หลัก', 'Core Locked')}
                                    </span>
                                  )}
                                </div>
                                <p className="mt-0.5 text-xs leading-snug text-[var(--dp-text-muted)]">
                                  {getPermissionDesc(perm.code, locale, perm.descriptionTh)}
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
            aria-label={t('สร้างบทบาท (Role) ใหม่', 'Create new role')}
            onClick={(e) => e.stopPropagation()}
            className="dp-glass-elevated max-h-[85vh] w-full max-w-2xl overflow-y-auto rounded-2xl p-6"
          >
            <div className="flex items-center justify-between border-b border-[var(--dp-glass-border)] pb-3">
              <h2 className="text-base font-bold text-[var(--dp-text-primary)]">
                {t('สร้างบทบาท (Role) ใหม่', 'Create New Role')}
              </h2>
              <button
                type="button"
                onClick={() => setCreateOpen(false)}
                aria-label={t('ปิดหน้าต่าง', 'Close dialog')}
                className="rounded-xl p-1 text-[var(--dp-text-muted)]"
              >
                <X className="h-5 w-5" aria-hidden="true" />
              </button>
            </div>

            <form onSubmit={handleCreateRole} className="mt-4 space-y-4">
              {createError && (
                <div className="rounded-2xl border border-[var(--dp-danger-border)] bg-[var(--dp-danger-bg)] px-3.5 py-2.5 text-xs font-semibold text-[var(--dp-danger)]">
                  {createError}
                </div>
              )}

              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-[var(--dp-text-primary)]">
                    {t('รหัส Role (ภาษาอังกฤษพิมพ์ใหญ่)', 'Role Code (UPPERCASE)')}{' '}
                    <span className="text-[var(--dp-danger)]">*</span>
                  </label>
                  <input
                    type="text"
                    value={newCode}
                    onChange={(e) => setNewCode(e.target.value.toUpperCase())}
                    placeholder={t('เช่น QA_OFFICER', 'e.g. QA_OFFICER')}
                    className="dp-input dp-tabular w-full rounded-2xl px-3.5 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-[var(--dp-text-primary)]">
                    {t('ชื่อ Role ที่แสดงผล', 'Display Name')}{' '}
                    <span className="text-[var(--dp-danger)]">*</span>
                  </label>
                  <input
                    type="text"
                    value={newName}
                    onChange={(e) => setNewName(e.target.value)}
                    placeholder={t('เช่น เจ้าหน้าที่ประกันคุณภาพ', 'e.g. Quality Officer')}
                    className="dp-input w-full rounded-2xl px-3.5 py-2 text-sm"
                  />
                </div>
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold text-[var(--dp-text-primary)]">
                  {t('คำอธิบาย (ถ้ามี)', 'Description (Optional)')}
                </label>
                <input
                  type="text"
                  value={newDescription}
                  onChange={(e) => setNewDescription(e.target.value)}
                  className="dp-input w-full rounded-2xl px-3.5 py-2 text-sm"
                />
              </div>

              <div>
                <p className="mb-2 text-xs font-semibold text-[var(--dp-text-primary)]">
                  {t('เลือกสิทธิ์การใช้งานเริ่มต้น', 'Select Initial Permissions')}
                </p>
                <div className="grid max-h-60 gap-2 overflow-y-auto rounded-2xl border border-[var(--dp-glass-border)] p-3 sm:grid-cols-2">
                  {catalog.map((perm) => (
                    <label key={perm.code} className="flex items-start gap-2 text-xs text-[var(--dp-text-primary)]">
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
                        className="mt-0.5 accent-[var(--dp-accent)]"
                      />
                      <span>{getPermissionLabel(perm.code, locale, perm.labelTh)}</span>
                    </label>
                  ))}
                </div>
              </div>

              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setCreateOpen(false)}
                  className="dp-glass-subtle rounded-xl px-4 py-2 text-xs font-semibold text-[var(--dp-text-primary)]"
                >
                  {t('ยกเลิก', 'Cancel')}
                </button>
                <button
                  type="submit"
                  disabled={creating}
                  className="dp-btn-primary rounded-xl px-4 py-2 text-xs font-semibold"
                >
                  {creating ? t('กำลังสร้าง...', 'Creating...') : t('สร้าง Role ใหม่', 'Create Role')}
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
            aria-label={t('ยืนยันการลบบทบาท (Role)', 'Confirm delete role')}
            onClick={(e) => e.stopPropagation()}
            className="dp-glass-elevated w-full max-w-md rounded-2xl p-6"
          >
            <div className="flex items-center justify-between border-b border-[var(--dp-glass-border)] pb-3">
              <h2 className="text-base font-bold text-[var(--dp-text-primary)]">
                {t('ยืนยันการลบบทบาท (Role)', 'Confirm Delete Role')}
              </h2>
              <button
                type="button"
                disabled={saving}
                onClick={() => setDeleteTarget(null)}
                aria-label={t('ปิดหน้าต่าง', 'Close dialog')}
                className="rounded-xl p-1 text-[var(--dp-text-muted)]"
              >
                <X className="h-5 w-5" aria-hidden="true" />
              </button>
            </div>

            <div className="mt-4 space-y-3 text-xs leading-relaxed text-[var(--dp-text-secondary)]">
              <p>
                {t('คุณต้องการลบบทบาท', 'Are you sure you want to delete role')}{' '}
                <span className="dp-tabular font-bold text-[var(--dp-text-primary)]">
                  {deleteTarget.code}
                </span>{' '}
                ({deleteTarget.name}) {t('ใช่หรือไม่?', '?')}
              </p>
              <div className="rounded-2xl border border-[var(--dp-danger-border)] bg-[var(--dp-danger-bg)] p-3 text-[var(--dp-danger)]">
                {t(
                  'หากยังมีบัญชีผู้ใช้งานที่ถือบทบาทนี้อยู่ ระบบจะไม่อนุญาตให้ลบจนกว่าจะเปลี่ยนบทบาทของผู้ใช้งานเหล่านั้นก่อน',
                  'Roles currently assigned to users cannot be deleted until those users are reassigned.'
                )}
              </div>
            </div>

            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                disabled={saving}
                onClick={() => setDeleteTarget(null)}
                className="dp-glass-subtle rounded-xl px-4 py-2 text-xs font-semibold text-[var(--dp-text-primary)]"
              >
                {t('ยกเลิก', 'Cancel')}
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() => void handleConfirmDeleteRole()}
                className="rounded-xl bg-[var(--dp-danger)] px-4 py-2 text-xs font-semibold text-white transition hover:brightness-105 disabled:opacity-60"
              >
                {saving ? t('กำลังลบ...', 'Deleting...') : t('ยืนยันลบ Role', 'Delete Role')}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
