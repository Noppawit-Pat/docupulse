'use client';

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import {
  ArchiveX,
  BadgeCheck,
  BellRing,
  BookOpenCheck,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ClipboardList,
  Copy,
  Eye,
  FileSpreadsheet,
  HelpCircle,
  History,
  KeyRound,
  LayoutDashboard,
  LogOut,
  Menu,
  Moon,
  Plus,
  Search,
  Settings,
  ShieldCheck,
  Sun,
  User,
  Users,
  X,
} from 'lucide-react';
import { ChangePasswordModal } from '@/components/ChangePasswordModal';
import { DocuPulseLogo } from '@/components/DocuPulseLogo';
import { GlobalSearchModal } from '@/components/GlobalSearchModal';
import { useLanguage } from '@/components/LanguageProvider';
import { LanguageSwitcher } from '@/components/LanguageSwitcher';
import { useTheme } from '@/components/ThemeProvider';
import { useToast } from '@/components/ToastProvider';
import { DEFAULT_ROLE_PERMISSIONS, type PermissionCode, type UserRole } from '@/lib/domain';
import type { SidebarNavCounts } from '@/lib/documents-query';
import { getRoleDisplayLabel } from '@/lib/i18n';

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
  refreshNavCounts: () => Promise<void>;
}

const CurrentUserContext = createContext<CurrentUserContextValue>({
  user: null,
  permissions: [],
  hasPerm: () => false,
  refreshNavCounts: async () => {},
});

export function useCurrentUser(): CurrentUserContextValue {
  return useContext(CurrentUserContext);
}

const SIDEBAR_STORAGE_KEY = 'docupulse-sidebar-collapsed';

type NavCountKey =
  | 'masterList'
  | 'inProgress'
  | 'reviewDue'
  | 'publications'
  | 'revisions'
  | 'copies'
  | 'reads'
  | 'cancellations';

type BadgeTone = 'neutral' | 'attention' | 'urgent';

interface NavItem {
  href: string;
  labelTh: string;
  labelEn: string;
  icon: typeof LayoutDashboard;
  requiresPermission?: PermissionCode;
  countKey?: NavCountKey;
  badgeTone?: BadgeTone;
}

const NAV_GROUPS: ReadonlyArray<{
  titleTh: string;
  titleEn: string;
  items: readonly NavItem[];
}> = [
  {
    titleTh: 'เอกสารหลัก',
    titleEn: 'Core Documents',
    items: [
      { href: '/', labelTh: 'แดชบอร์ด', labelEn: 'Dashboard', icon: LayoutDashboard },
      {
        href: '/master-list',
        labelTh: 'ทะเบียนเอกสาร',
        labelEn: 'Master List',
        icon: BookOpenCheck,
        countKey: 'masterList',
        badgeTone: 'neutral',
      },
      {
        href: '/in-progress',
        labelTh: 'เอกสารระหว่างดำเนินการ',
        labelEn: 'In-Progress Documents',
        icon: ClipboardList,
        requiresPermission: 'documents:view_non_active',
        countKey: 'inProgress',
        badgeTone: 'attention',
      },
      {
        href: '/review-due',
        labelTh: 'ครบกำหนดทบทวน',
        labelEn: 'Review Due',
        icon: BellRing,
        countKey: 'reviewDue',
        badgeTone: 'urgent',
      },
    ],
  },
  {
    titleTh: 'กระบวนการควบคุม',
    titleEn: 'Control Workflows',
    items: [
      {
        href: '/publications',
        labelTh: 'บันทึกประกาศใช้',
        labelEn: 'Publications',
        icon: BadgeCheck,
        countKey: 'publications',
        badgeTone: 'attention',
      },
      {
        href: '/revisions',
        labelTh: 'บันทึกการแก้ไข',
        labelEn: 'Revision History',
        icon: History,
        countKey: 'revisions',
        badgeTone: 'neutral',
      },
      {
        href: '/copies',
        labelTh: 'บันทึกการทำสำเนา',
        labelEn: 'Controlled Copies',
        icon: Copy,
        countKey: 'copies',
        badgeTone: 'neutral',
      },
      {
        href: '/reads',
        labelTh: 'บันทึกการอ่านเอกสาร',
        labelEn: 'Read Logs',
        icon: Eye,
        countKey: 'reads',
        badgeTone: 'neutral',
      },
      {
        href: '/cancellations',
        labelTh: 'ยกเลิก / ทำลาย',
        labelEn: 'Cancel / Destroy',
        icon: ArchiveX,
        countKey: 'cancellations',
        badgeTone: 'neutral',
      },
    ],
  },
  {
    titleTh: 'รายงาน',
    titleEn: 'Reports',
    items: [
      { href: '/reports', labelTh: 'รายงาน / พิมพ์', labelEn: 'Reports & Print', icon: FileSpreadsheet },
    ],
  },
];

function formatNavCount(count: number): string {
  return count > 999 ? '999+' : String(count);
}

function getNavBadgeClasses(
  count: number,
  tone: BadgeTone | undefined,
  active: boolean,
  overdueCount: number
): string {
  if (count === 0) {
    return active
      ? 'bg-[var(--dp-accent)]/20 text-[var(--dp-accent-strong)]'
      : 'bg-[var(--dp-glass-border)] text-[var(--dp-text-muted)]';
  }
  if (tone === 'urgent') {
    return overdueCount > 0
      ? 'bg-[var(--dp-danger-bg)] text-[var(--dp-danger)]'
      : 'bg-[var(--dp-warning-bg)] text-[var(--dp-warning)]';
  }
  if (tone === 'attention') {
    return active
      ? 'bg-[var(--dp-accent)] text-[var(--dp-on-accent)]'
      : 'bg-[var(--dp-accent-soft)] text-[var(--dp-accent-strong)]';
  }
  return active
    ? 'bg-[var(--dp-accent)] text-[var(--dp-on-accent)]'
    : 'bg-[var(--dp-glass-border)] text-[var(--dp-text-secondary)]';
}

function isRouteActive(pathname: string, href: string): boolean {
  if (href === '/') {
    return pathname === '/';
  }
  return pathname === href || pathname.startsWith(`${href}/`);
}

export interface AppShellProps {
  user: AppShellUser;
  initialNavCounts?: SidebarNavCounts;
  children: React.ReactNode;
}

export function AppShell({ user, initialNavCounts, children }: AppShellProps) {
  const pathname = usePathname() || '/';
  const router = useRouter();
  const { locale, t } = useLanguage();
  const { theme, toggleTheme } = useTheme();
  const { showToast } = useToast();

  const [collapsed, setCollapsed] = useState(false);
  const [navCounts, setNavCounts] = useState<SidebarNavCounts | null>(initialNavCounts ?? null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [manualOpen, setManualOpen] = useState(false);
  const [userMenuOpen, setUserMenuOpen] = useState(false);
  const [changePasswordOpen, setChangePasswordOpen] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const userMenuRef = useRef<HTMLDivElement | null>(null);
  const manualOpenerRef = useRef<HTMLElement | null>(null);
  const manualCloseBtnRef = useRef<HTMLButtonElement | null>(null);
  const wasManualOpenRef = useRef(false);
  const prevPathnameRef = useRef(pathname);

  const permissions = useMemo(() => resolveUserPermissions(user), [user]);
  const hasPerm = useCallback(
    (code: PermissionCode) => permissions.includes(code),
    [permissions]
  );

  const refreshNavCounts = useCallback(async () => {
    if (initialNavCounts === undefined) return;
    try {
      const res = await fetch('/api/nav-counts', { cache: 'no-store' });
      const data = await res.json().catch(() => null);
      if (res.ok && data?.counts) {
        setNavCounts(data.counts as SidebarNavCounts);
      }
    } catch {
      // Ignore background count refresh failures
    }
  }, [initialNavCounts]);

  useEffect(() => {
    if (initialNavCounts !== undefined) {
      setNavCounts(initialNavCounts);
    }
  }, [initialNavCounts]);

  useEffect(() => {
    if (prevPathnameRef.current !== pathname) {
      prevPathnameRef.current = pathname;
      void refreshNavCounts();
    }
  }, [pathname, refreshNavCounts]);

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

  useEffect(() => {
    setUserMenuOpen(false);
  }, [pathname]);

  useEffect(() => {
    if (!userMenuOpen) return;
    const onMouseDown = (e: MouseEvent) => {
      if (userMenuRef.current && !userMenuRef.current.contains(e.target as Node)) {
        setUserMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setUserMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', onMouseDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onMouseDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [userMenuOpen]);

  useEffect(() => {
    if (manualOpen && !wasManualOpenRef.current) {
      manualOpenerRef.current =
        typeof document !== 'undefined' ? (document.activeElement as HTMLElement | null) : null;
      wasManualOpenRef.current = true;
      const timer = window.setTimeout(() => {
        manualCloseBtnRef.current?.focus();
      }, 10);
      const onKeyDown = (e: KeyboardEvent) => {
        if (e.key === 'Escape') {
          setManualOpen(false);
        }
      };
      window.addEventListener('keydown', onKeyDown);
      return () => {
        window.clearTimeout(timer);
        window.removeEventListener('keydown', onKeyDown);
      };
    }

    if (!manualOpen && wasManualOpenRef.current) {
      wasManualOpenRef.current = false;
      const opener = manualOpenerRef.current;
      manualOpenerRef.current = null;
      if (opener && typeof opener.focus === 'function' && document.contains(opener)) {
        opener.focus();
      }
    }
  }, [manualOpen]);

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
      showToast({ title: t('ออกจากระบบแล้ว', 'Signed out'), variant: 'info' });
      router.push('/login');
      router.refresh();
    }
  };

  const adminLinks = useMemo(() => {
    const links: Array<{ href: string; label: string; icon: typeof Users }> = [];
    if (canManageUsers) {
      links.push({
        href: '/admin/users',
        label: t('จัดการผู้ใช้งาน', 'User Management'),
        icon: Users,
      });
    }
    if (canManageRbac) {
      links.push({
        href: '/admin/rbac',
        label: t('จัดการสิทธิ์ RBAC', 'RBAC Permissions'),
        icon: ShieldCheck,
      });
    }
    if (canAccessSettings) {
      links.push({
        href: '/settings',
        label: t('ตั้งค่า & Backup', 'Settings & Backup'),
        icon: Settings,
      });
    }
    return links;
  }, [canManageUsers, canManageRbac, canAccessSettings, t]);

  const isAdminRouteActive = useMemo(
    () => adminLinks.some((item) => isRouteActive(pathname, item.href)),
    [adminLinks, pathname]
  );

  const roleLabel = getRoleDisplayLabel(user.role, user.roleName, locale);
  const reviewDueOverdue = navCounts?.reviewDueOverdue ?? 0;

  return (
    <CurrentUserContext.Provider value={{ user, permissions, hasPerm, refreshNavCounts }}>
      <div className="dp-canvas flex min-h-dvh w-full">
        <a href="#main-content" className="dp-skip-link">
          {t('ข้ามไปยังเนื้อหาหลัก', 'Skip to main content')}
        </a>

        {/* Desktop Collapsible Navigation Rail (>= 1024px) */}
        <aside
          data-testid="desktop-sidebar"
          data-collapsed={collapsed ? 'true' : 'false'}
          className={`dp-glass sticky top-0 hidden h-dvh shrink-0 flex-col border-y-0 border-l-0 border-r border-[var(--dp-glass-border)] shadow-none transition-all duration-200 lg:flex ${
            collapsed ? 'w-[68px] px-2 py-4' : 'w-[268px] px-3.5 py-4'
          }`}
        >
          <div className="flex min-h-0 flex-1 flex-col">
            <div
              className={`flex items-center pb-4 ${
                collapsed ? 'flex-col gap-2.5' : 'justify-between gap-2 px-1'
              }`}
            >
              <Link
                href="/"
                aria-label={t('หน้าหลัก DocuPulse', 'DocuPulse Home')}
                className={collapsed ? 'min-w-0' : 'min-w-0 flex-1 overflow-hidden'}
              >
                <DocuPulseLogo collapsed={collapsed} />
              </Link>

              <button
                type="button"
                onClick={handleToggleCollapse}
                aria-label={
                  collapsed
                    ? t('ขยายแถบเมนูด้านข้าง', 'Expand sidebar')
                    : t('ยุบแถบเมนูด้านข้าง', 'Collapse sidebar')
                }
                title={
                  collapsed
                    ? t('ขยายแถบเมนูด้านข้าง', 'Expand sidebar')
                    : t('ยุบแถบเมนูด้านข้าง', 'Collapse sidebar')
                }
                className="dp-btn-secondary flex h-8 w-8 shrink-0 items-center justify-center rounded-xl text-[var(--dp-text-secondary)]"
              >
                {collapsed ? (
                  <ChevronRight className="h-4 w-4 shrink-0" aria-hidden="true" />
                ) : (
                  <ChevronLeft className="h-4 w-4 shrink-0" aria-hidden="true" />
                )}
              </button>
            </div>

            <nav aria-label={t('เมนูหลัก', 'Main navigation')} className="flex-1 space-y-5 overflow-y-auto pr-0.5">
              {NAV_GROUPS.map((group) => (
                <div key={group.titleEn}>
                  {!collapsed && (
                    <p className="mb-1.5 px-2.5 text-xs font-semibold tracking-wide text-[var(--dp-text-muted)]">
                      {t(group.titleTh, group.titleEn)}
                    </p>
                  )}
                  <ul className="space-y-1">
                    {group.items
                      .filter(
                        (item) => !item.requiresPermission || hasPerm(item.requiresPermission)
                      )
                      .map((item) => {
                        const active = isRouteActive(pathname, item.href);
                        const Icon = item.icon;
                        const label = t(item.labelTh, item.labelEn);
                        const rawCount =
                          item.countKey && navCounts ? navCounts[item.countKey] : undefined;
                        const hasCount = typeof rawCount === 'number';
                        const showCollapsedDot =
                          collapsed &&
                          hasCount &&
                          rawCount > 0 &&
                          (item.badgeTone === 'urgent' || item.badgeTone === 'attention');
                        return (
                          <li key={item.href}>
                            <Link
                              href={item.href}
                              title={hasCount ? `${label} (${rawCount})` : label}
                              aria-label={label}
                              aria-current={active ? 'page' : undefined}
                              className={`group relative flex items-center rounded-xl py-2.5 text-[13.5px] font-medium transition ${
                                collapsed ? 'justify-center px-2' : 'gap-2.5 px-3'
                              } ${
                                active
                                  ? 'bg-[#0D9488]/12 font-semibold text-[var(--dp-accent-strong)] ring-1 ring-[#0D9488]/30 dark:bg-[#14B8A6]/18 dark:ring-[#2DD4BF]/35'
                                  : 'text-[var(--dp-text-secondary)] hover:bg-[var(--dp-surface-hover)] hover:text-[var(--dp-text-primary)]'
                              }`}
                            >
                              {active && !collapsed && (
                                <span
                                  aria-hidden="true"
                                  className="absolute left-0 top-2 bottom-2 w-1 rounded-r-full bg-[var(--dp-accent)]"
                                />
                              )}
                              <Icon
                                className={`h-[18px] w-[18px] shrink-0 ${
                                  active
                                    ? 'text-[var(--dp-accent)]'
                                    : 'text-[var(--dp-text-muted)] group-hover:text-[var(--dp-accent)]'
                                }`}
                                aria-hidden="true"
                              />
                              {!collapsed && (
                                <span className="min-w-0 flex-1 truncate">{label}</span>
                              )}
                              {!collapsed && hasCount && (
                                <span
                                  data-testid={`nav-count-${item.countKey}`}
                                  className={`dp-tabular ml-auto inline-flex min-w-[1.5rem] shrink-0 items-center justify-center rounded-full px-2 py-0.5 text-xs font-bold leading-none ${getNavBadgeClasses(
                                    rawCount,
                                    item.badgeTone,
                                    active,
                                    reviewDueOverdue
                                  )}`}
                                >
                                  {formatNavCount(rawCount)}
                                </span>
                              )}
                              {showCollapsedDot && (
                                <span
                                  aria-hidden="true"
                                  className={`absolute right-2 top-2 h-2 w-2 rounded-full ${
                                    item.badgeTone === 'urgent'
                                      ? reviewDueOverdue > 0
                                        ? 'bg-[var(--dp-danger)]'
                                        : 'bg-[var(--dp-warning)]'
                                      : 'bg-[var(--dp-accent)]'
                                  }`}
                                />
                              )}
                            </Link>
                          </li>
                        );
                      })}
                  </ul>
                </div>
              ))}
            </nav>
          </div>
        </aside>

        {/* Main Content Column */}
        <div className="flex min-w-0 flex-1 flex-col">
          {/* Persistent Top Command Bar */}
          <header className="dp-header-glass sticky top-0 z-30 border-b px-4 py-2.5 sm:px-6">
            <div className="mx-auto flex min-h-[42px] max-w-7xl items-center justify-between gap-2.5 sm:gap-3">
              <div className="flex min-w-0 flex-1 items-center gap-2.5">
                <Link href="/" className="lg:hidden" aria-label={t('หน้าหลัก', 'Home')}>
                  <DocuPulseLogo showText={false} size="sm" />
                </Link>

                <button
                  type="button"
                  onClick={() => setSearchOpen(true)}
                  aria-label={t(
                    'ค้นหาเอกสารทั่วทั้งระบบ (Ctrl + K)',
                    'Search documents globally (Ctrl + K)'
                  )}
                  className="dp-input flex w-full max-w-md items-center justify-between gap-2 rounded-xl px-3.5 py-2 text-left text-xs sm:text-sm"
                >
                  <span className="flex min-w-0 items-center gap-2 text-[var(--dp-text-muted)]">
                    <Search className="h-4 w-4 shrink-0 text-[var(--dp-accent)]" aria-hidden="true" />
                    <span className="truncate">
                      {t(
                        'ค้นหาเอกสาร เลขที่ ชื่อ หรือ พ.ศ....',
                        'Search doc no., title, or year...'
                      )}
                    </span>
                  </span>
                  <kbd className="hidden rounded-lg border border-[var(--dp-glass-border)] bg-[var(--dp-glass-subtle)] px-2 py-0.5 text-xs font-semibold text-[var(--dp-text-muted)] sm:inline-block">
                    Ctrl + K
                  </kbd>
                </button>
              </div>

              <div className="flex shrink-0 items-center gap-2">
                {canCreateDoc && (
                  <Link
                    href="/documents/new"
                    className="dp-btn-primary hidden items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold sm:inline-flex"
                  >
                    <Plus className="h-4 w-4" aria-hidden="true" />
                    <span>{t('สร้างเอกสารใหม่', 'New Document')}</span>
                  </Link>
                )}

                <LanguageSwitcher className="hidden sm:inline-flex" />

                <button
                  type="button"
                  onClick={toggleTheme}
                  aria-label={
                    theme === 'light'
                      ? t('สลับโหมดสีเป็น Dark Mode', 'Switch color mode to Dark Mode')
                      : t('สลับโหมดสีเป็น Light Mode', 'Switch color mode to Light Mode')
                  }
                  title={
                    theme === 'light'
                      ? t('สลับเป็น Dark Mode', 'Switch to Dark Mode')
                      : t('สลับเป็น Light Mode', 'Switch to Light Mode')
                  }
                  className="dp-btn-secondary inline-flex items-center gap-1.5 rounded-xl px-2.5 py-2 text-xs font-semibold"
                >
                  {theme === 'light' ? (
                    <>
                      <Moon className="h-4 w-4" aria-hidden="true" />
                      <span className="hidden md:inline">Dark Mode</span>
                    </>
                  ) : (
                    <>
                      <Sun className="h-4 w-4 text-[var(--dp-accent-strong)]" aria-hidden="true" />
                      <span className="hidden md:inline">Light Mode</span>
                    </>
                  )}
                </button>

                <div ref={userMenuRef} className="relative">
                  <button
                    type="button"
                    data-testid="user-menu-button"
                    onClick={() => setUserMenuOpen((prev) => !prev)}
                    aria-haspopup="menu"
                    aria-expanded={userMenuOpen}
                    aria-label={t('เมนูผู้ใช้งาน', 'User menu')}
                    className={`dp-btn-secondary inline-flex items-center gap-2 rounded-xl px-2.5 py-1.5 sm:px-3 ${
                      userMenuOpen || isAdminRouteActive
                        ? 'border-[var(--dp-accent)] ring-2 ring-[#0D9488]/20'
                        : ''
                    }`}
                  >
                    <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[#0D9488]/15 text-[var(--dp-accent-strong)] dark:bg-[#14B8A6]/20">
                      <User className="h-4 w-4" aria-hidden="true" />
                    </span>
                    <div className="hidden text-left leading-tight sm:block">
                      <div className="max-w-[140px] truncate text-xs font-semibold text-[var(--dp-text-primary)]">
                        {user.fullName}
                      </div>
                      <div className="text-xs font-medium text-[var(--dp-accent-strong)]">
                        {roleLabel}
                      </div>
                    </div>
                    <ChevronDown
                      className={`h-4 w-4 shrink-0 text-[var(--dp-text-muted)] transition-transform duration-150 ${
                        userMenuOpen ? 'rotate-180 text-[var(--dp-accent)]' : ''
                      }`}
                      aria-hidden="true"
                    />
                  </button>

                  {userMenuOpen && (
                    <div
                      role="menu"
                      aria-label={t('เมนูผู้ใช้งาน', 'User menu')}
                      data-testid="user-menu-dropdown"
                      className="dp-glass-elevated absolute right-0 top-full z-50 mt-2 w-64 origin-top-right rounded-2xl p-2"
                    >
                      <div className="rounded-xl bg-[var(--dp-glass-subtle)] px-3 py-2.5">
                        <div className="truncate text-xs font-bold text-[var(--dp-text-primary)]">
                          {user.fullName}
                        </div>
                        <div className="mt-0.5 truncate text-xs text-[var(--dp-text-muted)]">
                          @{user.username}
                          {user.department ? ` · ${user.department}` : ''}
                        </div>
                        <span className="mt-1.5 inline-flex items-center rounded-md bg-[#0D9488]/12 px-2 py-0.5 text-xs font-semibold text-[var(--dp-accent-strong)] dark:bg-[#14B8A6]/20">
                          {roleLabel}
                        </span>
                      </div>

                      <div className="mt-1.5 space-y-0.5">
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            setUserMenuOpen(false);
                            setChangePasswordOpen(true);
                          }}
                          className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-[13px] font-medium text-[var(--dp-text-secondary)] transition hover:bg-[var(--dp-surface-hover)] hover:text-[var(--dp-text-primary)]"
                        >
                          <KeyRound className="h-4 w-4 shrink-0 text-[var(--dp-accent)]" aria-hidden="true" />
                          <span>{t('เปลี่ยนรหัสผ่าน', 'Change Password')}</span>
                        </button>
                      </div>

                      {adminLinks.length > 0 && (
                        <div className="mt-1.5 border-t border-[var(--dp-glass-border)] pt-1.5">
                          <p className="px-3 py-1 text-xs font-semibold text-[var(--dp-text-muted)]">
                            {t('ผู้ดูแลระบบ', 'Administration')}
                          </p>
                          <div className="space-y-0.5">
                            {adminLinks.map((item) => {
                              const active = isRouteActive(pathname, item.href);
                              const Icon = item.icon;
                              return (
                                <Link
                                  key={item.href}
                                  href={item.href}
                                  role="menuitem"
                                  onClick={() => setUserMenuOpen(false)}
                                  className={`flex items-center gap-2.5 rounded-xl px-3 py-2 text-[13px] font-medium transition ${
                                    active
                                      ? 'bg-[#0D9488]/12 font-semibold text-[var(--dp-accent-strong)] ring-1 ring-[#0D9488]/30 dark:bg-[#14B8A6]/20'
                                      : 'text-[var(--dp-text-secondary)] hover:bg-[var(--dp-surface-hover)] hover:text-[var(--dp-text-primary)]'
                                  }`}
                                >
                                  <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                                  <span className="truncate">{item.label}</span>
                                </Link>
                              );
                            })}
                          </div>
                        </div>
                      )}

                      <div className="mt-1.5 border-t border-[var(--dp-glass-border)] pt-1.5">
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            setUserMenuOpen(false);
                            setManualOpen(true);
                          }}
                          className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-[13px] font-medium text-[var(--dp-text-secondary)] transition hover:bg-[var(--dp-surface-hover)] hover:text-[var(--dp-text-primary)]"
                        >
                          <HelpCircle className="h-4 w-4 shrink-0 text-[var(--dp-info)]" aria-hidden="true" />
                          <span>{t('คู่มือการใช้งานย่อ', 'Quick User Guide')}</span>
                        </button>
                      </div>

                      <div className="mt-1.5 border-t border-[var(--dp-glass-border)] pt-1.5">
                        <button
                          type="button"
                          role="menuitem"
                          disabled={loggingOut}
                          onClick={() => {
                            setUserMenuOpen(false);
                            handleLogout();
                          }}
                          className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-[13px] font-semibold text-[var(--dp-danger)] transition hover:bg-[var(--dp-danger-soft)] disabled:opacity-50"
                        >
                          <LogOut className="h-4 w-4 shrink-0" aria-hidden="true" />
                          <span>{t('ออกจากระบบ', 'Sign Out')}</span>
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              </div>
            </div>
          </header>

          {/* Main View Container */}
          <main
            id="main-content"
            tabIndex={-1}
            className="mx-auto w-full max-w-7xl flex-1 px-4 pb-28 pt-5 focus:outline-none sm:px-6 lg:pb-10"
          >
            {children}
          </main>
        </div>

        {/* Mobile Floating Glass Bottom Dock (< 1024px) */}
        <nav
          aria-label={t('แถบนำทางมือถือ', 'Mobile navigation')}
          className="dp-glass-elevated fixed bottom-3 left-3 right-3 z-40 flex items-center justify-around rounded-2xl px-2 py-1.5 lg:hidden"
        >
          <Link
            href="/"
            className={`flex min-h-[44px] min-w-[52px] flex-col items-center justify-center gap-0.5 rounded-xl px-2.5 py-1 text-xs font-medium ${
              pathname === '/' ? 'text-[var(--dp-accent-strong)]' : 'text-[var(--dp-text-muted)]'
            }`}
          >
            <LayoutDashboard className="h-5 w-5" aria-hidden="true" />
            <span>{t('หน้าหลัก', 'Home')}</span>
          </Link>

          <Link
            href="/master-list"
            className={`flex min-h-[44px] min-w-[52px] flex-col items-center justify-center gap-0.5 rounded-xl px-2.5 py-1 text-xs font-medium ${
              isRouteActive(pathname, '/master-list')
                ? 'text-[var(--dp-accent-strong)]'
                : 'text-[var(--dp-text-muted)]'
            }`}
          >
            <BookOpenCheck className="h-5 w-5" aria-hidden="true" />
            <span>{t('ทะเบียน', 'Register')}</span>
          </Link>

          {canCreateDoc ? (
            <Link
              href="/documents/new"
              aria-label={t('สร้างเอกสารใหม่', 'Create new document')}
              className="dp-btn-primary -mt-5 flex h-12 w-12 items-center justify-center rounded-2xl shadow-lg"
            >
              <Plus className="h-6 w-6" aria-hidden="true" />
            </Link>
          ) : (
            <button
              type="button"
              onClick={() => setSearchOpen(true)}
              aria-label={t('ค้นหาเอกสาร', 'Search documents')}
              className="dp-btn-primary -mt-5 flex h-12 w-12 items-center justify-center rounded-2xl shadow-lg"
            >
              <Search className="h-5 w-5" aria-hidden="true" />
            </button>
          )}

          <Link
            href="/review-due"
            className={`relative flex min-h-[44px] min-w-[52px] flex-col items-center justify-center gap-0.5 rounded-xl px-2.5 py-1 text-xs font-medium ${
              isRouteActive(pathname, '/review-due')
                ? 'text-[var(--dp-accent-strong)]'
                : 'text-[var(--dp-text-muted)]'
            }`}
          >
            <BellRing className="h-5 w-5" aria-hidden="true" />
            <span>{t('ทบทวน', 'Review')}</span>
            {typeof navCounts?.reviewDue === 'number' && navCounts.reviewDue > 0 && (
              <span
                data-testid="mobile-bar-review-due-count"
                className={`dp-tabular absolute right-1 top-0.5 inline-flex min-w-[1.25rem] items-center justify-center rounded-full px-1.5 py-0.5 text-xs font-bold leading-none ${getNavBadgeClasses(
                  navCounts.reviewDue,
                  'urgent',
                  isRouteActive(pathname, '/review-due'),
                  reviewDueOverdue
                )}`}
              >
                {formatNavCount(navCounts.reviewDue)}
              </span>
            )}
          </Link>

          <button
            type="button"
            onClick={() => setMobileMenuOpen(true)}
            aria-label={t('เมนูทั้งหมด', 'All menus')}
            className="flex min-h-[44px] min-w-[52px] flex-col items-center justify-center gap-0.5 rounded-xl px-2.5 py-1 text-xs font-medium text-[var(--dp-text-muted)]"
          >
            <Menu className="h-5 w-5" aria-hidden="true" />
            <span>{t('เมนู', 'Menu')}</span>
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
              aria-label={t('เมนูระบบควบคุมเอกสารทั้งหมด', 'All document control menus')}
              onClick={(e) => e.stopPropagation()}
              className="dp-glass-elevated max-h-[82dvh] w-full overflow-y-auto rounded-t-2xl p-5"
            >
              <div className="mb-4 flex items-center justify-between gap-2">
                <div>
                  <p className="text-sm font-bold text-[var(--dp-text-primary)]">{user.fullName}</p>
                  <p className="text-xs text-[var(--dp-accent-strong)]">{roleLabel}</p>
                </div>
                <div className="flex items-center gap-2">
                  <LanguageSwitcher />
                  <button
                    type="button"
                    onClick={() => setMobileMenuOpen(false)}
                    aria-label={t('ปิดเมนู', 'Close menu')}
                    className="rounded-xl p-2 text-[var(--dp-text-muted)] hover:bg-[var(--dp-surface-hover)]"
                  >
                    <X className="h-5 w-5" aria-hidden="true" />
                  </button>
                </div>
              </div>

              <div className="space-y-4">
                {NAV_GROUPS.map((group) => (
                  <div key={group.titleEn}>
                    <p className="mb-1.5 text-xs font-semibold text-[var(--dp-text-muted)]">
                      {t(group.titleTh, group.titleEn)}
                    </p>
                    <div className="grid grid-cols-2 gap-2">
                      {group.items
                        .filter(
                          (item) => !item.requiresPermission || hasPerm(item.requiresPermission)
                        )
                        .map((item) => {
                          const Icon = item.icon;
                          const active = isRouteActive(pathname, item.href);
                          const rawCount =
                            item.countKey && navCounts ? navCounts[item.countKey] : undefined;
                          const hasCount = typeof rawCount === 'number';
                          return (
                            <Link
                              key={item.href}
                              href={item.href}
                              onClick={() => setMobileMenuOpen(false)}
                              className={`flex min-h-[44px] items-center gap-2 rounded-xl border px-3 py-2.5 text-xs font-semibold ${
                                active
                                  ? 'border-[var(--dp-accent)] bg-[#0D9488]/12 text-[var(--dp-accent-strong)]'
                                  : 'border-[var(--dp-glass-border)] bg-[var(--dp-glass-subtle)] text-[var(--dp-text-primary)]'
                              }`}
                            >
                              <Icon
                                className="h-4 w-4 shrink-0 text-[var(--dp-accent)]"
                                aria-hidden="true"
                              />
                              <span className="min-w-0 flex-1 truncate">
                                {t(item.labelTh, item.labelEn)}
                              </span>
                              {hasCount && (
                                <span
                                  data-testid={`mobile-nav-count-${item.countKey}`}
                                  className={`dp-tabular ml-auto inline-flex min-w-[1.5rem] shrink-0 items-center justify-center rounded-full px-2 py-0.5 text-xs font-bold leading-none ${getNavBadgeClasses(
                                    rawCount,
                                    item.badgeTone,
                                    active,
                                    reviewDueOverdue
                                  )}`}
                                >
                                  {formatNavCount(rawCount)}
                                </span>
                              )}
                            </Link>
                          );
                        })}
                    </div>
                  </div>
                ))}

                {adminLinks.length > 0 && (
                  <div>
                    <p className="mb-1.5 text-xs font-semibold text-[var(--dp-text-muted)]">
                      {t('ผู้ดูแลระบบ', 'Administration')}
                    </p>
                    <div className="grid grid-cols-2 gap-2">
                      {adminLinks.map((item) => {
                        const Icon = item.icon;
                        return (
                          <Link
                            key={item.href}
                            href={item.href}
                            onClick={() => setMobileMenuOpen(false)}
                            className="flex min-h-[44px] items-center gap-2 rounded-xl border border-[var(--dp-glass-border)] bg-[var(--dp-glass-subtle)] px-3 py-2.5 text-xs font-semibold text-[var(--dp-text-primary)]"
                          >
                            <Icon
                              className="h-4 w-4 shrink-0 text-[var(--dp-info)]"
                              aria-hidden="true"
                            />
                            <span className="truncate">{item.label}</span>
                          </Link>
                        );
                      })}
                    </div>
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--dp-glass-border)] pt-3">
                  <button
                    type="button"
                    onClick={() => {
                      setMobileMenuOpen(false);
                      setChangePasswordOpen(true);
                    }}
                    className="dp-btn-secondary flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-xl px-3 py-2.5 text-xs font-semibold"
                  >
                    <KeyRound className="h-4 w-4 text-[var(--dp-accent)]" aria-hidden="true" />
                    <span>{t('เปลี่ยนรหัสผ่าน', 'Change Password')}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setMobileMenuOpen(false);
                      setManualOpen(true);
                    }}
                    className="dp-btn-secondary flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-xl px-3 py-2.5 text-xs font-semibold"
                  >
                    <HelpCircle className="h-4 w-4 text-[var(--dp-info)]" aria-hidden="true" />
                    <span>{t('คู่มือการใช้งานย่อ', 'Quick User Guide')}</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleLogout}
                    disabled={loggingOut}
                    className="flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-xl border border-[#C32B83]/35 bg-[var(--dp-danger-soft)] px-4 py-2.5 text-xs font-semibold text-[var(--dp-danger)]"
                  >
                    <LogOut className="h-4 w-4" aria-hidden="true" />
                    <span>{t('ออกจากระบบ', 'Sign Out')}</span>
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
              aria-label={t('คู่มือการใช้งานย่อ DocuPulse', 'DocuPulse Quick User Guide')}
              onClick={(e) => e.stopPropagation()}
              className="dp-glass-elevated max-h-[85dvh] w-full max-w-2xl overflow-y-auto rounded-2xl p-6"
            >
              <div className="flex items-start justify-between gap-4 border-b border-[var(--dp-glass-border)] pb-4">
                <div className="flex items-center gap-3">
                  <DocuPulseLogo showText={false} showSubtitle={false} size="sm" />
                  <div>
                    <h2 className="text-base font-bold text-[var(--dp-text-primary)]">
                      {t('คู่มือการใช้งานย่อ', 'Quick User Guide')}
                    </h2>
                    <p className="text-xs text-[var(--dp-text-muted)]">
                      {t(
                        'ระบบควบคุมเอกสารคุณภาพห้องปฏิบัติการ (DocuPulse)',
                        'Medical Laboratory Quality Document Control System (DocuPulse)'
                      )}
                    </p>
                  </div>
                </div>
                <button
                  ref={manualCloseBtnRef}
                  type="button"
                  onClick={() => setManualOpen(false)}
                  aria-label={t('ปิดคู่มือ', 'Close quick guide')}
                  className="rounded-xl p-1.5 text-[var(--dp-text-muted)] hover:bg-[var(--dp-surface-hover)]"
                >
                  <X className="h-5 w-5" aria-hidden="true" />
                </button>
              </div>

              <div className="mt-4 space-y-3 text-sm text-[var(--dp-text-secondary)]">
                <div className="dp-glass-subtle rounded-xl p-4">
                  <h3 className="font-bold text-[var(--dp-text-primary)]">
                    {t('1. วงจรชีวิตเอกสาร 9 สถานะ', '1. 9-State Document Lifecycle')}
                  </h3>
                  <p className="mt-1 text-xs leading-relaxed">
                    {t(
                      'ฉบับร่าง (DRAFT) → รอทบทวน → ทบทวนแล้ว → รออนุมัติ → อนุมัติแล้ว → ใช้งาน (ACTIVE) โดยเมื่อประกาศใช้ฉบับแก้ไขใหม่ ระบบจะยกเลิกฉบับเดิมและสำเนาเก่าให้อัตโนมัติ',
                      'Draft → Pending Review → Reviewed → Pending Approval → Approved → Active. Publishing a new revision automatically supersedes prior active revisions and recalls old copies.'
                    )}
                  </p>
                </div>

                <div className="dp-glass-subtle rounded-xl p-4">
                  <h3 className="font-bold text-[var(--dp-text-primary)]">
                    {t(
                      '2. การค้นหาทะเบียนเอกสารและวันที่ พ.ศ.',
                      '2. Global Register Search & B.E. Dates'
                    )}
                  </h3>
                  <p className="mt-1 text-xs leading-relaxed">
                    {t('กด ', 'Press ')}
                    <kbd className="rounded border px-1.5 py-0.5 text-xs">Ctrl + K</kbd>{' '}
                    {t(
                      'ได้จากทุกหน้าเพื่อค้นหาเลขที่เอกสาร ชื่อเอกสาร หมวดหมู่ หรือวันที่ พ.ศ. (เช่น ',
                      'from any page to search by document code, title, category, or B.E. date (e.g. '
                    )}
                    <span className="dp-tabular font-semibold">09/12/2569</span>
                    {t(' หรือ ', ' or ')}
                    <span className="dp-tabular font-semibold">2569</span>)
                  </p>
                </div>

                <div className="dp-glass-subtle rounded-xl p-4">
                  <h3 className="font-bold text-[var(--dp-text-primary)]">
                    {t(
                      '3. การรับทราบเอกสารและสำเนาควบคุม',
                      '3. Read Acknowledgment & Controlled Copies'
                    )}
                  </h3>
                  <p className="mt-1 text-xs leading-relaxed">
                    {t(
                      'เมื่อเปิดดูเอกสาร ระบบจะบันทึกประวัติการอ่านอัตโนมัติ และสามารถกดปุ่ม "รับทราบเอกสาร" เพื่อยืนยันการรับทราบได้ ส่วนแผนกที่มีสำเนาจะแสดงรวมบนทะเบียนเอกสาร',
                      'Opening a document automatically logs a view event, and staff can click "Acknowledge" to confirm reading. Departments holding controlled copies appear directly in the Master List.'
                    )}
                  </p>
                </div>

                <div className="dp-glass-subtle rounded-xl p-4">
                  <h3 className="font-bold text-[var(--dp-text-primary)]">
                    {t(
                      '4. ความปลอดภัยของไฟล์ความลับ',
                      '4. Encrypted File Vault & Watermarking'
                    )}
                  </h3>
                  <p className="mt-1 text-xs leading-relaxed">
                    {t(
                      'ไฟล์ทั้งหมดถูกเข้ารหัส AES-256-GCM บนเซิร์ฟเวอร์ ผู้ใช้ที่ไม่มีสิทธิ์ดาวน์โหลดจะดูเอกสารผ่านตัวแสดงผลภายในระบบพร้อมลายน้ำระบุตัวตน',
                      'All uploaded files are encrypted at rest with AES-256-GCM. Users without download permission view documents via the built-in viewer with dynamic user watermarks.'
                    )}
                  </p>
                </div>
              </div>

              <div className="mt-5 flex justify-end">
                <button
                  type="button"
                  onClick={() => setManualOpen(false)}
                  className="dp-btn-primary rounded-xl px-4 py-2 text-xs font-semibold"
                >
                  {t('เข้าใจแล้ว', 'Got it')}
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

        <ChangePasswordModal
          open={changePasswordOpen}
          onClose={() => setChangePasswordOpen(false)}
          user={{ fullName: user.fullName, username: user.username }}
        />
      </div>
    </CurrentUserContext.Provider>
  );
}
