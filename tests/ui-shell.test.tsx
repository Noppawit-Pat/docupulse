// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppShell } from '../src/components/AppShell';
import { StatusPill } from '../src/components/StatusPill';
import { ThemeProvider } from '../src/components/ThemeProvider';
import { ToastProvider } from '../src/components/ToastProvider';
import ProtectedAppLayout from '../src/app/(app)/layout';
import DashboardPage from '../src/app/(app)/page';
import MasterListPage from '../src/app/(app)/master-list/page';
import ChangePasswordPage from '../src/app/(auth)/change-password/page';
import LoginPage from '../src/app/(auth)/login/page';
import { STATUS_LABELS_TH, WORKFLOW_STATUSES } from '../src/lib/domain';

const pushMock = vi.fn();
const refreshMock = vi.fn();
const redirectMock = vi.fn((url: string) => {
  throw new Error(`NEXT_REDIRECT:${url}`);
});

vi.mock('next/navigation', () => ({
  usePathname: () => '/master-list',
  useRouter: () => ({ push: pushMock, refresh: refreshMock }),
  useSearchParams: () => new URLSearchParams(),
  redirect: (url: string) => redirectMock(url),
}));

const getAuthenticatedUserFromCookiesMock = vi.fn();
vi.mock('../src/lib/auth', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/lib/auth')>();
  return {
    ...actual,
    getAuthenticatedUserFromCookies: () => getAuthenticatedUserFromCookiesMock(),
  };
});

describe('DocuPulse UI shell: Light default, theme toggle, collapsible sidebar, zero KELMONA', () => {
  beforeEach(() => {
    localStorage.clear();
    document.documentElement.removeAttribute('data-theme');
    pushMock.mockReset();
    refreshMock.mockReset();
    redirectMock.mockClear();
    getAuthenticatedUserFromCookiesMock.mockReset();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('defaults to light mode, toggles to dark, collapses sidebar, and renders all 9 navigation items without KELMONA branding', () => {
    const { container } = render(
      <ThemeProvider>
        <ToastProvider>
          <AppShell
            user={{
              id: '1',
              username: 'admin',
              fullName: 'Admin User',
              role: 'ADMIN',
              canDownload: true,
              mustChangePassword: false,
            }}
          >
            <div>Master List Content</div>
          </AppShell>
        </ToastProvider>
      </ThemeProvider>
    );

    expect(document.documentElement.getAttribute('data-theme')).toBe('light');
    expect(container.textContent).not.toMatch(/kelmona/i);
    expect(screen.getByText('DocuPulse')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /สลับโหมดสี|Dark Mode|Light Mode/i }));
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
    expect(localStorage.getItem('docupulse-theme')).toBe('dark');

    fireEvent.click(screen.getByRole('button', { name: /สลับโหมดสี|Dark Mode|Light Mode/i }));
    expect(document.documentElement.getAttribute('data-theme')).toBe('light');
    expect(localStorage.getItem('docupulse-theme')).toBe('light');

    const sidebar = screen.getByTestId('desktop-sidebar');
    expect(sidebar).toHaveAttribute('data-collapsed', 'false');
    fireEvent.click(screen.getByRole('button', { name: /ยุบ|ขยาย/i }));
    expect(sidebar).toHaveAttribute('data-collapsed', 'true');
    expect(localStorage.getItem('docupulse-sidebar-collapsed')).toBe('true');

    const expectedRoutes = [
      '/',
      '/master-list',
      '/publications',
      '/revisions',
      '/copies',
      '/reads',
      '/cancellations',
      '/review-due',
      '/reports',
    ];
    for (const href of expectedRoutes) {
      const link = sidebar.querySelector(`a[href="${href}"]`);
      expect(link).not.toBeNull();
    }

    // Quick Manual modal accessible from sidebar
    fireEvent.click(screen.getByRole('button', { name: /คู่มือการใช้งานย่อ/i }));
    const manualDialog = screen.getByRole('dialog', { name: /คู่มือการใช้งานย่อ/i });
    expect(manualDialog).toBeInTheDocument();
    fireEvent.click(within(manualDialog).getByRole('button', { name: /เข้าใจแล้ว/i }));
    expect(screen.queryByRole('dialog', { name: /คู่มือการใช้งานย่อ/i })).toBeNull();
  });

  it('gates /admin/users, /admin/rbac, and /settings by RBAC permissions for ADMIN vs VIEWER vs custom roles', () => {
    const { rerender } = render(
      <ThemeProvider>
        <ToastProvider>
          <AppShell
            user={{
              id: '1',
              username: 'admin',
              fullName: 'System Admin',
              role: 'ADMIN',
              canDownload: true,
              mustChangePassword: false,
            }}
          >
            <div>Content</div>
          </AppShell>
        </ToastProvider>
      </ThemeProvider>
    );

    const adminSidebar = screen.getByTestId('desktop-sidebar');
    expect(adminSidebar.querySelector('a[href="/admin/users"]')).not.toBeNull();
    expect(adminSidebar.querySelector('a[href="/admin/rbac"]')).not.toBeNull();
    expect(adminSidebar.querySelector('a[href="/settings"]')).not.toBeNull();

    rerender(
      <ThemeProvider>
        <ToastProvider>
          <AppShell
            user={{
              id: '2',
              username: 'viewer',
              fullName: 'Lab Viewer',
              role: 'VIEWER',
              canDownload: false,
              mustChangePassword: false,
            }}
          >
            <div>Content</div>
          </AppShell>
        </ToastProvider>
      </ThemeProvider>
    );

    const viewerSidebar = screen.getByTestId('desktop-sidebar');
    expect(viewerSidebar.querySelector('a[href="/admin/users"]')).toBeNull();
    expect(viewerSidebar.querySelector('a[href="/admin/rbac"]')).toBeNull();
    expect(viewerSidebar.querySelector('a[href="/settings"]')).toBeNull();
    expect(screen.getByRole('button', { name: /คู่มือการใช้งานย่อ/i })).toBeInTheDocument();

    rerender(
      <ThemeProvider>
        <ToastProvider>
          <AppShell
            user={{
              id: '3',
              username: 'qa_officer',
              fullName: 'QA Officer',
              role: 'QA_OFFICER',
              canDownload: false,
              mustChangePassword: false,
              permissions: ['documents:view_active', 'rbac:manage'],
            }}
          >
            <div>Content</div>
          </AppShell>
        </ToastProvider>
      </ThemeProvider>
    );

    const customSidebar = screen.getByTestId('desktop-sidebar');
    expect(customSidebar.querySelector('a[href="/admin/rbac"]')).not.toBeNull();
    expect(customSidebar.querySelector('a[href="/admin/users"]')).toBeNull();
    expect(customSidebar.querySelector('a[href="/settings"]')).toBeNull();
  });

  it('opens mobile all-menus drawer containing all 9 modules', () => {
    render(
      <ThemeProvider>
        <ToastProvider>
          <AppShell
            user={{
              id: '2',
              username: 'viewer',
              fullName: 'Lab Viewer',
              role: 'VIEWER',
              canDownload: false,
              mustChangePassword: false,
            }}
          >
            <div>Body</div>
          </AppShell>
        </ToastProvider>
      </ThemeProvider>
    );

    fireEvent.click(screen.getByRole('button', { name: /เมนูทั้งหมด/i }));
    const drawer = screen.getByRole('dialog', { name: /เมนูระบบควบคุมเอกสารทั้งหมด/i });
    expect(drawer).toBeInTheDocument();
    expect(drawer.querySelector('a[href="/master-list"]')).not.toBeNull();
    expect(drawer.querySelector('a[href="/reports"]')).not.toBeNull();
  });

  it('renders StatusPill for all 9 workflow statuses with Thai labels', () => {
    render(
      <div>
        {WORKFLOW_STATUSES.map((status) => (
          <StatusPill key={status} status={status} />
        ))}
      </div>
    );

    for (const status of WORKFLOW_STATUSES) {
      const pill = screen.getByText(STATUS_LABELS_TH[status]);
      expect(pill).toBeInTheDocument();
      expect(pill.closest('[data-status]')).toHaveAttribute('data-status', status);
    }
  });

  it('opens GlobalSearchModal on Ctrl + K, queries /api/documents, displays results, and closes on Escape', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        items: [
          {
            id: 'rev-1',
            docNumber: 'QM-MGT-001',
            title: 'คู่มือคุณภาพห้องปฏิบัติการ',
            revisionNo: '01',
            docType: 'QM',
            docSubtype: null,
            category: 'Management',
            status: 'ACTIVE',
            statusLabelTh: 'ใช้งาน (ACTIVE)',
            effectiveDate: '2026-12-09',
            effectiveDateTh: '09/12/2569',
            copyDepartments: ['Management'],
          },
        ],
        total: 1,
        page: 1,
        pageSize: 8,
        totalPages: 1,
      }),
    });
    vi.stubGlobal('fetch', fetchMock);

    render(
      <ThemeProvider>
        <ToastProvider>
          <AppShell
            user={{
              id: '1',
              username: 'admin',
              fullName: 'Admin User',
              role: 'ADMIN',
              canDownload: true,
              mustChangePassword: false,
            }}
          >
            <div>Body</div>
          </AppShell>
        </ToastProvider>
      </ThemeProvider>
    );

    fireEvent.keyDown(window, { key: 'k', ctrlKey: true });
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toBeInTheDocument();

    const searchInput = screen.getByPlaceholderText(/ค้นหาเลขที่เอกสาร|ค้นหาเอกสาร/i);
    fireEvent.change(searchInput, { target: { value: 'QM-MGT-001' } });

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        expect.stringContaining('/api/documents?'),
        expect.any(Object)
      );
    });

    expect(await screen.findByText('QM-MGT-001')).toBeInTheDocument();
    expect(screen.getByText('คู่มือคุณภาพห้องปฏิบัติการ')).toBeInTheDocument();

    fireEvent.keyDown(window, { key: 'Escape' });
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });
  });

  it('enforces server-side layout redirects for unauthenticated and mustChangePassword users', async () => {
    getAuthenticatedUserFromCookiesMock.mockResolvedValueOnce(null);
    await expect(
      ProtectedAppLayout({ children: <div>Protected</div> })
    ).rejects.toThrow('NEXT_REDIRECT:/login');

    getAuthenticatedUserFromCookiesMock.mockResolvedValueOnce({
      id: 'u1',
      username: 'admin',
      fullName: 'Admin',
      role: 'ADMIN',
      canDownload: true,
      mustChangePassword: true,
      permissions: [],
    });
    await expect(
      ProtectedAppLayout({ children: <div>Protected</div> })
    ).rejects.toThrow('NEXT_REDIRECT:/change-password');
  });

  it('handles LoginPage submission, error feedback, and ChangePasswordPage flow cleanly', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: false,
        json: async () => ({ error: 'ชื่อผู้ใช้งานหรือรหัสผ่านไม่ถูกต้อง' }),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          user: {
            id: '1',
            username: 'admin',
            fullName: 'Admin User',
            role: 'ADMIN',
            canDownload: true,
            mustChangePassword: true,
            permissions: [],
          },
        }),
      });
    vi.stubGlobal('fetch', fetchMock);

    const { container } = render(
      <ThemeProvider>
        <ToastProvider>
          <LoginPage />
        </ToastProvider>
      </ThemeProvider>
    );

    expect(container.textContent).not.toMatch(/kelmona/i);
    fireEvent.change(screen.getByLabelText(/ชื่อผู้ใช้งาน/i), { target: { value: 'admin' } });
    fireEvent.change(screen.getByLabelText(/^รหัสผ่าน$/i), { target: { value: 'wrongpass' } });
    fireEvent.click(screen.getByRole('button', { name: /เข้าสู่ระบบ/i }));

    expect(await screen.findByText('ชื่อผู้ใช้งานหรือรหัสผ่านไม่ถูกต้อง')).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText(/^รหัสผ่าน$/i), { target: { value: 'ChangeMe123!' } });
    fireEvent.click(screen.getByRole('button', { name: /เข้าสู่ระบบ/i }));

    await waitFor(() => {
      expect(pushMock).toHaveBeenCalledWith('/change-password');
    });

    cleanup();
    pushMock.mockReset();

    const cpFetchMock = vi.fn().mockImplementation(async (url: string) => {
      if (url.includes('/api/auth/me')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            user: { id: '1', username: 'admin', fullName: 'Admin User', mustChangePassword: true },
          }),
        };
      }
      if (url.includes('/api/auth/change-password')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ ok: true }),
        };
      }
      return { ok: false, status: 404, json: async () => ({}) };
    });
    vi.stubGlobal('fetch', cpFetchMock);

    render(
      <ThemeProvider>
        <ToastProvider>
          <ChangePasswordPage />
        </ToastProvider>
      </ThemeProvider>
    );

    fireEvent.change(screen.getByLabelText(/รหัสผ่านปัจจุบัน/i), {
      target: { value: 'ChangeMe123!' },
    });
    fireEvent.change(screen.getByLabelText(/^รหัสผ่านใหม่/i), {
      target: { value: 'NewStrongPass#2569' },
    });
    fireEvent.change(screen.getByLabelText(/ยืนยันรหัสผ่านใหม่/i), {
      target: { value: 'NewStrongPass#2569' },
    });
    fireEvent.click(screen.getByRole('button', { name: /บันทึกรหัสผ่านใหม่/i }));

    await waitFor(() => {
      expect(pushMock).toHaveBeenCalledWith('/');
    });
  });

  it('renders DashboardPage KPIs, 6 type breakdowns, and MasterListPage with Buddhist Era dates, copy departments, and PDF export', async () => {
    const dashboardPayload = {
      kpis: {
        totalDocuments: 12,
        activeDocuments: 7,
        pendingApproval: 2,
        reviewDue: 1,
        cancelledDocuments: 2,
      },
      typeBreakdown: [
        { docType: 'QM', labelEn: 'Quality Manual', labelTh: 'คู่มือคุณภาพ (QM)', activeCount: 1, totalCount: 2 },
        { docType: 'PM', labelEn: 'Procedure Manual', labelTh: 'ระเบียบปฏิบัติ (PM)', activeCount: 2, totalCount: 3 },
        { docType: 'WI', labelEn: 'Work Instruction', labelTh: 'วิธีปฏิบัติงาน (WI)', activeCount: 2, totalCount: 3 },
        { docType: 'SD', labelEn: 'Supporting Document', labelTh: 'เอกสารสนับสนุน (SD)', activeCount: 1, totalCount: 2 },
        { docType: 'FM', labelEn: 'Form', labelTh: 'แบบฟอร์ม (FM)', activeCount: 1, totalCount: 2 },
        { docType: 'Other', labelEn: 'Other', labelTh: 'เอกสารอื่นๆ (Other)', activeCount: 0, totalCount: 0 },
      ],
      queues: {
        pendingApprovals: [],
        pendingReviews: [],
        readyToPublish: [],
        reviewDue: [],
      },
    };

    const masterListPayload = {
      items: [
        {
          id: 'rev-1',
          docNumber: 'WI-CHM-014',
          title: 'การตรวจวิเคราะห์สารเคมีในเลือด',
          revisionNo: '02',
          docType: 'WI',
          docTypeLabelTh: 'วิธีปฏิบัติงาน (WI)',
          docSubtype: null,
          category: 'Chemistry',
          status: 'ACTIVE',
          statusLabelTh: 'ใช้งาน (ACTIVE)',
          effectiveDate: '2026-12-09',
          effectiveDateTh: '09/12/2569',
          nextReviewDate: '2027-12-09',
          nextReviewDateTh: '09/12/2570',
          copyDepartments: ['ห้องปฏิบัติการเคมีคลินิก', 'ห้องโลหิตวิทยา'],
        },
      ],
      total: 1,
      page: 1,
      pageSize: 20,
      totalPages: 1,
    };

    const createObjectUrlMock = vi.fn(() => 'blob:mock-pdf');
    const revokeObjectUrlMock = vi.fn();
    vi.stubGlobal('URL', {
      ...URL,
      createObjectURL: createObjectUrlMock,
      revokeObjectURL: revokeObjectUrlMock,
    });
    const anchorClickSpy = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => {});

    const fetchMock = vi.fn().mockImplementation(async (url: string) => {
      if (url.includes('/api/dashboard')) {
        return { ok: true, json: async () => dashboardPayload };
      }
      if (url.includes('/api/documents')) {
        return { ok: true, json: async () => masterListPayload };
      }
      if (url.includes('/api/reports/pdf')) {
        return { ok: true, blob: async () => new Blob(['%PDF-1.4'], { type: 'application/pdf' }) };
      }
      return { ok: false, json: async () => ({ error: 'Not found' }) };
    });
    vi.stubGlobal('fetch', fetchMock);

    render(
      <ThemeProvider>
        <ToastProvider>
          <AppShell
            user={{
              id: '1',
              username: 'admin',
              fullName: 'Admin User',
              role: 'ADMIN',
              canDownload: true,
              mustChangePassword: false,
            }}
          >
            <DashboardPage />
          </AppShell>
        </ToastProvider>
      </ThemeProvider>
    );

    expect(await screen.findByText('เอกสารทั้งหมด')).toBeInTheDocument();
    expect(screen.getByText('12')).toBeInTheDocument();
    expect(screen.getByText('คู่มือคุณภาพ (QM)')).toBeInTheDocument();
    expect(screen.getByText('เอกสารอื่นๆ (Other)')).toBeInTheDocument();

    cleanup();

    render(
      <ThemeProvider>
        <ToastProvider>
          <AppShell
            user={{
              id: '1',
              username: 'viewer',
              fullName: 'Lab Viewer',
              role: 'VIEWER',
              canDownload: false,
              mustChangePassword: false,
            }}
          >
            <MasterListPage />
          </AppShell>
        </ToastProvider>
      </ThemeProvider>
    );

    const table = await screen.findByRole('table');
    expect(within(table).getByText('WI-CHM-014')).toBeInTheDocument();
    expect(within(table).getByText('09/12/2569')).toBeInTheDocument();
    expect(within(table).getByText('Chemistry')).toBeInTheDocument();
    expect(within(table).getByText('ห้องปฏิบัติการเคมีคลินิก')).toBeInTheDocument();
    expect(within(table).getByText('ห้องโลหิตวิทยา')).toBeInTheDocument();
    expect(screen.queryByText(/สถานที่เก็บเอกสาร/i)).toBeNull();

    const exportBtn = screen.getByRole('button', { name: /ส่งออก PDF/i });
    fireEvent.click(exportBtn);

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        expect.stringContaining('/api/reports/pdf?kind=master-list'),
        expect.any(Object)
      );
      expect(anchorClickSpy).toHaveBeenCalledTimes(1);
    });
  });
});
