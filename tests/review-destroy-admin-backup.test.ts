import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { eq } from 'drizzle-orm';
import { strFromU8, unzipSync } from 'fflate';
import { afterEach, describe, expect, it } from 'vitest';
import { POST as changePwdPost } from '../src/app/api/auth/change-password/route';
import { POST as loginPost } from '../src/app/api/auth/login/route';
import { POST as backupExportPost } from '../src/app/api/admin/backup/export/route';
import { GET as rolesGet, POST as rolesPost } from '../src/app/api/admin/roles/route';
import {
  DELETE as roleDelete,
  PATCH as rolePatch,
} from '../src/app/api/admin/roles/[code]/route';
import { POST as roleResetPost } from '../src/app/api/admin/roles/[code]/reset/route';
import { GET as usersGet, POST as usersPost } from '../src/app/api/admin/users/route';
import {
  DELETE as userDelete,
  PATCH as userPatch,
} from '../src/app/api/admin/users/[id]/route';
import { POST as destroyPost } from '../src/app/api/documents/[id]/destroy/route';
import { GET as downloadGet } from '../src/app/api/documents/[id]/download/route';
import { GET as previewGet } from '../src/app/api/documents/[id]/preview/route';
import { POST as transitionPost } from '../src/app/api/documents/[id]/transition/route';
import { POST as uploadPost } from '../src/app/api/documents/[id]/upload/route';
import { POST as documentsPost } from '../src/app/api/documents/route';
import { GET as reviewDueGet } from '../src/app/api/review-due/route';
import { GET as settingsLimitsGet } from '../src/app/api/settings/limits/route';
import { GET as settingsGet, PATCH as settingsPatch } from '../src/app/api/settings/route';
import { closeDb, ensureDatabaseReady, getDb } from '../src/db';
import {
  auditLogs,
  documentRevisions,
  documentWorkflowLogs,
  reviewAlertLogs,
  sessions,
  users,
} from '../src/db/schema';
import { seedInitialUsersIfEmpty } from '../src/db/seed';
import type { AuthUser } from '../src/lib/auth';
import { createAtomicBackupArchive } from '../src/lib/backup';
import { sha256Hex } from '../src/lib/crypto';
import { destroyCancelledRevision } from '../src/lib/destruction';
import { DEFAULT_ROLE_PERMISSIONS } from '../src/lib/domain';
import { computeAndSyncReviewDueAlerts } from '../src/lib/review-due';
import { WorkflowError } from '../src/lib/workflow';

const TEST_ENCRYPTION_KEY =
  'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';

describe('review-due anti-duplicate, retention destruction boundary, admin/RBAC/settings APIs, and atomic zip backup', () => {
  const dirs: string[] = [];
  const originalEnv = {
    DATA_DIR: process.env.DATA_DIR,
    SESSION_SECRET: process.env.SESSION_SECRET,
    FILE_ENCRYPTION_KEY: process.env.FILE_ENCRYPTION_KEY,
    COOKIE_SECURE: process.env.COOKIE_SECURE,
  };

  function makeTempDir(prefix = 'docupulse-t7-'): string {
    const dir = mkdtempSync(path.join(tmpdir(), prefix));
    dirs.push(dir);
    return dir;
  }

  async function setupAndAuthenticateUsers() {
    const dir = makeTempDir();
    process.env.DATA_DIR = dir;
    process.env.SESSION_SECRET =
      '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
    process.env.FILE_ENCRYPTION_KEY = TEST_ENCRYPTION_KEY;
    process.env.COOKIE_SECURE = 'false';

    await ensureDatabaseReady(dir);
    await seedInitialUsersIfEmpty(dir);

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
      const body = (await chgRes.json()) as { user: AuthUser };
      return { cookie, user: body.user };
    };

    const [admin, approver, editor, viewer] = await Promise.all([
      loginAndUnlock('admin'),
      loginAndUnlock('approver'),
      loginAndUnlock('editor'),
      loginAndUnlock('viewer'),
    ]);

    return { dir, db: getDb(dir), admin, approver, editor, viewer };
  }

  async function createAndUploadDraft(
    cookie: string,
    payload: {
      docNumber: string;
      title: string;
      docType: string;
      docSubtype?: string;
      category: string;
      effectiveDate: string;
      nextReviewDate: string;
    },
    pdfContent = '%PDF-1.4\n%DocuPulse test PDF\n%%EOF\n'
  ) {
    const createRes = await documentsPost(
      new Request('http://localhost:3000/api/documents', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          cookie,
          origin: 'http://localhost:3000',
        },
        body: JSON.stringify(payload),
      })
    );
    expect(createRes.status).toBe(201);
    const created = ((await createRes.json()) as { document: { id: string } }).document;

    const form = new FormData();
    const pdfBlob = new Blob([Buffer.from(pdfContent, 'utf8')], {
      type: 'application/pdf',
    });
    form.append('file', pdfBlob, `${payload.docNumber}.pdf`);

    const uploadRes = await uploadPost(
      new Request(`http://localhost:3000/api/documents/${created.id}/upload`, {
        method: 'POST',
        headers: {
          cookie,
          origin: 'http://localhost:3000',
        },
        body: form,
      }),
      { params: Promise.resolve({ id: created.id }) }
    );
    expect(uploadRes.status).toBe(200);
    return created.id;
  }

  afterEach(() => {
    for (const dir of dirs.splice(0)) {
      closeDb(dir);
      try {
        rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 25 });
      } catch {
        // On Windows, native libsql Statement finalizers can briefly hold SQLite files.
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

  it('prevents duplicate review alerts per cycle across repeated polling and serves GET /api/review-due', async () => {
    const { dir, db, admin, editor, viewer } = await setupAndAuthenticateUsers();
    const nowIso = new Date().toISOString();

    // Active doc 7 days before due (threshold 7)
    await db.insert(documentRevisions).values([
      {
        id: 'rev-due-7',
        docNumber: 'WI-CHM-101',
        title: 'วิธีตรวจวิเคราะห์น้ำตาล',
        revisionNo: '00',
        docType: 'WI',
        docSubtype: null,
        category: 'Chemistry',
        status: 'ACTIVE',
        recordedById: editor.user.id,
        recordedByName: editor.user.fullName,
        recordedAt: nowIso,
        effectiveDate: '2025-12-16',
        nextReviewDate: '2026-12-16',
        lastEditedById: editor.user.id,
        lastEditedByName: editor.user.fullName,
        lastEditedAt: nowIso,
      },
      // Overdue active doc (-1 day)
      {
        id: 'rev-overdue',
        docNumber: 'QM-MGT-102',
        title: 'คู่มือคุณภาพห้องปฏิบัติการ',
        revisionNo: '01',
        docType: 'QM',
        docSubtype: null,
        category: 'Management',
        status: 'ACTIVE',
        recordedById: editor.user.id,
        recordedByName: editor.user.fullName,
        recordedAt: nowIso,
        effectiveDate: '2025-12-08',
        nextReviewDate: '2026-12-08',
        lastEditedById: editor.user.id,
        lastEditedByName: editor.user.fullName,
        lastEditedAt: nowIso,
      },
      // Not due yet (45 days remaining > max threshold 30)
      {
        id: 'rev-future',
        docNumber: 'PM-HEM-103',
        title: 'ระเบียบปฏิบัติงานโลหิตวิทยา',
        revisionNo: '00',
        docType: 'PM',
        docSubtype: null,
        category: 'Hematology',
        status: 'ACTIVE',
        recordedById: editor.user.id,
        recordedByName: editor.user.fullName,
        recordedAt: nowIso,
        effectiveDate: '2026-01-23',
        nextReviewDate: '2027-01-23',
        lastEditedById: editor.user.id,
        lastEditedByName: editor.user.fullName,
        lastEditedAt: nowIso,
      },
      // Cancelled doc whose nextReviewDate is soon -> must be excluded
      {
        id: 'rev-cancelled-ignored',
        docNumber: 'FM-CHM-104',
        title: 'แบบฟอร์มที่ยกเลิกแล้ว',
        revisionNo: '00',
        docType: 'FM',
        docSubtype: 'Internal Form',
        category: 'Chemistry',
        status: 'CANCELLED',
        recordedById: editor.user.id,
        recordedByName: editor.user.fullName,
        recordedAt: nowIso,
        effectiveDate: '2025-12-10',
        nextReviewDate: '2026-12-10',
        cancelledAt: nowIso,
        cancelledById: admin.user.id,
        lastEditedById: admin.user.id,
        lastEditedByName: admin.user.fullName,
        lastEditedAt: nowIso,
      },
    ]);

    // Poll twice on the same Bangkok day -> inserts once per (revisionId, thresholdDays, targetReviewDate)
    const firstItems = await computeAndSyncReviewDueAlerts('2026-12-09', dir);
    const secondItems = await computeAndSyncReviewDueAlerts('2026-12-09', dir);

    expect(firstItems.map((i) => i.id)).toEqual(['rev-overdue', 'rev-due-7']);
    expect(secondItems.map((i) => i.id)).toEqual(['rev-overdue', 'rev-due-7']);
    expect(firstItems[0]!.isOverdue).toBe(true);
    expect(firstItems[0]!.daysRemaining).toBe(-1);
    expect(firstItems[0]!.matchedThresholdDays).toBe(-1);
    expect(firstItems[1]!.isOverdue).toBe(false);
    expect(firstItems[1]!.daysRemaining).toBe(7);
    expect(firstItems[1]!.matchedThresholdDays).toBe(7);

    const alertsAfterDay1 = await db.select().from(reviewAlertLogs);
    expect(alertsAfterDay1).toHaveLength(2);
    expect(
      alertsAfterDay1.map((a) => `${a.revisionId}:${a.thresholdDays}:${a.targetReviewDate}`).sort()
    ).toEqual([
      'rev-due-7:7:2026-12-16',
      'rev-overdue:-1:2026-12-08',
    ]);

    // Advance to 1 day before rev-due-7 -> new threshold (1) inserts once; overdue (-1) does not duplicate
    const dayBeforeDue = await computeAndSyncReviewDueAlerts('2026-12-15', dir);
    expect(dayBeforeDue.find((i) => i.id === 'rev-due-7')?.matchedThresholdDays).toBe(1);
    await computeAndSyncReviewDueAlerts('2026-12-15', dir);

    const alertsAfterDay2 = await db.select().from(reviewAlertLogs);
    expect(alertsAfterDay2).toHaveLength(3);

    // Confirm no change advances nextReviewDate -> new cycle starts cleanly
    const confirmRes = await transitionPost(
      new Request('http://localhost:3000/api/documents/rev-due-7/transition', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          cookie: editor.cookie,
          origin: 'http://localhost:3000',
        },
        body: JSON.stringify({
          targetAction: 'CONFIRM_NO_CHANGE',
          nextReviewDate: '16/12/2570',
        }),
      }),
      { params: Promise.resolve({ id: 'rev-due-7' }) }
    );
    expect(confirmRes.status).toBe(200);

    const afterConfirmItems = await computeAndSyncReviewDueAlerts('2026-12-15', dir);
    expect(afterConfirmItems.map((i) => i.id)).toEqual(['rev-overdue']);

    // API route auth & response checks
    const unauthRes = await reviewDueGet(new Request('http://localhost:3000/api/review-due'));
    expect(unauthRes.status).toBe(401);

    const viewerRes = await reviewDueGet(
      new Request('http://localhost:3000/api/review-due', {
        headers: { cookie: viewer.cookie },
      })
    );
    expect(viewerRes.status).toBe(200);
    expect(viewerRes.headers.get('cache-control')).toBe('no-store');
    const viewerBody = (await viewerRes.json()) as {
      items: Array<{ id: string }>;
      total: number;
      overdueCount: number;
    };
    expect(Array.isArray(viewerBody.items)).toBe(true);
    expect(typeof viewerBody.total).toBe('number');
  });

  it('enforces exact Asia/Bangkok retention boundary, deletes .enc file cleanly (including missing .enc), and handles /transition DESTROY', async () => {
    const { dir, db, admin, approver, editor } = await setupAndAuthenticateUsers();

    // Doc 1: FM (retention = 3 years), cancelled at 2023-12-09T20:00:00.000Z (= 2023-12-10 03:00 Asia/Bangkok!)
    const doc1Id = await createAndUploadDraft(editor.cookie, {
      docNumber: 'FM-CHM-201',
      title: 'แบบฟอร์มบันทึกอุณหภูมิ',
      docType: 'FM',
      docSubtype: 'Internal Form',
      category: 'Chemistry',
      effectiveDate: '2022-01-01',
      nextReviewDate: '2024-01-01',
    });

    const [doc1Before] = await db
      .select()
      .from(documentRevisions)
      .where(eq(documentRevisions.id, doc1Id));
    expect(doc1Before?.storedFileKey).toBeTruthy();
    const doc1EncPath = path.join(dir, 'uploads', `${doc1Before!.storedFileKey}.enc`);
    expect(existsSync(doc1EncPath)).toBe(true);
    const originalSha = doc1Before!.fileSha256!;
    const originalFileName = doc1Before!.originalFileName!;

    await db
      .update(documentRevisions)
      .set({
        status: 'CANCELLED',
        cancelledAt: '2023-12-09T20:00:00.000Z', // 2023-12-10 Asia/Bangkok
        cancelledById: admin.user.id,
      })
      .where(eq(documentRevisions.id, doc1Id));

    // Non-ADMIN blocked with 403
    await expect(
      destroyCancelledRevision(doc1Id, approver.user, 'ไม่มีสิทธิ์', '2026-12-10', dir)
    ).rejects.toMatchObject({ name: 'WorkflowError', status: 403 } satisfies Partial<WorkflowError>);

    const editorDestroyHttp = await destroyPost(
      new Request(`http://localhost:3000/api/documents/${doc1Id}/destroy`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          cookie: editor.cookie,
          origin: 'http://localhost:3000',
        },
        body: JSON.stringify({ notes: 'พยายามทำลาย' }),
      }),
      { params: Promise.resolve({ id: doc1Id }) }
    );
    expect(editorDestroyHttp.status).toBe(403);

    // 1 day early (today = 2026-12-09; eligible = 2026-12-10 -> 10/12/2569)
    let earlyErr: unknown;
    try {
      await destroyCancelledRevision(doc1Id, admin.user, 'ยังไม่ครบกำหนด', '2026-12-09', dir);
    } catch (err) {
      earlyErr = err;
    }
    expect(earlyErr).toBeInstanceOf(WorkflowError);
    expect((earlyErr as WorkflowError).status).toBe(400);
    expect((earlyErr as WorkflowError).message).toContain('10/12/2569');
    expect(existsSync(doc1EncPath)).toBe(true);

    // Exact eligible boundary day (2026-12-10) -> deletes .enc file and preserves audit/proof fields
    await destroyCancelledRevision(doc1Id, admin.user, 'ครบกำหนด 3 ปีแล้ว', '2026-12-10', dir);
    expect(existsSync(doc1EncPath)).toBe(false);

    const [doc1After] = await db
      .select()
      .from(documentRevisions)
      .where(eq(documentRevisions.id, doc1Id));
    expect(doc1After?.status).toBe('DESTROYED');
    expect(doc1After?.storedFileKey).toBeNull();
    expect(doc1After?.fileUrl).toBeNull();
    expect(doc1After?.fileIv).toBeNull();
    expect(doc1After?.fileAuthTag).toBeNull();
    expect(doc1After?.originalFileName).toBe(originalFileName);
    expect(doc1After?.fileSha256).toBe(originalSha);
    expect(doc1After?.destroyedById).toBe(admin.user.id);
    expect(doc1After?.destroyedAt).toBeTruthy();
    expect(doc1After?.destructionNotes).toBe('ครบกำหนด 3 ปีแล้ว');

    const wfLogs = await db
      .select()
      .from(documentWorkflowLogs)
      .where(eq(documentWorkflowLogs.revisionId, doc1Id));
    expect(wfLogs.some((l) => l.action === 'DESTROY' && l.toStatus === 'DESTROYED')).toBe(true);

    // Preview & download return 410 Gone after destruction
    const previewDestroyed = await previewGet(
      new Request(`http://localhost:3000/api/documents/${doc1Id}/preview`, {
        headers: { cookie: admin.cookie },
      }),
      { params: Promise.resolve({ id: doc1Id }) }
    );
    expect(previewDestroyed.status).toBe(410);

    const downloadDestroyed = await downloadGet(
      new Request(`http://localhost:3000/api/documents/${doc1Id}/download`, {
        headers: { cookie: admin.cookie },
      }),
      { params: Promise.resolve({ id: doc1Id }) }
    );
    expect(downloadDestroyed.status).toBe(410);

    // Doc 2: Missing .enc file on disk -> POST /api/documents/[id]/destroy still completes DESTROYED cleanly
    const doc2Id = await createAndUploadDraft(editor.cookie, {
      docNumber: 'FM-CHM-202',
      title: 'แบบฟอร์มที่ไฟล์หายจากดิสก์',
      docType: 'FM',
      docSubtype: 'Electronic Form',
      category: 'Chemistry',
      effectiveDate: '2021-01-01',
      nextReviewDate: '2023-01-01',
    });
    const [doc2Before] = await db
      .select()
      .from(documentRevisions)
      .where(eq(documentRevisions.id, doc2Id));
    const doc2EncPath = path.join(dir, 'uploads', `${doc2Before!.storedFileKey}.enc`);
    rmSync(doc2EncPath, { force: true });

    await db
      .update(documentRevisions)
      .set({
        status: 'CANCELLED',
        cancelledAt: '2022-01-01T00:00:00.000Z',
        cancelledById: admin.user.id,
      })
      .where(eq(documentRevisions.id, doc2Id));

    const destroyMissingFileRes = await destroyPost(
      new Request(`http://localhost:3000/api/documents/${doc2Id}/destroy`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          cookie: admin.cookie,
          origin: 'http://localhost:3000',
        },
        body: JSON.stringify({ notes: 'ทำลายแม้ไฟล์เดิมไม่อยู่' }),
      }),
      { params: Promise.resolve({ id: doc2Id }) }
    );
    expect(destroyMissingFileRes.status).toBe(200);
    const destroyMissingBody = (await destroyMissingFileRes.json()) as {
      document: { status: string; originalFileName: string; fileSha256: string };
    };
    expect(destroyMissingBody.document.status).toBe('DESTROYED');
    expect(destroyMissingBody.document.originalFileName).toBe('FM-CHM-202.pdf');
    expect(destroyMissingBody.document.fileSha256).toBe(doc2Before!.fileSha256);

    // Doc 3: DESTROY via POST /api/documents/[id]/transition works identically
    const doc3Id = await createAndUploadDraft(editor.cookie, {
      docNumber: 'FM-CHM-203',
      title: 'แบบฟอร์มทำลายผ่าน transition',
      docType: 'FM',
      docSubtype: 'External Form',
      category: 'Chemistry',
      effectiveDate: '2021-01-01',
      nextReviewDate: '2023-01-01',
    });
    const [doc3Before] = await db
      .select()
      .from(documentRevisions)
      .where(eq(documentRevisions.id, doc3Id));
    const doc3EncPath = path.join(dir, 'uploads', `${doc3Before!.storedFileKey}.enc`);
    expect(existsSync(doc3EncPath)).toBe(true);

    await db
      .update(documentRevisions)
      .set({
        status: 'CANCELLED',
        cancelledAt: '2022-01-01T00:00:00.000Z',
        cancelledById: admin.user.id,
      })
      .where(eq(documentRevisions.id, doc3Id));

    const transitionDestroyRes = await transitionPost(
      new Request(`http://localhost:3000/api/documents/${doc3Id}/transition`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          cookie: admin.cookie,
          origin: 'http://localhost:3000',
        },
        body: JSON.stringify({
          targetAction: 'DESTROY',
          comment: 'ทำลายผ่าน transition endpoint',
        }),
      }),
      { params: Promise.resolve({ id: doc3Id }) }
    );
    expect(transitionDestroyRes.status).toBe(200);
    const transitionDestroyBody = (await transitionDestroyRes.json()) as {
      document: { status: string; destructionNotes: string };
    };
    expect(transitionDestroyBody.document.status).toBe('DESTROYED');
    expect(transitionDestroyBody.document.destructionNotes).toBe('ทำลายผ่าน transition endpoint');
    expect(existsSync(doc3EncPath)).toBe(false);
  });

  it('supports Dynamic RBAC CRUD/reset, Admin Users CRUD, custom role assignment, password reset session revocation, and last-ADMIN/self protection', { timeout: 15000 }, async () => {
    const { db, admin, editor, viewer } = await setupAndAuthenticateUsers();

    // Create a draft authored by editor so editor has document history
    const draftId = await createAndUploadDraft(editor.cookie, {
      docNumber: 'QM-MGT-300',
      title: 'คู่มือทดสอบการห้ามลบผู้ใช้ที่มีประวัติ',
      docType: 'QM',
      category: 'Management',
      effectiveDate: '09/12/2569',
      nextReviewDate: '09/12/2570',
    });
    expect(draftId).toBeTruthy();

    // Non-admin blocked from admin endpoints (403)
    const nonAdminChecks = await Promise.all([
      usersGet(new Request('http://localhost:3000/api/admin/users', { headers: { cookie: editor.cookie } })),
      rolesGet(new Request('http://localhost:3000/api/admin/roles', { headers: { cookie: viewer.cookie } })),
      settingsGet(new Request('http://localhost:3000/api/settings', { headers: { cookie: editor.cookie } })),
      backupExportPost(
        new Request('http://localhost:3000/api/admin/backup/export', {
          method: 'POST',
          headers: { cookie: editor.cookie, origin: 'http://localhost:3000' },
        })
      ),
    ]);
    for (const res of nonAdminChecks) {
      expect(res.status).toBe(403);
    }

    // 1. Dynamic RBAC Roles CRUD
    const initialRolesRes = await rolesGet(
      new Request('http://localhost:3000/api/admin/roles', { headers: { cookie: admin.cookie } })
    );
    expect(initialRolesRes.status).toBe(200);
    const initialRolesBody = (await initialRolesRes.json()) as {
      roles: Array<{ code: string; isSystem: boolean; permissions: string[]; userCount: number }>;
      permissionCatalog: Array<{ code: string }>;
    };
    expect(initialRolesBody.roles.map((r) => r.code).sort()).toEqual([
      'ADMIN',
      'APPROVER',
      'EDITOR_REVIEWER',
      'VIEWER',
    ]);
    expect(initialRolesBody.permissionCatalog).toHaveLength(22);

    // Create custom role QA_INSPECTOR
    const createRoleRes = await rolesPost(
      new Request('http://localhost:3000/api/admin/roles', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          cookie: admin.cookie,
          origin: 'http://localhost:3000',
        },
        body: JSON.stringify({
          code: 'QA_INSPECTOR',
          name: 'ผู้ตรวจติดตามคุณภาพ',
          description: 'ตรวจสอบเอกสารและดู Audit Log',
          permissions: ['documents:view_active', 'documents:view_non_active', 'audit:view'],
        }),
      })
    );
    expect(createRoleRes.status).toBe(201);

    // Duplicate role code -> 409
    const dupRoleRes = await rolesPost(
      new Request('http://localhost:3000/api/admin/roles', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          cookie: admin.cookie,
          origin: 'http://localhost:3000',
        },
        body: JSON.stringify({
          code: 'QA_INSPECTOR',
          name: 'ซ้ำ',
          permissions: ['documents:view_active'],
        }),
      })
    );
    expect(dupRoleRes.status).toBe(409);

    // ADMIN lockout protection: cannot strip rbac:manage or users:manage from ADMIN
    const stripRbacRes = await rolePatch(
      new Request('http://localhost:3000/api/admin/roles/ADMIN', {
        method: 'PATCH',
        headers: {
          'content-type': 'application/json',
          cookie: admin.cookie,
          origin: 'http://localhost:3000',
        },
        body: JSON.stringify({
          permissions: ['documents:view_active', 'users:manage'],
        }),
      }),
      { params: Promise.resolve({ code: 'ADMIN' }) }
    );
    expect(stripRbacRes.status).toBe(400);

    const stripUsersManageRes = await rolePatch(
      new Request('http://localhost:3000/api/admin/roles/ADMIN', {
        method: 'PATCH',
        headers: {
          'content-type': 'application/json',
          cookie: admin.cookie,
          origin: 'http://localhost:3000',
        },
        body: JSON.stringify({
          permissions: ['documents:view_active', 'rbac:manage'],
        }),
      }),
      { params: Promise.resolve({ code: 'ADMIN' }) }
    );
    expect(stripUsersManageRes.status).toBe(400);

    // Cannot delete system role -> 400
    const deleteSystemRoleRes = await roleDelete(
      new Request('http://localhost:3000/api/admin/roles/VIEWER', {
        method: 'DELETE',
        headers: { cookie: admin.cookie, origin: 'http://localhost:3000' },
      }),
      { params: Promise.resolve({ code: 'VIEWER' }) }
    );
    expect(deleteSystemRoleRes.status).toBe(400);

    // Patch APPROVER role & reset back to default
    const patchApproverRes = await rolePatch(
      new Request('http://localhost:3000/api/admin/roles/APPROVER', {
        method: 'PATCH',
        headers: {
          'content-type': 'application/json',
          cookie: admin.cookie,
          origin: 'http://localhost:3000',
        },
        body: JSON.stringify({
          permissions: ['documents:view_active', 'documents:approve'],
        }),
      }),
      { params: Promise.resolve({ code: 'APPROVER' }) }
    );
    expect(patchApproverRes.status).toBe(200);

    const resetApproverRes = await roleResetPost(
      new Request('http://localhost:3000/api/admin/roles/APPROVER/reset', {
        method: 'POST',
        headers: { cookie: admin.cookie, origin: 'http://localhost:3000' },
      }),
      { params: Promise.resolve({ code: 'APPROVER' }) }
    );
    expect(resetApproverRes.status).toBe(200);
    const resetApproverBody = (await resetApproverRes.json()) as {
      role: { permissions: string[] };
    };
    expect(resetApproverBody.role.permissions).toEqual(DEFAULT_ROLE_PERMISSIONS.APPROVER);

    // Resetting custom role returns 400
    const resetCustomRes = await roleResetPost(
      new Request('http://localhost:3000/api/admin/roles/QA_INSPECTOR/reset', {
        method: 'POST',
        headers: { cookie: admin.cookie, origin: 'http://localhost:3000' },
      }),
      { params: Promise.resolve({ code: 'QA_INSPECTOR' }) }
    );
    expect(resetCustomRes.status).toBe(400);

    // 2. Admin Users CRUD + Custom Role Assignment + Last-Admin protection
    const unknownRoleUserRes = await usersPost(
      new Request('http://localhost:3000/api/admin/users', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          cookie: admin.cookie,
          origin: 'http://localhost:3000',
        },
        body: JSON.stringify({
          username: 'bad.role.user',
          fullName: 'Invalid Role User',
          role: 'NON_EXISTENT_ROLE',
          canDownload: false,
          password: 'TempPassword#1',
        }),
      })
    );
    expect(unknownRoleUserRes.status).toBe(400);

    const createCustomUserRes = await usersPost(
      new Request('http://localhost:3000/api/admin/users', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          cookie: admin.cookie,
          origin: 'http://localhost:3000',
        },
        body: JSON.stringify({
          username: 'qa.inspector1',
          fullName: 'คุณสมหมาย ตรวจคุณภาพ',
          email: 'qa1@docupulse.local',
          department: 'QA',
          role: 'QA_INSPECTOR',
          canDownload: true,
          password: 'InitialQaPass#1',
        }),
      })
    );
    expect(createCustomUserRes.status).toBe(201);

    // Duplicate username returns friendly Thai 409
    const dupUsernameRes = await usersPost(
      new Request('http://localhost:3000/api/admin/users', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          cookie: admin.cookie,
          origin: 'http://localhost:3000',
        },
        body: JSON.stringify({
          username: 'qa.inspector1',
          fullName: 'ชื่อซ้ำ',
          role: 'QA_INSPECTOR',
          canDownload: false,
          password: 'InitialQaPass#2',
        }),
      })
    );
    expect(dupUsernameRes.status).toBe(409);
    const dupUserErr = ((await dupUsernameRes.json()) as { error: string }).error;
    expect(dupUserErr).not.toMatch(/SQLITE|UNIQUE/i);
    const createCustomUserBody = (await createCustomUserRes.json()) as {
      user: {
        id: string;
        username: string;
        role: string;
        canDownload: boolean;
        mustChangePassword: boolean;
        passwordHash?: string;
      };
    };
    expect(createCustomUserBody.user.role).toBe('QA_INSPECTOR');
    expect(createCustomUserBody.user.mustChangePassword).toBe(true);
    expect(createCustomUserBody.user.passwordHash).toBeUndefined();
    const qaUserId = createCustomUserBody.user.id;

    // Cannot delete custom role QA_INSPECTOR while still assigned to user -> 409
    const deleteInUseRoleRes = await roleDelete(
      new Request('http://localhost:3000/api/admin/roles/QA_INSPECTOR', {
        method: 'DELETE',
        headers: { cookie: admin.cookie, origin: 'http://localhost:3000' },
      }),
      { params: Promise.resolve({ code: 'QA_INSPECTOR' }) }
    );
    expect(deleteInUseRoleRes.status).toBe(409);

    // New user logs in, changes password, creates an active session
    const qaLogin1 = await loginPost(
      new Request('http://localhost:3000/api/auth/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: 'http://localhost:3000' },
        body: JSON.stringify({ username: 'qa.inspector1', password: 'InitialQaPass#1' }),
      })
    );
    expect(qaLogin1.status).toBe(200);
    const qaCookie1 = qaLogin1.headers.get('set-cookie')!;

    // Admin resets password & updates department -> sets mustChangePassword=true and revokes qaCookie1 sessions
    const resetPwdRes = await userPatch(
      new Request(`http://localhost:3000/api/admin/users/${qaUserId}`, {
        method: 'PATCH',
        headers: {
          'content-type': 'application/json',
          cookie: admin.cookie,
          origin: 'http://localhost:3000',
        },
        body: JSON.stringify({
          department: 'Quality Assurance',
          canDownload: false,
          password: 'ResetQaPass#2026',
        }),
      }),
      { params: Promise.resolve({ id: qaUserId }) }
    );
    expect(resetPwdRes.status).toBe(200);
    const resetPwdBody = (await resetPwdRes.json()) as {
      user: { mustChangePassword: boolean; canDownload: boolean; department: string };
    };
    expect(resetPwdBody.user.mustChangePassword).toBe(true);
    expect(resetPwdBody.user.canDownload).toBe(false);
    expect(resetPwdBody.user.department).toBe('Quality Assurance');

    const qaSessionsAfterReset = await db
      .select()
      .from(sessions)
      .where(eq(sessions.userId, qaUserId));
    expect(qaSessionsAfterReset).toHaveLength(0);

    const [qaDbRow] = await db.select().from(users).where(eq(users.id, qaUserId));
    expect(qaDbRow?.passwordHash).toMatch(/^scrypt\$/);

    // GET /api/admin/users never leaks passwordHash
    const listUsersRes = await usersGet(
      new Request('http://localhost:3000/api/admin/users', { headers: { cookie: admin.cookie } })
    );
    expect(listUsersRes.status).toBe(200);
    const listUsersBody = (await listUsersRes.json()) as {
      users: Array<Record<string, unknown>>;
    };
    expect(listUsersBody.users.length).toBeGreaterThanOrEqual(5);
    for (const u of listUsersBody.users) {
      expect('passwordHash' in u).toBe(false);
    }

    // Verify old cookie fails after password reset and new password works with mustChangePassword=true
    const oldCookieCheck = await reviewDueGet(
      new Request('http://localhost:3000/api/review-due', { headers: { cookie: qaCookie1 } })
    );
    expect(oldCookieCheck.status).toBe(401);

    const qaLoginAfterReset = await loginPost(
      new Request('http://localhost:3000/api/auth/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: 'http://localhost:3000' },
        body: JSON.stringify({ username: 'qa.inspector1', password: 'ResetQaPass#2026' }),
      })
    );
    expect(qaLoginAfterReset.status).toBe(200);
    const qaLoginAfterBody = (await qaLoginAfterReset.json()) as {
      user: { mustChangePassword: boolean };
    };
    expect(qaLoginAfterBody.user.mustChangePassword).toBe(true);

    // Self & Last-ADMIN protections
    const selfDeleteRes = await userDelete(
      new Request(`http://localhost:3000/api/admin/users/${admin.user.id}`, {
        method: 'DELETE',
        headers: { cookie: admin.cookie, origin: 'http://localhost:3000' },
      }),
      { params: Promise.resolve({ id: admin.user.id }) }
    );
    expect(selfDeleteRes.status).toBe(400);

    const selfDeactivateRes = await userPatch(
      new Request(`http://localhost:3000/api/admin/users/${admin.user.id}`, {
        method: 'PATCH',
        headers: {
          'content-type': 'application/json',
          cookie: admin.cookie,
          origin: 'http://localhost:3000',
        },
        body: JSON.stringify({ isActive: false }),
      }),
      { params: Promise.resolve({ id: admin.user.id }) }
    );
    expect(selfDeactivateRes.status).toBe(400);

    const lastAdminDemoteRes = await userPatch(
      new Request(`http://localhost:3000/api/admin/users/${admin.user.id}`, {
        method: 'PATCH',
        headers: {
          'content-type': 'application/json',
          cookie: admin.cookie,
          origin: 'http://localhost:3000',
        },
        body: JSON.stringify({ role: 'VIEWER' }),
      }),
      { params: Promise.resolve({ id: admin.user.id }) }
    );
    expect(lastAdminDemoteRes.status).toBe(400);

    // Creating a 2nd active ADMIN allows deactivating/deleting that 2nd ADMIN while still protecting the 1st
    const secondAdminRes = await usersPost(
      new Request('http://localhost:3000/api/admin/users', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          cookie: admin.cookie,
          origin: 'http://localhost:3000',
        },
        body: JSON.stringify({
          username: 'admin.backup',
          fullName: 'Backup Admin',
          role: 'ADMIN',
          canDownload: true,
          password: 'BackupAdmin#2026',
        }),
      })
    );
    expect(secondAdminRes.status).toBe(201);
    const secondAdminId = ((await secondAdminRes.json()) as { user: { id: string } }).user.id;
    const deactivateSecondAdmin = await userPatch(
      new Request(`http://localhost:3000/api/admin/users/${secondAdminId}`, {
        method: 'PATCH',
        headers: {
          'content-type': 'application/json',
          cookie: admin.cookie,
          origin: 'http://localhost:3000',
        },
        body: JSON.stringify({ isActive: false }),
      }),
      { params: Promise.resolve({ id: secondAdminId }) }
    );
    expect(deactivateSecondAdmin.status).toBe(200);
    const deleteSecondAdmin = await userDelete(
      new Request(`http://localhost:3000/api/admin/users/${secondAdminId}`, {
        method: 'DELETE',
        headers: { cookie: admin.cookie, origin: 'http://localhost:3000' },
      }),
      { params: Promise.resolve({ id: secondAdminId }) }
    );
    expect(deleteSecondAdmin.status).toBe(200);

    // Deleting a user who already authored a document returns friendly Thai 409 instead of 500
    const deleteEditorWithHistory = await userDelete(
      new Request(`http://localhost:3000/api/admin/users/${editor.user.id}`, {
        method: 'DELETE',
        headers: { cookie: admin.cookie, origin: 'http://localhost:3000' },
      }),
      { params: Promise.resolve({ id: editor.user.id }) }
    );
    expect(deleteEditorWithHistory.status).toBe(409);

    // Delete unused qaUserId -> succeeds, then deleting QA_INSPECTOR role succeeds
    const deleteQaUserRes = await userDelete(
      new Request(`http://localhost:3000/api/admin/users/${qaUserId}`, {
        method: 'DELETE',
        headers: { cookie: admin.cookie, origin: 'http://localhost:3000' },
      }),
      { params: Promise.resolve({ id: qaUserId }) }
    );
    expect(deleteQaUserRes.status).toBe(200);

    const deleteCustomRoleRes = await roleDelete(
      new Request('http://localhost:3000/api/admin/roles/QA_INSPECTOR', {
        method: 'DELETE',
        headers: { cookie: admin.cookie, origin: 'http://localhost:3000' },
      }),
      { params: Promise.resolve({ code: 'QA_INSPECTOR' }) }
    );
    expect(deleteCustomRoleRes.status).toBe(200);

    const allAuditLogs = await db.select().from(auditLogs);
    const auditActions = new Set(allAuditLogs.map((l) => l.action));
    expect(auditActions.has('RBAC_ROLE_CREATED')).toBe(true);
    expect(auditActions.has('RBAC_ROLE_UPDATED')).toBe(true);
    expect(auditActions.has('RBAC_ROLE_RESET')).toBe(true);
    expect(auditActions.has('RBAC_ROLE_DELETED')).toBe(true);
    expect(auditActions.has('USER_CREATED')).toBe(true);
    expect(auditActions.has('USER_UPDATED')).toBe(true);
    expect(auditActions.has('USER_DELETED')).toBe(true);
    expect(qaCookie1).toBeTruthy();
  });

  it('supports Settings GET/PATCH and atomic VACUUM INTO zip backup excluding secrets', { timeout: 15000 }, async () => {
    const { dir, db, admin, editor } = await setupAndAuthenticateUsers();

    // Upload a file on a draft so backups/uploads contains a real encrypted .enc file
    const draftId = await createAndUploadDraft(editor.cookie, {
      docNumber: 'QM-MGT-301',
      title: 'คู่มือสำหรับการสำรองข้อมูล',
      docType: 'QM',
      category: 'Management',
      effectiveDate: '09/12/2569',
      nextReviewDate: '09/12/2570',
    });
    expect(draftId).toBeTruthy();

    // Settings GET & PATCH
    const settingsInitRes = await settingsGet(
      new Request('http://localhost:3000/api/settings', { headers: { cookie: admin.cookie } })
    );
    expect(settingsInitRes.status).toBe(200);

    const badSettingsRes = await settingsPatch(
      new Request('http://localhost:3000/api/settings', {
        method: 'PATCH',
        headers: {
          'content-type': 'application/json',
          cookie: admin.cookie,
          origin: 'http://localhost:3000',
        },
        body: JSON.stringify({ maxUploadSizeMb: 0 }),
      })
    );
    expect(badSettingsRes.status).toBe(400);

    const patchSettingsRes = await settingsPatch(
      new Request('http://localhost:3000/api/settings', {
        method: 'PATCH',
        headers: {
          'content-type': 'application/json',
          cookie: admin.cookie,
          origin: 'http://localhost:3000',
        },
        body: JSON.stringify({
          maxUploadSizeMb: 40,
          reviewReminderDays: [45, 14, 3],
          retentionYears: { QM: 10, PM: 5, WI: 5, SD: 5, FM: 4, Other: 3 },
        }),
      })
    );
    expect(patchSettingsRes.status).toBe(200);
    const updatedSettingsBody = (await patchSettingsRes.json()) as {
      settings: {
        maxUploadSizeMb: number;
        reviewReminderDays: number[];
        retentionYears: Record<string, number>;
      };
    };
    expect(updatedSettingsBody.settings.maxUploadSizeMb).toBe(40);
    expect(updatedSettingsBody.settings.reviewReminderDays).toEqual([45, 14, 3]);
    expect(updatedSettingsBody.settings.retentionYears.FM).toBe(4);

    // GET /api/settings/limits rejects unauthenticated (401) and serves customized operational limits to non-admin roles
    const limitsUnauthRes = await settingsLimitsGet(
      new Request('http://localhost:3000/api/settings/limits')
    );
    expect(limitsUnauthRes.status).toBe(401);

    const limitsEditorRes = await settingsLimitsGet(
      new Request('http://localhost:3000/api/settings/limits', {
        headers: { cookie: editor.cookie },
      })
    );
    expect(limitsEditorRes.status).toBe(200);
    expect(limitsEditorRes.headers.get('cache-control')).toBe('no-store');
    const limitsEditorBody = (await limitsEditorRes.json()) as {
      maxUploadSizeMb: number;
      reviewReminderDays: number[];
      retentionYears: Record<string, number>;
    };
    expect(limitsEditorBody.maxUploadSizeMb).toBe(40);
    expect(limitsEditorBody.reviewReminderDays).toEqual([45, 14, 3]);
    expect(limitsEditorBody.retentionYears.FM).toBe(4);

    // 4. Atomic ZIP Backup (direct & HTTP export)
    const directBackup = await createAtomicBackupArchive(dir);
    expect(directBackup.filename).toMatch(/^docupulse-backup-\d{8}-\d{6}\.zip$/);
    expect(sha256Hex(directBackup.zipBuffer)).toBe(directBackup.sha256);

    const httpBackupRes = await backupExportPost(
      new Request('http://localhost:3000/api/admin/backup/export', {
        method: 'POST',
        headers: { cookie: admin.cookie, origin: 'http://localhost:3000' },
      })
    );
    expect(httpBackupRes.status).toBe(200);
    expect(httpBackupRes.headers.get('content-type')).toBe('application/zip');
    expect(httpBackupRes.headers.get('cache-control')).toContain('no-store');
    expect(httpBackupRes.headers.get('content-disposition')).toMatch(
      /attachment; filename="docupulse-backup-\d{8}-\d{6}\.zip"/
    );

    const zipArrayBuf = await httpBackupRes.arrayBuffer();
    const unzipped = unzipSync(new Uint8Array(zipArrayBuf));
    const entryNames = Object.keys(unzipped);

    expect(entryNames).toContain('docupulse.db');
    expect(entryNames).toContain('manifest.json');
    expect(entryNames.some((n) => n.startsWith('uploads/') && n.endsWith('.enc'))).toBe(true);
    expect(entryNames.some((n) => n.includes('.env'))).toBe(false);

    // SQLite header & live queryability verification on extracted snapshot
    const dbBytes = Buffer.from(unzipped['docupulse.db']!);
    expect(dbBytes.subarray(0, 16).toString('utf8')).toBe('SQLite format 3\0');
    const restoredDbPath = path.join(dir, 'restored-check.db');
    writeFileSync(restoredDbPath, dbBytes);
    const { createClient } = await import('@libsql/client');
    const { pathToFileURL } = await import('node:url');
    const restoredClient = createClient({ url: pathToFileURL(restoredDbPath).href });
    try {
      const docCountRes = await restoredClient.execute(
        'SELECT COUNT(*) AS cnt FROM document_revisions;'
      );
      expect(Number(docCountRes.rows[0]?.cnt ?? 0)).toBeGreaterThanOrEqual(1);
    } finally {
      restoredClient.close();
    }

    // Manifest verification & zero secrets/encryption key leakage
    const manifestText = strFromU8(unzipped['manifest.json']!);
    expect(manifestText).not.toContain(TEST_ENCRYPTION_KEY);
    expect(manifestText).not.toContain('FILE_ENCRYPTION_KEY');

    const manifest = JSON.parse(manifestText) as {
      app: string;
      database: { file: string; sha256: string; sizeBytes: number };
      uploads: Array<{ file: string; sha256: string; sizeBytes: number }>;
    };
    expect(manifest.app).toBe('DocuPulse');
    expect(manifest.database.file).toBe('docupulse.db');
    expect(manifest.database.sha256).toBe(sha256Hex(dbBytes));
    expect(manifest.uploads.length).toBeGreaterThanOrEqual(1);
    for (const u of manifest.uploads) {
      const zipUploadBytes = Buffer.from(unzipped[u.file]!);
      expect(sha256Hex(zipUploadBytes)).toBe(u.sha256);
      const diskPath = path.join(dir, u.file);
      expect(readFileSync(diskPath).equals(zipUploadBytes)).toBe(true);
    }

    // No temp snapshot files left in backups/
    const backupDirFiles = readdirSync(path.join(dir, 'backups'));
    expect(backupDirFiles.filter((f) => f.includes('tmp'))).toHaveLength(0);

    const allAuditLogs = await db.select().from(auditLogs);
    const auditActions = new Set(allAuditLogs.map((l) => l.action));
    expect(auditActions.has('SETTINGS_UPDATED')).toBe(true);
    expect(auditActions.has('BACKUP_EXPORT')).toBe(true);
  });

  it('enforces CSRF same-origin on all mutating endpoints and returns plain Thai 500 JSON on unexpected DB failures', async () => {
    const { dir, admin } = await setupAndAuthenticateUsers();

    // Missing origin on mutating endpoints -> 403
    const csrfBlocked = await Promise.all([
      destroyPost(
        new Request('http://localhost:3000/api/documents/doc-1/destroy', {
          method: 'POST',
          headers: { cookie: admin.cookie },
        }),
        { params: Promise.resolve({ id: 'doc-1' }) }
      ),
      usersPost(
        new Request('http://localhost:3000/api/admin/users', {
          method: 'POST',
          headers: { cookie: admin.cookie, origin: 'https://evil.example' },
        })
      ),
      userPatch(
        new Request('http://localhost:3000/api/admin/users/u-1', {
          method: 'PATCH',
          headers: { cookie: admin.cookie },
        }),
        { params: Promise.resolve({ id: 'u-1' }) }
      ),
      userDelete(
        new Request('http://localhost:3000/api/admin/users/u-1', {
          method: 'DELETE',
          headers: { cookie: admin.cookie },
        }),
        { params: Promise.resolve({ id: 'u-1' }) }
      ),
      rolesPost(
        new Request('http://localhost:3000/api/admin/roles', {
          method: 'POST',
          headers: { cookie: admin.cookie },
        })
      ),
      rolePatch(
        new Request('http://localhost:3000/api/admin/roles/VIEWER', {
          method: 'PATCH',
          headers: { cookie: admin.cookie },
        }),
        { params: Promise.resolve({ code: 'VIEWER' }) }
      ),
      roleDelete(
        new Request('http://localhost:3000/api/admin/roles/VIEWER', {
          method: 'DELETE',
          headers: { cookie: admin.cookie },
        }),
        { params: Promise.resolve({ code: 'VIEWER' }) }
      ),
      roleResetPost(
        new Request('http://localhost:3000/api/admin/roles/VIEWER/reset', {
          method: 'POST',
          headers: { cookie: admin.cookie },
        }),
        { params: Promise.resolve({ code: 'VIEWER' }) }
      ),
      settingsPatch(
        new Request('http://localhost:3000/api/settings', {
          method: 'PATCH',
          headers: { cookie: admin.cookie },
        })
      ),
      backupExportPost(
        new Request('http://localhost:3000/api/admin/backup/export', {
          method: 'POST',
          headers: { cookie: admin.cookie },
        })
      ),
    ]);
    for (const res of csrfBlocked) {
      expect(res.status).toBe(403);
    }

    // Unexpected DB error returns plain Thai 500 JSON
    const blockingFile = path.join(dir, 'not-a-directory');
    writeFileSync(blockingFile, 'occupied');
    process.env.DATA_DIR = blockingFile;

    const failRoutes = await Promise.all([
      reviewDueGet(
        new Request('http://localhost:3000/api/review-due', { headers: { cookie: admin.cookie } })
      ),
      usersGet(
        new Request('http://localhost:3000/api/admin/users', { headers: { cookie: admin.cookie } })
      ),
      rolesGet(
        new Request('http://localhost:3000/api/admin/roles', { headers: { cookie: admin.cookie } })
      ),
      settingsGet(
        new Request('http://localhost:3000/api/settings', { headers: { cookie: admin.cookie } })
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
