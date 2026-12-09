'use client';

import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import {
  ArchiveX,
  BadgeCheck,
  BellRing,
  BookOpenCheck,
  ChevronLeft,
  ChevronRight,
  ClipboardList,
  Copy,
  Eye,
  FileSpreadsheet,
  HelpCircle,
  History,
  LayoutDashboard,
  LogOut,
  Menu,
  Moon,
  Plus,
  Search,
  Settings,
  ShieldCheck,
  Sun,
  Users,
  X,
} from 'lucide-react';
import { DocuPulseLogo } from '@/components/DocuPulseLogo';
import { GlobalSearchModal } from '@/components/GlobalSearchModal';
import { useTheme } from '@/components/ThemeProvider';
import { useToast } from '@/components/ToastProvider';
import { DEFAULT_ROLE_PERMISSIONS, type PermissionCode, type UserRole } from '@/lib/domain';

export interface AppShellUser {
  id: string;
  username: string;
  fullName: string;
  email?: string | null;
  department?: string | null;
  role: string;
  roleName?: string;
  canDownload: boolean;
  isActive?: boolean;
  mustChangePassword: boolean;
  permissions?: PermissionCode[];
}

export function resolveUserPermissions(user: AppShellUser): PermissionCode[] {
  if (Array.isArray(user.permissions)) {
    return user.permissions;
  }
  const fallback = DEFAULT_ROLE_PERMISSIONS[user.role as UserRole];
  return fallback ? [...fallback] : [];
}

interface CurrentUserContextValue {
  user: AppShellUser | null;
  permissions: PermissionCode[];
  hasPerm: (code: PermissionCode) => boolean;
}

const CurrentUserContext = createContext<CurrentUserContextValue>({
  user: null,
  permissions: [],
  hasPerm: () => false,
});

export function useCurrentUser(): CurrentUserContextValue {
  return useContext(CurrentUserContext);
}

const SIDEBAR_STORAGE_KEY = 'docupulse-sidebar-collapsed';

interface NavItem {
  href: string;
  label: string;
  icon: typeof LayoutDashboard;
  requiresPermission?: PermissionCode;
}

const NAV_GROUPS: ReadonlyArray<{ title: string; items: readonly NavItem[] }> = [
  {
    title: 'เอกสารหลัก',
    items: [
      { href: '/', label: 'แดชบอร์ด', icon: LayoutDashboard },
      { href: '/master-list', label: 'ทะเบียนเอกสาร', icon: BookOpenCheck },
      {
        href: '/in-progress',
        label: 'เอกสารระหว่างดำเนินการ',
        icon: ClipboardList,
        requiresPermission: 'documents:view_non_active',
      },
      { href: '/review-due', label: 'ครบกำหนดทบทวน', icon: BellRing },
    ],
  },
  {
    title: 'กระบวนการควบคุม',
    items: [
      { href: '/publications', label: 'บันทึกประกาศใช้', icon: BadgeCheck },
      { href: '/revisions', label: 'บันทึกการแก้ไข', icon: History },
      { href: '/copies', label: 'บันทึกการทำสำเนา', icon: Copy },
      { href: '/reads', label: 'บันทึกการอ่านเอกสาร', icon: Eye },
      { href: '/cancellations', label: 'ยกเลิก / ทำลาย', icon: ArchiveX },
    ],
  },
  {
    title: 'รายงาน',
    items: [{ href: '/reports', label: 'รายงาน / พิมพ์', icon: FileSpreadsheet }],
  },
];

function isRouteActive(pathname: string, href: string): boolean {
  if (href === '/') {
    return pathname === '/';
  }
  return pathname === href || pathname.startsWith(`${href}/`);
}

export interface AppShellProps {
  user: AppShellUser;
  children: React.ReactNode;
}

export function AppShell({ user, children }: AppShellProps) {
  const pathname = usePathname() || '/';
  const router = useRouter();
  const { theme, toggleTheme } = useTheme();
  const { showToast } = useToast();

  const [collapsed, setCollapsed] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [manualOpen, setManualOpen] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);

  const permissions = useMemo(() => resolveUserPermissions(user), [user]);
  const hasPerm = useCallback(
    (code: PermissionCode) => permissions.includes(code),
    [permissions]
  );

  const canManageUsers = hasPerm('users:manage');
  const canManageRbac = hasPerm('rbac:manage');
  const canAccessSettings = hasPerm('settings:manage') || hasPerm('backup:export');
  const canCreateDoc = hasPerm('documents:create');

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(SIDEBAR_STORAGE_KEY);
      if (saved === 'true') {
        setCollapsed(true);
      }
    } catch {
      // Ignore storage errors
    }
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setSearchOpen((prev) => !prev);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const handleToggleCollapse = () => {
    setCollapsed((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(SIDEBAR_STORAGE_KEY, String(next));
      } catch {
        // Ignore storage errors
      }
      return next;
    });
  };

  const handleLogout = async () => {
    if (loggingOut) return;
    setLoggingOut(true);
    try {
      await fetch('/api/auth/logout', { method: 'POST' });
    } catch {
      // Redirect even if network hiccups
    } finally {
      setLoggingOut(false);
      showToast({ title: 'ออกจากระบบแล้ว', variant: 'info' });
      router.push('/login');
      router.refresh();
    }
  };

  const adminLinks = useMemo(() => {
    const links: NavItem[] = [];
    if (canManageUsers) {
      links.push({ href: '/admin/users', label: 'จัดการผู้ใช้งาน', icon: Users });
    }
    if (canManageRbac) {
      links.push({ href: '/admin/rbac', label: 'จัดการสิทธิ์ RBAC', icon: ShieldCheck });
    }
    if (canAccessSettings) {
      links.push({ href: '/settings', label: 'ตั้งค่า & Backup', icon: Settings });
    }
    return links;
  }, [canManageUsers, canManageRbac, canAccessSettings]);

  return (
    <CurrentUserContext.Provider value={{ user, permissions, hasPerm }}>
      <div className="dp-canvas flex min-h-screen w-full">
        {/* Desktop Collapsible Sidebar (>= 1024px) */}
        <aside
          data-testid="desktop-sidebar"
          data-collapsed={collapsed ? 'true' : 'false'}
          className={`dp-glass sticky top-0 hidden h-screen shrink-0 flex-col justify-between border-r border-[var(--dp-glass-border)] transition-all duration-200 lg:flex ${
            collapsed ? 'w-[64px] px-2 py-4' : 'w-[225px] px-3.5 py-4'
          }`}
        >
          <div className="flex min-h-0 flex-1 flex-col">
            <div
              className={`flex items-center ${
                collapsed ? 'justify-center' : 'justify-between px-1'
              } pb-4`}
            >
              <Link href="/" aria-label="หน้าหลัก DocuPulse" className="min-w-0">
                <DocuPulseLogo collapsed={collapsed} />
              </Link>
            </div>

            <button
              type="button"
              onClick={handleToggleCollapse}
              aria-label={collapsed ? 'ขยายแถบเมนูด้านข้าง' : 'ยุบแถบเมนูด้านข้าง'}
              title={collapsed ? 'ขยายแถบเมนูด้านข้าง' : 'ยุบแถบเมนูด้านข้าง'}
              className={`mb-3 flex items-center gap-2 rounded-xl border border-[var(--dp-glass-border)] bg-[var(--dp-glass-subtle)] px-2.5 py-1.5 text-xs font-medium text-[#39516E] transition hover:border-[#12A6A0] hover:text-[#142B46] dark:text-[#E8EDF2] dark:hover:text-white ${
                collapsed ? 'justify-center' : 'justify-between'
              }`}
            >
              {!collapsed && <span>ยุบแถบเมนู</span>}
              {collapsed ? (
                <ChevronRight className="h-4 w-4 shrink-0" />
              ) : (
                <ChevronLeft className="h-4 w-4 shrink-0" />
              )}
            </button>

            <nav aria-label="เมนูหลัก" className="flex-1 space-y-4 overflow-y-auto pr-0.5">
              {NAV_GROUPS.map((group) => (
                <div key={group.title}>
                  {!collapsed && (
                    <p className="mb-1.5 px-2.5 text-[10.5px] font-semibold tracking-wider text-[#5C738D] dark:text-[#9DB2C7]">
                      {group.title}
                    </p>
                  )}
                  <ul className="space-y-1">
                    {group.items
                      .filter((item) => !item.requiresPermission || hasPerm(item.requiresPermission))
                      .map((item) => {
                      const active = isRouteActive(pathname, item.href);
                      const Icon = item.icon;
                      return (
                        <li key={item.href}>
                          <Link
                            href={item.href}
                            title={item.label}
                            aria-label={item.label}
                            className={`group flex items-center rounded-xl py-2 text-[13.5px] font-medium transition ${
                              collapsed ? 'justify-center px-2' : 'gap-2.5 px-2.5'
                            } ${
                              active
                                ? 'bg-[#12A6A0]/15 font-semibold text-[#0B8E8E] ring-1 ring-[#12A6A0]/35 dark:bg-[#12A6A0]/25 dark:text-[#28C8C8]'
                                : 'text-[#39516E] hover:bg-[var(--dp-surface-hover)] hover:text-[#142B46] dark:text-[#E8EDF2] dark:hover:text-white'
                            }`}
                          >
                            <Icon
                              className={`h-[18px] w-[18px] shrink-0 ${
                                active
                                  ? 'text-[#12A6A0] dark:text-[#28C8C8]'
                                  : 'text-[#5C738D] group-hover:text-[#12A6A0] dark:text-[#9DB2C7]'
                              }`}
                            />
                            {!collapsed && <span className="truncate">{item.label}</span>}
                          </Link>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              ))}
            </nav>
          </div>

          <div className="mt-3 space-y-1 border-t border-[var(--dp-glass-border)] pt-3">
            {adminLinks.map((item) => {
              const active = isRouteActive(pathname, item.href);
              const Icon = item.icon;
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  title={item.label}
                  aria-label={item.label}
                  className={`flex items-center rounded-xl py-2 text-[13px] font-medium transition ${
                    collapsed ? 'justify-center px-2' : 'gap-2.5 px-2.5'
                  } ${
                    active
                      ? 'bg-[#12A6A0]/15 font-semibold text-[#0B8E8E] ring-1 ring-[#12A6A0]/35 dark:bg-[#12A6A0]/25 dark:text-[#28C8C8]'
                      : 'text-[#39516E] hover:bg-[var(--dp-surface-hover)] hover:text-[#142B46] dark:text-[#E8EDF2] dark:hover:text-white'
                  }`}
                >
                  <Icon className="h-[18px] w-[18px] shrink-0" />
                  {!collapsed && <span className="truncate">{item.label}</span>}
                </Link>
              );
            })}

            <button
              type="button"
              onClick={() => setManualOpen(true)}
              title="คู่มือการใช้งานย่อ"
              aria-label="คู่มือการใช้งานย่อ"
              className={`flex w-full items-center rounded-xl py-2 text-[13px] font-medium text-[#39516E] transition hover:bg-[var(--dp-surface-hover)] hover:text-[#142B46] dark:text-[#E8EDF2] dark:hover:text-white ${
                collapsed ? 'justify-center px-2' : 'gap-2.5 px-2.5'
              }`}
            >
              <HelpCircle className="h-[18px] w-[18px] shrink-0 text-[#2E6BC6] dark:text-[#68A2F7]" />
              {!collapsed && <span className="truncate">คู่มือการใช้งานย่อ</span>}
            </button>
          </div>
        </aside>

        {/* Main Content Column */}
        <div className="flex min-w-0 flex-1 flex-col">
          {/* Persistent Top Command Bar */}
          <header className="dp-glass sticky top-0 z-30 border-b border-[var(--dp-glass-border)] px-4 py-2.5 sm:px-6">
            <div className="mx-auto flex max-w-7xl items-center justify-between gap-3">
              <div className="flex min-w-0 flex-1 items-center gap-2.5">
                <Link href="/" className="lg:hidden" aria-label="หน้าหลัก">
                  <DocuPulseLogo showText={false} size="sm" />
                </Link>

                <button
                  type="button"
                  onClick={() => setSearchOpen(true)}
                  aria-label="ค้นหาเอกสารทั่วทั้งระบบ (Ctrl + K)"
                  className="dp-input flex w-full max-w-md items-center justify-between gap-2 rounded-2xl px-3.5 py-2 text-left text-xs sm:text-sm"
                >
                  <span className="flex min-w-0 items-center gap-2 text-[#5C738D] dark:text-[#9DB2C7]">
                    <Search className="h-4 w-4 shrink-0 text-[#12A6A0]" />
                    <span className="truncate">ค้นหาเอกสาร เลขที่ ชื่อ หรือ พ.ศ....</span>
                  </span>
                  <kbd className="hidden rounded-lg border border-[var(--dp-glass-border)] bg-[var(--dp-glass-subtle)] px-1.5 py-0.5 text-[10.5px] font-semibold text-[#5C738D] sm:inline-block dark:text-[#9DB2C7]">
                    Ctrl + K
                  </kbd>
                </button>
              </div>

              <div className="flex shrink-0 items-center gap-2">
                {canCreateDoc && (
                  <Link
                    href="/documents/new"
                    className="dp-btn-primary hidden items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-semibold sm:inline-flex"
                  >
                    <Plus className="h-4 w-4" />
                    <span>สร้างเอกสารใหม่</span>
                  </Link>
                )}

                <button
                  type="button"
                  onClick={toggleTheme}
                  aria-label={
                    theme === 'light'
                      ? 'สลับโหมดสีเป็น Dark Mode'
                      : 'สลับโหมดสีเป็น Light Mode'
                  }
                  title={theme === 'light' ? 'สลับเป็น Dark Mode' : 'สลับเป็น Light Mode'}
                  className="dp-glass-subtle inline-flex items-center gap-1.5 rounded-xl px-2.5 py-2 text-xs font-semibold text-[#142B46] transition hover:border-[#12A6A0] dark:text-white"
                >
                  {theme === 'light' ? (
                    <>
                      <Moon className="h-4 w-4 text-[#142B46]" />
                      <span className="hidden md:inline">Dark Mode</span>
                    </>
                  ) : (
                    <>
                      <Sun className="h-4 w-4 text-[#28C8C8]" />
                      <span className="hidden md:inline">Light Mode</span>
                    </>
                  )}
                </button>

                <div className="dp-glass-subtle hidden items-center gap-2 rounded-xl px-3 py-1.5 sm:flex">
                  <div className="text-right leading-tight">
                    <div className="max-w-[140px] truncate text-xs font-semibold text-[#142B46] dark:text-white">
                      {user.fullName}
                    </div>
                    <div className="text-[10.5px] font-medium text-[#0B8E8E] dark:text-[#28C8C8]">
                      {user.roleName ?? user.role}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={handleLogout}
                    disabled={loggingOut}
                    aria-label="ออกจากระบบ"
                    title="ออกจากระบบ"
                    className="rounded-lg p-1.5 text-[#5C738D] transition hover:bg-[#C32B83]/10 hover:text-[#C32B83] dark:text-[#9DB2C7] dark:hover:text-[#F7B7D4]"
                  >
                    <LogOut className="h-4 w-4" />
                  </button>
                </div>
              </div>
            </div>
          </header>

          {/* Main View Container */}
          <main className="mx-auto w-full max-w-7xl flex-1 px-4 pb-28 pt-5 sm:px-6 lg:pb-10">
            {children}
          </main>
        </div>

        {/* Mobile Floating Glass Bottom Dock (< 1024px) */}
        <nav
          aria-label="แถบนำทางมือถือ"
          className="dp-glass-elevated fixed bottom-3 left-3 right-3 z-40 flex items-center justify-around rounded-2xl px-2 py-2 lg:hidden"
        >
          <Link
            href="/"
            className={`flex flex-col items-center gap-0.5 rounded-xl px-2.5 py-1 text-[11px] font-medium ${
              pathname === '/'
                ? 'text-[#0B8E8E] dark:text-[#28C8C8]'
                : 'text-[#5C738D] dark:text-[#9DB2C7]'
            }`}
          >
            <LayoutDashboard className="h-5 w-5" />
            <span>หน้าหลัก</span>
          </Link>

          <Link
            href="/master-list"
            className={`flex flex-col items-center gap-0.5 rounded-xl px-2.5 py-1 text-[11px] font-medium ${
              isRouteActive(pathname, '/master-list')
                ? 'text-[#0B8E8E] dark:text-[#28C8C8]'
                : 'text-[#5C738D] dark:text-[#9DB2C7]'
            }`}
          >
            <BookOpenCheck className="h-5 w-5" />
            <span>ทะเบียน</span>
          </Link>

          {canCreateDoc ? (
            <Link
              href="/documents/new"
              aria-label="สร้างเอกสารใหม่"
              className="dp-btn-primary -mt-5 flex h-12 w-12 items-center justify-center rounded-2xl shadow-lg"
            >
              <Plus className="h-6 w-6" />
            </Link>
          ) : (
            <button
              type="button"
              onClick={() => setSearchOpen(true)}
              aria-label="ค้นหาเอกสาร"
              className="dp-btn-primary -mt-5 flex h-12 w-12 items-center justify-center rounded-2xl shadow-lg"
            >
              <Search className="h-5 w-5" />
            </button>
          )}

          <Link
            href="/review-due"
            className={`flex flex-col items-center gap-0.5 rounded-xl px-2.5 py-1 text-[11px] font-medium ${
              isRouteActive(pathname, '/review-due')
                ? 'text-[#0B8E8E] dark:text-[#28C8C8]'
                : 'text-[#5C738D] dark:text-[#9DB2C7]'
            }`}
          >
            <BellRing className="h-5 w-5" />
            <span>ทบทวน</span>
          </Link>

          <button
            type="button"
            onClick={() => setMobileMenuOpen(true)}
            aria-label="เมนูทั้งหมด"
            className="flex flex-col items-center gap-0.5 rounded-xl px-2.5 py-1 text-[11px] font-medium text-[#5C738D] dark:text-[#9DB2C7]"
          >
            <Menu className="h-5 w-5" />
            <span>เมนู</span>
          </button>
        </nav>

        {/* Mobile All-Modules Drawer */}
        {mobileMenuOpen && (
          <div
            className="fixed inset-0 z-50 flex items-end justify-center lg:hidden"
            style={{ backgroundColor: 'var(--dp-backdrop)' }}
            onClick={() => setMobileMenuOpen(false)}
          >
            <div
              role="dialog"
              aria-modal="true"
              aria-label="เมนูระบบควบคุมเอกสารทั้งหมด"
              onClick={(e) => e.stopPropagation()}
              className="dp-glass-elevated max-h-[82vh] w-full overflow-y-auto rounded-t-3xl p-5"
            >
              <div className="mb-4 flex items-center justify-between">
                <div>
                  <p className="text-sm font-bold text-[#142B46] dark:text-white">
                    {user.fullName}
                  </p>
                  <p className="text-xs text-[#0B8E8E] dark:text-[#28C8C8]">
                    {user.roleName ?? user.role}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setMobileMenuOpen(false)}
                  aria-label="ปิดเมนู"
                  className="rounded-xl p-2 text-[#5C738D] hover:bg-[#142B46]/5 dark:text-[#9DB2C7]"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>

              <div className="space-y-4">
                {NAV_GROUPS.map((group) => (
                  <div key={group.title}>
                    <p className="mb-1.5 text-[11px] font-semibold text-[#5C738D] dark:text-[#9DB2C7]">
                      {group.title}
                    </p>
                    <div className="grid grid-cols-2 gap-2">
                      {group.items
                        .filter((item) => !item.requiresPermission || hasPerm(item.requiresPermission))
                        .map((item) => {
                        const Icon = item.icon;
                        const active = isRouteActive(pathname, item.href);
                        return (
                          <Link
                            key={item.href}
                            href={item.href}
                            onClick={() => setMobileMenuOpen(false)}
                            className={`flex items-center gap-2 rounded-2xl border px-3 py-2.5 text-xs font-semibold ${
                              active
                                ? 'border-[#12A6A0] bg-[#12A6A0]/15 text-[#0B8E8E] dark:text-[#28C8C8]'
                                : 'border-[var(--dp-glass-border)] bg-[var(--dp-glass-subtle)] text-[#142B46] dark:text-white'
                            }`}
                          >
                            <Icon className="h-4 w-4 shrink-0 text-[#12A6A0]" />
                            <span className="truncate">{item.label}</span>
                          </Link>
                        );
                      })}
                    </div>
                  </div>
                ))}

                {adminLinks.length > 0 && (
                  <div>
                    <p className="mb-1.5 text-[11px] font-semibold text-[#5C738D] dark:text-[#9DB2C7]">
                      ผู้ดูแลระบบ
                    </p>
                    <div className="grid grid-cols-2 gap-2">
                      {adminLinks.map((item) => {
                        const Icon = item.icon;
                        return (
                          <Link
                            key={item.href}
                            href={item.href}
                            onClick={() => setMobileMenuOpen(false)}
                            className="flex items-center gap-2 rounded-2xl border border-[var(--dp-glass-border)] bg-[var(--dp-glass-subtle)] px-3 py-2.5 text-xs font-semibold text-[#142B46] dark:text-white"
                          >
                            <Icon className="h-4 w-4 shrink-0 text-[#2E6BC6]" />
                            <span className="truncate">{item.label}</span>
                          </Link>
                        );
                      })}
                    </div>
                  </div>
                )}

                <div className="flex items-center justify-between gap-2 border-t border-[var(--dp-glass-border)] pt-3">
                  <button
                    type="button"
                    onClick={() => {
                      setMobileMenuOpen(false);
                      setManualOpen(true);
                    }}
                    className="dp-glass-subtle flex flex-1 items-center justify-center gap-2 rounded-xl px-3 py-2.5 text-xs font-semibold text-[#142B46] dark:text-white"
                  >
                    <HelpCircle className="h-4 w-4 text-[#2E6BC6]" />
                    <span>คู่มือการใช้งานย่อ</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleLogout}
                    disabled={loggingOut}
                    className="flex items-center justify-center gap-1.5 rounded-xl border border-[#C32B83]/35 bg-[#F7B7D4]/25 px-4 py-2.5 text-xs font-semibold text-[#C32B83] dark:text-[#F7B7D4]"
                  >
                    <LogOut className="h-4 w-4" />
                    <span>ออกจากระบบ</span>
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Quick Manual Modal (Accessible to all roles) */}
        {manualOpen && (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center p-4"
            style={{ backgroundColor: 'var(--dp-backdrop)' }}
            onClick={() => setManualOpen(false)}
          >
            <div
              role="dialog"
              aria-modal="true"
              aria-label="คู่มือการใช้งานย่อ DocuPulse"
              onClick={(e) => e.stopPropagation()}
              className="dp-glass-elevated max-h-[85vh] w-full max-w-2xl overflow-y-auto rounded-3xl p-6"
            >
              <div className="flex items-start justify-between gap-4 border-b border-[var(--dp-glass-border)] pb-4">
                <div className="flex items-center gap-3">
                  <DocuPulseLogo showSubtitle={false} size="sm" />
                  <div>
                    <h2 className="text-base font-bold text-[#142B46] dark:text-white">
                      คู่มือการใช้งานย่อ
                    </h2>
                    <p className="text-xs text-[#5C738D] dark:text-[#9DB2C7]">
                      ระบบควบคุมเอกสารคุณภาพห้องปฏิบัติการ (DocuPulse)
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setManualOpen(false)}
                  aria-label="ปิดคู่มือ"
                  className="rounded-xl p-1.5 text-[#5C738D] hover:bg-[#142B46]/5 dark:text-[#9DB2C7]"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>

              <div className="mt-4 space-y-4 text-sm text-[#39516E] dark:text-[#E8EDF2]">
                <div className="dp-glass-subtle rounded-2xl p-4">
                  <h3 className="font-bold text-[#142B46] dark:text-white">
                    1. วงจรชีวิตเอกสาร 9 สถานะ
                  </h3>
                  <p className="mt-1 text-xs leading-relaxed">
                    ฉบับร่าง (DRAFT) → รอทบทวน → ทบทวนแล้ว → รออนุมัติ → อนุมัติแล้ว → ใช้งาน (ACTIVE)
                    โดยเมื่อประกาศใช้ฉบับแก้ไขใหม่ ระบบจะยกเลิกฉบับเดิมและสำเนาเก่าให้อัตโนมัติ
                  </p>
                </div>

                <div className="dp-glass-subtle rounded-2xl p-4">
                  <h3 className="font-bold text-[#142B46] dark:text-white">
                    2. การค้นหาทะเบียนเอกสารและวันที่ พ.ศ.
                  </h3>
                  <p className="mt-1 text-xs leading-relaxed">
                    กด <kbd className="rounded border px-1.5 py-0.5 text-[11px]">Ctrl + K</kbd>{' '}
                    ได้จากทุกหน้าเพื่อค้นหาเลขที่เอกสาร ชื่อเอกสาร หมวดหมู่ หรือวันที่ พ.ศ. (เช่น{' '}
                    <span className="dp-tabular font-semibold">09/12/2569</span> หรือ{' '}
                    <span className="dp-tabular font-semibold">2569</span>)
                  </p>
                </div>

                <div className="dp-glass-subtle rounded-2xl p-4">
                  <h3 className="font-bold text-[#142B46] dark:text-white">
                    3. การรับทราบเอกสารและสำเนาควบคุม
                  </h3>
                  <p className="mt-1 text-xs leading-relaxed">
                    เมื่อเปิดดูเอกสาร ระบบจะบันทึกประวัติการอ่านอัตโนมัติ และสามารถกดปุ่ม
                    &ldquo;รับทราบเอกสาร&rdquo; เพื่อยืนยันการรับทราบได้ ส่วนแผนกที่มีสำเนาจะแสดงรวมบนทะเบียนเอกสาร
                  </p>
                </div>

                <div className="dp-glass-subtle rounded-2xl p-4">
                  <h3 className="font-bold text-[#142B46] dark:text-white">
                    4. ความปลอดภัยของไฟล์ความลับ
                  </h3>
                  <p className="mt-1 text-xs leading-relaxed">
                    ไฟล์ทั้งหมดถูกเข้ารหัส AES-256-GCM บนเซิร์ฟเวอร์ ผู้ใช้ที่ไม่มีสิทธิ์ดาวน์โหลดจะดูเอกสารผ่านตัวแสดงผลภายในระบบพร้อมลายน้ำระบุตัวตน
                  </p>
                </div>
              </div>

              <div className="mt-5 flex justify-end">
                <button
                  type="button"
                  onClick={() => setManualOpen(false)}
                  className="dp-btn-primary rounded-xl px-4 py-2 text-xs font-semibold"
                >
                  เข้าใจแล้ว
                </button>
              </div>
            </div>
          </div>
        )}

        <GlobalSearchModal
          open={searchOpen}
          onClose={() => setSearchOpen(false)}
          canCreate={canCreateDoc}
        />
      </div>
    </CurrentUserContext.Provider>
  );
}
