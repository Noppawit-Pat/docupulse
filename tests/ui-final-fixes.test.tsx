// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppShell, type AppShellUser } from '../src/components/AppShell';
import { ThemeProvider } from '../src/components/ThemeProvider';
import { ToastProvider } from '../src/components/ToastProvider';
import AdminRbacPage from '../src/app/(app)/admin/rbac/page';
import AdminUsersPage from '../src/app/(app)/admin/users/page';
import CancellationsPage from '../src/app/(app)/cancellations/page';
import CopiesPage from '../src/app/(app)/copies/page';
import PublicationsPage from '../src/app/(app)/publications/page';
import { DEFAULT_ROLE_PERMISSIONS, PERMISSION_CATALOG } from '../src/lib/domain';

const pushMock = vi.fn();
const refreshMock = vi.fn();
let mockPathname = '/copies';
let mockSearchParams = new URLSearchParams();

vi.mock('next/navigation', () => ({
  usePathname: () => mockPathname,
  useRouter: () => ({ push: pushMock, refresh: refreshMock }),
  useSearchParams: () => mockSearchParams,
}));

const ADMIN_USER: AppShellUser = {
  id: 'u-admin',
  username: 'admin',
  fullName: 'ผู้ดูแลระบบ',
  role: 'ADMIN',
  roleName: 'ผู้ดูแลระบบ',
  canDownload: true,
  mustChangePassword: false,
  permissions: [...DEFAULT_ROLE_PERMISSIONS.ADMIN],
};

function renderWithShell(node: React.ReactNode) {
  return render(
    <ThemeProvider>
      <ToastProvider>
        <AppShell user={ADMIN_USER}>{node}</AppShell>
      </ToastProvider>
    </ThemeProvider>
  );
}

describe('Final review UI fixes: theme-init.js, /copies?docNumber=, pagination, delete confirmations & expired lockout badge', () => {
  beforeEach(() => {
    localStorage.clear();
    document.documentElement.removeAttribute('data-theme');
    document.documentElement.style.colorScheme = '';
    mockPathname = '/copies';
    mockSearchParams = new URLSearchParams();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('executes public/theme-init.js cleanly for Light default and Dark saved preference', () => {
    const scriptText = readFileSync(
      path.resolve(process.cwd(), 'public/theme-init.js'),
      'utf8'
    );

    // Light default
    window.eval(scriptText);
    expect(document.documentElement.getAttribute('data-theme')).toBe('light');

    // Dark saved preference
    localStorage.setItem('docupulse-theme', 'dark');
    window.eval(scriptText);
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
  });

  it('CopiesPage prefills ?docNumber= into search and active document selector, and searches past page 100', async () => {
    mockPathname = '/copies';
    mockSearchParams = new URLSearchParams('docNumber=WI-LAB-150');

    const fetchMock = vi.fn().mockImplementation(async (url: string) => {
      if (url.includes('/api/copies')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            items: [],
            total: 0,
            page: 1,
            pageSize: 20,
            totalPages: 1,
            pendingRecallDepartments: [],
            pendingRecallReminders: [],
          }),
        };
      }
      if (url.includes('/api/documents?mode=master-list')) {
        const isFiltered = url.includes('q=WI-LAB-150') || url.includes('q=QM-200');
        return {
          ok: true,
          status: 200,
          json: async () => ({
            items: isFiltered
              ? [
                  {
                    id: url.includes('QM-200') ? 'rev-200' : 'rev-150',
                    docNumber: url.includes('QM-200') ? 'QM-200' : 'WI-LAB-150',
                    title: url.includes('QM-200') ? 'เอกสารลำดับ 200' : 'เอกสารลำดับ 150',
                    revisionNo: '01',
                  },
                ]
              : [],
            total: 1,
            page: 1,
            pageSize: 50,
            totalPages: 1,
          }),
        };
      }
      return { ok: false, status: 404, json: async () => ({}) };
    });
    vi.stubGlobal('fetch', fetchMock);

    const { rerender } = renderWithShell(<CopiesPage />);

    const docSelectorSearch = screen.getByLabelText(/ค้นหาเอกสารสำหรับทำสำเนา/i);
    const tableSearch = screen.getByPlaceholderText(/ค้นหาเลขที่สำเนา/i);
    expect(docSelectorSearch).toHaveValue('WI-LAB-150');
    expect(tableSearch).toHaveValue('WI-LAB-150');

    await waitFor(() => {
      expect(
        fetchMock.mock.calls.some(([u]) => String(u).includes('/api/copies?') && String(u).includes('q=WI-LAB-150'))
      ).toBe(true);
      expect(
        fetchMock.mock.calls.some(
          ([u]) => String(u).includes('/api/documents?mode=master-list') && String(u).includes('q=WI-LAB-150')
        )
      ).toBe(true);
    });

    const selectEl = screen.getByLabelText(/เอกสารควบคุม \(ACTIVE\)/i) as HTMLSelectElement;
    await waitFor(() => {
      expect(selectEl.value).toBe('rev-150');
    });

    fireEvent.change(docSelectorSearch, { target: { value: 'QM-200' } });
    await waitFor(() => {
      expect(selectEl.value).toBe('rev-200');
    });

    // Navigating back to /copies without ?docNumber= clears q and docSearch back to ''
    mockSearchParams = new URLSearchParams();
    rerender(
      <ThemeProvider>
        <ToastProvider>
          <AppShell user={ADMIN_USER}>
            <CopiesPage />
          </AppShell>
        </ToastProvider>
      </ThemeProvider>
    );
    await waitFor(() => {
      expect(docSelectorSearch).toHaveValue('');
      expect(tableSearch).toHaveValue('');
    });
  });

  it('PublicationsPage and CancellationsPage support search and pagination controls across pages', async () => {
    const fetchMock = vi.fn().mockImplementation(async (url: string) => {
      if (url.includes('/api/documents?status=APPROVED')) {
        const isPage2 = url.includes('page=2');
        return {
          ok: true,
          status: 200,
          json: async () => ({
            items: [
              {
                id: isPage2 ? 'pub-2' : 'pub-1',
                docNumber: isPage2 ? 'WI-PUB-021' : 'WI-PUB-001',
                title: isPage2 ? 'เอกสารหน้า 2' : 'เอกสารหน้า 1',
                revisionNo: '00',
                docType: 'WI',
                category: 'Chemistry',
                status: 'APPROVED',
                effectiveDate: '2026-12-09',
                nextReviewDate: '2027-12-09',
                approvedAtTh: '09/12/2569 09:00',
              },
            ],
            total: 25,
            page: isPage2 ? 2 : 1,
            pageSize: 20,
            totalPages: 2,
          }),
        };
      }
      if (url.includes('/api/documents?status=CANCELLED')) {
        const isPage2 = url.includes('page=2');
        return {
          ok: true,
          status: 200,
          json: async () => ({
            items: [
              {
                id: isPage2 ? 'can-2' : 'can-1',
                docNumber: isPage2 ? 'FM-CAN-021' : 'FM-CAN-001',
                title: isPage2 ? 'ยกเลิกหน้า 2' : 'ยกเลิกหน้า 1',
                revisionNo: '00',
                docType: 'FM',
                category: 'Chemistry',
                status: 'CANCELLED',
                effectiveDate: '2025-12-01',
                nextReviewDate: '2026-12-01',
                cancelledAt: '2026-12-01T00:00:00.000Z',
                cancelledAtTh: '01/12/2569 07:00',
                lastEditedAt: '2026-12-01T00:00:00.000Z',
              },
            ],
            total: 25,
            page: isPage2 ? 2 : 1,
            pageSize: 20,
            totalPages: 2,
          }),
        };
      }
      if (url.includes('/api/settings/limits')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            maxUploadSizeMb: 25,
            reviewReminderDays: [30, 7, 1],
            retentionYears: { QM: 10, PM: 5, WI: 5, SD: 5, FM: 3, Other: 3 },
          }),
        };
      }
      return { ok: false, status: 404, json: async () => ({}) };
    });
    vi.stubGlobal('fetch', fetchMock);

    // 1. PublicationsPage pagination
    mockPathname = '/publications';
    renderWithShell(<PublicationsPage />);
    expect(await screen.findByText('WI-PUB-001')).toBeInTheDocument();
    expect(screen.getByText(/หน้า 1 จาก 2 \(ทั้งหมด 25 รายการ\)/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /ถัดไป/i }));
    expect(await screen.findByText('WI-PUB-021')).toBeInTheDocument();
    expect(screen.getByText(/หน้า 2 จาก 2 \(ทั้งหมด 25 รายการ\)/)).toBeInTheDocument();

    cleanup();

    // 2. CancellationsPage pagination
    mockPathname = '/cancellations';
    renderWithShell(<CancellationsPage />);
    expect(await screen.findByText('FM-CAN-001')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /ถัดไป/i }));
    expect(await screen.findByText('FM-CAN-021')).toBeInTheDocument();
  });

  it('AdminUsersPage & AdminRbacPage require delete confirmation modal before calling DELETE and ignore expired lockedUntil badges', async () => {
    const expiredIso = new Date(Date.now() - 60_000).toISOString();
    const futureIso = new Date(Date.now() + 600_000).toISOString();

    const fetchMock = vi.fn().mockImplementation(async (url: string, init?: RequestInit) => {
      if (url.includes('/api/admin/users') && (!init?.method || init.method === 'GET')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            users: [
              {
                id: 'u-expired-lock',
                username: 'expired.lock',
                fullName: 'Expired Lockout',
                email: null,
                department: 'Lab',
                role: 'VIEWER',
                roleName: 'ผู้ดูเอกสาร',
                canDownload: false,
                isActive: true,
                mustChangePassword: false,
                failedLoginAttempts: 5,
                lockedUntil: expiredIso,
                createdAtTh: '09/12/2569 07:00',
              },
              {
                id: 'u-active-lock',
                username: 'active.lock',
                fullName: 'Active Lockout',
                email: null,
                department: 'Lab',
                role: 'VIEWER',
                roleName: 'ผู้ดูเอกสาร',
                canDownload: false,
                isActive: true,
                mustChangePassword: false,
                failedLoginAttempts: 5,
                lockedUntil: futureIso,
                createdAtTh: '09/12/2569 07:00',
              },
            ],
            total: 2,
          }),
        };
      }
      if (url.endsWith('/api/admin/users/u-expired-lock') && init?.method === 'DELETE') {
        return { ok: true, status: 200, json: async () => ({ ok: true }) };
      }
      if (url.endsWith('/api/admin/roles') && (!init?.method || init.method === 'GET')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            roles: [
              {
                code: 'ADMIN',
                name: 'ผู้ดูแลระบบ',
                description: null,
                isSystem: true,
                permissions: [...DEFAULT_ROLE_PERMISSIONS.ADMIN],
                userCount: 1,
                updatedAtTh: '09/12/2569 07:00',
              },
              {
                code: 'CUSTOM_QA',
                name: 'QA พิเศษ',
                description: null,
                isSystem: false,
                permissions: ['documents:view_active'],
                userCount: 0,
                updatedAtTh: '09/12/2569 07:00',
              },
            ],
            permissionCatalog: PERMISSION_CATALOG,
          }),
        };
      }
      if (url.endsWith('/api/admin/roles/CUSTOM_QA') && init?.method === 'DELETE') {
        return { ok: true, status: 200, json: async () => ({ ok: true, code: 'CUSTOM_QA' }) };
      }
      return { ok: false, status: 404, json: async () => ({ error: 'Not found' }) };
    });
    vi.stubGlobal('fetch', fetchMock);

    // 1. AdminUsersPage: expired lockout does NOT render badge/unlock, active lockout DOES; delete opens confirmation modal first
    mockPathname = '/admin/users';
    renderWithShell(<AdminUsersPage />);
    expect(await screen.findByText('expired.lock')).toBeInTheDocument();

    const expiredRow = screen.getByText('expired.lock').closest('tr')!;
    const activeRow = screen.getByText('active.lock').closest('tr')!;
    expect(within(expiredRow).queryByText('ล็อกชั่วคราว')).toBeNull();
    expect(within(expiredRow).queryByRole('button', { name: /ปลดล็อก/i })).toBeNull();
    expect(within(activeRow).getByText('ล็อกชั่วคราว')).toBeInTheDocument();
    expect(within(activeRow).getByRole('button', { name: /ปลดล็อก/i })).toBeInTheDocument();

    fireEvent.click(within(expiredRow).getByRole('button', { name: /ลบบัญชีผู้ใช้ expired\.lock/i }));
    expect(
      fetchMock.mock.calls.some(([, init]) => init?.method === 'DELETE')
    ).toBe(false);

    const userConfirmDialog = await screen.findByRole('dialog', {
      name: /ยืนยันการลบบัญชีผู้ใช้งาน/i,
    });
    expect(within(userConfirmDialog).getByText('expired.lock')).toBeInTheDocument();
    fireEvent.click(within(userConfirmDialog).getByRole('button', { name: /ยืนยันลบบัญชี/i }));

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/admin/users/u-expired-lock',
        expect.objectContaining({ method: 'DELETE' })
      );
    });

    cleanup();
    fetchMock.mockClear();

    // 2. AdminRbacPage: delete custom role opens confirmation modal before calling DELETE
    mockPathname = '/admin/rbac';
    renderWithShell(<AdminRbacPage />);
    expect(await screen.findByText('QA พิเศษ')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /QA พิเศษ/i }));
    fireEvent.click(screen.getByRole('button', { name: /ลบ Role/i }));

    expect(
      fetchMock.mock.calls.some(([, init]) => init?.method === 'DELETE')
    ).toBe(false);

    const roleConfirmDialog = await screen.findByRole('dialog', {
      name: /ยืนยันการลบบทบาท \(Role\)/i,
    });
    expect(within(roleConfirmDialog).getByText('CUSTOM_QA')).toBeInTheDocument();
    fireEvent.click(within(roleConfirmDialog).getByRole('button', { name: /ยืนยันลบ Role/i }));

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/admin/roles/CUSTOM_QA',
        expect.objectContaining({ method: 'DELETE' })
      );
    });
  });
});
