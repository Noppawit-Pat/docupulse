import { execFile } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Writable } from 'node:stream';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { createClient } from '@libsql/client';
import { eq } from 'drizzle-orm';
import { strFromU8, unzipSync, ZipPassThrough } from 'fflate';
import { PDFDocument } from 'pdf-lib';
import { afterEach, describe, expect, it } from 'vitest';
import { POST as backupExportPost } from '../src/app/api/admin/backup/export/route';
import { POST as rolesPost } from '../src/app/api/admin/roles/route';
import { POST as usersPost } from '../src/app/api/admin/users/route';
import { POST as changePwdPost } from '../src/app/api/auth/change-password/route';
import { POST as loginPost } from '../src/app/api/auth/login/route';
import { GET as meGet } from '../src/app/api/auth/me/route';
import { GET as copiesGet, POST as copiesPost } from '../src/app/api/copies/route';
import { POST as destroyPost } from '../src/app/api/documents/[id]/destroy/route';
import { GET as downloadGet } from '../src/app/api/documents/[id]/download/route';
import { GET as previewGet } from '../src/app/api/documents/[id]/preview/route';
import { POST as revisePost } from '../src/app/api/documents/[id]/revise/route';
import { GET as docDetailGet } from '../src/app/api/documents/[id]/route';
import { POST as transitionPost } from '../src/app/api/documents/[id]/transition/route';
import { POST as uploadPost } from '../src/app/api/documents/[id]/upload/route';
import { GET as documentsGet, POST as documentsPost } from '../src/app/api/documents/route';
import { GET as healthGet } from '../src/app/api/health/route';
import { GET as readsGet } from '../src/app/api/reads/route';
import { GET as reportsPdfGet } from '../src/app/api/reports/pdf/route';
import { GET as reportsGet } from '../src/app/api/reports/route';
import { closeDb, getDb } from '../src/db';
import { documentRevisions, users } from '../src/db/schema';
import { register } from '../src/instrumentation';
import { createZipStreamSink, runBackup } from '../scripts/backup-cli.mjs';
import type { AuthUser } from '../src/lib/auth';
import { sha256Hex } from '../src/lib/crypto';
import { addYearsIso, toBangkokIsoDate } from '../src/lib/dates';
import { destroyCancelledRevisionAndGetRow } from '../src/lib/destruction';

const execFileAsync = promisify(execFile);

const E2E_ENCRYPTION_KEY =
  'cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc';
const E2E_SESSION_SECRET =
  'dddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd';

describe('full document lifecycle and instrumentation startup', () => {
  const dirs: string[] = [];
  const originalEnv = {
    DATA_DIR: process.env.DATA_DIR,
    FILE_ENCRYPTION_KEY: process.env.FILE_ENCRYPTION_KEY,
    SESSION_SECRET: process.env.SESSION_SECRET,
    COOKIE_SECURE: process.env.COOKIE_SECURE,
    NEXT_RUNTIME: process.env.NEXT_RUNTIME,
  };

  function makeTempDir(prefix = 'docupulse-e2e-'): string {
    const dir = mkdtempSync(path.join(tmpdir(), prefix));
    dirs.push(dir);
    return dir;
  }

  afterEach(() => {
    for (const dir of dirs.splice(0)) {
      closeDb(dir);
      try {
        rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 25 });
      } catch {
        // Ignore transient Windows SQLite WAL file release delays.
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

  it('auto-migrates & seeds via register() and completes Draft -> Review -> Approve -> Active -> Copy -> Preview/403 -> Custom RBAC -> Revise -> Cancel -> Destroy -> Thai PDF -> Backup', async () => {
    const dir = makeTempDir();
    process.env.DATA_DIR = dir;
    process.env.FILE_ENCRYPTION_KEY = E2E_ENCRYPTION_KEY;
    process.env.SESSION_SECRET = E2E_SESSION_SECRET;
    process.env.COOKIE_SECURE = 'false';
    delete process.env.NEXT_RUNTIME;

    // 1. Instrumentation startup hook auto-migrates schema and seeds 4 system roles + 4 users idempotently
    await register();
    process.env.NEXT_RUNTIME = 'nodejs';
    await register();

    const healthRes = await healthGet();
    expect(healthRes.status).toBe(200);
    expect(await healthRes.json()).toEqual({ status: 'ok', db: 'connected' });

    const db = getDb(dir);
    const seededUsers = await db.select().from(users);
    expect(seededUsers.map((u) => u.role).sort()).toEqual([
      'ADMIN',
      'APPROVER',
      'EDITOR_REVIEWER',
      'VIEWER',
    ]);
    expect(seededUsers.every((u) => u.mustChangePassword === true)).toBe(true);

    // 2. Login with seeded password -> blocked before password change -> change password unlocks endpoints
    const loginAndChangePassword = async (username: string) => {
      const loginRes = await loginPost(
        new Request('http://localhost:3000/api/auth/login', {
          method: 'POST',
          headers: { 'content-type': 'application/json', origin: 'http://localhost:3000' },
          body: JSON.stringify({ username, password: 'ChangeMe123!' }),
        })
      );
      expect(loginRes.status).toBe(200);
      const cookie = loginRes.headers.get('set-cookie')!;

      const blockedRes = await documentsGet(
        new Request('http://localhost:3000/api/documents', { headers: { cookie } })
      );
      expect(blockedRes.status).toBe(403);
      const blockedJson = (await blockedRes.json()) as { code?: string };
      expect(blockedJson.code).toBe('MUST_CHANGE_PASSWORD');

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
            newPassword: `E2ePass#${username}2569`,
          }),
        })
      );
      expect(chgRes.status).toBe(200);
      const chgBody = (await chgRes.json()) as { user: AuthUser };
      expect(chgBody.user.mustChangePassword).toBe(false);
      return { cookie, user: chgBody.user };
    };

    const admin = await loginAndChangePassword('admin');
    const approver = await loginAndChangePassword('approver');
    const editor = await loginAndChangePassword('editor');
    const viewer = await loginAndChangePassword('viewer');

    // 3. Create DRAFT Rev 00 + upload encrypted PDF
    const createDraftRes = await documentsPost(
      new Request('http://localhost:3000/api/documents', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          cookie: editor.cookie,
          origin: 'http://localhost:3000',
        },
        body: JSON.stringify({
          docNumber: 'QM-E2E-001',
          title: 'คู่มือคุณภาพห้องปฏิบัติการครบวงจร',
          docType: 'QM',
          category: 'Management',
          effectiveDate: '09/12/2569',
          nextReviewDate: '09/12/2570',
          notes: 'สร้างฉบับร่าง E2E',
        }),
      })
    );
    expect(createDraftRes.status).toBe(201);
    const rev00Created = (await createDraftRes.json()) as {
      document: { id: string; status: string; revisionNo: string };
    };
    const rev00Id = rev00Created.document.id;
    expect(rev00Created.document.status).toBe('DRAFT');
    expect(rev00Created.document.revisionNo).toBe('00');

    const rev00PdfBytes = Buffer.from('%PDF-1.4\n%DocuPulse E2E Rev 00 Confidential\n%%EOF\n', 'utf8');
    const uploadForm0 = new FormData();
    uploadForm0.append(
      'file',
      new File([new Uint8Array(rev00PdfBytes)], 'QM-E2E-001-rev00.pdf', {
        type: 'application/pdf',
      })
    );
    const uploadRes0 = await uploadPost(
      new Request(`http://localhost:3000/api/documents/${rev00Id}/upload`, {
        method: 'POST',
        headers: { cookie: editor.cookie, origin: 'http://localhost:3000' },
        body: uploadForm0,
      }),
      { params: Promise.resolve({ id: rev00Id }) }
    );
    expect(uploadRes0.status).toBe(200);

    const [rev00RowAfterUpload] = await db
      .select()
      .from(documentRevisions)
      .where(eq(documentRevisions.id, rev00Id));
    expect(rev00RowAfterUpload?.storedFileKey).toBeTruthy();
    const rev00StoredKey = rev00RowAfterUpload!.storedFileKey!;
    const rev00EncPath = path.join(dir, 'uploads', `${rev00StoredKey}.enc`);
    expect(existsSync(rev00EncPath)).toBe(true);
    expect(readFileSync(rev00EncPath).equals(rev00PdfBytes)).toBe(false);

    // 4. Submit review -> self-review 403 -> review pass -> submit approve -> approve -> publish Rev 00 (ACTIVE)
    const submitRev0Res = await transitionPost(
      new Request(`http://localhost:3000/api/documents/${rev00Id}/transition`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          cookie: editor.cookie,
          origin: 'http://localhost:3000',
        },
        body: JSON.stringify({ targetAction: 'SUBMIT_REVIEW' }),
      }),
      { params: Promise.resolve({ id: rev00Id }) }
    );
    expect(submitRev0Res.status).toBe(200);
    expect(((await submitRev0Res.json()) as { document: { status: string } }).document.status).toBe(
      'PENDING_REVIEW'
    );

    const selfReviewRes = await transitionPost(
      new Request(`http://localhost:3000/api/documents/${rev00Id}/transition`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          cookie: editor.cookie,
          origin: 'http://localhost:3000',
        },
        body: JSON.stringify({ targetAction: 'REVIEW_PASS' }),
      }),
      { params: Promise.resolve({ id: rev00Id }) }
    );
    expect(selfReviewRes.status).toBe(403);

    const reviewPassRes = await transitionPost(
      new Request(`http://localhost:3000/api/documents/${rev00Id}/transition`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          cookie: admin.cookie,
          origin: 'http://localhost:3000',
        },
        body: JSON.stringify({ targetAction: 'REVIEW_PASS' }),
      }),
      { params: Promise.resolve({ id: rev00Id }) }
    );
    expect(reviewPassRes.status).toBe(200);
    expect(((await reviewPassRes.json()) as { document: { status: string } }).document.status).toBe(
      'REVIEWED'
    );

    const submitApproveRes = await transitionPost(
      new Request(`http://localhost:3000/api/documents/${rev00Id}/transition`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          cookie: editor.cookie,
          origin: 'http://localhost:3000',
        },
        body: JSON.stringify({ targetAction: 'SUBMIT_APPROVE' }),
      }),
      { params: Promise.resolve({ id: rev00Id }) }
    );
    expect(submitApproveRes.status).toBe(200);

    const approveRes = await transitionPost(
      new Request(`http://localhost:3000/api/documents/${rev00Id}/transition`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          cookie: approver.cookie,
          origin: 'http://localhost:3000',
        },
        body: JSON.stringify({ targetAction: 'APPROVE' }),
      }),
      { params: Promise.resolve({ id: rev00Id }) }
    );
    expect(approveRes.status).toBe(200);
    expect(((await approveRes.json()) as { document: { status: string } }).document.status).toBe(
      'APPROVED'
    );

    const publishRev00Res = await transitionPost(
      new Request(`http://localhost:3000/api/documents/${rev00Id}/transition`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          cookie: editor.cookie,
          origin: 'http://localhost:3000',
        },
        body: JSON.stringify({
          targetAction: 'PUBLISH_ACTIVE',
          effectiveDate: '09/12/2569',
          nextReviewDate: '09/12/2570',
        }),
      }),
      { params: Promise.resolve({ id: rev00Id }) }
    );
    expect(publishRev00Res.status).toBe(200);
    expect(((await publishRev00Res.json()) as { document: { status: string } }).document.status).toBe(
      'ACTIVE'
    );

    // 5. Controlled copy log + Master List aggregation
    const copyRes = await copiesPost(
      new Request('http://localhost:3000/api/copies', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          cookie: editor.cookie,
          origin: 'http://localhost:3000',
        },
        body: JSON.stringify({
          revisionId: rev00Id,
          copyNumber: 'CP-E2E-01',
          copyCount: 2,
          departmentOrLocation: 'Chemistry',
          recipientName: 'สมศรี เคมี',
          copiedAt: '09/12/2569',
        }),
      })
    );
    expect(copyRes.status).toBe(201);

    const masterList0Res = await documentsGet(
      new Request('http://localhost:3000/api/documents?mode=master-list&q=QM-E2E-001', {
        headers: { cookie: viewer.cookie },
      })
    );
    expect(masterList0Res.status).toBe(200);
    const masterList0 = (await masterList0Res.json()) as {
      items: Array<{ id: string; revisionNo: string; copyDepartments: string[] }>;
    };
    expect(masterList0.items).toHaveLength(1);
    expect(masterList0.items[0]?.id).toBe(rev00Id);
    expect(masterList0.items[0]?.copyDepartments).toEqual(['Chemistry']);

    // 6. VIEWER preview (watermarked, VIEW log) & download 403 (DOWNLOAD_DENIED audit)
    const viewerPreviewRes = await previewGet(
      new Request(`http://localhost:3000/api/documents/${rev00Id}/preview`, {
        headers: { cookie: viewer.cookie },
      }),
      { params: Promise.resolve({ id: rev00Id }) }
    );
    expect(viewerPreviewRes.status).toBe(200);
    expect(viewerPreviewRes.headers.get('cache-control')).toContain('no-store');
    const previewJson = (await viewerPreviewRes.json()) as {
      canDownload: boolean;
      watermarkText: string | null;
      preview: { kind: string; base64: string };
    };
    expect(previewJson.canDownload).toBe(false);
    expect(previewJson.watermarkText).toMatch(
      /^Laboratory Viewer · viewer · \d{2}\/\d{2}\/\d{4} \d{2}:\d{2}$/
    );
    expect(Buffer.from(previewJson.preview.base64, 'base64').equals(rev00PdfBytes)).toBe(true);

    const viewerReadsRes = await readsGet(
      new Request(`http://localhost:3000/api/reads?revisionId=${rev00Id}`, {
        headers: { cookie: admin.cookie },
      })
    );
    expect(viewerReadsRes.status).toBe(200);
    const viewerReadsJson = (await viewerReadsRes.json()) as {
      items: Array<{ userId: string; actionType: string }>;
    };
    expect(
      viewerReadsJson.items.some((r) => r.userId === viewer.user.id && r.actionType === 'VIEW')
    ).toBe(true);

    const viewerDownloadRes = await downloadGet(
      new Request(`http://localhost:3000/api/documents/${rev00Id}/download`, {
        headers: { cookie: viewer.cookie },
      }),
      { params: Promise.resolve({ id: rev00Id }) }
    );
    expect(viewerDownloadRes.status).toBe(403);

    const deniedAuditRes = await reportsGet(
      new Request('http://localhost:3000/api/reports?kind=audit-log&action=DOWNLOAD_DENIED', {
        headers: { cookie: admin.cookie },
      })
    );
    expect(deniedAuditRes.status).toBe(200);
    const deniedAuditJson = (await deniedAuditRes.json()) as {
      items: Array<{ action: string; actorId: string | null; entityId: string | null }>;
    };
    expect(
      deniedAuditJson.items.some(
        (a) =>
          a.action === 'DOWNLOAD_DENIED' &&
          a.actorId === viewer.user.id &&
          a.entityId === rev00Id
      )
    ).toBe(true);

    // 7. Create custom RBAC role & assign to new user
    const createRoleRes = await rolesPost(
      new Request('http://localhost:3000/api/admin/roles', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          cookie: admin.cookie,
          origin: 'http://localhost:3000',
        },
        body: JSON.stringify({
          code: 'LAB_REVIEWER',
          name: 'หัวหน้าห้องปฏิบัติการทบทวนเอกสาร',
          description: 'สามารถดูและทบทวนเอกสารที่ส่งตรวจได้',
          permissions: ['documents:view_active', 'documents:view_non_active', 'documents:review'],
        }),
      })
    );
    expect(createRoleRes.status).toBe(201);

    const createCustomUserRes = await usersPost(
      new Request('http://localhost:3000/api/admin/users', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          cookie: admin.cookie,
          origin: 'http://localhost:3000',
        },
        body: JSON.stringify({
          username: 'lab.reviewer',
          fullName: 'คุณวิชัย ทบทวนคุณภาพ',
          email: 'lab.reviewer@docupulse.local',
          department: 'Chemistry',
          role: 'LAB_REVIEWER',
          canDownload: false,
          password: 'InitLabReviewer#1',
        }),
      })
    );
    expect(createCustomUserRes.status).toBe(201);

    const customLoginRes = await loginPost(
      new Request('http://localhost:3000/api/auth/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: 'http://localhost:3000' },
        body: JSON.stringify({ username: 'lab.reviewer', password: 'InitLabReviewer#1' }),
      })
    );
    expect(customLoginRes.status).toBe(200);
    const customCookie = customLoginRes.headers.get('set-cookie')!;

    const customChgRes = await changePwdPost(
      new Request('http://localhost:3000/api/auth/change-password', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          cookie: customCookie,
          origin: 'http://localhost:3000',
        },
        body: JSON.stringify({
          currentPassword: 'InitLabReviewer#1',
          newPassword: 'StrongLabReviewer#2569',
        }),
      })
    );
    expect(customChgRes.status).toBe(200);

    const customMeRes = await meGet(
      new Request('http://localhost:3000/api/auth/me', { headers: { cookie: customCookie } })
    );
    expect(customMeRes.status).toBe(200);
    const customMeJson = (await customMeRes.json()) as { user: AuthUser };
    expect(customMeJson.user.role).toBe('LAB_REVIEWER');
    expect(customMeJson.user.permissions).toEqual([
      'documents:view_active',
      'documents:view_non_active',
      'documents:review',
    ]);

    // 8. Revise Rev 01 -> upload PDF -> review via custom RBAC role -> approve -> publish Rev 01
    const reviseRes = await revisePost(
      new Request(`http://localhost:3000/api/documents/${rev00Id}/revise`, {
        method: 'POST',
        headers: { cookie: editor.cookie, origin: 'http://localhost:3000' },
      }),
      { params: Promise.resolve({ id: rev00Id }) }
    );
    expect(reviseRes.status).toBe(201);
    const rev01 = ((await reviseRes.json()) as {
      document: { id: string; revisionNo: string; status: string; previousRevisionId: string | null };
    }).document;
    expect(rev01.revisionNo).toBe('01');
    expect(rev01.status).toBe('DRAFT');
    expect(rev01.previousRevisionId).toBe(rev00Id);

    const rev01PdfBytes = Buffer.concat([
      Buffer.from('%PDF-1.4\n%DocuPulse E2E Rev 01 Updated Multi-Chunk\n', 'utf8'),
      Buffer.alloc(160 * 1024, 0x20),
      Buffer.from('\n%%EOF\n', 'utf8'),
    ]);
    const uploadForm1 = new FormData();
    uploadForm1.append(
      'file',
      new File([new Uint8Array(rev01PdfBytes)], 'QM-E2E-001-rev01.pdf', {
        type: 'application/pdf',
      })
    );
    const uploadRes1 = await uploadPost(
      new Request(`http://localhost:3000/api/documents/${rev01.id}/upload`, {
        method: 'POST',
        headers: { cookie: editor.cookie, origin: 'http://localhost:3000' },
        body: uploadForm1,
      }),
      { params: Promise.resolve({ id: rev01.id }) }
    );
    expect(uploadRes1.status).toBe(200);

    const [rev01RowAfterUpload] = await db
      .select()
      .from(documentRevisions)
      .where(eq(documentRevisions.id, rev01.id));
    const rev01StoredKey = rev01RowAfterUpload!.storedFileKey!;
    expect(existsSync(path.join(dir, 'uploads', `${rev01StoredKey}.enc`))).toBe(true);

    await transitionPost(
      new Request(`http://localhost:3000/api/documents/${rev01.id}/transition`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          cookie: editor.cookie,
          origin: 'http://localhost:3000',
        },
        body: JSON.stringify({ targetAction: 'SUBMIT_REVIEW' }),
      }),
      { params: Promise.resolve({ id: rev01.id }) }
    );

    const customReviewRes = await transitionPost(
      new Request(`http://localhost:3000/api/documents/${rev01.id}/transition`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          cookie: customCookie,
          origin: 'http://localhost:3000',
        },
        body: JSON.stringify({ targetAction: 'REVIEW_PASS' }),
      }),
      { params: Promise.resolve({ id: rev01.id }) }
    );
    expect(customReviewRes.status).toBe(200);
    expect(((await customReviewRes.json()) as { document: { status: string } }).document.status).toBe(
      'REVIEWED'
    );

    await transitionPost(
      new Request(`http://localhost:3000/api/documents/${rev01.id}/transition`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          cookie: editor.cookie,
          origin: 'http://localhost:3000',
        },
        body: JSON.stringify({ targetAction: 'SUBMIT_APPROVE' }),
      }),
      { params: Promise.resolve({ id: rev01.id }) }
    );

    await transitionPost(
      new Request(`http://localhost:3000/api/documents/${rev01.id}/transition`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          cookie: approver.cookie,
          origin: 'http://localhost:3000',
        },
        body: JSON.stringify({ targetAction: 'APPROVE' }),
      }),
      { params: Promise.resolve({ id: rev01.id }) }
    );

    const publishRev01Res = await transitionPost(
      new Request(`http://localhost:3000/api/documents/${rev01.id}/transition`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          cookie: editor.cookie,
          origin: 'http://localhost:3000',
        },
        body: JSON.stringify({
          targetAction: 'PUBLISH_ACTIVE',
          effectiveDate: '10/12/2569',
          nextReviewDate: '10/12/2570',
        }),
      }),
      { params: Promise.resolve({ id: rev01.id }) }
    );
    expect(publishRev01Res.status).toBe(200);

    // Rev 00 must now be CANCELLED and its controlled copy deactivated (isActive = false)
    const rev00DetailRes = await docDetailGet(
      new Request(`http://localhost:3000/api/documents/${rev00Id}`, {
        headers: { cookie: admin.cookie },
      }),
      { params: Promise.resolve({ id: rev00Id }) }
    );
    expect(rev00DetailRes.status).toBe(200);
    const rev00DetailJson = (await rev00DetailRes.json()) as {
      document: { status: string; cancelledAt: string | null };
      copies: Array<{ isActive: boolean; departmentOrLocation: string }>;
    };
    expect(rev00DetailJson.document.status).toBe('CANCELLED');
    expect(rev00DetailJson.document.cancelledAt).toBeTruthy();
    expect(rev00DetailJson.copies).toHaveLength(1);
    expect(rev00DetailJson.copies[0]?.isActive).toBe(false);

    const copiesCheckRes = await copiesGet(
      new Request('http://localhost:3000/api/copies?docNumber=QM-E2E-001', {
        headers: { cookie: editor.cookie },
      })
    );
    expect(copiesCheckRes.status).toBe(200);
    const copiesCheckJson = (await copiesCheckRes.json()) as {
      pendingRecallDepartments: string[];
    };
    expect(copiesCheckJson.pendingRecallDepartments).toEqual(['Chemistry']);

    const masterList1Res = await documentsGet(
      new Request('http://localhost:3000/api/documents?mode=master-list&q=QM-E2E-001', {
        headers: { cookie: viewer.cookie },
      })
    );
    const masterList1 = (await masterList1Res.json()) as {
      items: Array<{ id: string; revisionNo: string; copyDepartments: string[] }>;
    };
    expect(masterList1.items).toHaveLength(1);
    expect(masterList1.items[0]?.id).toBe(rev01.id);
    expect(masterList1.items[0]?.revisionNo).toBe('01');
    expect(masterList1.items[0]?.copyDepartments).toEqual([]);

    // 9. Retention gate blocks early destroy -> eligible destroy unlinks .enc & returns 410 on preview/download
    const earlyDestroyRes = await destroyPost(
      new Request(`http://localhost:3000/api/documents/${rev00Id}/destroy`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          cookie: admin.cookie,
          origin: 'http://localhost:3000',
        },
        body: JSON.stringify({ notes: 'ทดลองทำลายก่อนครบกำหนด' }),
      }),
      { params: Promise.resolve({ id: rev00Id }) }
    );
    expect(earlyDestroyRes.status).toBe(400);
    const earlyDestroyJson = (await earlyDestroyRes.json()) as { error: string };
    expect(earlyDestroyJson.error).toContain('ยังไม่ครบกำหนดระยะเวลาเก็บรักษาเอกสาร');
    expect(existsSync(rev00EncPath)).toBe(true);

    const cancelledBangkokDate = toBangkokIsoDate(rev00DetailJson.document.cancelledAt!)!;
    const eligibleDestroyIso = addYearsIso(cancelledBangkokDate, 10); // QM default retention = 10 years
    const destroyedRow = await destroyCancelledRevisionAndGetRow(
      rev00Id,
      admin.user,
      'ครบกำหนดเก็บรักษา 10 ปี ทำลายไฟล์เรียบร้อย',
      eligibleDestroyIso,
      dir
    );
    expect(destroyedRow.status).toBe('DESTROYED');
    expect(destroyedRow.storedFileKey).toBeNull();
    expect(destroyedRow.fileSha256).toBe(rev00RowAfterUpload!.fileSha256);
    expect(existsSync(rev00EncPath)).toBe(false);

    const destroyedPreviewRes = await previewGet(
      new Request(`http://localhost:3000/api/documents/${rev00Id}/preview`, {
        headers: { cookie: admin.cookie },
      }),
      { params: Promise.resolve({ id: rev00Id }) }
    );
    expect(destroyedPreviewRes.status).toBe(410);

    const destroyedDownloadRes = await downloadGet(
      new Request(`http://localhost:3000/api/documents/${rev00Id}/download`, {
        headers: { cookie: admin.cookie },
      }),
      { params: Promise.resolve({ id: rev00Id }) }
    );
    expect(destroyedDownloadRes.status).toBe(410);

    // 10. Thai PDF export (%PDF-)
    const masterPdfRes = await reportsPdfGet(
      new Request('http://localhost:3000/api/reports/pdf?kind=master-list', {
        headers: { cookie: viewer.cookie },
      })
    );
    expect(masterPdfRes.status).toBe(200);
    expect(masterPdfRes.headers.get('content-type')).toBe('application/pdf');
    const pdfBytes = new Uint8Array(await masterPdfRes.arrayBuffer());
    expect(Buffer.from(pdfBytes.slice(0, 5)).toString()).toBe('%PDF-');
    const parsedPdfDoc = await PDFDocument.load(pdfBytes);
    expect(parsedPdfDoc.getPageCount()).toBeGreaterThanOrEqual(1);

    // 11. Atomic .zip backup archive verification
    const backupRes = await backupExportPost(
      new Request('http://localhost:3000/api/admin/backup/export', {
        method: 'POST',
        headers: { cookie: admin.cookie, origin: 'http://localhost:3000' },
      })
    );
    expect(backupRes.status).toBe(200);
    expect(backupRes.headers.get('content-type')).toBe('application/zip');

    const zipBytes = new Uint8Array(await backupRes.arrayBuffer());
    const unzipped = unzipSync(zipBytes);
    const zipEntries = Object.keys(unzipped);

    expect(zipEntries).toContain('docupulse.db');
    expect(zipEntries).toContain('manifest.json');
    expect(zipEntries).toContain(`uploads/${rev01StoredKey}.enc`);
    expect(zipEntries).not.toContain(`uploads/${rev00StoredKey}.enc`);

    const manifestText = strFromU8(unzipped['manifest.json']!);
    expect(manifestText).not.toContain(E2E_ENCRYPTION_KEY);
    expect(manifestText).not.toContain(E2E_SESSION_SECRET);
    expect(manifestText).not.toContain('FILE_ENCRYPTION_KEY');

    const dbBytes = Buffer.from(unzipped['docupulse.db']!);
    expect(dbBytes.subarray(0, 16).toString('utf8')).toBe('SQLite format 3\0');

    const manifest = JSON.parse(manifestText) as {
      app: string;
      excludesSecrets: boolean;
      database: { sha256: string };
      uploads: Array<{ file: string; sha256: string }>;
    };
    expect(manifest.app).toBe('DocuPulse');
    expect(manifest.excludesSecrets).toBe(true);
    expect(manifest.database.sha256).toBe(sha256Hex(dbBytes));
    expect(manifest.uploads).toHaveLength(1);
    expect(manifest.uploads[0]?.file).toBe(`uploads/${rev01StoredKey}.enc`);

    const snapshotDbPath = path.join(dir, 'e2e-backup-verify.db');
    writeFileSync(snapshotDbPath, dbBytes);
    const verifyClient = createClient({ url: pathToFileURL(snapshotDbPath).href });
    try {
      const revsInBackup = await verifyClient.execute(
        'SELECT revisionNo, status FROM document_revisions WHERE docNumber = ? ORDER BY revisionNo ASC;',
        ['QM-E2E-001']
      );
      expect(revsInBackup.rows.map((r) => [r.revisionNo, r.status])).toEqual([
        ['00', 'DESTROYED'],
        ['01', 'ACTIVE'],
      ]);
    } finally {
      verifyClient.close();
    }

    // 12. Streaming CLI backup helper (used by Windows & Synology backup scripts) produces matching archive across >64KB chunks
    const cliZipPath = path.join(dir, 'cli-out.zip');
    await execFileAsync(process.execPath, [
      path.resolve(process.cwd(), 'scripts', 'backup-cli.mjs'),
      '--data-dir',
      dir,
      '--out',
      cliZipPath,
    ]);
    expect(existsSync(cliZipPath)).toBe(true);
    const cliUnzipped = unzipSync(new Uint8Array(readFileSync(cliZipPath)));
    expect(Object.keys(cliUnzipped)).toContain('docupulse.db');
    expect(Object.keys(cliUnzipped)).toContain('manifest.json');
    expect(Object.keys(cliUnzipped)).toContain(`uploads/${rev01StoredKey}.enc`);
    const cliManifestText = strFromU8(cliUnzipped['manifest.json']!);
    expect(cliManifestText).not.toContain(E2E_ENCRYPTION_KEY);
    expect(cliManifestText).not.toContain('FILE_ENCRYPTION_KEY');
    const cliManifest = JSON.parse(cliManifestText) as {
      database: { sha256: string; sizeBytes: number };
      uploads: Array<{ file: string; sha256: string; sizeBytes: number }>;
    };
    const cliEncBytes = Buffer.from(cliUnzipped[`uploads/${rev01StoredKey}.enc`]!);
    expect(cliEncBytes.length).toBeGreaterThan(160 * 1024);
    expect(cliEncBytes.equals(readFileSync(path.join(dir, 'uploads', `${rev01StoredKey}.enc`)))).toBe(
      true
    );
    expect(cliManifest.uploads[0]?.sha256).toBe(sha256Hex(cliEncBytes));
    expect(cliManifest.database.sha256).toBe(sha256Hex(Buffer.from(cliUnzipped['docupulse.db']!)));

    const stdoutResult = await execFileAsync(
      process.execPath,
      [
        path.resolve(process.cwd(), 'scripts', 'backup-cli.mjs'),
        '--data-dir',
        dir,
        '--stdout',
      ],
      { encoding: 'buffer', maxBuffer: 10 * 1024 * 1024 }
    );
    const stdoutUnzipped = unzipSync(new Uint8Array(stdoutResult.stdout));
    expect(Object.keys(stdoutUnzipped)).toContain('docupulse.db');
    expect(Object.keys(stdoutUnzipped)).toContain('manifest.json');
    expect(Object.keys(stdoutUnzipped)).toContain(`uploads/${rev01StoredKey}.enc`);
    expect(
      Buffer.from(stdoutUnzipped[`uploads/${rev01StoredKey}.enc`]!).equals(cliEncBytes)
    ).toBe(true);
    const stdoutManifest = JSON.parse(strFromU8(stdoutUnzipped['manifest.json']!)) as {
      database: { sha256: string };
      uploads: Array<{ file: string; sha256: string }>;
    };
    expect(stdoutManifest.database.sha256).toBe(
      sha256Hex(Buffer.from(stdoutUnzipped['docupulse.db']!))
    );
    expect(stdoutManifest.uploads[0]?.sha256).toBe(sha256Hex(cliEncBytes));
  });

  it('skips DB initialization in register() when NEXT_RUNTIME is edge', async () => {
    const dir = makeTempDir('docupulse-edge-');
    process.env.DATA_DIR = dir;
    process.env.NEXT_RUNTIME = 'edge';

    await register();
    expect(existsSync(path.join(dir, 'db', 'docupulse.db'))).toBe(false);
  });

  it('validates deploy/Caddyfile avoids on_demand and PowerShell 5.1 launcher guards & Start-Process quoting work on spaced paths', { timeout: 30000 }, async () => {
    const staticCaddyfile = readFileSync(
      path.resolve(process.cwd(), 'deploy', 'Caddyfile'),
      'utf8'
    );
    const staticDirectives = staticCaddyfile
      .split('\n')
      .filter((line) => !line.trimStart().startsWith('#'))
      .join('\n');
    expect(staticCaddyfile).not.toContain('on_demand');
    expect(staticDirectives).toContain('tls internal');
    expect(staticDirectives).toContain('reverse_proxy 127.0.0.1:3000');

    if (process.platform !== 'win32') {
      return;
    }

    const tmpSpaceRoot = path.join(makeTempDir('docupulse ps5 '), 'Doc Management System');
    const relTargetDir = path.join(tmpSpaceRoot, '.next', 'standalone');
    mkdirSync(relTargetDir, { recursive: true });
    const markerFile = path.join(tmpSpaceRoot, 'launched.txt');
    writeFileSync(
      path.join(relTargetDir, 'server.js'),
      `require('fs').writeFileSync(${JSON.stringify(markerFile)}, 'ok:' + process.cwd());`,
      'utf8'
    );

    const placeholderEnv = path.join(tmpSpaceRoot, 'placeholder.env');
    writeFileSync(
      placeholderEnv,
      'SESSION_SECRET=replace-with-64-char-random-hex-secret-00000000000000000000000000\nFILE_ENCRYPTION_KEY=invalid-short-key\n',
      'utf8'
    );

    const validEnv = path.join(tmpSpaceRoot, 'valid.env');
    writeFileSync(
      validEnv,
      `DATA_DIR=${path.join(tmpSpaceRoot, 'data')}\nSESSION_SECRET=${E2E_SESSION_SECRET}\nFILE_ENCRYPTION_KEY=${E2E_ENCRYPTION_KEY}\nAPP_BASE_URL=https://lab.local\n`,
      'utf8'
    );

    const mockBinDir = path.join(tmpSpaceRoot, 'mock-bin');
    mkdirSync(mockBinDir, { recursive: true });
    writeFileSync(path.join(mockBinDir, 'caddy.exe'), '', 'utf8');

    // Run PS 5.1 AST + helper + Start-Process check alongside -CheckOnly secret/pre-flight checks in parallel
    const psChecks = `
      $ErrorActionPreference = 'Stop'
      $errs = $null
      foreach ($f in @('scripts\\start-windows-lan.ps1', 'scripts\\backup-windows.ps1')) {
        $ast = [System.Management.Automation.Language.Parser]::ParseFile((Resolve-Path $f), [ref]$null, [ref]$errs)
        if ($errs.Count -gt 0) { throw "PS 5.1 parse failed for $f" }
      }
      $startAst = [System.Management.Automation.Language.Parser]::ParseFile((Resolve-Path 'scripts\\start-windows-lan.ps1'), [ref]$null, [ref]$errs)
      $fns = $startAst.FindAll({ param($n) $n -is [System.Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -in @('Test-ValidHexSecret','Get-RuntimeSiteHosts','Build-RuntimeCaddyfileContent') }, $true)
      foreach ($fn in $fns) { Invoke-Expression $fn.Extent.Text }
      if (Test-ValidHexSecret 'replace-with-64-char-random-hex-secret-00000000000000000000000000') { throw 'Placeholder accepted' }
      if (Test-ValidHexSecret ('0' * 64)) { throw 'All-zero secret accepted' }
      if (-not (Test-ValidHexSecret ('a' * 64))) { throw 'Valid 64-hex rejected' }
      $hosts = Get-RuntimeSiteHosts -LanIps @('192.168.1.50')
      $caddy = Build-RuntimeCaddyfileContent -SiteHosts $hosts
      if ($caddy -match 'on_demand') { throw 'Generated Caddyfile must not include on_demand' }
      if ($caddy -notmatch '192\\.168\\.1\\.50') { throw 'Generated Caddyfile missing LAN IP SAN' }
      if ($caddy -notmatch 'tls internal') { throw 'Generated Caddyfile missing tls internal' }
      $p = Start-Process -FilePath (Get-Command node).Source -ArgumentList @('".next\\standalone\\server.js"') -WorkingDirectory ${JSON.stringify(tmpSpaceRoot)} -PassThru -NoNewWindow -Wait
      if ($p.ExitCode -ne 0) { throw "Start-Process failed with exit code $($p.ExitCode)" }
    `;

    const [, missingEnvRes, badSecretRes, okRes] = await Promise.all([
      execFileAsync('powershell.exe', ['-NoProfile', '-Command', psChecks], {
        cwd: process.cwd(),
      }),
      execFileAsync(
        'powershell.exe',
        [
          '-NoProfile',
          '-ExecutionPolicy',
          'Bypass',
          '-File',
          path.resolve(process.cwd(), 'scripts', 'start-windows-lan.ps1'),
          '-CheckOnly',
          '-EnvPath',
          path.join(tmpSpaceRoot, 'does-not-exist.env'),
        ],
        { cwd: process.cwd() }
      ).catch((err) => err as { code?: number; stdout?: string; stderr?: string }),
      execFileAsync(
        'powershell.exe',
        [
          '-NoProfile',
          '-ExecutionPolicy',
          'Bypass',
          '-File',
          path.resolve(process.cwd(), 'scripts', 'start-windows-lan.ps1'),
          '-CheckOnly',
          '-EnvPath',
          placeholderEnv,
        ],
        { cwd: process.cwd() }
      ).catch((err) => err as { code?: number; stdout?: string; stderr?: string }),
      execFileAsync(
        'powershell.exe',
        [
          '-NoProfile',
          '-ExecutionPolicy',
          'Bypass',
          '-File',
          path.resolve(process.cwd(), 'scripts', 'start-windows-lan.ps1'),
          '-CheckOnly',
          '-EnvPath',
          validEnv,
        ],
        {
          cwd: process.cwd(),
          env: {
            ...process.env,
            PATH: `${mockBinDir};${process.env.PATH ?? ''}`,
          },
        }
      ),
    ]);

    expect(existsSync(markerFile)).toBe(true);
    expect(readFileSync(markerFile, 'utf8')).toBe(`ok:${tmpSpaceRoot}`);
    expect((missingEnvRes as { code?: number }).code).toBe(1);
    expect(String((missingEnvRes as { stdout?: string }).stdout)).toContain('[FAIL]');
    expect((badSecretRes as { code?: number }).code).toBe(1);
    expect(String((badSecretRes as { stdout?: string }).stdout)).toContain('FILE_ENCRYPTION_KEY');
    expect(okRes.stdout).toContain('[CheckOnly] Pre-flight check passed.');
    expect(okRes.stdout).toContain('lab.local');
  });

  it('rejects cleanly without unhandled rejections or hanging under backpressure stream errors and cleans up backup temp files', async () => {
    const unhandledRejections: unknown[] = [];
    const onUnhandled = (reason: unknown) => {
      unhandledRejections.push(reason);
    };
    process.on('unhandledRejection', onUnhandled);

    try {
      // 1. Direct createZipStreamSink backpressure + ENOSPC stream error must settle waitForDrain() & waitDone() cleanly
      const enospcStream = new Writable({
        highWaterMark: 1,
        write(_chunk, _encoding, cb) {
          setTimeout(() => cb(new Error('ENOSPC: no space left on device')), 15);
        },
      });
      const sink1 = createZipStreamSink(enospcStream);
      const entry1 = new ZipPassThrough('test.bin');
      sink1.zip.add(entry1);
      entry1.push(new Uint8Array(64), false);

      await expect(sink1.waitForDrain()).rejects.toThrow('ENOSPC: no space left on device');
      await expect(sink1.waitDone()).rejects.toThrow('ENOSPC: no space left on device');
      sink1.cleanupListener();

      // 2. Direct createZipStreamSink backpressure + premature stream close (destroy without error) must not hang
      const closingStream = new Writable({
        highWaterMark: 1,
        write(_chunk, _encoding, _cb) {
          // Hold callback to keep backpressure active, then destroy stream
        },
      });
      const sink2 = createZipStreamSink(closingStream);
      const entry2 = new ZipPassThrough('test2.bin');
      sink2.zip.add(entry2);
      entry2.push(new Uint8Array(64), false);
      setTimeout(() => closingStream.destroy(), 15);

      await expect(sink2.waitForDrain()).rejects.toThrow(/closed/i);
      await expect(sink2.waitDone()).rejects.toThrow(/closed/i);
      sink2.cleanupListener();

      // 3. End-to-end runBackup against initialized DB + upload file when output stream errors under backpressure
      const dir = makeTempDir('docupulse-bakerr-');
      process.env.DATA_DIR = dir;
      process.env.FILE_ENCRYPTION_KEY = E2E_ENCRYPTION_KEY;
      process.env.SESSION_SECRET = E2E_SESSION_SECRET;
      delete process.env.NEXT_RUNTIME;
      await register();

      writeFileSync(
        path.join(dir, 'uploads', 'dummy-upload.enc'),
        Buffer.alloc(128 * 1024, 0xab)
      );

      let chunkCount = 0;
      const failingBackupStream = new Writable({
        highWaterMark: 1,
        write(_chunk, _encoding, cb) {
          chunkCount += 1;
          if (chunkCount === 1) {
            setTimeout(() => cb(new Error('EPIPE: broken pipe')), 15);
          } else {
            cb();
          }
        },
      });

      await expect(runBackup({ dataDir: dir, outStream: failingBackupStream })).rejects.toThrow(
        'EPIPE: broken pipe'
      );

      // Give microtask queue a turn to ensure no delayed unhandledRejection events fire
      await new Promise((resolve) => setTimeout(resolve, 25));
      expect(unhandledRejections).toHaveLength(0);

      // Zero orphaned tmp-snapshot-*.db or *.tmp-* files remain in backups/
      const leftoverFiles = readdirSync(path.join(dir, 'backups'));
      expect(leftoverFiles).toEqual([]);
    } finally {
      process.off('unhandledRejection', onUnhandled);
    }
  });
});
