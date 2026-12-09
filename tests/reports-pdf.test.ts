import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { eq } from 'drizzle-orm';
import { PDFDocument } from 'pdf-lib';
import { afterEach, describe, expect, it } from 'vitest';
import { POST as changePwdPost } from '../src/app/api/auth/change-password/route';
import { POST as loginPost } from '../src/app/api/auth/login/route';
import { GET as reportsPdfGet } from '../src/app/api/reports/pdf/route';
import { GET as reportsGet } from '../src/app/api/reports/route';
import { closeDb, ensureDatabaseReady, getDb } from '../src/db';
import {
  auditLogs,
  controlledCopies,
  documentRevisions,
  roles,
  users,
} from '../src/db/schema';
import { seedInitialUsersIfEmpty } from '../src/db/seed';
import { generateThaiReportPdf } from '../src/lib/pdf-export';
import { getReportData } from '../src/lib/reports';

describe('self-hosted Thai font PDF export engine & reports / audit log APIs', () => {
  const dirs: string[] = [];
  const originalEnv = {
    DATA_DIR: process.env.DATA_DIR,
    SESSION_SECRET: process.env.SESSION_SECRET,
    COOKIE_SECURE: process.env.COOKIE_SECURE,
  };

  function makeTempDir(prefix = 'docupulse-t8-'): string {
    const dir = mkdtempSync(path.join(tmpdir(), prefix));
    dirs.push(dir);
    return dir;
  }

  async function setupAndSeedReportsScenario() {
    const dir = makeTempDir();
    process.env.DATA_DIR = dir;
    process.env.SESSION_SECRET =
      '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
    process.env.COOKIE_SECURE = 'false';

    await ensureDatabaseReady(dir);
    await seedInitialUsersIfEmpty(dir);

    const db = getDb(dir);

    const loginAndUnlock = async (username: string) => {
      const loginRes = await loginPost(
        new Request('http://localhost:3000/api/auth/login', {
          method: 'POST',
          headers: { 'content-type': 'application/json', origin: 'http://localhost:3000' },
          body: JSON.stringify({ username, password: 'ChangeMe123!' }),
        })
      );
      expect(loginRes.status).toBe(200);
      const cookie = loginRes.headers.get('set-cookie')!;

      const chgRes = await changePwdPost(
        new Request('http://localhost:3000/api/auth/change-password', {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            cookie,
            origin: 'http://localhost:3000',
          },
          body: JSON.stringify({
            currentPassword: 'ChangeMe123!',
            newPassword: `StrongPass#${username}2569`,
          }),
        })
      );
      expect(chgRes.status).toBe(200);
      const body = (await chgRes.json()) as {
        user: {
          id: string;
          username: string;
          fullName: string;
          role: string;
        };
      };
      return { cookie, user: body.user };
    };

    const [admin, approver, editor, viewer] = await Promise.all([
      loginAndUnlock('admin'),
      loginAndUnlock('approver'),
      loginAndUnlock('editor'),
      loginAndUnlock('viewer'),
    ]);

    const nowIso = '2026-12-09T08:00:00.000Z';

    // Seed diverse document revisions across statuses, types, and categories
    await db.insert(documentRevisions).values([
      {
        id: 'rep-doc-qm-00',
        docNumber: 'QM-MGT-001',
        title: 'คู่มือคุณภาพห้องปฏิบัติการทดสอบ (ฉบับเก่า)',
        revisionNo: '00',
        docType: 'QM',
        docSubtype: null,
        category: 'Management',
        status: 'CANCELLED',
        recordedById: editor.user.id,
        recordedByName: editor.user.fullName,
        recordedAt: '2025-01-10T03:00:00.000Z',
        reviewedById: admin.user.id,
        reviewedByName: admin.user.fullName,
        reviewedAt: '2025-01-11T03:00:00.000Z',
        approvedById: approver.user.id,
        approvedByName: approver.user.fullName,
        approvedAt: '2025-01-12T03:00:00.000Z',
        effectiveDate: '2025-01-15',
        nextReviewDate: '2026-01-15',
        lastEditedById: editor.user.id,
        lastEditedByName: editor.user.fullName,
        lastEditedAt: '2025-01-15T03:00:00.000Z',
        cancelledAt: '2026-12-09T05:00:00.000Z',
        cancelledById: admin.user.id,
      },
      {
        id: 'rep-doc-qm-01',
        docNumber: 'QM-MGT-001',
        title: 'คู่มือคุณภาพห้องปฏิบัติการทดสอบ ฉบับปรับปรุง',
        revisionNo: '01',
        docType: 'QM',
        docSubtype: null,
        category: 'Management',
        status: 'ACTIVE',
        recordedById: editor.user.id,
        recordedByName: editor.user.fullName,
        recordedAt: nowIso,
        reviewedById: admin.user.id,
        reviewedByName: admin.user.fullName,
        reviewedAt: nowIso,
        approvedById: approver.user.id,
        approvedByName: approver.user.fullName,
        approvedAt: nowIso,
        effectiveDate: '2026-12-09',
        nextReviewDate: '2027-12-09',
        lastEditedById: editor.user.id,
        lastEditedByName: editor.user.fullName,
        lastEditedAt: nowIso,
        previousRevisionId: 'rep-doc-qm-00',
      },
      {
        id: 'rep-doc-wi-00',
        docNumber: 'WI-CHE-002',
        title: 'วิธีปฏิบัติงานการตรวจวัดระดับน้ำตาลในเลือด',
        revisionNo: '00',
        docType: 'WI',
        docSubtype: null,
        category: 'Chemistry',
        status: 'ACTIVE',
        recordedById: editor.user.id,
        recordedByName: editor.user.fullName,
        recordedAt: nowIso,
        reviewedById: admin.user.id,
        reviewedByName: admin.user.fullName,
        reviewedAt: nowIso,
        approvedById: approver.user.id,
        approvedByName: approver.user.fullName,
        approvedAt: nowIso,
        effectiveDate: '2026-11-20',
        nextReviewDate: '2027-11-20',
        lastEditedById: editor.user.id,
        lastEditedByName: editor.user.fullName,
        lastEditedAt: nowIso,
      },
      {
        id: 'rep-doc-fm-draft',
        docNumber: 'FM-HEM-003',
        title: 'แบบฟอร์มบันทึกการสอบเทียบเครื่องนับเม็ดเลือด',
        revisionNo: '00',
        docType: 'FM',
        docSubtype: 'Internal Form',
        category: 'Hematology',
        status: 'DRAFT',
        recordedById: editor.user.id,
        recordedByName: editor.user.fullName,
        recordedAt: nowIso,
        effectiveDate: '2026-12-15',
        nextReviewDate: '2027-12-15',
        lastEditedById: editor.user.id,
        lastEditedByName: editor.user.fullName,
        lastEditedAt: nowIso,
      },
      {
        id: 'rep-doc-sd-pending',
        docNumber: 'SD-MIC-004',
        title: 'เอกสารอ้างอิงมาตรฐานการเพาะเชื้อจุลชีพ',
        revisionNo: '00',
        docType: 'SD',
        docSubtype: 'RF',
        category: 'Microbiology',
        status: 'PENDING_APPROVED',
        recordedById: editor.user.id,
        recordedByName: editor.user.fullName,
        recordedAt: nowIso,
        reviewedById: admin.user.id,
        reviewedByName: admin.user.fullName,
        reviewedAt: nowIso,
        effectiveDate: '2026-12-20',
        nextReviewDate: '2027-12-20',
        lastEditedById: editor.user.id,
        lastEditedByName: editor.user.fullName,
        lastEditedAt: nowIso,
      },
      {
        id: 'rep-doc-pm-destroyed',
        docNumber: 'PM-BBK-005',
        title: 'ระเบียบปฏิบัติการจ่ายโลหิต (ทำลายแล้ว)',
        revisionNo: '00',
        docType: 'PM',
        docSubtype: null,
        category: 'Blood Bank',
        status: 'DESTROYED',
        recordedById: editor.user.id,
        recordedByName: editor.user.fullName,
        recordedAt: '2020-01-01T00:00:00.000Z',
        effectiveDate: '2020-02-01',
        nextReviewDate: '2021-02-01',
        lastEditedById: admin.user.id,
        lastEditedByName: admin.user.fullName,
        lastEditedAt: '2026-12-01T00:00:00.000Z',
        cancelledAt: '2021-06-01T00:00:00.000Z',
        cancelledById: admin.user.id,
        destroyedAt: '2026-12-01T00:00:00.000Z',
        destroyedById: admin.user.id,
        destructionNotes: 'ครบอายุเก็บรักษา 5 ปี',
      },
    ]);

    // Inactive copy on cancelled Rev 00 (must NOT appear on Master List) and active copies on ACTIVE Rev 01
    await db.insert(controlledCopies).values([
      {
        id: 'rep-copy-old',
        revisionId: 'rep-doc-qm-00',
        copyNumber: 'CP-OLD-01',
        copyCount: 1,
        departmentOrLocation: 'Old Archive Room',
        recipientName: 'สมชาย เก่า',
        copiedAt: '2025-01-15',
        recordedById: editor.user.id,
        isActive: false,
        createdAt: '2025-01-15T03:00:00.000Z',
      },
      {
        id: 'rep-copy-1',
        revisionId: 'rep-doc-qm-01',
        copyNumber: 'CP-01',
        copyCount: 1,
        departmentOrLocation: 'QA',
        recipientName: 'สมหญิง ตรวจสอบ',
        copiedAt: '2026-12-09',
        recordedById: editor.user.id,
        isActive: true,
        createdAt: nowIso,
      },
      {
        id: 'rep-copy-2',
        revisionId: 'rep-doc-qm-01',
        copyNumber: 'CP-02',
        copyCount: 2,
        departmentOrLocation: 'Chemistry',
        recipientName: 'สมศักดิ์ เคมี',
        copiedAt: '2026-12-09',
        recordedById: editor.user.id,
        isActive: true,
        createdAt: nowIso,
      },
    ]);

    // Seed explicit audit logs including a late-UTC timestamp (18:30Z = 01:30 next day in Asia/Bangkok)
    await db.insert(auditLogs).values([
      {
        id: 'rep-audit-bkk-nextday',
        actorId: admin.user.id,
        actorName: admin.user.fullName,
        actorRole: 'ADMIN',
        action: 'DOCUMENT_DESTROYED',
        entityType: 'DOCUMENT_REVISION',
        entityId: 'rep-doc-pm-destroyed',
        summary: 'ทำลายเอกสารที่ครบกำหนดเก็บรักษา PM-BBK-005',
        metadataJson: JSON.stringify({ docNumber: 'PM-BBK-005' }),
        ipAddress: '10.0.0.15',
        createdAt: '2025-12-09T18:30:00.000Z', // 10/12/2568 01:30 in Asia/Bangkok
      },
      {
        id: 'rep-audit-download-denied',
        actorId: viewer.user.id,
        actorName: viewer.user.fullName,
        actorRole: 'VIEWER',
        action: 'DOWNLOAD_DENIED',
        entityType: 'DOCUMENT_REVISION',
        entityId: 'rep-doc-qm-01',
        summary: 'ปฏิเสธการดาวน์โหลดไฟล์เอกสาร QM-MGT-001 Rev 01',
        metadataJson: null,
        ipAddress: '10.0.0.22',
        createdAt: '2026-12-09T09:15:00.000Z', // 09/12/2569 16:15 in Asia/Bangkok
      },
    ]);

    return { dir, db, admin, approver, editor, viewer };
  }

  afterEach(() => {
    for (const dir of dirs.splice(0)) {
      closeDb(dir);
      try {
        rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 25 });
      } catch {
        // Ignore transient Windows SQLite WAL handle cleanup errors.
      }
    }

    for (const [key, val] of Object.entries(originalEnv)) {
      if (val === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = val;
      }
    }
  });

  it('bundles genuine offline IBM Plex Sans Thai (TTF + WOFF2) and Manrope (WOFF2) fonts with valid signatures', () => {
    const fontsDir = path.resolve(process.cwd(), 'public', 'fonts');
    const ttfFiles = [
      'IBMPlexSansThai-Regular.ttf',
      'IBMPlexSansThai-SemiBold.ttf',
      'IBMPlexSansThai-Bold.ttf',
    ];
    const woff2Files = [
      'IBMPlexSansThai-Regular.woff2',
      'IBMPlexSansThai-SemiBold.woff2',
      'IBMPlexSansThai-Bold.woff2',
      'Manrope-Regular.woff2',
      'Manrope-Medium.woff2',
      'Manrope-SemiBold.woff2',
      'Manrope-Bold.woff2',
    ];

    for (const file of ttfFiles) {
      const fullPath = path.join(fontsDir, file);
      expect(existsSync(fullPath)).toBe(true);
      const buf = readFileSync(fullPath);
      expect(buf.length).toBeGreaterThan(20_000);
      const sigHex = buf.subarray(0, 4).toString('hex');
      const sigAscii = buf.subarray(0, 4).toString('ascii');
      expect(sigHex === '00010000' || sigAscii === 'OTTO').toBe(true);
    }

    for (const file of woff2Files) {
      const fullPath = path.join(fontsDir, file);
      expect(existsSync(fullPath)).toBe(true);
      const buf = readFileSync(fullPath);
      expect(buf.length).toBeGreaterThan(10_000);
      expect(buf.subarray(0, 4).toString('ascii')).toBe('wOF2');
    }
  });

  it('embeds IBM Plex Sans Thai font and generates valid single and multi-page PDFs for complex Thai text and Buddhist Era dates', async () => {
    const singleBytes = await generateThaiReportPdf(
      'ทะเบียนเอกสารควบคุม (Master List)',
      ['เลขที่เอกสาร', 'ชื่อเอกสาร', 'Rev', 'วันประกาศใช้', 'แผนกที่มีสำเนา'],
      [['QM-MGT-001', 'คู่มือคุณภาพห้องปฏิบัติการทดสอบ', '02', '09/12/2569', 'QA, Chemistry']],
      { generatedBy: 'System Admin', generatedAtTh: '09/12/2569 15:30' }
    );

    expect(Buffer.from(singleBytes.slice(0, 5)).toString()).toBe('%PDF-');
    expect(singleBytes.length).toBeGreaterThan(5000);

    const singlePdf = await PDFDocument.load(singleBytes);
    expect(singlePdf.getPageCount()).toBe(1);

    // Inspect decompressed indirect PDF objects to verify embedded IBM Plex Sans Thai font
    const indirectSummary = singlePdf.context
      .enumerateIndirectObjects()
      .map(([, obj]) => obj.toString())
      .join('\n');
    expect(indirectSummary).toMatch(/IBMPlexSansThai/i);

    // Multi-page test with complex stacked Thai tone marks, long unspaced tokens, and unsupported emoji sanitization
    const manyRows: string[][] = Array.from({ length: 42 }, (_, idx) => [
      `WI-CHE-${String(idx + 1).padStart(3, '0')}`,
      `วิธีปฏิบัติงานการตรวจวิเคราะห์ตัวอย่างน้ำและสารละลายปนเปื้อนซ้ำซ้อน ครั้งที่ ${idx + 1} ปี่ฟื้นกิ๊บอื่นๆ 📄 (VERYLONGUNBROKENIDENTIFIERCODETHATMUSTWRAPCLEANLYWITHOUTSPLITTINGTHAI)`,
      String(idx % 5).padStart(2, '0'),
      '09/12/2569',
      'Chemistry, Hematology, Microbiology, Blood Bank',
    ]);

    const multiBytes = await generateThaiReportPdf(
      'รายงานรายการเอกสารควบคุม (ตามเงื่อนไข)',
      ['เลขที่เอกสาร', 'ชื่อเอกสาร', 'Rev', 'วันประกาศใช้', 'แผนกที่มีสำเนา'],
      manyRows,
      { generatedBy: 'ผู้ดูแลระบบ DocuPulse', generatedAtTh: '09/12/2569 15:45' }
    );

    expect(Buffer.from(multiBytes.slice(0, 5)).toString()).toBe('%PDF-');
    const multiPdf = await PDFDocument.load(multiBytes);
    const totalPages = multiPdf.getPageCount();
    expect(totalPages).toBeGreaterThanOrEqual(2);

    // Extract text from generated pages via pdfjs-dist to verify Thai text, repeated headers, and page footer
    const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
    const parsedPdf = await pdfjs.getDocument({
      data: new Uint8Array(multiBytes),
      verbosity: 0,
    }).promise;
    expect(parsedPdf.numPages).toBe(totalPages);

    const page1Text = (await (await parsedPdf.getPage(1)).getTextContent()).items
      .map((item) => ('str' in item ? item.str : ''))
      .join(' ');
    const page2Text = (await (await parsedPdf.getPage(2)).getTextContent()).items
      .map((item) => ('str' in item ? item.str : ''))
      .join(' ');
    const lastPageText = (await (await parsedPdf.getPage(totalPages)).getTextContent()).items
      .map((item) => ('str' in item ? item.str : ''))
      .join(' ');

    expect(page1Text).toContain('09/12/2569 15:45');
    expect(page1Text).toContain('เลขที่เอกสาร');
    expect(page1Text).toContain('ปี่');
    expect(page1Text).toContain('ฟื้น');
    expect(page1Text).toContain('กิ๊บ');
    expect(page1Text).toContain(`หน้า 1 / ${totalPages}`);
    expect(page2Text).toContain('เลขที่เอกสาร'); // repeated table header on page 2
    expect(page2Text).toContain(`หน้า 2 / ${totalPages}`);
    expect(lastPageText).toContain(`หน้า ${totalPages} / ${totalPages}`);

    // Empty rows still produce a valid 1-page PDF without crashing
    const emptyBytes = await generateThaiReportPdf(
      'รายงานว่าง',
      ['เลขที่เอกสาร', 'ชื่อเอกสาร'],
      [],
      { generatedBy: 'Admin', generatedAtTh: '09/12/2569 16:00' }
    );
    expect(Buffer.from(emptyBytes.slice(0, 5)).toString()).toBe('%PDF-');
    const emptyPdf = await PDFDocument.load(emptyBytes);
    expect(emptyPdf.getPageCount()).toBe(1);
  });

  it('enforces RBAC across all 5 report kinds on GET /api/reports and GET /api/reports/pdf', async () => {
    const { db, admin, approver, editor, viewer } = await setupAndSeedReportsScenario();

    // Unauthenticated -> 401
    const unauthReport = await reportsGet(
      new Request('http://localhost:3000/api/reports?kind=master-list')
    );
    expect(unauthReport.status).toBe(401);
    const unauthPdf = await reportsPdfGet(
      new Request('http://localhost:3000/api/reports/pdf?kind=master-list')
    );
    expect(unauthPdf.status).toBe(401);

    // VIEWER can access master-list (JSON + PDF), but gets 403 on all other 4 report kinds
    const viewerMasterJson = await reportsGet(
      new Request('http://localhost:3000/api/reports?kind=master-list', {
        headers: { cookie: viewer.cookie },
      })
    );
    expect(viewerMasterJson.status).toBe(200);
    const viewerMasterBody = (await viewerMasterJson.json()) as {
      kind: string;
      items: Array<{ docNumber: string; status: string; copyDepartments: string[] }>;
    };
    expect(viewerMasterBody.kind).toBe('master-list');
    expect(viewerMasterBody.items.map((i) => i.docNumber).sort()).toEqual([
      'QM-MGT-001',
      'WI-CHE-002',
    ]);
    for (const item of viewerMasterBody.items) {
      expect(item.status).toBe('ACTIVE');
    }
    const qmItem = viewerMasterBody.items.find((i) => i.docNumber === 'QM-MGT-001');
    expect(qmItem?.copyDepartments).toEqual(['Chemistry', 'QA']);

    const viewerMasterPdf = await reportsPdfGet(
      new Request('http://localhost:3000/api/reports/pdf?kind=master-list', {
        headers: { cookie: viewer.cookie },
      })
    );
    expect(viewerMasterPdf.status).toBe(200);
    expect(viewerMasterPdf.headers.get('content-type')).toBe('application/pdf');
    expect(viewerMasterPdf.headers.get('cache-control')).toContain('no-store');
    const disp = viewerMasterPdf.headers.get('content-disposition') ?? '';
    expect(disp).toContain('attachment;');
    expect(disp).toContain('filename="');
    expect(disp).toContain("filename*=UTF-8''");
    const viewerPdfBytes = new Uint8Array(await viewerMasterPdf.arrayBuffer());
    expect(Buffer.from(viewerPdfBytes.slice(0, 5)).toString()).toBe('%PDF-');

    // Verify Master List PDF contains only ACTIVE docs & active copy departments (not DRAFT/CANCELLED/inactive copies)
    const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
    const masterParsed = await pdfjs.getDocument({ data: viewerPdfBytes, verbosity: 0 }).promise;
    const masterPdfText = (await (await masterParsed.getPage(1)).getTextContent()).items
      .map((item) => ('str' in item ? item.str : ''))
      .join(' ');
    expect(masterPdfText).toContain('QM-MGT-001');
    expect(masterPdfText).toContain('WI-CHE-002');
    expect(masterPdfText).toContain('Chemistry, QA');
    expect(masterPdfText).not.toContain('FM-HEM-003');
    expect(masterPdfText).not.toContain('PM-BBK-005');
    expect(masterPdfText).not.toContain('Old Archive Room');

    const forbiddenForViewer = ['status-summary', 'type-summary', 'filtered-list', 'audit-log'] as const;
    for (const kind of forbiddenForViewer) {
      const rJson = await reportsGet(
        new Request(`http://localhost:3000/api/reports?kind=${kind}`, {
          headers: { cookie: viewer.cookie },
        })
      );
      expect(rJson.status).toBe(403);
      expect(rJson.headers.get('cache-control')).toContain('no-store');

      const rPdf = await reportsPdfGet(
        new Request(`http://localhost:3000/api/reports/pdf?kind=${kind}`, {
          headers: { cookie: viewer.cookie },
        })
      );
      expect(rPdf.status).toBe(403);
      expect(rPdf.headers.get('cache-control')).toContain('no-store');
    }

    // EDITOR_REVIEWER can access status-summary, type-summary, filtered-list, master-list, but 403 on audit-log
    for (const kind of ['master-list', 'status-summary', 'type-summary', 'filtered-list'] as const) {
      const res = await reportsGet(
        new Request(`http://localhost:3000/api/reports?kind=${kind}`, {
          headers: { cookie: editor.cookie },
        })
      );
      expect(res.status).toBe(200);
    }
    const editorAuditJson = await reportsGet(
      new Request('http://localhost:3000/api/reports?kind=audit-log', {
        headers: { cookie: editor.cookie },
      })
    );
    expect(editorAuditJson.status).toBe(403);
    const editorAuditPdf = await reportsPdfGet(
      new Request('http://localhost:3000/api/reports/pdf?kind=audit-log', {
        headers: { cookie: editor.cookie },
      })
    );
    expect(editorAuditPdf.status).toBe(403);

    // APPROVER and ADMIN can access all 5 report kinds (including audit-log)
    for (const kind of ['master-list', 'status-summary', 'type-summary', 'filtered-list', 'audit-log'] as const) {
      const approverRes = await reportsGet(
        new Request(`http://localhost:3000/api/reports?kind=${kind}`, {
          headers: { cookie: approver.cookie },
        })
      );
      expect(approverRes.status).toBe(200);

      const adminPdfRes = await reportsPdfGet(
        new Request(`http://localhost:3000/api/reports/pdf?kind=${kind}`, {
          headers: { cookie: admin.cookie },
        })
      );
      expect(adminPdfRes.status).toBe(200);
      expect(adminPdfRes.headers.get('content-type')).toBe('application/pdf');
    }

    // Verify EXPORT_PDF audit logs were recorded only for successful exports (1 by viewer + 5 by admin = 6)
    const exportLogs = await db
      .select()
      .from(auditLogs)
      .where(eq(auditLogs.action, 'EXPORT_PDF'));
    expect(exportLogs).toHaveLength(6);
    expect(exportLogs.some((l) => l.actorId === viewer.user.id && l.entityId === 'master-list')).toBe(true);
    expect(exportLogs.some((l) => l.actorId === viewer.user.id && l.entityId === 'audit-log')).toBe(false);

    // Custom role with ONLY audit:view can call audit-log via getReportData but is blocked from status-summary
    await db.insert(roles).values({
      code: 'AUDIT_ONLY',
      name: 'ผู้ตรวจ Audit',
      description: null,
      isSystem: false,
      permissionsJson: JSON.stringify(['audit:view']),
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });
    const auditOnlyActor = {
      id: 'custom-auditor',
      username: 'custom.auditor',
      fullName: 'Custom Auditor',
      email: null,
      department: 'QA',
      role: 'AUDIT_ONLY',
      roleName: 'ผู้ตรวจ Audit',
      canDownload: false,
      isActive: true,
      mustChangePassword: false,
      permissions: ['audit:view' as const],
    };
    const auditDirect = await getReportData('audit-log', {}, auditOnlyActor);
    expect(auditDirect.kind).toBe('audit-log');
    await expect(getReportData('status-summary', {}, auditOnlyActor)).rejects.toMatchObject({
      name: 'WorkflowError',
      status: 403,
    });
    expect(users).toBeDefined();
  });

  it('computes accurate status-summary, type-summary, filtered-list, and Asia/Bangkok audit-log filters with Buddhist Era validation', async () => {
    const { admin } = await setupAndSeedReportsScenario();

    // 1. status-summary
    const statusRes = await reportsGet(
      new Request('http://localhost:3000/api/reports?kind=status-summary', {
        headers: { cookie: admin.cookie },
      })
    );
    expect(statusRes.status).toBe(200);
    const statusBody = (await statusRes.json()) as {
      items: Array<{ status: string; count: number }>;
      summary: { totalDocuments: number };
    };
    expect(statusBody.summary.totalDocuments).toBe(6);
    const countMap = Object.fromEntries(statusBody.items.map((i) => [i.status, i.count]));
    expect(countMap.ACTIVE).toBe(2);
    expect(countMap.CANCELLED).toBe(1);
    expect(countMap.DRAFT).toBe(1);
    expect(countMap.PENDING_APPROVED).toBe(1);
    expect(countMap.DESTROYED).toBe(1);
    expect(countMap.REVIEWED).toBe(0);

    // 2. type-summary
    const typeRes = await reportsGet(
      new Request('http://localhost:3000/api/reports?kind=type-summary', {
        headers: { cookie: admin.cookie },
      })
    );
    expect(typeRes.status).toBe(200);
    const typeBody = (await typeRes.json()) as {
      byDocType: Array<{ docType: string; activeCount: number; totalCount: number }>;
      items: Array<{ docType: string; category: string; activeCount: number; totalCount: number }>;
    };
    const qmSummary = typeBody.byDocType.find((t) => t.docType === 'QM');
    expect(qmSummary).toMatchObject({ activeCount: 1, totalCount: 2 });
    const wiSummary = typeBody.byDocType.find((t) => t.docType === 'WI');
    expect(wiSummary).toMatchObject({ activeCount: 1, totalCount: 1 });
    const fmSummary = typeBody.byDocType.find((t) => t.docType === 'FM');
    expect(fmSummary).toMatchObject({ activeCount: 0, totalCount: 1 });

    // 3. filtered-list with Buddhist Era date range + docType filter
    const filteredRes = await reportsGet(
      new Request(
        'http://localhost:3000/api/reports?kind=filtered-list&docType=QM&fromDate=01/01/2569&toDate=31/12/2569',
        { headers: { cookie: admin.cookie } }
      )
    );
    expect(filteredRes.status).toBe(200);
    const filteredBody = (await filteredRes.json()) as {
      items: Array<{ docNumber: string; revisionNo: string; effectiveDateTh: string }>;
      total: number;
    };
    expect(filteredBody.total).toBe(1);
    expect(filteredBody.items[0]?.docNumber).toBe('QM-MGT-001');
    expect(filteredBody.items[0]?.revisionNo).toBe('01');
    expect(filteredBody.items[0]?.effectiveDateTh).toBe('09/12/2569');

    // 4. audit-log filtered by Bangkok date 10/12/2568 matches 2025-12-09T18:30:00.000Z (10/12/2568 01:30 BKK)
    const auditBkkRes = await reportsGet(
      new Request(
        'http://localhost:3000/api/reports?kind=audit-log&fromDate=10/12/2568&toDate=10/12/2568',
        { headers: { cookie: admin.cookie } }
      )
    );
    expect(auditBkkRes.status).toBe(200);
    const auditBkkBody = (await auditBkkRes.json()) as {
      items: Array<{ id: string; action: string; createdAtTh: string }>;
      total: number;
    };
    expect(auditBkkBody.total).toBe(1);
    expect(auditBkkBody.items[0]?.id).toBe('rep-audit-bkk-nextday');
    expect(auditBkkBody.items[0]?.createdAtTh).toBe('10/12/2568 01:30');

    // audit-log action filter & Buddhist Era q search (10/12/2568 Bangkok)
    const auditActionRes = await reportsGet(
      new Request('http://localhost:3000/api/reports?kind=audit-log&action=DOWNLOAD_DENIED', {
        headers: { cookie: admin.cookie },
      })
    );
    expect(auditActionRes.status).toBe(200);
    const auditActionBody = (await auditActionRes.json()) as {
      items: Array<{ id: string; action: string; createdAtTh: string }>;
    };
    expect(auditActionBody.items.some((i) => i.id === 'rep-audit-download-denied')).toBe(true);

    const auditSearchDateRes = await reportsGet(
      new Request('http://localhost:3000/api/reports?kind=audit-log&q=10/12/2568', {
        headers: { cookie: admin.cookie },
      })
    );
    expect(auditSearchDateRes.status).toBe(200);
    const auditSearchDateBody = (await auditSearchDateRes.json()) as {
      items: Array<{ id: string }>;
      total: number;
    };
    expect(auditSearchDateBody.total).toBe(1);
    expect(auditSearchDateBody.items[0]?.id).toBe('rep-audit-bkk-nextday');

    // filtered-list multi-status filter
    const multiStatusRes = await reportsGet(
      new Request('http://localhost:3000/api/reports?kind=filtered-list&status=DRAFT,DESTROYED', {
        headers: { cookie: admin.cookie },
      })
    );
    expect(multiStatusRes.status).toBe(200);
    const multiStatusBody = (await multiStatusRes.json()) as {
      items: Array<{ docNumber: string; status: string }>;
      total: number;
    };
    expect(multiStatusBody.total).toBe(2);
    expect(multiStatusBody.items.map((i) => i.docNumber).sort()).toEqual([
      'FM-HEM-003',
      'PM-BBK-005',
    ]);

    // 5. Validation errors (400 in friendly Thai)
    const badKindRes = await reportsGet(
      new Request('http://localhost:3000/api/reports?kind=unknown-kind', {
        headers: { cookie: admin.cookie },
      })
    );
    expect(badKindRes.status).toBe(400);

    const badDateRes = await reportsGet(
      new Request('http://localhost:3000/api/reports?kind=audit-log&fromDate=29/02/2569', {
        headers: { cookie: admin.cookie },
      })
    );
    expect(badDateRes.status).toBe(400);
  });

  it('returns plain Thai 500 JSON without leaking internal details when report routes encounter unexpected DB failures', async () => {
    const { dir, admin } = await setupAndSeedReportsScenario();

    const blockingFile = path.join(dir, 'not-a-directory');
    writeFileSync(blockingFile, 'occupied');
    process.env.DATA_DIR = blockingFile;

    const failRoutes = await Promise.all([
      reportsGet(
        new Request('http://localhost:3000/api/reports?kind=status-summary', {
          headers: { cookie: admin.cookie },
        })
      ),
      reportsPdfGet(
        new Request('http://localhost:3000/api/reports/pdf?kind=master-list', {
          headers: { cookie: admin.cookie },
        })
      ),
    ]);

    for (const res of failRoutes) {
      expect(res.status).toBe(500);
      expect(res.headers.get('cache-control')).toBe('no-store');
      const body = (await res.json()) as { error: string };
      expect(body.error).toBe('เกิดข้อผิดพลาดภายในระบบ กรุณาลองใหม่อีกครั้ง');
      expect(body.error).not.toMatch(/SQL|ENOTDIR|Error:|stack/i);
    }
  });
});
