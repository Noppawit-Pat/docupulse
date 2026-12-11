// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppShell, useCurrentUser } from '../src/components/AppShell';
import { LanguageProvider } from '../src/components/LanguageProvider';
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
let mockSearchParams = new URLSearchParams();

vi.mock('next/navigation', () => ({
  usePathname: () => '/master-list',
  useRouter: () => ({ push: pushMock, refresh: refreshMock }),
  useSearchParams: () => mockSearchParams,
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
    document.documentElement.removeAttribute('data-locale');
    document.documentElement.lang = 'th';
    pushMock.mockReset();
    refreshMock.mockReset();
    redirectMock.mockClear();
    getAuthenticatedUserFromCookiesMock.mockReset();
    mockSearchParams = new URLSearchParams();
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
      '/in-progress',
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

    // Bottom-left sidebar footer items moved into the top-right User Menu
    expect(sidebar.querySelector('a[href="/admin/users"]')).toBeNull();
    expect(sidebar.querySelector('a[href="/admin/rbac"]')).toBeNull();
    expect(sidebar.querySelector('a[href="/settings"]')).toBeNull();
    expect(within(sidebar).queryByRole('button', { name: /คู่มือการใช้งานย่อ/i })).toBeNull();

    // Quick Manual modal accessible from the top-right User Menu
    fireEvent.click(screen.getByTestId('user-menu-button'));
    const userDropdown = screen.getByTestId('user-menu-dropdown');
    fireEvent.click(within(userDropdown).getByRole('menuitem', { name: /คู่มือการใช้งานย่อ/i }));
    expect(screen.queryByTestId('user-menu-dropdown')).toBeNull();

    const manualDialog = screen.getByRole('dialog', { name: /คู่มือการใช้งานย่อ/i });
    expect(manualDialog).toBeInTheDocument();
    fireEvent.click(within(manualDialog).getByRole('button', { name: /เข้าใจแล้ว/i }));
    expect(screen.queryByRole('dialog', { name: /คู่มือการใช้งานย่อ/i })).toBeNull();
  });

  it('gates /admin/users, /admin/rbac, and /settings inside the top-right User Menu for ADMIN vs VIEWER vs custom roles', () => {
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
    expect(adminSidebar.querySelector('a[href="/admin/users"]')).toBeNull();
    expect(adminSidebar.querySelector('a[href="/admin/rbac"]')).toBeNull();
    expect(adminSidebar.querySelector('a[href="/settings"]')).toBeNull();

    fireEvent.click(screen.getByTestId('user-menu-button'));
    const adminMenu = screen.getByTestId('user-menu-dropdown');
    expect(adminMenu.querySelector('a[href="/admin/users"]')).not.toBeNull();
    expect(adminMenu.querySelector('a[href="/admin/rbac"]')).not.toBeNull();
    expect(adminMenu.querySelector('a[href="/settings"]')).not.toBeNull();
    expect(within(adminMenu).getByRole('menuitem', { name: /เปลี่ยนรหัสผ่าน/i })).toBeInTheDocument();
    expect(within(adminMenu).getByRole('menuitem', { name: /คู่มือการใช้งานย่อ/i })).toBeInTheDocument();
    expect(within(adminMenu).getByRole('menuitem', { name: /ออกจากระบบ/i })).toBeInTheDocument();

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
    expect(viewerSidebar.querySelector('a[href="/in-progress"]')).toBeNull();
    expect(viewerSidebar.querySelector('a[href="/admin/users"]')).toBeNull();
    expect(viewerSidebar.querySelector('a[href="/admin/rbac"]')).toBeNull();
    expect(viewerSidebar.querySelector('a[href="/settings"]')).toBeNull();

    const viewerMenu = screen.getByTestId('user-menu-dropdown');
    expect(viewerMenu.querySelector('a[href="/admin/users"]')).toBeNull();
    expect(viewerMenu.querySelector('a[href="/admin/rbac"]')).toBeNull();
    expect(viewerMenu.querySelector('a[href="/settings"]')).toBeNull();
    expect(within(viewerMenu).getByRole('menuitem', { name: /เปลี่ยนรหัสผ่าน/i })).toBeInTheDocument();
    expect(within(viewerMenu).getByRole('menuitem', { name: /คู่มือการใช้งานย่อ/i })).toBeInTheDocument();
    expect(within(viewerMenu).getByRole('menuitem', { name: /ออกจากระบบ/i })).toBeInTheDocument();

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
    expect(customSidebar.querySelector('a[href="/in-progress"]')).toBeNull();
    expect(customSidebar.querySelector('a[href="/admin/rbac"]')).toBeNull();

    const customMenu = screen.getByTestId('user-menu-dropdown');
    expect(customMenu.querySelector('a[href="/admin/rbac"]')).not.toBeNull();
    expect(customMenu.querySelector('a[href="/admin/users"]')).toBeNull();
    expect(customMenu.querySelector('a[href="/settings"]')).toBeNull();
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
    expect(drawer.querySelector('a[href="/in-progress"]')).toBeNull();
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

  it('uses line-height 1.35 on html, body in src/app/globals.css', () => {
    const css = readFileSync(
      path.resolve(process.cwd(), 'src/app/globals.css'),
      'utf8'
    );
    expect(css).toMatch(/html,\s*body\s*\{[^}]*line-height:\s*1\.35;/);
    expect(css).not.toMatch(/html,\s*body\s*\{[^}]*line-height:\s*1\.4;/);
  });

  it('validates MasterListPage date inputs mid-typing without 400 errors, forwards valid fromDate/toDate, and aborts stale fetches', async () => {
    const makePayload = (docNumber: string, title: string) => ({
      items: [
        {
          id: `id-${docNumber}`,
          docNumber,
          title,
          revisionNo: '00',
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
          copyDepartments: [],
        },
      ],
      total: 1,
      page: 1,
      pageSize: 20,
      totalPages: 1,
    });

    let resolveSlowFetch!: (val: unknown) => void;
    let slowSignal: AbortSignal | null | undefined;
    const fetchMock = vi.fn().mockImplementation((url: string, init?: RequestInit) => {
      if (url.includes('q=slow')) {
        slowSignal = init?.signal;
        return new Promise((resolve, reject) => {
          resolveSlowFetch = resolve;
          init?.signal?.addEventListener('abort', () => {
            reject(Object.assign(new Error('Aborted'), { name: 'AbortError' }));
          });
        });
      }
      if (url.includes('q=fast')) {
        return Promise.resolve({
          ok: true,
          json: async () => makePayload('WI-FAST-002', 'เอกสารล่าสุด'),
        });
      }
      if (url.includes('fromDate=')) {
        return Promise.resolve({
          ok: true,
          json: async () => makePayload('WI-DATE-003', 'เอกสารช่วงวันที่'),
        });
      }
      return Promise.resolve({
        ok: true,
        json: async () => makePayload('WI-INIT-001', 'เอกสารเริ่มต้น'),
      });
    });
    vi.stubGlobal('fetch', fetchMock);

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
    expect(within(table).getByText('WI-INIT-001')).toBeInTheDocument();

    // Partial mid-typing date shows inline validation hint, keeps table intact, and does NOT call API with partial fromDate
    const fromInput = screen.getByLabelText(/วันประกาศใช้ตั้งแต่/i);
    fireEvent.change(fromInput, { target: { value: '09/12' } });

    expect(await screen.findByText(/ตัวอย่าง 09\/12\/2569/)).toBeInTheDocument();
    expect(within(screen.getByRole('table')).getByText('WI-INIT-001')).toBeInTheDocument();

    await act(async () => {
      await new Promise((r) => setTimeout(r, 180));
    });
    expect(
      fetchMock.mock.calls.some(([callUrl]) => String(callUrl).includes('fromDate=09'))
    ).toBe(false);

    // Valid complete Buddhist Era range clears hint and forwards fromDate & toDate
    const toInput = screen.getByLabelText(/วันประกาศใช้ถึง/i);
    fireEvent.change(fromInput, { target: { value: '01/12/2569' } });
    fireEvent.change(toInput, { target: { value: '31/12/2569' } });

    await waitFor(() => {
      expect(
        fetchMock.mock.calls.some(
          ([callUrl]) =>
            String(callUrl).includes('fromDate=01%2F12%2F2569') &&
            String(callUrl).includes('toDate=31%2F12%2F2569')
        )
      ).toBe(true);
    });
    expect(await screen.findByText('WI-DATE-003')).toBeInTheDocument();

    // AbortController: slow request aborted when newer query arrives; stale resolution cannot overwrite newer result
    const searchInput = screen.getByLabelText(/ค้นหาทะเบียนเอกสาร/i);
    fireEvent.change(searchInput, { target: { value: 'slow' } });
    await waitFor(() => {
      expect(fetchMock.mock.calls.some(([u]) => String(u).includes('q=slow'))).toBe(true);
    });
    expect(slowSignal).toBeDefined();

    fireEvent.change(searchInput, { target: { value: 'fast' } });
    await waitFor(() => {
      expect(slowSignal?.aborted).toBe(true);
      expect(screen.getByText('WI-FAST-002')).toBeInTheDocument();
    });

    resolveSlowFetch?.({
      ok: true,
      json: async () => makePayload('WI-STALE-999', 'ไม่ควรทับ'),
    });
    await act(async () => {
      await Promise.resolve();
    });
    expect(screen.getByText('WI-FAST-002')).toBeInTheDocument();
    expect(screen.queryByText('WI-STALE-999')).toBeNull();
  });

  it('GlobalSearchModal only navigates on Enter when search input is focused and guards loading on aborted fetches', async () => {
    let rejectFirst!: (reason?: unknown) => void;
    let firstAborted = false;

    const fetchMock = vi.fn().mockImplementation((url: string, init?: RequestInit) => {
      if (url.includes('q=first')) {
        return new Promise((_resolve, reject) => {
          rejectFirst = reject;
          init?.signal?.addEventListener('abort', () => {
            firstAborted = true;
          });
        });
      }
      if (url.includes('q=second')) {
        return new Promise(() => {
          // Intentionally keep second fetch pending while first rejects with non-Abort or late settle
        });
      }
      return Promise.resolve({
        ok: true,
        json: async () => ({
          items: [
            {
              id: 'rev-enter-1',
              docNumber: 'QM-ENT-001',
              title: 'เอกสารทดสอบปุ่ม Enter',
              revisionNo: '00',
              docType: 'QM',
              category: 'Management',
              status: 'ACTIVE',
              effectiveDateTh: '09/12/2569',
            },
          ],
          total: 1,
          page: 1,
          pageSize: 8,
          totalPages: 1,
        }),
      });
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
    const searchInput = within(dialog).getByPlaceholderText(/ค้นหาเลขที่เอกสาร|ค้นหาเอกสาร/i);

    // Load results and verify Enter while focus is on Close button does NOT navigate to results[0]
    fireEvent.change(searchInput, { target: { value: 'QM-ENT-001' } });
    expect(await within(dialog).findByText('QM-ENT-001')).toBeInTheDocument();

    const closeBtn = within(dialog).getByRole('button', { name: /ปิดหน้าต่างค้นหา/i });
    closeBtn.focus();
    fireEvent.keyDown(closeBtn, { key: 'Enter' });
    expect(pushMock).not.toHaveBeenCalled();

    // Verify Enter while focus IS on searchInput navigates to selected result
    searchInput.focus();
    fireEvent.keyDown(searchInput, { key: 'Enter' });
    expect(pushMock).toHaveBeenCalledWith('/documents/rev-enter-1');

    // Reopen and verify aborted fetch settling late cannot clear loading state for a newer query
    pushMock.mockReset();
    fireEvent.keyDown(window, { key: 'k', ctrlKey: true });
    const dialog2 = await screen.findByRole('dialog');
    const searchInput2 = within(dialog2).getByPlaceholderText(/ค้นหาเลขที่เอกสาร|ค้นหาเอกสาร/i);

    fireEvent.change(searchInput2, { target: { value: 'first' } });
    await waitFor(() => {
      expect(fetchMock.mock.calls.some(([u]) => String(u).includes('q=first'))).toBe(true);
    });

    fireEvent.change(searchInput2, { target: { value: 'second' } });
    await waitFor(() => {
      expect(firstAborted).toBe(true);
      expect(fetchMock.mock.calls.some(([u]) => String(u).includes('q=second'))).toBe(true);
    });

    // Simulate late settlement of aborted first request while second request is pending
    rejectFirst(Object.assign(new Error('Aborted'), { name: 'AbortError' }));
    await act(async () => {
      await Promise.resolve();
    });

    // Loading skeleton must STILL be active for 'second'
    expect(dialog2.querySelectorAll('.dp-skeleton').length).toBeGreaterThan(0);
  });

  it('MasterListPage does not remain stuck in loading skeleton when opened with invalid URL date or typing partial toDate during an in-flight fetch', async () => {
    // (a) Invalid URL query param (?fromDate=09/12) clears loading immediately and shows inline hint without skeletons
    mockSearchParams = new URLSearchParams('fromDate=09/12');
    const fetchNeverCalled = vi.fn();
    vi.stubGlobal('fetch', fetchNeverCalled);

    const { container } = render(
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

    expect(await screen.findByText(/ตัวอย่าง 09\/12\/2569/)).toBeInTheDocument();
    await waitFor(() => {
      expect(container.querySelectorAll('.dp-skeleton')).toHaveLength(0);
    });
    expect(screen.getByText(/ไม่พบเอกสารในทะเบียนเอกสารควบคุม/)).toBeInTheDocument();
    expect(fetchNeverCalled).not.toHaveBeenCalled();

    cleanup();

    // (b) Typing partial toDate while an in-flight fromDate fetch is pending aborts fetch, clears loading, and preserves prior table
    mockSearchParams = new URLSearchParams();
    let inFlightAborted = false;
    const fetchMock = vi.fn().mockImplementation((url: string, init?: RequestInit) => {
      if (url.includes('fromDate=01%2F12%2F2569')) {
        return new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            inFlightAborted = true;
            reject(Object.assign(new Error('Aborted'), { name: 'AbortError' }));
          });
        });
      }
      return Promise.resolve({
        ok: true,
        json: async () => ({
          items: [
            {
              id: 'doc-prior-1',
              docNumber: 'WI-PRIOR-001',
              title: 'เอกสารก่อนกรอกวันที่',
              revisionNo: '00',
              docType: 'WI',
              docTypeLabelTh: 'วิธีปฏิบัติงาน (WI)',
              docSubtype: null,
              category: 'Chemistry',
              status: 'ACTIVE',
              effectiveDate: '2026-12-01',
              effectiveDateTh: '01/12/2569',
              nextReviewDate: '2027-12-01',
              nextReviewDateTh: '01/12/2570',
              copyDepartments: [],
            },
          ],
          total: 1,
          page: 1,
          pageSize: 20,
          totalPages: 1,
        }),
      });
    });
    vi.stubGlobal('fetch', fetchMock);

    const view2 = render(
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

    expect(await screen.findByText('WI-PRIOR-001')).toBeInTheDocument();

    const fromInput = screen.getByLabelText(/วันประกาศใช้ตั้งแต่/i);
    fireEvent.change(fromInput, { target: { value: '01/12/2569' } });

    await waitFor(() => {
      expect(
        fetchMock.mock.calls.some(([u]) => String(u).includes('fromDate=01%2F12%2F2569'))
      ).toBe(true);
    });
    expect(view2.container.querySelectorAll('.dp-skeleton').length).toBeGreaterThan(0);

    // Type partial toDate while fromDate fetch is still pending
    const toInput = screen.getByLabelText(/วันประกาศใช้ถึง/i);
    fireEvent.change(toInput, { target: { value: '31/12' } });

    await waitFor(() => {
      expect(inFlightAborted).toBe(true);
      expect(view2.container.querySelectorAll('.dp-skeleton')).toHaveLength(0);
    });
    expect(screen.getByText('WI-PRIOR-001')).toBeInTheDocument();
  });

  it('closes User Menu on Escape or outside click, validates and submits ChangePasswordModal, and logs out via User Menu', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: false,
        status: 400,
        json: async () => ({ error: 'รหัสผ่านปัจจุบันไม่ถูกต้อง' }),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ ok: true }),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ ok: true }),
      });
    vi.stubGlobal('fetch', fetchMock);

    render(
      <ThemeProvider>
        <ToastProvider>
          <AppShell
            user={{
              id: 'u-1',
              username: 'editor',
              fullName: 'Document Editor',
              department: 'Chemistry',
              role: 'EDITOR_REVIEWER',
              roleName: 'ผู้จัดทำ/ทบทวน',
              canDownload: true,
              mustChangePassword: false,
            }}
          >
            <div data-testid="outside-area">Body Content</div>
          </AppShell>
        </ToastProvider>
      </ThemeProvider>
    );

    // 1. Escape closes User Menu
    const userBtn = screen.getByTestId('user-menu-button');
    fireEvent.click(userBtn);
    expect(screen.getByTestId('user-menu-dropdown')).toBeInTheDocument();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByTestId('user-menu-dropdown')).toBeNull();

    // 2. Outside mousedown closes User Menu
    fireEvent.click(userBtn);
    expect(screen.getByTestId('user-menu-dropdown')).toBeInTheDocument();
    fireEvent.mouseDown(screen.getByTestId('outside-area'));
    expect(screen.queryByTestId('user-menu-dropdown')).toBeNull();

    // 3. Open ChangePasswordModal from User Menu
    fireEvent.click(userBtn);
    fireEvent.click(
      within(screen.getByTestId('user-menu-dropdown')).getByRole('menuitem', {
        name: /เปลี่ยนรหัสผ่าน/i,
      })
    );
    expect(screen.queryByTestId('user-menu-dropdown')).toBeNull();

    const modal = screen.getByRole('dialog', { name: /เปลี่ยนรหัสผ่าน/i });
    expect(modal).toBeInTheDocument();

    const currentInput = within(modal).getByLabelText(/^รหัสผ่านปัจจุบัน$/i);
    const newInput = within(modal).getByLabelText(/^รหัสผ่านใหม่/i);
    const confirmInput = within(modal).getByLabelText(/^ยืนยันรหัสผ่านใหม่$/i);
    const submitBtn = within(modal).getByRole('button', { name: /บันทึกรหัสผ่านใหม่/i });

    // Client-side validation: < 8 chars
    fireEvent.change(currentInput, { target: { value: 'OldPass123!' } });
    fireEvent.change(newInput, { target: { value: 'short' } });
    fireEvent.change(confirmInput, { target: { value: 'short' } });
    fireEvent.click(submitBtn);
    expect(within(modal).getByRole('alert')).toHaveTextContent('รหัสผ่านใหม่ต้องมีอย่างน้อย 8 ตัวอักษร');
    expect(fetchMock).not.toHaveBeenCalled();

    // Client-side validation: whitespace-only
    fireEvent.change(newInput, { target: { value: '        ' } });
    fireEvent.change(confirmInput, { target: { value: '        ' } });
    fireEvent.click(submitBtn);
    expect(within(modal).getByRole('alert')).toHaveTextContent('รหัสผ่านใหม่ต้องไม่เป็นช่องว่างทั้งหมด');
    expect(fetchMock).not.toHaveBeenCalled();

    // Client-side validation: same as current
    fireEvent.change(newInput, { target: { value: 'OldPass123!' } });
    fireEvent.change(confirmInput, { target: { value: 'OldPass123!' } });
    fireEvent.click(submitBtn);
    expect(within(modal).getByRole('alert')).toHaveTextContent(
      'รหัสผ่านใหม่ต้องแตกต่างจากรหัสผ่านปัจจุบัน'
    );
    expect(fetchMock).not.toHaveBeenCalled();

    // Client-side validation: mismatched confirm
    fireEvent.change(newInput, { target: { value: 'NewStrongPass#2569' } });
    fireEvent.change(confirmInput, { target: { value: 'MismatchPass#2569' } });
    fireEvent.click(submitBtn);
    expect(within(modal).getByRole('alert')).toHaveTextContent(
      'รหัสผ่านใหม่และการยืนยันรหัสผ่านไม่ตรงกัน'
    );
    expect(fetchMock).not.toHaveBeenCalled();

    // Server 400 error shows alert and keeps modal open
    fireEvent.change(confirmInput, { target: { value: 'NewStrongPass#2569' } });
    fireEvent.click(submitBtn);
    expect(await within(modal).findByRole('alert')).toHaveTextContent('รหัสผ่านปัจจุบันไม่ถูกต้อง');
    expect(screen.getByRole('dialog', { name: /เปลี่ยนรหัสผ่าน/i })).toBeInTheDocument();

    // Valid submission POSTs, closes modal, calls refreshMock, and clears inputs on reopen
    fireEvent.click(submitBtn);
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: /เปลี่ยนรหัสผ่าน/i })).toBeNull();
    });
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/auth/change-password',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({
          currentPassword: 'OldPass123!',
          newPassword: 'NewStrongPass#2569',
        }),
      })
    );
    expect(refreshMock).toHaveBeenCalled();

    // Reopen modal and verify inputs were cleared
    fireEvent.click(userBtn);
    fireEvent.click(
      within(screen.getByTestId('user-menu-dropdown')).getByRole('menuitem', {
        name: /เปลี่ยนรหัสผ่าน/i,
      })
    );
    const reopenedModal = screen.getByRole('dialog', { name: /เปลี่ยนรหัสผ่าน/i });
    expect(within(reopenedModal).getByLabelText(/^รหัสผ่านปัจจุบัน$/i)).toHaveValue('');
    expect(within(reopenedModal).getByLabelText(/^รหัสผ่านใหม่/i)).toHaveValue('');
    expect(within(reopenedModal).getByLabelText(/^ยืนยันรหัสผ่านใหม่$/i)).toHaveValue('');
    fireEvent.click(within(reopenedModal).getByRole('button', { name: /ยกเลิก/i }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: /เปลี่ยนรหัสผ่าน/i })).toBeNull();
    });

    // 4. Logout via User Menu
    fireEvent.click(userBtn);
    fireEvent.click(
      within(screen.getByTestId('user-menu-dropdown')).getByRole('menuitem', {
        name: /ออกจากระบบ/i,
      })
    );
    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith('/api/auth/logout', { method: 'POST' });
      expect(pushMock).toHaveBeenCalledWith('/login');
    });
  });

  it('meets UX/UI Pro Max accessibility baseline, Dashboard distribution chart (data + zero state), and live password checklist', async () => {
    const css = readFileSync(path.resolve(process.cwd(), 'src/app/globals.css'), 'utf8');
    expect(css).toContain(':focus-visible');
    expect(css).toContain('scroll-padding-top');
    expect(css).toContain('cursor: pointer');
    expect(css).toContain('prefers-reduced-motion');
    expect(css).toMatch(/html,\s*body\s*\{[^}]*line-height:\s*1\.35;/);

    const makeDashboard = (activeCount: number) => ({
      kpis: {
        totalDocuments: activeCount,
        activeDocuments: activeCount,
        pendingApproval: 0,
        reviewDue: 0,
        cancelledDocuments: 0,
      },
      typeBreakdown: [
        { docType: 'QM', labelEn: 'Quality Manual', labelTh: 'คู่มือคุณภาพ (QM)', activeCount, totalCount: activeCount },
        { docType: 'PM', labelEn: 'Procedure Manual', labelTh: 'ระเบียบปฏิบัติ (PM)', activeCount: 0, totalCount: 0 },
        { docType: 'WI', labelEn: 'Work Instruction', labelTh: 'วิธีปฏิบัติงาน (WI)', activeCount: 0, totalCount: 0 },
        { docType: 'SD', labelEn: 'Supporting Document', labelTh: 'เอกสารสนับสนุน (SD)', activeCount: 0, totalCount: 0 },
        { docType: 'FM', labelEn: 'Form', labelTh: 'แบบฟอร์ม (FM)', activeCount: 0, totalCount: 0 },
        { docType: 'Other', labelEn: 'Other', labelTh: 'เอกสารอื่นๆ (Other)', activeCount: 0, totalCount: 0 },
      ],
      queues: {
        pendingApprovals: [],
        pendingReviews: [],
        readyToPublish: [],
        reviewDue: [],
      },
    });

    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({ ok: true, json: async () => makeDashboard(4) })
      .mockResolvedValueOnce({ ok: true, json: async () => makeDashboard(0) });
    vi.stubGlobal('fetch', fetchMock);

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
            <DashboardPage />
          </AppShell>
        </ToastProvider>
      </ThemeProvider>
    );

    const skipLink = container.querySelector('a[href="#main-content"]');
    const mainLandmark = container.querySelector('main#main-content');
    expect(skipLink).not.toBeNull();
    expect(mainLandmark).not.toBeNull();

    const chart = await screen.findByTestId('type-distribution-chart');
    expect(chart).toHaveAttribute('role', 'img');
    expect(chart.textContent).toContain('100%');
    expect(chart.textContent).not.toContain('NaN');

    cleanup();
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

    const emptyChart = await screen.findByTestId('type-distribution-chart');
    expect(emptyChart.textContent).toContain('ยังไม่มีเอกสารใช้งาน (ACTIVE)');
    expect(emptyChart.textContent).not.toContain('NaN');

    // Open ChangePasswordModal and verify live password checklist indicators
    fireEvent.click(screen.getByTestId('user-menu-button'));
    fireEvent.click(
      within(screen.getByTestId('user-menu-dropdown')).getByRole('menuitem', {
        name: /เปลี่ยนรหัสผ่าน/i,
      })
    );
    const modal = screen.getByRole('dialog', { name: /เปลี่ยนรหัสผ่าน/i });
    const checklist = within(modal).getByTestId('password-checklist');
    expect(checklist).toBeInTheDocument();
    expect(within(checklist).getByText('ความยาวอย่างน้อย 8 ตัวอักษร')).toBeInTheDocument();
    expect(within(checklist).getByText('ยืนยันรหัสผ่านใหม่ตรงกัน')).toBeInTheDocument();
  });

  it('toggles EN/TH via LanguageSwitcher across AppShell, UserMenu, StatusPill, Dashboard, LoginPage, and satisfies Impeccable craft-floor rules', async () => {
    const makeDashboard = () => ({
      kpis: {
        totalDocuments: 12,
        activeDocuments: 8,
        pendingApproval: 2,
        reviewDue: 1,
        cancelledDocuments: 1,
      },
      typeBreakdown: [
        { docType: 'QM', labelEn: 'Quality Manual', labelTh: 'คู่มือคุณภาพ (QM)', activeCount: 3, totalCount: 4 },
        { docType: 'PM', labelEn: 'Procedure Manual', labelTh: 'ระเบียบปฏิบัติ (PM)', activeCount: 2, totalCount: 3 },
        { docType: 'WI', labelEn: 'Work Instruction', labelTh: 'วิธีปฏิบัติงาน (WI)', activeCount: 1, totalCount: 2 },
        { docType: 'SD', labelEn: 'Supporting Document', labelTh: 'เอกสารสนับสนุน (SD)', activeCount: 1, totalCount: 1 },
        { docType: 'FM', labelEn: 'Form', labelTh: 'แบบฟอร์ม (FM)', activeCount: 1, totalCount: 1 },
        { docType: 'Other', labelEn: 'Other Documents', labelTh: 'เอกสารอื่นๆ (Other)', activeCount: 0, totalCount: 1 },
      ],
      queues: {
        pendingApprovals: [],
        pendingReviews: [],
        readyToPublish: [],
        reviewDue: [],
      },
    });

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: true,
        json: async () => makeDashboard(),
      }))
    );

    render(
      <LanguageProvider>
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
              <div data-testid="bilingual-status-pill">
                <StatusPill status="ACTIVE" />
              </div>
            </AppShell>
          </ToastProvider>
        </ThemeProvider>
      </LanguageProvider>
    );

    // 1. Default Thai mode
    expect(document.documentElement.lang).toBe('th');
    expect(await screen.findByText('เอกสารทั้งหมด')).toBeInTheDocument();
    expect(screen.getByText('แดชบอร์ด')).toBeInTheDocument();
    expect(screen.getByText('ทะเบียนเอกสาร')).toBeInTheDocument();
    expect(screen.getByText('เอกสารระหว่างดำเนินการ')).toBeInTheDocument();
    expect(within(screen.getByTestId('bilingual-status-pill')).getByText('ใช้งาน (ACTIVE)')).toBeInTheDocument();

    // 2. Toggle to English via header LanguageSwitcher
    const langBtn = screen.getAllByTestId('language-switcher')[0]!;
    fireEvent.click(langBtn);

    await waitFor(() => {
      expect(document.documentElement.lang).toBe('en');
      expect(document.documentElement.getAttribute('data-locale')).toBe('en');
      expect(localStorage.getItem('docupulse-locale')).toBe('en');
    });

    expect(screen.getByText('Dashboard')).toBeInTheDocument();
    expect(screen.getByText('Master List')).toBeInTheDocument();
    expect(screen.getByText('In-Progress Documents')).toBeInTheDocument();
    expect(screen.getByText('Total Documents')).toBeInTheDocument();
    expect(within(screen.getByTestId('bilingual-status-pill')).getByText('Active')).toBeInTheDocument();

    // 3. Open User Menu and verify English menu items
    fireEvent.click(screen.getByTestId('user-menu-button'));
    const dropdown = screen.getByTestId('user-menu-dropdown');
    expect(within(dropdown).getByRole('menuitem', { name: /Change Password/i })).toBeInTheDocument();
    expect(within(dropdown).getByRole('menuitem', { name: /User Management/i })).toBeInTheDocument();
    expect(within(dropdown).getByRole('menuitem', { name: /Sign Out/i })).toBeInTheDocument();

    // 4. Toggle back to Thai
    fireEvent.click(screen.getAllByTestId('language-switcher')[0]!);
    await waitFor(() => {
      expect(document.documentElement.lang).toBe('th');
    });
    expect(screen.getByText('เอกสารทั้งหมด')).toBeInTheDocument();
    expect(screen.getByText('ทะเบียนเอกสาร')).toBeInTheDocument();

    // 5. Verify persisted EN mode on LoginPage
    cleanup();
    localStorage.setItem('docupulse-locale', 'en');
    render(
      <LanguageProvider>
        <ThemeProvider>
          <LoginPage />
        </ThemeProvider>
      </LanguageProvider>
    );

    expect(screen.getByTestId('language-switcher')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: /Sign in to Document Control/i })).toBeInTheDocument();
    expect(screen.getByLabelText('Username')).toBeInTheDocument();
    expect(screen.getByLabelText('Password')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Sign In' })).toBeInTheDocument();

    // 6. Verify Impeccable craft-floor rules in globals.css & dashboard page.tsx
    const globalsCss = readFileSync(path.join(process.cwd(), 'src', 'app', 'globals.css'), 'utf8');
    expect(globalsCss).toContain('prefers-reduced-motion: reduce');
    expect(globalsCss).not.toContain('0.01ms !important');

    const dashboardSrc = readFileSync(
      path.join(process.cwd(), 'src', 'app', '(app)', 'page.tsx'),
      'utf8'
    );
    expect(dashboardSrc).not.toContain('border-t-2');
    expect(dashboardSrc).not.toContain('border-l-4');
  });

  it('renders RBAC-scoped sidebar document count badges, collapsed tooltips, mobile drawer badges, and refreshes counts via /api/nav-counts', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (String(url).includes('/api/nav-counts')) {
        return {
          ok: true,
          json: async () => ({
            counts: {
              masterList: 13,
              inProgress: 5,
              reviewDue: 2,
              reviewDueOverdue: 1,
              publications: 1,
              revisions: 1000,
              copies: 0,
              reads: 10,
              cancellations: 3,
            },
          }),
        };
      }
      return { ok: true, json: async () => ({}) };
    });
    vi.stubGlobal('fetch', fetchMock);

    function RefreshTrigger() {
      const { refreshNavCounts } = useCurrentUser();
      return (
        <button type="button" onClick={() => void refreshNavCounts()}>
          RefreshCountsNow
        </button>
      );
    }

    const { rerender } = render(
      <LanguageProvider>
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
              initialNavCounts={{
                masterList: 12,
                inProgress: 4,
                reviewDue: 2,
                reviewDueOverdue: 1,
                publications: 1,
                revisions: 1000,
                copies: 0,
                reads: 9,
                cancellations: 3,
              }}
            >
              <RefreshTrigger />
            </AppShell>
          </ToastProvider>
        </ThemeProvider>
      </LanguageProvider>
    );

    const sidebar = screen.getByTestId('desktop-sidebar');
    expect(within(sidebar).getByTestId('nav-count-masterList')).toHaveTextContent('12');
    expect(within(sidebar).getByTestId('nav-count-inProgress')).toHaveTextContent('4');
    expect(within(sidebar).getByTestId('nav-count-reviewDue')).toHaveTextContent('2');
    expect(within(sidebar).getByTestId('nav-count-publications')).toHaveTextContent('1');
    expect(within(sidebar).getByTestId('nav-count-revisions')).toHaveTextContent('999+');
    expect(within(sidebar).getByTestId('nav-count-copies')).toHaveTextContent('0');
    expect(within(sidebar).getByTestId('nav-count-reads')).toHaveTextContent('9');
    expect(within(sidebar).getByTestId('nav-count-cancellations')).toHaveTextContent('3');
    expect(screen.getByTestId('mobile-bar-review-due-count')).toHaveTextContent('2');

    // Mobile drawer shows badges
    fireEvent.click(screen.getByRole('button', { name: /เมนูทั้งหมด/i }));
    const drawer = screen.getByRole('dialog', { name: /เมนูระบบควบคุมเอกสารทั้งหมด/i });
    expect(within(drawer).getByTestId('mobile-nav-count-masterList')).toHaveTextContent('12');
    expect(within(drawer).getByTestId('mobile-nav-count-copies')).toHaveTextContent('0');
    fireEvent.click(within(drawer).getByRole('button', { name: /ปิดเมนู/i }));

    // Trigger live refresh via refreshNavCounts
    fireEvent.click(screen.getByRole('button', { name: 'RefreshCountsNow' }));
    await waitFor(() => {
      expect(within(sidebar).getByTestId('nav-count-masterList')).toHaveTextContent('13');
      expect(within(sidebar).getByTestId('nav-count-inProgress')).toHaveTextContent('5');
      expect(within(sidebar).getByTestId('nav-count-reads')).toHaveTextContent('10');
    });

    // Collapsed sidebar hides inline numeric pills and includes counts in link title
    fireEvent.click(screen.getByRole('button', { name: /ยุบ|ขยาย/i }));
    expect(sidebar.querySelector('[data-testid="nav-count-masterList"]')).toBeNull();
    expect(sidebar.querySelector('a[href="/master-list"]')).toHaveAttribute(
      'title',
      'ทะเบียนเอกสาร (13)'
    );

    // Uncollapse and verify VIEWER only receives permitted badge counts
    fireEvent.click(screen.getByRole('button', { name: /ยุบ|ขยาย/i }));
    rerender(
      <LanguageProvider>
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
              initialNavCounts={{
                masterList: 12,
                reviewDue: 2,
                reviewDueOverdue: 0,
                reads: 1,
              }}
            >
              <div>Viewer Body</div>
            </AppShell>
          </ToastProvider>
        </ThemeProvider>
      </LanguageProvider>
    );

    expect(within(sidebar).getByTestId('nav-count-masterList')).toHaveTextContent('12');
    expect(within(sidebar).getByTestId('nav-count-reviewDue')).toHaveTextContent('2');
    expect(within(sidebar).getByTestId('nav-count-reads')).toHaveTextContent('1');
    expect(within(sidebar).queryByTestId('nav-count-publications')).toBeNull();
    expect(within(sidebar).queryByTestId('nav-count-revisions')).toBeNull();
    expect(within(sidebar).queryByTestId('nav-count-copies')).toBeNull();
    expect(within(sidebar).queryByTestId('nav-count-cancellations')).toBeNull();
  });

  it('ships valid browser tab favicon/icon assets and wires metadata.icons in RootLayout', () => {
    const publicDir = path.join(process.cwd(), 'public');
    const iconSvg = readFileSync(path.join(publicDir, 'icon.svg'), 'utf8');
    expect(iconSvg).toContain('<svg');
    expect(iconSvg).toContain('#2DD4BF');

    const faviconBuf = readFileSync(path.join(publicDir, 'favicon.ico'));
    expect(faviconBuf.subarray(0, 4).equals(Buffer.from([0x00, 0x00, 0x01, 0x00]))).toBe(true);

    const appleBuf = readFileSync(path.join(publicDir, 'apple-touch-icon.png'));
    expect(
      appleBuf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
    ).toBe(true);

    const layoutSrc = readFileSync(path.join(process.cwd(), 'src', 'app', 'layout.tsx'), 'utf8');
    expect(layoutSrc).toContain('/icon.svg');
    expect(layoutSrc).toContain('/favicon.ico');
    expect(layoutSrc).toContain('/apple-touch-icon.png');
  });
});
