// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppShell, type AppShellUser } from '../src/components/AppShell';
import { BuddhistDateFilterInput, BuddhistDateInput } from '../src/components/BuddhistDateInput';
import { DocumentForm } from '../src/components/DocumentForm';
import { DocumentViewer } from '../src/components/DocumentViewer';
import { ThemeProvider } from '../src/components/ThemeProvider';
import { ToastProvider } from '../src/components/ToastProvider';
import { WorkflowStatusBar } from '../src/components/WorkflowStatusBar';
import AdminRbacPage from '../src/app/(app)/admin/rbac/page';
import AdminUsersPage from '../src/app/(app)/admin/users/page';
import CancellationsPage from '../src/app/(app)/cancellations/page';
import CopiesPage from '../src/app/(app)/copies/page';
import DocumentDetailPage from '../src/app/(app)/documents/[id]/page';
import NewDocumentPage from '../src/app/(app)/documents/new/page';
import InProgressDocumentsPage from '../src/app/(app)/in-progress/page';
import PublicationsPage from '../src/app/(app)/publications/page';
import ReadsPage from '../src/app/(app)/reads/page';
import ReportsPage from '../src/app/(app)/reports/page';
import ReviewDuePage from '../src/app/(app)/review-due/page';
import RevisionsPage from '../src/app/(app)/revisions/page';
import SettingsPage from '../src/app/(app)/settings/page';
import { DEFAULT_ROLE_PERMISSIONS, PERMISSION_CATALOG, STATUS_LABELS_TH, WORKFLOW_STATUSES } from '../src/lib/domain';

const pushMock = vi.fn();
const refreshMock = vi.fn();
let mockPathname = '/documents/doc-1';

vi.mock('next/navigation', () => ({
  usePathname: () => mockPathname,
  useRouter: () => ({ push: pushMock, refresh: refreshMock }),
  useSearchParams: () => new URLSearchParams(),
  useParams: () => ({ id: 'doc-1' }),
}));

const pdfWorkerSrcHistory: string[] = [];
const pdfGetDocumentMock = vi.fn((..._args: unknown[]) => ({
  promise: Promise.resolve({
    numPages: 1,
    getPage: vi.fn(async () => ({
      getViewport: ({ scale }: { scale: number }) => ({ width: 400 * scale, height: 600 * scale }),
      render: () => ({ promise: Promise.resolve() }),
    })),
    destroy: vi.fn(),
  }),
  destroy: vi.fn(),
}));

vi.mock('pdfjs-dist', () => {
  const GlobalWorkerOptions = {
    get workerSrc() {
      return pdfWorkerSrcHistory[pdfWorkerSrcHistory.length - 1] ?? '';
    },
    set workerSrc(val: string) {
      pdfWorkerSrcHistory.push(val);
    },
  };
  return {
    GlobalWorkerOptions,
    getDocument: (...args: unknown[]) => pdfGetDocumentMock(...args),
  };
});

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

const EDITOR_USER: AppShellUser = {
  id: 'u-editor',
  username: 'editor',
  fullName: 'เจ้าหน้าที่เอกสาร',
  role: 'EDITOR_REVIEWER',
  roleName: 'ผู้จัดทำและทบทวน',
  canDownload: true,
  mustChangePassword: false,
  permissions: [...DEFAULT_ROLE_PERMISSIONS.EDITOR_REVIEWER],
};

const VIEWER_USER: AppShellUser = {
  id: 'u-viewer',
  username: 'viewer',
  fullName: 'ผู้ใช้งานทั่วไป',
  role: 'VIEWER',
  roleName: 'ผู้ใช้งานทั่วไป',
  canDownload: false,
  mustChangePassword: false,
  permissions: [...DEFAULT_ROLE_PERMISSIONS.VIEWER],
};

function renderWithShell(user: AppShellUser, node: React.ReactNode) {
  return render(
    <ThemeProvider>
      <ToastProvider>
        <AppShell user={user}>{node}</AppShell>
      </ToastProvider>
    </ThemeProvider>
  );
}

describe('Task 10: DocumentViewer, BuddhistDateInput, DocumentForm & QMS Workflow/Admin UI', () => {
  beforeEach(() => {
    localStorage.clear();
    document.documentElement.removeAttribute('data-theme');
    pushMock.mockReset();
    refreshMock.mockReset();
    mockPathname = '/documents/doc-1';
    pdfWorkerSrcHistory.length = 0;
    pdfGetDocumentMock.mockClear();
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => null);
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('hides download button and renders diagonal watermark overlay when canDownload=false, and displays DD/MM/BBBB dates', async () => {
    const onChangeIso = vi.fn();
    render(
      <ToastProvider>
        <div>
          <DocumentViewer
            documentId="doc-1"
            status="ACTIVE"
            canDownload={false}
            watermarkText="สมชาย แล็บ · viewer · 09/12/2569 15:30"
            previewData={{ kind: 'html', html: '<p>เนื้อหา SOP</p>' }}
          />
          <BuddhistDateInput label="วันประกาศใช้" valueIso="2026-12-09" onChangeIso={onChangeIso} />
        </div>
      </ToastProvider>
    );

    expect(screen.queryByRole('button', { name: /ดาวน์โหลด|Download/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /ดาวน์โหลด|Download/i })).not.toBeInTheDocument();
    expect(screen.getByTestId('viewer-watermark')).toHaveTextContent(
      'สมชาย แล็บ · viewer · 09/12/2569 15:30'
    );
    expect(screen.getByText('เนื้อหา SOP')).toBeInTheDocument();

    const dateInput = screen.getByDisplayValue('09/12/2569');
    expect(dateInput).toBeInTheDocument();

    fireEvent.change(dateInput, { target: { value: '10/12/2569' } });
    expect(onChangeIso).toHaveBeenCalledWith('2026-12-10');

    fireEvent.change(dateInput, { target: { value: '29/02/2569' } });
    expect(await screen.findByText(/รูปแบบวันที่ไม่ถูกต้อง/i)).toBeInTheDocument();
  });

  it('shows download button when canDownload=true, records ACKNOWLEDGE, configures local PDF.js worker, and shows destruction proof on DESTROYED/410', async () => {
    const fetchMock = vi.fn().mockImplementation(async (url: string) => {
      if (url.includes('/api/reads')) {
        return {
          ok: true,
          status: 201,
          json: async () => ({ log: { id: 'read-1', actionType: 'ACKNOWLEDGE' } }),
        };
      }
      if (url.includes('/api/documents/doc-destroyed/preview')) {
        return {
          ok: false,
          status: 410,
          json: async () => ({ error: 'เอกสารฉบับนี้ถูกทำลายตามรอบระยะเวลาการเก็บรักษาแล้ว' }),
        };
      }
      return { ok: false, status: 404, json: async () => ({ error: 'Not found' }) };
    });
    vi.stubGlobal('fetch', fetchMock);

    const { rerender } = render(
      <ToastProvider>
        <DocumentViewer
          documentId="doc-pdf-1"
          status="ACTIVE"
          canDownload={true}
          watermarkText={null}
          previewData={{
            kind: 'binary',
            ext: 'pdf',
            mime: 'application/pdf',
            base64: btoa('%PDF-1.4\n'),
            byteLength: 9,
          }}
        />
      </ToastProvider>
    );

    expect(screen.queryByTestId('viewer-watermark')).toBeNull();
    expect(screen.getByRole('link', { name: /ดาวน์โหลด/i })).toHaveAttribute(
      'href',
      '/api/documents/doc-pdf-1/download'
    );

    await waitFor(() => {
      expect(pdfWorkerSrcHistory).toContain('/pdf.worker.min.mjs');
    });
    expect(pdfWorkerSrcHistory.every((src) => !/^https?:\/\//i.test(src))).toBe(true);

    fireEvent.click(screen.getByRole('button', { name: /รับทราบเอกสาร/i }));
    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/reads',
        expect.objectContaining({
          method: 'POST',
          body: JSON.stringify({ revisionId: 'doc-pdf-1', actionType: 'ACKNOWLEDGE' }),
        })
      );
    });

    // Stale client status="CANCELLED" triggers live fetch('/api/documents/doc-destroyed/preview') -> 410 transitions to destroyed proof view
    rerender(
      <ToastProvider>
        <DocumentViewer
          documentId="doc-destroyed"
          status="CANCELLED"
          canDownload={true}
        />
      </ToastProvider>
    );

    expect(
      await screen.findByText(/เอกสารฉบับนี้ถูกทำลายตามรอบระยะเวลาการเก็บรักษาแล้ว/i)
    ).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/documents/doc-destroyed/preview',
      expect.objectContaining({ method: 'GET', cache: 'no-store' })
    );
    expect(screen.queryByRole('link', { name: /ดาวน์โหลด/i })).toBeNull();

    // Direct DESTROYED status renders passed destructionMeta proof without fetching
    rerender(
      <ToastProvider>
        <DocumentViewer
          documentId="doc-destroyed-meta"
          status="DESTROYED"
          canDownload={true}
          destructionMeta={{
            originalFileName: 'FM-CHM-201.pdf',
            fileSha256: 'abc123def456',
            destroyedAtTh: '10/12/2569 09:00',
            destructionNotes: 'ครบกำหนดทำลายตามอายุ 3 ปี',
          }}
        />
      </ToastProvider>
    );

    expect(screen.getByText('FM-CHM-201.pdf')).toBeInTheDocument();
    expect(screen.getByText('abc123def456')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /ดาวน์โหลด/i })).toBeNull();
  });

  it('DocumentForm enforces dynamic SD/FM docSubtype, Thai validation, and upload extension/size pre-check', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 201,
      json: async () => ({ document: { id: 'created-doc-1' } }),
    });
    vi.stubGlobal('fetch', fetchMock);

    render(
      <ToastProvider>
        <DocumentForm mode="create" maxUploadSizeMb={1} />
      </ToastProvider>
    );

    // Initially QM -> docSubtype is hidden
    expect(screen.queryByLabelText(/ประเภทย่อย/i)).toBeNull();

    // Switch docType to SD -> SD subtypes appear and become required
    fireEvent.change(screen.getByLabelText(/ประเภทเอกสารหลัก/i), { target: { value: 'SD' } });
    const subtypeSelect = await screen.findByLabelText(/ประเภทย่อย/i);
    expect(within(subtypeSelect).getByRole('option', { name: 'MN' })).toBeInTheDocument();
    expect(within(subtypeSelect).getByRole('option', { name: 'PI' })).toBeInTheDocument();

    // Switch docType to FM -> FM subtypes appear
    fireEvent.change(screen.getByLabelText(/ประเภทเอกสารหลัก/i), { target: { value: 'FM' } });
    expect(within(screen.getByLabelText(/ประเภทย่อย/i)).getByRole('option', { name: 'Internal Form' })).toBeInTheDocument();

    // Submit empty -> plain Thai validation messages without Zod jargon
    fireEvent.click(screen.getByRole('button', { name: /บันทึกฉบับร่าง/i }));
    expect(await screen.findByText(/กรุณาระบุเลขที่เอกสาร/i)).toBeInTheDocument();
    expect(screen.getByText(/กรุณาระบุชื่อเอกสาร/i)).toBeInTheDocument();
    expect(screen.getByText(/กรุณาเลือกประเภทย่อยสำหรับเอกสารประเภทนี้/i)).toBeInTheDocument();

    // Unsupported file extension pre-check
    const fileInput = screen.getByLabelText(/แนบไฟล์เอกสาร/i);
    const badFile = new File(['hello'], 'virus.exe', { type: 'application/octet-stream' });
    fireEvent.change(fileInput, { target: { files: [badFile] } });
    expect(
      await screen.findByText(/รองรับเฉพาะไฟล์ PDF, Word \(DOC\/DOCX\), Excel \(XLS\/XLSX\) และรูปภาพ/i)
    ).toBeInTheDocument();

    // Oversized file pre-check (> 1 MB)
    const bigBytes = new Uint8Array(1024 * 1024 + 10);
    const bigFile = new File([bigBytes], 'huge.pdf', { type: 'application/pdf' });
    fireEvent.change(fileInput, { target: { files: [bigFile] } });
    expect(
      await screen.findByText(/ไฟล์มีขนาดใหญ่เกินกว่าที่ระบบกำหนด \(สูงสุด 1 MB\)/i)
    ).toBeInTheDocument();
  });

  it('AdminRbacPage renders 22 grouped permissions, locks ADMIN core permissions, and saves updated permissions', async () => {
    const rolesState = [
      {
        code: 'ADMIN',
        name: 'ผู้ดูแลระบบ',
        description: 'สิทธิ์จัดการระบบทั้งหมด',
        isSystem: true,
        permissions: [...DEFAULT_ROLE_PERMISSIONS.ADMIN],
        userCount: 1,
        createdAt: '2026-12-09T00:00:00Z',
        updatedAt: '2026-12-09T00:00:00Z',
        createdAtTh: '09/12/2569 07:00',
        updatedAtTh: '09/12/2569 07:00',
      },
      {
        code: 'APPROVER',
        name: 'ผู้อนุมัติเอกสาร',
        description: 'อนุมัติเอกสารควบคุม',
        isSystem: true,
        permissions: [...DEFAULT_ROLE_PERMISSIONS.APPROVER],
        userCount: 1,
        createdAt: '2026-12-09T00:00:00Z',
        updatedAt: '2026-12-09T00:00:00Z',
        createdAtTh: '09/12/2569 07:00',
        updatedAtTh: '09/12/2569 07:00',
      },
    ];

    const fetchMock = vi.fn().mockImplementation(async (url: string, init?: RequestInit) => {
      if (url.endsWith('/api/admin/roles') && (!init?.method || init.method === 'GET')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ roles: rolesState, permissionCatalog: PERMISSION_CATALOG }),
        };
      }
      if (url.endsWith('/api/admin/roles/APPROVER') && init?.method === 'PATCH') {
        const body = JSON.parse(String(init.body)) as { permissions: string[] };
        rolesState[1]!.permissions = body.permissions as typeof rolesState[1]['permissions'];
        return {
          ok: true,
          status: 200,
          json: async () => ({ role: rolesState[1] }),
        };
      }
      return { ok: false, status: 404, json: async () => ({ error: 'Not found' }) };
    });
    vi.stubGlobal('fetch', fetchMock);
    mockPathname = '/admin/rbac';

    renderWithShell(ADMIN_USER, <AdminRbacPage />);

    expect(await screen.findByText('จัดการสิทธิ์การใช้งานและบทบาท (RBAC)')).toBeInTheDocument();
    expect(screen.getByText('การเข้าถึงและดูเอกสาร')).toBeInTheDocument();
    expect(screen.getByText('การจัดการระบบและผู้ดูแล')).toBeInTheDocument();

    // ADMIN locks rbac:manage and users:manage
    const rbacCheckbox = screen.getByRole('checkbox', { name: /จัดการบทบาทและสิทธิ์ \(RBAC\)/i });
    const usersCheckbox = screen.getByRole('checkbox', { name: /จัดการผู้ใช้งาน/i });
    expect(rbacCheckbox).toBeDisabled();
    expect(usersCheckbox).toBeDisabled();
    expect(screen.getAllByText(/ล็อกสิทธิ์หลัก/i).length).toBeGreaterThanOrEqual(2);

    // Switch to APPROVER, toggle documents:publish, and save
    fireEvent.click(screen.getByRole('button', { name: /ผู้อนุมัติเอกสาร/i }));
    const publishCheckbox = screen.getByRole('checkbox', { name: /บันทึกประกาศใช้เอกสาร \(ACTIVE\)/i });
    expect(publishCheckbox).not.toBeDisabled();
    expect(publishCheckbox).not.toBeChecked();
    fireEvent.click(publishCheckbox);
    expect(publishCheckbox).toBeChecked();

    fireEvent.click(screen.getByRole('button', { name: /บันทึกสิทธิ์ Role นี้/i }));
    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/admin/roles/APPROVER',
        expect.objectContaining({ method: 'PATCH' })
      );
    });
  });

  it('AdminUsersPage populates dynamic Role dropdown from /api/admin/roles including custom roles', async () => {
    const fetchMock = vi.fn().mockImplementation(async (url: string) => {
      if (url.includes('/api/admin/users')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            users: [
              {
                id: 'u-1',
                username: 'qa.user',
                fullName: 'สมหญิง QA',
                email: 'qa@lab.local',
                department: 'QA',
                role: 'QA_OFFICER',
                roleName: 'เจ้าหน้าที่ประกันคุณภาพ',
                roleIsSystem: false,
                canDownload: false,
                isActive: true,
                mustChangePassword: false,
                failedLoginAttempts: 0,
                lockedUntil: null,
                createdAt: '2026-12-09T00:00:00Z',
                updatedAt: '2026-12-09T00:00:00Z',
                createdAtTh: '09/12/2569 07:00',
                updatedAtTh: '09/12/2569 07:00',
              },
            ],
            total: 1,
          }),
        };
      }
      if (url.includes('/api/admin/roles')) {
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
                createdAt: '2026-12-09T00:00:00Z',
                updatedAt: '2026-12-09T00:00:00Z',
                createdAtTh: '09/12/2569 07:00',
                updatedAtTh: '09/12/2569 07:00',
              },
              {
                code: 'VIEWER',
                name: 'ผู้ดูเอกสาร',
                description: null,
                isSystem: true,
                permissions: [...DEFAULT_ROLE_PERMISSIONS.VIEWER],
                userCount: 1,
                createdAt: '2026-12-09T00:00:00Z',
                updatedAt: '2026-12-09T00:00:00Z',
                createdAtTh: '09/12/2569 07:00',
                updatedAtTh: '09/12/2569 07:00',
              },
              {
                code: 'QA_OFFICER',
                name: 'เจ้าหน้าที่ประกันคุณภาพ',
                description: 'Role แบบกำหนดเอง',
                isSystem: false,
                permissions: ['documents:view_active', 'audit:view'],
                userCount: 1,
                createdAt: '2026-12-09T00:00:00Z',
                updatedAt: '2026-12-09T00:00:00Z',
                createdAtTh: '09/12/2569 07:00',
                updatedAtTh: '09/12/2569 07:00',
              },
            ],
            permissionCatalog: PERMISSION_CATALOG,
          }),
        };
      }
      return { ok: false, status: 404, json: async () => ({ error: 'Not found' }) };
    });
    vi.stubGlobal('fetch', fetchMock);
    mockPathname = '/admin/users';

    renderWithShell(ADMIN_USER, <AdminUsersPage />);

    expect(await screen.findByText('qa.user')).toBeInTheDocument();
    const filterSelect = screen.getByLabelText(/กรองตามบทบาท/i);
    expect(within(filterSelect).getByRole('option', { name: /เจ้าหน้าที่ประกันคุณภาพ/i })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /เพิ่มผู้ใช้งาน/i }));
    const dialog = await screen.findByRole('dialog');
    const modalRoleSelect = within(dialog).getByLabelText(/บทบาทผู้ใช้งาน \(Role\)/i) as HTMLSelectElement;
    expect(within(modalRoleSelect).getByRole('option', { name: /เจ้าหน้าที่ประกันคุณภาพ/i })).toBeInTheDocument();
    expect(modalRoleSelect.value).toBe('VIEWER');
  });

  it('supports CopiesPage prior-revision recall banner 1-click prefill, CancellationsPage locked destroy countdown, PublicationsPage, ReviewDuePage, and SettingsPage', async () => {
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
            pendingRecallDepartments: ['Chemistry'],
            pendingRecallReminders: [
              {
                revisionId: 'rev-01',
                docNumber: 'WI-CHM-001',
                title: 'วิธีตรวจวิเคราะห์เคมี',
                revisionNo: '01',
                docType: 'WI',
                category: 'Chemistry',
                previousRevisionId: 'rev-00',
                previousRevisionNo: '00',
                pendingRecallDepartments: ['Chemistry'],
                previousCopies: [
                  {
                    id: 'cp-old-1',
                    copyNumber: 'CP-01',
                    copyCount: 2,
                    departmentOrLocation: 'Chemistry',
                    recipientName: 'สมชาย เคมี',
                    copiedAt: '2026-01-10',
                    copiedAtTh: '10/01/2569',
                    notes: null,
                    isActive: false,
                  },
                ],
              },
            ],
          }),
        };
      }
      if (url.includes('/api/documents?mode=master-list')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            items: [
              {
                id: 'rev-01',
                docNumber: 'WI-CHM-001',
                title: 'วิธีตรวจวิเคราะห์เคมี',
                revisionNo: '01',
                status: 'ACTIVE',
                effectiveDate: '2026-12-09',
                effectiveDateTh: '09/12/2569',
                nextReviewDate: '2027-12-09',
                nextReviewDateTh: '09/12/2570',
                copyDepartments: [],
              },
            ],
            total: 1,
            page: 1,
            pageSize: 100,
            totalPages: 1,
          }),
        };
      }
      if (url.includes('/api/documents?status=CANCELLED')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            items: [
              {
                id: 'doc-cancel-locked',
                docNumber: 'FM-CHM-900',
                title: 'แบบฟอร์มที่ยังไม่ครบอายุเก็บ',
                revisionNo: '00',
                docType: 'FM',
                docSubtype: 'Internal Form',
                category: 'Chemistry',
                status: 'CANCELLED',
                effectiveDate: '2025-12-01',
                effectiveDateTh: '01/12/2568',
                nextReviewDate: '2026-12-01',
                nextReviewDateTh: '01/12/2569',
                cancelledAt: '2026-12-01T00:00:00.000Z',
                cancelledAtTh: '01/12/2569 07:00',
                lastEditedAt: '2026-12-01T00:00:00.000Z',
                originalFileName: 'fm900.pdf',
                fileSha256: 'hash900',
                copyDepartments: [],
              },
            ],
            total: 1,
            page: 1,
            pageSize: 50,
            totalPages: 1,
          }),
        };
      }
      if (url.includes('/api/documents?status=APPROVED')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ items: [], total: 0, page: 1, pageSize: 50, totalPages: 1 }),
        };
      }
      if (url.includes('/api/review-due')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            items: [],
            total: 0,
            overdueCount: 0,
            reminderDays: [30, 7, 1],
            todayIso: '2026-12-09',
            todayTh: '09/12/2569',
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
      if (url.includes('/api/settings')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            settings: {
              maxUploadSizeMb: 25,
              reviewReminderDays: [30, 7, 1],
              retentionYears: { QM: 10, PM: 5, WI: 5, SD: 5, FM: 3, Other: 3 },
              updatedById: 'u-admin',
              updatedAt: '2026-12-09T00:00:00.000Z',
              updatedAtTh: '09/12/2569 07:00',
            },
          }),
        };
      }
      return { ok: false, status: 404, json: async () => ({ error: 'Not found' }) };
    });
    vi.stubGlobal('fetch', fetchMock);

    // 1. Copies page recall banner + 1-click prefill
    mockPathname = '/copies';
    renderWithShell(EDITOR_USER, <CopiesPage />);
    expect(
      await screen.findByText(/แผนกที่เคยถือสำเนาฉบับก่อนหน้า — รอเก็บคืนและแจกฉบับใหม่ทดแทน/i)
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /แจกฉบับใหม่ทดแทน/i }));
    expect(screen.getByDisplayValue('CP-01')).toBeInTheDocument();
    expect(screen.getByDisplayValue('Chemistry')).toBeInTheDocument();
    expect(screen.getByDisplayValue('สมชาย เคมี')).toBeInTheDocument();

    cleanup();

    // 2. Cancellations page retention countdown locks Destroy before eligible date
    mockPathname = '/cancellations';
    renderWithShell(ADMIN_USER, <CancellationsPage />);
    expect(await screen.findByText('FM-CHM-900')).toBeInTheDocument();
    expect(screen.getByText(/01\/12\/2572/)).toBeInTheDocument();
    const destroyBtn = screen.getByRole('button', { name: /บันทึกทำลาย \(DESTROYED\)/i });
    expect(destroyBtn).toBeDisabled();

    cleanup();

    // 3. Publications, ReviewDue, Settings smoke checks
    mockPathname = '/publications';
    renderWithShell(EDITOR_USER, <PublicationsPage />);
    expect(await screen.findByText(/บันทึกประกาศใช้เอกสาร/i)).toBeInTheDocument();

    cleanup();
    mockPathname = '/review-due';
    renderWithShell(EDITOR_USER, <ReviewDuePage />);
    expect(await screen.findByText(/เอกสารครบกำหนดทบทวน/i)).toBeInTheDocument();

    cleanup();
    mockPathname = '/settings';
    renderWithShell(ADMIN_USER, <SettingsPage />);
    expect(await screen.findByText(/ตั้งค่าระบบและสำรองข้อมูล/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /สำรองข้อมูลระบบ/i })).toBeInTheDocument();
  });

  it('DocumentDetailPage renders 20-field metadata, self-review guard, Revision History, and creates new revision from ACTIVE; ReportsPage, ReadsPage, RevisionsPage render cleanly', async () => {
    const fetchMock = vi.fn().mockImplementation(async (url: string, init?: RequestInit) => {
      if (url.includes('/api/documents/doc-1/revise') && init?.method === 'POST') {
        return {
          ok: true,
          status: 201,
          json: async () => ({
            document: { id: 'doc-rev-02', docNumber: 'QM-MGT-001', revisionNo: '02' },
          }),
        };
      }
      if (url.includes('/api/documents/doc-1/preview')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            documentId: 'doc-1',
            originalFileName: 'qm-001.docx',
            fileMimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
            fileSizeBytes: 1024,
            canDownload: true,
            watermarkText: null,
            preview: {
              kind: 'html',
              ext: 'docx',
              mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
              html: '<p>เนื้อหาคู่มือคุณภาพ</p>',
              messages: [],
            },
          }),
        };
      }
      if (url.includes('/api/documents/doc-1')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            document: {
              id: 'doc-1',
              docNumber: 'QM-MGT-001',
              title: 'คู่มือคุณภาพห้องปฏิบัติการ',
              revisionNo: '01',
              docType: 'QM',
              docTypeLabelTh: 'คู่มือคุณภาพ (QM)',
              docSubtype: null,
              category: 'Management',
              status: 'ACTIVE',
              statusLabelTh: 'ใช้งาน (ACTIVE)',
              recordedById: 'u-editor',
              recordedByName: 'เจ้าหน้าที่เอกสาร',
              recordedAt: '2026-12-01T00:00:00Z',
              recordedAtTh: '01/12/2569 07:00',
              reviewedById: 'u-admin',
              reviewedByName: 'ผู้ดูแลระบบ',
              reviewedAt: '2026-12-02T00:00:00Z',
              reviewedAtTh: '02/12/2569 07:00',
              approvedById: 'u-approver',
              approvedByName: 'ผู้อนุมัติ',
              approvedAt: '2026-12-03T00:00:00Z',
              approvedAtTh: '03/12/2569 07:00',
              effectiveDate: '2026-12-09',
              effectiveDateTh: '09/12/2569',
              nextReviewDate: '2027-12-09',
              nextReviewDateTh: '09/12/2570',
              lastEditedById: 'u-editor',
              lastEditedByName: 'เจ้าหน้าที่เอกสาร',
              lastEditedAt: '2026-12-09T00:00:00Z',
              lastEditedAtTh: '09/12/2569 07:00',
              fileUrl: '/api/documents/doc-1/preview',
              originalFileName: 'qm-001.docx',
              fileMimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
              fileSizeBytes: 1024,
              fileSha256: 'sha256-test',
              notes: 'ฉบับปรับปรุงประจำปี',
              rejectionReason: null,
              cancelledAt: null,
              cancelledAtTh: null,
              cancelledById: null,
              destroyedAt: null,
              destroyedAtTh: null,
              destroyedById: null,
              destructionNotes: null,
              previousRevisionId: 'doc-0',
              hasFile: true,
            },
            copyDepartments: ['Management'],
            copies: [],
            revisionHistory: [
              {
                id: 'doc-1',
                docNumber: 'QM-MGT-001',
                title: 'คู่มือคุณภาพห้องปฏิบัติการ',
                revisionNo: '01',
                status: 'ACTIVE',
                effectiveDateTh: '09/12/2569',
              },
            ],
            workflowLogs: [
              {
                id: 'wf-1',
                action: 'PUBLISH_ACTIVE',
                actionLabelTh: 'ประกาศใช้ (ACTIVE)',
                fromStatus: 'APPROVED',
                fromStatusLabelTh: 'อนุมัติแล้ว',
                toStatus: 'ACTIVE',
                toStatusLabelTh: 'ใช้งาน (ACTIVE)',
                actorName: 'เจ้าหน้าที่เอกสาร',
                comment: 'ประกาศใช้ตามรอบ',
                createdAtTh: '09/12/2569 08:00',
              },
            ],
          }),
        };
      }
      if (url.includes('/api/reports?')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            kind: url.includes('kind=audit-log') ? 'audit-log' : 'status-summary',
            title: url.includes('kind=audit-log')
              ? 'รายงานบันทึกการตรวจสอบระบบ (Audit Log)'
              : 'รายงานสรุปจำนวนเอกสารตามสถานะ',
            subtitle: 'สรุปข้อมูลในระบบ',
            generatedAtTh: '09/12/2569 10:00',
            generatedBy: 'ผู้ดูแลระบบ',
            headers: ['รายการ', 'จำนวน'],
            rows: [['ใช้งาน (ACTIVE)', '5']],
          }),
        };
      }
      if (url.includes('/api/reads?')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            items: [
              {
                id: 'rd-1',
                revisionId: 'doc-1',
                docNumber: 'QM-MGT-001',
                docTitle: 'คู่มือคุณภาพห้องปฏิบัติการ',
                revisionNo: '01',
                userName: 'ผู้ดูแลระบบ',
                department: 'Management',
                actionType: 'ACKNOWLEDGE',
                actionLabelTh: 'รับทราบเอกสาร',
                readAtTh: '09/12/2569 10:15',
              },
            ],
            total: 1,
            page: 1,
            pageSize: 20,
            totalPages: 1,
          }),
        };
      }
      if (url.includes('/api/revisions?')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            items: [
              {
                id: 'wf-1',
                revisionId: 'doc-1',
                docNumber: 'QM-MGT-001',
                docTitle: 'คู่มือคุณภาพห้องปฏิบัติการ',
                revisionNo: '01',
                docType: 'QM',
                category: 'Management',
                action: 'PUBLISH_ACTIVE',
                actionLabelTh: 'ประกาศใช้ (ACTIVE)',
                fromStatus: 'APPROVED',
                fromStatusLabelTh: 'อนุมัติแล้ว',
                toStatus: 'ACTIVE',
                toStatusLabelTh: 'ใช้งาน (ACTIVE)',
                actorName: 'เจ้าหน้าที่เอกสาร',
                comment: 'ประกาศใช้รอบใหม่',
                createdAtTh: '09/12/2569 08:00',
              },
            ],
            total: 1,
            page: 1,
            pageSize: 20,
            totalPages: 1,
          }),
        };
      }
      return { ok: false, status: 404, json: async () => ({ error: 'Not found' }) };
    });
    vi.stubGlobal('fetch', fetchMock);

    renderWithShell(EDITOR_USER, <DocumentDetailPage />);
    expect(await screen.findByText('คู่มือคุณภาพห้องปฏิบัติการ')).toBeInTheDocument();
    expect(await screen.findByText('เนื้อหาคู่มือคุณภาพ')).toBeInTheDocument();
    expect(screen.getAllByText('Rev 01').length).toBeGreaterThanOrEqual(2);

    fireEvent.click(screen.getByRole('button', { name: /สร้าง Revision ใหม่/i }));
    await waitFor(() => {
      expect(pushMock).toHaveBeenCalledWith('/documents/doc-rev-02');
    });

    cleanup();
    mockPathname = '/reports';
    renderWithShell(ADMIN_USER, <ReportsPage />);
    expect(await screen.findByText('รายงานสรุปจำนวนเอกสารตามสถานะ')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Audit Log/i }));
    expect(await screen.findByText(/รายงานบันทึกการตรวจสอบระบบ/i)).toBeInTheDocument();

    cleanup();
    mockPathname = '/reads';
    renderWithShell(ADMIN_USER, <ReadsPage />);
    expect(await screen.findByText('รับทราบเอกสาร')).toBeInTheDocument();

    cleanup();
    mockPathname = '/revisions';
    renderWithShell(ADMIN_USER, <RevisionsPage />);
    expect(await screen.findByText('ประกาศใช้รอบใหม่')).toBeInTheDocument();
  });

  it('DocumentViewer renders tabbed XLSX sheets, PublicationsPage submits both effectiveDate & nextReviewDate on PUBLISH_ACTIVE, and CancellationsPage confirms permanent disk deletion when eligible', async () => {
    const fetchMock = vi.fn().mockImplementation(async (url: string, init?: RequestInit) => {
      if (url.includes('/api/documents?status=APPROVED')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            items: [
              {
                id: 'doc-approved-1',
                docNumber: 'PM-MGT-010',
                title: 'ระเบียบปฏิบัติการทบทวนฝ่ายบริหาร',
                revisionNo: '01',
                docType: 'PM',
                category: 'Management',
                status: 'APPROVED',
                effectiveDate: '2026-12-10',
                effectiveDateTh: '10/12/2569',
                nextReviewDate: '2027-12-10',
                nextReviewDateTh: '10/12/2570',
                approvedAtTh: '09/12/2569 11:00',
              },
            ],
            total: 1,
          }),
        };
      }
      if (url.includes('/api/documents/doc-approved-1/transition') && init?.method === 'POST') {
        return {
          ok: true,
          status: 200,
          json: async () => ({ document: { id: 'doc-approved-1', status: 'ACTIVE' } }),
        };
      }
      if (url.includes('/api/documents?status=CANCELLED')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            items: [
              {
                id: 'doc-cancel-ready',
                docNumber: 'FM-CHM-100',
                title: 'แบบฟอร์มครบอายุ 3 ปีแล้ว',
                revisionNo: '00',
                docType: 'FM',
                category: 'Chemistry',
                status: 'CANCELLED',
                cancelledAt: '2020-01-01T00:00:00.000Z',
                cancelledAtTh: '01/01/2563 07:00',
                lastEditedAt: '2020-01-01T00:00:00.000Z',
              },
            ],
            total: 1,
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
      if (url.includes('/api/settings')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            settings: {
              maxUploadSizeMb: 25,
              reviewReminderDays: [30, 7, 1],
              retentionYears: { QM: 10, PM: 5, WI: 5, SD: 5, FM: 3, Other: 3 },
            },
          }),
        };
      }
      if (url.includes('/api/documents/doc-cancel-ready/destroy') && init?.method === 'POST') {
        return {
          ok: true,
          status: 200,
          json: async () => ({ document: { id: 'doc-cancel-ready', status: 'DESTROYED' } }),
        };
      }
      return { ok: false, status: 404, json: async () => ({ error: 'Not found' }) };
    });
    vi.stubGlobal('fetch', fetchMock);

    // 1. Tabbed XLSX sheets in DocumentViewer
    render(
      <ToastProvider>
        <DocumentViewer
          documentId="doc-xlsx-1"
          status="ACTIVE"
          canDownload={false}
          previewData={{
            kind: 'sheets',
            ext: 'xlsx',
            sheets: [
              { name: 'Summary', rows: [['Code', 'Value'], ['A1', '100']] },
              { name: 'Details', rows: [['Item', 'Note'], ['B2', 'Pass']] },
            ],
          }}
        />
      </ToastProvider>
    );
    expect(screen.getByText('A1')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Details' }));
    expect(screen.getByText('Pass')).toBeInTheDocument();

    cleanup();

    // 2. PublicationsPage PUBLISH_ACTIVE submits both effectiveDate and nextReviewDate
    mockPathname = '/publications';
    renderWithShell(EDITOR_USER, <PublicationsPage />);
    expect(await screen.findByText('PM-MGT-010')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /บันทึกประกาศใช้/i }));
    const pubDialog = await screen.findByRole('dialog');
    fireEvent.click(within(pubDialog).getByRole('button', { name: /ยืนยันประกาศใช้/i }));
    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/documents/doc-approved-1/transition',
        expect.objectContaining({
          method: 'POST',
          body: JSON.stringify({
            targetAction: 'PUBLISH_ACTIVE',
            effectiveDate: '2026-12-10',
            nextReviewDate: '2027-12-10',
          }),
        })
      );
    });

    cleanup();

    // 3. CancellationsPage eligible destroy unlocks button and opens explicit warning modal
    mockPathname = '/cancellations';
    renderWithShell(ADMIN_USER, <CancellationsPage />);
    expect(await screen.findByText('FM-CHM-100')).toBeInTheDocument();
    const unlockBtn = screen.getByRole('button', { name: /บันทึกทำลาย \(DESTROYED\)/i });
    expect(unlockBtn).not.toBeDisabled();
    fireEvent.click(unlockBtn);
    const destroyDialog = await screen.findByRole('dialog');
    expect(within(destroyDialog).getByText(/ลบไฟล์ต้นฉบับที่เข้ารหัสบนดิสก์อย่างถาวร/i)).toBeInTheDocument();
    fireEvent.click(within(destroyDialog).getByRole('button', { name: /ยืนยันลบไฟล์และบันทึกทำลาย/i }));
    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/documents/doc-cancel-ready/destroy',
        expect.objectContaining({ method: 'POST' })
      );
    });
  });

  it('hides ACKNOWLEDGE button on DRAFT / file-less revisions in DocumentDetailPage and propagates live /api/settings/limits to non-admin roles', async () => {
    const fetchMock = vi.fn().mockImplementation(async (url: string) => {
      if (url.includes('/api/settings/limits')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            maxUploadSizeMb: 40,
            reviewReminderDays: [45, 14, 3],
            retentionYears: { QM: 10, PM: 5, WI: 5, SD: 5, FM: 5, Other: 3 },
          }),
        };
      }
      if (url.includes('/api/documents/doc-1/preview')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            documentId: 'doc-1',
            originalFileName: 'draft-doc.docx',
            fileMimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
            fileSizeBytes: 512,
            canDownload: true,
            watermarkText: null,
            preview: {
              kind: 'html',
              ext: 'docx',
              mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
              html: '<p>ฉบับร่างทดสอบ</p>',
              messages: [],
            },
          }),
        };
      }
      if (url.includes('/api/documents/doc-1')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            document: {
              id: 'doc-1',
              docNumber: 'FM-CHM-501',
              title: 'แบบฟอร์มฉบับร่าง',
              revisionNo: '00',
              docType: 'FM',
              docTypeLabelTh: 'แบบฟอร์ม (FM)',
              docSubtype: 'Internal Form',
              category: 'Chemistry',
              status: 'DRAFT',
              statusLabelTh: 'ฉบับร่าง',
              recordedById: 'u-editor',
              recordedByName: 'เจ้าหน้าที่เอกสาร',
              recordedAt: '2026-12-01T00:00:00Z',
              recordedAtTh: '01/12/2569 07:00',
              reviewedById: null,
              reviewedByName: null,
              reviewedAt: null,
              reviewedAtTh: null,
              approvedById: null,
              approvedByName: null,
              approvedAt: null,
              approvedAtTh: null,
              effectiveDate: '2026-12-09',
              effectiveDateTh: '09/12/2569',
              nextReviewDate: '2027-12-09',
              nextReviewDateTh: '09/12/2570',
              lastEditedById: 'u-editor',
              lastEditedByName: 'เจ้าหน้าที่เอกสาร',
              lastEditedAt: '2026-12-09T00:00:00Z',
              lastEditedAtTh: '09/12/2569 07:00',
              fileUrl: null,
              originalFileName: null,
              fileMimeType: null,
              fileSizeBytes: null,
              fileSha256: null,
              notes: null,
              rejectionReason: null,
              cancelledAt: null,
              cancelledAtTh: null,
              cancelledById: null,
              destroyedAt: null,
              destroyedAtTh: null,
              destroyedById: null,
              destructionNotes: null,
              previousRevisionId: null,
              hasFile: true,
            },
            copyDepartments: [],
            copies: [],
            revisionHistory: [],
            workflowLogs: [],
          }),
        };
      }
      if (url.includes('/api/documents?status=CANCELLED')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            items: [
              {
                id: 'doc-cancel-fm',
                docNumber: 'FM-CHM-777',
                title: 'แบบฟอร์มทดสอบอายุเก็บ 5 ปี',
                revisionNo: '00',
                docType: 'FM',
                category: 'Chemistry',
                status: 'CANCELLED',
                cancelledAt: '2026-12-01T00:00:00.000Z',
                cancelledAtTh: '01/12/2569 07:00',
                lastEditedAt: '2026-12-01T00:00:00.000Z',
              },
            ],
            total: 1,
          }),
        };
      }
      return { ok: false, status: 403, json: async () => ({ error: 'Forbidden' }) };
    });
    vi.stubGlobal('fetch', fetchMock);

    // 1. DocumentDetailPage on DRAFT (even with hasFile=true) hides ACKNOWLEDGE and receives live 40 MB limit as EDITOR_USER
    mockPathname = '/documents/doc-1';
    renderWithShell(EDITOR_USER, <DocumentDetailPage />);
    expect(await screen.findByText('แบบฟอร์มฉบับร่าง')).toBeInTheDocument();
    expect(await screen.findByText('ฉบับร่างทดสอบ')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /รับทราบเอกสาร/i })).toBeNull();
    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith('/api/settings/limits', expect.any(Object));
    });
    const draftUploadInput = document.querySelector('input[type="file"]') as HTMLInputElement;
    const file30Mb = new File(['x'], 'thirty.pdf', { type: 'application/pdf' });
    Object.defineProperty(file30Mb, 'size', { value: 30 * 1024 * 1024 });
    fireEvent.change(draftUploadInput, { target: { files: [file30Mb] } });
    expect(screen.queryByText(/สูงสุด 25 MB/i)).toBeNull();
    const file41Mb = new File(['x'], 'fortyone.pdf', { type: 'application/pdf' });
    Object.defineProperty(file41Mb, 'size', { value: 41 * 1024 * 1024 });
    fireEvent.change(draftUploadInput, { target: { files: [file41Mb] } });
    expect(await screen.findByText(/สูงสุด 40 MB/i)).toBeInTheDocument();

    cleanup();

    // 2. DocumentViewer explicitly hides ACKNOWLEDGE when showAcknowledge={false}
    render(
      <ToastProvider>
        <DocumentViewer
          documentId="doc-active-no-ack"
          status="ACTIVE"
          canDownload={true}
          showAcknowledge={false}
          previewData={{ kind: 'html', html: '<p>ไม่มีปุ่มรับทราบ</p>' }}
        />
      </ToastProvider>
    );
    expect(screen.queryByRole('button', { name: /รับทราบเอกสาร/i })).toBeNull();

    cleanup();

    // 3. NewDocumentPage receives live 40 MB limit from /api/settings/limits as EDITOR_USER (no settings:manage)
    mockPathname = '/documents/new';
    renderWithShell(EDITOR_USER, <NewDocumentPage />);
    expect(await screen.findByText(/สูงสุด 40 MB/i)).toBeInTheDocument();

    cleanup();

    // 4. CancellationsPage uses live customized retentionYears (FM=5 -> 01/12/2574) for EDITOR_USER
    mockPathname = '/cancellations';
    renderWithShell(EDITOR_USER, <CancellationsPage />);
    expect(await screen.findByText('FM-CHM-777')).toBeInTheDocument();
    expect(screen.getByText(/FM \(5 ปี\)/)).toBeInTheDocument();
    expect(screen.getByText(/01\/12\/2574/)).toBeInTheDocument();
  });

  it('WorkflowStatusBar renders all 9 statuses, marks prior steps completed, highlights only current status, and integrates on DocumentDetailPage', async () => {
    const { rerender } = render(<WorkflowStatusBar status="ACTIVE" />);
    const nav = screen.getByRole('navigation', { name: 'สถานะเอกสารทั้งหมด' });

    for (const status of WORKFLOW_STATUSES) {
      expect(within(nav).getByText(STATUS_LABELS_TH[status])).toBeInTheDocument();
    }

    const activePill = nav.querySelector('[data-status="ACTIVE"]');
    expect(activePill).toHaveAttribute('aria-current', 'step');
    expect(activePill).toHaveAttribute('data-step-state', 'current');
    for (const doneStatus of ['DRAFT', 'PENDING_REVIEW', 'REVIEWED', 'PENDING_APPROVED', 'APPROVED']) {
      const el = nav.querySelector(`[data-status="${doneStatus}"]`);
      expect(el).toHaveAttribute('data-step-state', 'completed');
      expect(el).not.toHaveAttribute('aria-current');
    }
    for (const upcomingStatus of ['CANCELLED', 'DESTROYED', 'REJECTED']) {
      const el = nav.querySelector(`[data-status="${upcomingStatus}"]`);
      expect(el).toHaveAttribute('data-step-state', 'upcoming');
      expect(el).not.toHaveAttribute('aria-current');
    }

    rerender(<WorkflowStatusBar status="REJECTED" />);
    expect(nav.querySelector('[data-status="REJECTED"]')).toHaveAttribute('aria-current', 'step');
    expect(nav.querySelector('[data-status="REJECTED"]')).toHaveAttribute('data-step-state', 'current');
    expect(nav.querySelector('[data-status="DRAFT"]')).toHaveAttribute('data-step-state', 'completed');
    expect(nav.querySelector('[data-status="ACTIVE"]')).toHaveAttribute('data-step-state', 'upcoming');

    cleanup();

    const fetchMock = vi.fn().mockImplementation(async (url: string) => {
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
      if (url.includes('/api/documents/doc-1')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            document: {
              id: 'doc-1',
              docNumber: 'QM-MGT-001',
              revisionNo: '00',
              title: 'เอกสารทดสอบ Status Bar',
              docType: 'QM',
              docTypeLabelTh: 'คู่มือคุณภาพ (QM)',
              docSubtype: null,
              category: 'Management',
              status: 'ACTIVE',
              statusLabelTh: 'ใช้งาน (ACTIVE)',
              hasFile: false,
              recordedById: 'user-other',
              recordedByName: 'ผู้บันทึก',
              recordedAtTh: '09/12/2569',
            },
            copyDepartments: [],
            copies: [],
            revisionHistory: [],
            workflowLogs: [],
          }),
        };
      }
      return { ok: false, status: 404, json: async () => ({ error: 'Not found' }) };
    });
    vi.stubGlobal('fetch', fetchMock);

    mockPathname = '/documents/doc-1';
    renderWithShell(EDITOR_USER, <DocumentDetailPage />);
    const detailNav = await screen.findByRole('navigation', { name: 'สถานะเอกสารทั้งหมด' });
    expect(detailNav.querySelector('[data-status="ACTIVE"]')).toHaveAttribute('aria-current', 'step');
    expect(within(detailNav).getByText('ยกเลิก')).toBeInTheDocument();
    expect(within(detailNav).getByText('ตีกลับแก้ไข')).toBeInTheDocument();
  });

  it('BuddhistDateInput and BuddhistDateFilterInput open Thai Buddhist Era calendar popover, select dates, navigate months, trigger Today/Clear, and close on Escape', () => {
    const onChangeIso = vi.fn();
    render(
      <BuddhistDateInput
        label="วันประกาศใช้"
        valueIso="2026-12-09"
        onChangeIso={onChangeIso}
      />
    );

    const openBtn = screen.getByRole('button', { name: 'เปิดปฏิทินเลือกวันที่' });
    fireEvent.click(openBtn);

    const dialog = screen.getByRole('dialog', { name: 'ปฏิทินเลือกวันที่ (พ.ศ.)' });
    expect(within(dialog).getByLabelText('เลือกเดือน')).toHaveValue('12');
    expect(within(dialog).getByLabelText('เลือกปี พ.ศ.')).toHaveValue('2026');
    expect(within(dialog).getByRole('option', { name: 'พ.ศ. 2569' })).toBeInTheDocument();

    // Jump to previous month (Nov 2569) and click day 15 -> 15/11/2569 -> 2026-11-15
    fireEvent.click(within(dialog).getByRole('button', { name: 'เดือนก่อนหน้า' }));
    expect(within(dialog).getByLabelText('เลือกเดือน')).toHaveValue('11');
    fireEvent.click(within(dialog).getByRole('button', { name: 'เลือกวันที่ 15/11/2569' }));

    expect(onChangeIso).toHaveBeenCalledWith('2026-11-15');
    expect(screen.getByLabelText(/วันประกาศใช้/)).toHaveValue('15/11/2569');
    expect(screen.queryByRole('dialog', { name: 'ปฏิทินเลือกวันที่ (พ.ศ.)' })).toBeNull();

    // Reopen and test "วันนี้" + Escape close + "ล้างค่า"
    fireEvent.click(screen.getByRole('button', { name: 'เปิดปฏิทินเลือกวันที่' }));
    const dialog2 = screen.getByRole('dialog', { name: 'ปฏิทินเลือกวันที่ (พ.ศ.)' });
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog', { name: 'ปฏิทินเลือกวันที่ (พ.ศ.)' })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'เปิดปฏิทินเลือกวันที่' }));
    fireEvent.click(within(screen.getByRole('dialog', { name: 'ปฏิทินเลือกวันที่ (พ.ศ.)' })).getByRole('button', { name: 'วันนี้' }));
    expect(onChangeIso).toHaveBeenCalledWith(expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/));

    fireEvent.click(screen.getByRole('button', { name: 'เปิดปฏิทินเลือกวันที่' }));
    fireEvent.click(within(screen.getByRole('dialog', { name: 'ปฏิทินเลือกวันที่ (พ.ศ.)' })).getByRole('button', { name: 'ล้างค่า' }));
    expect(onChangeIso).toHaveBeenLastCalledWith('');

    cleanup();

    // Verify BuddhistDateFilterInput supports partial typing AND calendar DD/MM/BBBB selection
    const onFilterChange = vi.fn();
    render(
      <BuddhistDateFilterInput
        value="09/12/2569"
        onChange={onFilterChange}
        ariaLabel="ตัวกรองวันที่"
      />
    );
    fireEvent.change(screen.getByLabelText('ตัวกรองวันที่'), { target: { value: '09/12' } });
    expect(onFilterChange).toHaveBeenCalledWith('09/12');

    fireEvent.click(screen.getByRole('button', { name: 'เปิดปฏิทินเลือกวันที่' }));
    fireEvent.click(screen.getByRole('button', { name: 'เลือกวันที่ 20/12/2569' }));
    expect(onFilterChange).toHaveBeenCalledWith('20/12/2569');
  });

  it('InProgressDocumentsPage displays pre-active documents with stage counts, stage filters, clear next-step guidance, and RBAC isolation for VIEWER', async () => {
    const fetchMock = vi.fn().mockImplementation(async (url: string) => {
      if (url.includes('/api/documents?')) {
        const isPendingReviewFilter = url.includes('status=PENDING_REVIEW') && !url.includes('status=DRAFT');
        const items = [
          {
            id: 'pre-draft-nofile',
            docNumber: 'WI-NEW-001',
            revisionNo: '00',
            title: 'เอกสารร่างยังไม่อัปโหลด',
            docType: 'WI',
            docTypeLabelTh: 'วิธีปฏิบัติงาน (WI)',
            docSubtype: null,
            category: 'Chemistry',
            status: 'DRAFT',
            hasFile: false,
            recordedById: EDITOR_USER.id,
            recordedByName: EDITOR_USER.fullName,
            lastEditedAtTh: '09/12/2569 09:00',
            rejectionReason: null,
          },
          {
            id: 'pre-review-self',
            docNumber: 'PM-OWN-002',
            revisionNo: '00',
            title: 'เอกสารรอทบทวนที่ตัวเองสร้าง',
            docType: 'PM',
            docTypeLabelTh: 'ระเบียบปฏิบัติ (PM)',
            docSubtype: null,
            category: 'Management',
            status: 'PENDING_REVIEW',
            hasFile: true,
            recordedById: EDITOR_USER.id,
            recordedByName: EDITOR_USER.fullName,
            lastEditedAtTh: '09/12/2569 10:00',
            rejectionReason: null,
          },
          {
            id: 'pre-review-other',
            docNumber: 'SOP-OTH-003',
            revisionNo: '01',
            title: 'เอกสารรอทบทวนของผู้อื่น',
            docType: 'WI',
            docTypeLabelTh: 'วิธีปฏิบัติงาน (WI)',
            docSubtype: null,
            category: 'Hematology',
            status: 'PENDING_REVIEW',
            hasFile: true,
            recordedById: 'user-someone-else',
            recordedByName: 'ผู้จัดทำอื่น',
            lastEditedAtTh: '09/12/2569 11:00',
            rejectionReason: null,
          },
          {
            id: 'pre-rejected',
            docNumber: 'FM-REJ-004',
            revisionNo: '00',
            title: 'แบบฟอร์มถูกตีกลับ',
            docType: 'FM',
            docTypeLabelTh: 'แบบฟอร์ม (FM)',
            docSubtype: 'Internal Form',
            category: 'Chemistry',
            status: 'REJECTED',
            hasFile: true,
            recordedById: EDITOR_USER.id,
            recordedByName: EDITOR_USER.fullName,
            lastEditedAtTh: '09/12/2569 12:00',
            rejectionReason: 'แก้ไขเลขตารางหน้า 2',
          },
        ];

        const filtered = isPendingReviewFilter
          ? items.filter((d) => d.status === 'PENDING_REVIEW')
          : items;

        return {
          ok: true,
          status: 200,
          json: async () => ({
            items: filtered,
            total: filtered.length,
            page: 1,
            pageSize: 20,
            totalPages: 1,
            statusCounts: {
              DRAFT: 1,
              PENDING_REVIEW: 2,
              REVIEWED: 0,
              PENDING_APPROVED: 0,
              APPROVED: 0,
              REJECTED: 1,
            },
          }),
        };
      }
      return { ok: false, status: 404, json: async () => ({ error: 'Not found' }) };
    });
    vi.stubGlobal('fetch', fetchMock);

    mockPathname = '/in-progress';
    renderWithShell(EDITOR_USER, <InProgressDocumentsPage />);

    expect(
      await screen.findByText('ทะเบียนเอกสารระหว่างดำเนินการ (ก่อนประกาศใช้)')
    ).toBeInTheDocument();

    expect(await screen.findByText('WI-NEW-001')).toBeInTheDocument();
    expect(screen.getAllByText('กรุณาอัปโหลดไฟล์แนบก่อนส่งทบทวน').length).toBeGreaterThanOrEqual(1);
    expect(
      screen.getAllByText('รอผู้ทบทวนท่านอื่น (ห้ามตรวจเอกสารตนเอง)').length
    ).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText('รอคุณทบทวน (ผ่าน / ตีกลับ)').length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText(/แก้ไขเลขตารางหน้า 2/).length).toBeGreaterThanOrEqual(1);

    const stageGroup = screen.getByRole('group', { name: 'กรองตามขั้นตอนก่อนประกาศใช้' });
    expect(within(stageGroup).getByText('4')).toBeInTheDocument();
    fireEvent.click(within(stageGroup).getByRole('button', { name: /รอทบทวน/ }));

    await waitFor(() => {
      expect(
        fetchMock.mock.calls.some(
          ([u]) =>
            String(u).includes('status=PENDING_REVIEW') &&
            !String(u).includes('status=DRAFT')
        )
      ).toBe(true);
    });
    await waitFor(() => {
      expect(screen.queryByText('WI-NEW-001')).toBeNull();
    });
    expect(screen.getByText('SOP-OTH-003')).toBeInTheDocument();

    cleanup();

    // VIEWER cannot access /in-progress
    renderWithShell(VIEWER_USER, <InProgressDocumentsPage />);
    expect(await screen.findByText(/ไม่มีสิทธิ์เข้าถึง/i)).toBeInTheDocument();
  });
});
