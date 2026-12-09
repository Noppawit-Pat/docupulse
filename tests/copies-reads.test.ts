import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { eq } from 'drizzle-orm';
import { afterEach, describe, expect, it } from 'vitest';
import { POST as changePwdPost } from '../src/app/api/auth/change-password/route';
import { POST as loginPost } from '../src/app/api/auth/login/route';
import { PATCH as copyPatch } from '../src/app/api/copies/[id]/route';
import { GET as copiesGet, POST as copiesPost } from '../src/app/api/copies/route';
import { GET as documentsGet } from '../src/app/api/documents/route';
import { GET as readsGet, POST as readsPost } from '../src/app/api/reads/route';
import { closeDb, ensureDatabaseReady, getDb } from '../src/db';
import {
  auditLogs,
  controlledCopies,
  documentReadLogs,
  documentRevisions,
  roles,
  users,
} from '../src/db/schema';
import { seedInitialUsersIfEmpty } from '../src/db/seed';
import { formatBuddhistDate } from '../src/lib/dates';
import {
  createControlledCopy,
  listCopiesWithPreviousRecall,
  listReadLogs,
  recordDocumentRead,
  updateControlledCopy,
} from '../src/lib/copies-reads';
import { WorkflowError } from '../src/lib/workflow';

describe('controlled copies with recall reminder and read/acknowledge logs', () => {
  const dirs: string[] = [];
  const originalEnv = {
    DATA_DIR: process.env.DATA_DIR,
    SESSION_SECRET: process.env.SESSION_SECRET,
    COOKIE_SECURE: process.env.COOKIE_SECURE,
  };

  function makeTempDir(prefix = 'docupulse-t6-'): string {
    const dir = mkdtempSync(path.join(tmpdir(), prefix));
    dirs.push(dir);
    return dir;
  }

  async function setupAndAuthenticateUsers() {
    const dir = makeTempDir();
    process.env.DATA_DIR = dir;
    process.env.SESSION_SECRET =
      '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
    process.env.COOKIE_SECURE = 'false';

    await ensureDatabaseReady(dir);
    await seedInitialUsersIfEmpty(dir);

    const db = getDb(dir);
    // Assign distinct departments to users for read-log filtering tests
    await db.update(users).set({ department: 'Quality Assurance' }).where(eq(users.username, 'admin'));
    await db.update(users).set({ department: 'Chemistry' }).where(eq(users.username, 'editor'));
    await db.update(users).set({ department: 'Hematology' }).where(eq(users.username, 'viewer'));
    await db.update(users).set({ department: 'Management' }).where(eq(users.username, 'approver'));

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
          department: string | null;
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

    return { dir, db, admin, approver, editor, viewer };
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

  it('rejects controlled copies on non-ACTIVE revisions (DRAFT/CANCELLED) and enforces copies:manage', async () => {
    const { db, editor, viewer, approver } = await setupAndAuthenticateUsers();
    const nowIso = new Date().toISOString();

    await db.insert(documentRevisions).values([
      {
        id: 'rev-draft-1',
        docNumber: 'WI-CHE-101',
        title: 'คู่มือตรวจวิเคราะห์เคมีคลินิก (ร่าง)',
        revisionNo: '00',
        docType: 'WI',
        docSubtype: null,
        category: 'Chemistry',
        status: 'DRAFT',
        recordedById: editor.user.id,
        recordedByName: editor.user.fullName,
        recordedAt: nowIso,
        effectiveDate: '2026-12-09',
        nextReviewDate: '2027-12-09',
        lastEditedById: editor.user.id,
        lastEditedByName: editor.user.fullName,
        lastEditedAt: nowIso,
      },
      {
        id: 'rev-cancelled-1',
        docNumber: 'WI-CHE-102',
        title: 'คู่มือตรวจวิเคราะห์เก่า (ยกเลิก)',
        revisionNo: '00',
        docType: 'WI',
        docSubtype: null,
        category: 'Chemistry',
        status: 'CANCELLED',
        recordedById: editor.user.id,
        recordedByName: editor.user.fullName,
        recordedAt: nowIso,
        effectiveDate: '2025-12-09',
        nextReviewDate: '2026-12-09',
        lastEditedById: editor.user.id,
        lastEditedByName: editor.user.fullName,
        lastEditedAt: nowIso,
        cancelledAt: nowIso,
        cancelledById: editor.user.id,
      },
    ]);

    // Direct call rejects DRAFT
    await expect(
      createControlledCopy(
        {
          revisionId: 'rev-draft-1',
          copyNumber: 'CC-001',
          copyCount: 1,
          departmentOrLocation: 'Chemistry',
          recipientName: 'สมชาย ใจดี',
          copiedAt: '09/12/2569',
        },
        {
          ...editor.user,
          roleName: 'Editor',
          email: null,
          canDownload: true,
          isActive: true,
          mustChangePassword: false,
          permissions: ['copies:manage'],
        }
      )
    ).rejects.toMatchObject({
      name: 'WorkflowError',
      status: 400,
    });

    // POST /api/copies rejects DRAFT with friendly Thai error
    const draftRes = await copiesPost(
      new Request('http://localhost:3000/api/copies', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          cookie: editor.cookie,
          origin: 'http://localhost:3000',
        },
        body: JSON.stringify({
          revisionId: 'rev-draft-1',
          copyNumber: 'CC-001',
          copyCount: 1,
          departmentOrLocation: 'Chemistry',
          recipientName: 'สมชาย ใจดี',
          copiedAt: '09/12/2569',
        }),
      })
    );
    expect(draftRes.status).toBe(400);
    expect(draftRes.headers.get('cache-control')).toBe('no-store');
    const draftBody = (await draftRes.json()) as { error: string };
    expect(draftBody.error).toContain('ACTIVE');

    // POST /api/copies rejects CANCELLED with friendly Thai error
    const cancelledRes = await copiesPost(
      new Request('http://localhost:3000/api/copies', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          cookie: editor.cookie,
          origin: 'http://localhost:3000',
        },
        body: JSON.stringify({
          revisionId: 'rev-cancelled-1',
          copyNumber: 'CC-002',
          copyCount: 1,
          departmentOrLocation: 'Chemistry',
          recipientName: 'สมหญิง รักงาน',
          copiedAt: '09/12/2569',
        }),
      })
    );
    expect(cancelledRes.status).toBe(400);
    const cancelledBody = (await cancelledRes.json()) as { error: string };
    expect(cancelledBody.error).toContain('ACTIVE');

    // VIEWER and APPROVER cannot create or list copies (no copies:manage)
    for (const userCookie of [viewer.cookie, approver.cookie]) {
      const getForbidden = await copiesGet(
        new Request('http://localhost:3000/api/copies', { headers: { cookie: userCookie } })
      );
      expect(getForbidden.status).toBe(403);

      const postForbidden = await copiesPost(
        new Request('http://localhost:3000/api/copies', {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            cookie: userCookie,
            origin: 'http://localhost:3000',
          },
          body: JSON.stringify({
            revisionId: 'rev-draft-1',
            copyNumber: 'CC-003',
            copyCount: 1,
            departmentOrLocation: 'Chemistry',
            recipientName: 'Test',
            copiedAt: '09/12/2569',
          }),
        })
      );
      expect(postForbidden.status).toBe(403);
    }

    // Invalid Zod payload produces clean Thai error (no raw Zod prefixes)
    const invalidRes = await copiesPost(
      new Request('http://localhost:3000/api/copies', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          cookie: editor.cookie,
          origin: 'http://localhost:3000',
        },
        body: JSON.stringify({
          revisionId: 'rev-draft-1',
          copyNumber: '',
          copyCount: 0,
          departmentOrLocation: '',
          recipientName: '',
          copiedAt: '29/02/2569',
        }),
      })
    );
    expect(invalidRes.status).toBe(400);
    const invalidBody = (await invalidRes.json()) as { error: string };
    expect(invalidBody.error).toContain('กรุณาระบุเลขที่สำเนา');
    expect(invalidBody.error).toContain('รูปแบบวันที่ทำสำเนาไม่ถูกต้อง');
  });

  it('surfaces pendingRecallDepartments for Rev 01 from cancelled Rev 00 copies, clears upon replacement, supports PATCH /api/copies/[id], and feeds Master List', async () => {
    const { db, editor, admin, viewer } = await setupAndAuthenticateUsers();
    const nowIso = new Date().toISOString();

    await db.insert(documentRevisions).values([
      {
        id: 'rev-00',
        docNumber: 'PM-LAB-010',
        title: 'ระเบียบปฏิบัติการควบคุมเอกสาร',
        revisionNo: '00',
        docType: 'PM',
        docSubtype: null,
        category: 'Management',
        status: 'CANCELLED',
        recordedById: editor.user.id,
        recordedByName: editor.user.fullName,
        recordedAt: nowIso,
        effectiveDate: '2025-01-10',
        nextReviewDate: '2026-01-10',
        lastEditedById: editor.user.id,
        lastEditedByName: editor.user.fullName,
        lastEditedAt: nowIso,
        cancelledAt: nowIso,
        cancelledById: admin.user.id,
      },
      {
        id: 'rev-01',
        docNumber: 'PM-LAB-010',
        title: 'ระเบียบปฏิบัติการควบคุมเอกสาร (ฉบับปรับปรุง)',
        revisionNo: '01',
        docType: 'PM',
        docSubtype: null,
        category: 'Management',
        status: 'ACTIVE',
        recordedById: editor.user.id,
        recordedByName: editor.user.fullName,
        recordedAt: nowIso,
        effectiveDate: '2026-12-09',
        nextReviewDate: '2027-12-09',
        lastEditedById: editor.user.id,
        lastEditedByName: editor.user.fullName,
        lastEditedAt: nowIso,
        previousRevisionId: 'rev-00',
      },
    ]);

    // Prior Rev 00 had inactive copies for Chemistry and Hematology (deactivated during publish)
    await db.insert(controlledCopies).values([
      {
        id: 'old-copy-chem',
        revisionId: 'rev-00',
        copyNumber: 'CC-00-01',
        copyCount: 2,
        departmentOrLocation: 'Chemistry',
        recipientName: 'หัวหน้าแผนกเคมีคลินิก',
        copiedAt: '2025-01-10',
        recordedById: editor.user.id,
        notes: 'ชุดประจำจุดตรวจ',
        isActive: false,
        createdAt: nowIso,
      },
      {
        id: 'old-copy-hema',
        revisionId: 'rev-00',
        copyNumber: 'CC-00-02',
        copyCount: 1,
        departmentOrLocation: 'Hematology',
        recipientName: 'หัวหน้าแผนกโลหิตวิทยา',
        copiedAt: '2025-01-10',
        recordedById: editor.user.id,
        notes: null,
        isActive: false,
        createdAt: nowIso,
      },
    ]);

    // 1. Recall reminder lists both Chemistry and Hematology for Rev 01
    const initialList = await listCopiesWithPreviousRecall();
    expect(initialList.pendingRecallDepartments).toEqual(['Chemistry', 'Hematology']);
    expect(initialList.pendingRecallReminders).toHaveLength(1);
    expect(initialList.pendingRecallReminders[0]).toMatchObject({
      revisionId: 'rev-01',
      docNumber: 'PM-LAB-010',
      revisionNo: '01',
      previousRevisionId: 'rev-00',
      previousRevisionNo: '00',
      pendingRecallDepartments: ['Chemistry', 'Hematology'],
    });
    expect(initialList.pendingRecallReminders[0]!.previousCopies).toHaveLength(2);

    // Also verify via GET /api/copies
    const getCopiesRes = await copiesGet(
      new Request('http://localhost:3000/api/copies?docNumber=PM-LAB-010', {
        headers: { cookie: editor.cookie },
      })
    );
    expect(getCopiesRes.status).toBe(200);
    expect(getCopiesRes.headers.get('cache-control')).toBe('no-store');
    const getCopiesJson = (await getCopiesRes.json()) as Awaited<
      ReturnType<typeof listCopiesWithPreviousRecall>
    >;
    expect(getCopiesJson.pendingRecallDepartments).toEqual(['Chemistry', 'Hematology']);

    // 2. Log replacement Chemistry copy on Rev 01 via POST /api/copies
    const createChemRes = await copiesPost(
      new Request('http://localhost:3000/api/copies', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          cookie: editor.cookie,
          origin: 'http://localhost:3000',
        },
        body: JSON.stringify({
          revisionId: 'rev-01',
          copyNumber: 'CC-01-01',
          copyCount: 2,
          departmentOrLocation: 'Chemistry',
          recipientName: 'หัวหน้าแผนกเคมีคลินิก',
          copiedAt: '09/12/2569',
          notes: 'ทดแทนฉบับ Rev 00',
        }),
      })
    );
    expect(createChemRes.status).toBe(201);
    const createdChemJson = (await createChemRes.json()) as {
      copy: {
        id: string;
        copiedAt: string;
        copiedAtTh: string;
        isActive: boolean;
        departmentOrLocation: string;
      };
    };
    const chemCopyId = createdChemJson.copy.id;
    expect(createdChemJson.copy.copiedAt).toBe('2026-12-09');
    expect(createdChemJson.copy.copiedAtTh).toBe('09/12/2569');
    expect(createdChemJson.copy.isActive).toBe(true);

    // 3. Chemistry disappears from pendingRecallDepartments; Hematology remains
    const afterChem = await listCopiesWithPreviousRecall({ revisionId: 'rev-01' });
    expect(afterChem.pendingRecallDepartments).toEqual(['Hematology']);
    expect(afterChem.pendingRecallReminders[0]!.pendingRecallDepartments).toEqual(['Hematology']);

    // Master List shows Chemistry in copyDepartments for Rev 01
    const masterListRes = await documentsGet(
      new Request('http://localhost:3000/api/documents?mode=master-list&q=PM-LAB-010', {
        headers: { cookie: viewer.cookie },
      })
    );
    expect(masterListRes.status).toBe(200);
    const masterListJson = (await masterListRes.json()) as {
      items: Array<{ id: string; copyDepartments: string[] }>;
    };
    expect(masterListJson.items[0]?.copyDepartments).toEqual(['Chemistry']);

    // 4. PATCH /api/copies/[id] updates copy details and deactivates Chemistry copy -> Chemistry reappears in recall!
    const patchDeactivateRes = await copyPatch(
      new Request(`http://localhost:3000/api/copies/${chemCopyId}`, {
        method: 'PATCH',
        headers: {
          'content-type': 'application/json',
          cookie: admin.cookie,
          origin: 'http://localhost:3000',
        },
        body: JSON.stringify({
          copyCount: 3,
          recipientName: 'ผู้รับสำเนาใหม่',
          isActive: false,
          notes: 'เรียกคืนชั่วคราว',
        }),
      }),
      { params: Promise.resolve({ id: chemCopyId }) }
    );
    expect(patchDeactivateRes.status).toBe(200);
    expect(patchDeactivateRes.headers.get('cache-control')).toBe('no-store');
    const patchedJson = (await patchDeactivateRes.json()) as {
      copy: { copyCount: number; recipientName: string; isActive: boolean; notes: string | null };
    };
    expect(patchedJson.copy).toMatchObject({
      copyCount: 3,
      recipientName: 'ผู้รับสำเนาใหม่',
      isActive: false,
      notes: 'เรียกคืนชั่วคราว',
    });

    const afterDeactivate = await listCopiesWithPreviousRecall({ revisionId: 'rev-01' });
    expect(afterDeactivate.pendingRecallDepartments).toEqual(['Chemistry', 'Hematology']);

    // Reactivate Chemistry copy & add Hematology copy -> pendingRecallReminders becomes empty
    const reactivateRes = await copyPatch(
      new Request(`http://localhost:3000/api/copies/${chemCopyId}`, {
        method: 'PATCH',
        headers: {
          'content-type': 'application/json',
          cookie: editor.cookie,
          origin: 'http://localhost:3000',
        },
        body: JSON.stringify({ isActive: true }),
      }),
      { params: Promise.resolve({ id: chemCopyId }) }
    );
    expect(reactivateRes.status).toBe(200);

    const createHemaRes = await copiesPost(
      new Request('http://localhost:3000/api/copies', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          cookie: editor.cookie,
          origin: 'http://localhost:3000',
        },
        body: JSON.stringify({
          revisionId: 'rev-01',
          copyNumber: 'CC-01-02',
          copyCount: 1,
          departmentOrLocation: 'Hematology',
          recipientName: 'หัวหน้าแผนกโลหิตวิทยา',
          copiedAt: '09/12/2569',
        }),
      })
    );
    expect(createHemaRes.status).toBe(201);

    const allReplaced = await listCopiesWithPreviousRecall({ revisionId: 'rev-01' });
    expect(allReplaced.pendingRecallDepartments).toEqual([]);
    expect(allReplaced.pendingRecallReminders).toEqual([]);

    // Cannot reactivate a copy belonging to a CANCELLED revision
    const reactivateOldRes = await copyPatch(
      new Request('http://localhost:3000/api/copies/old-copy-chem', {
        method: 'PATCH',
        headers: {
          'content-type': 'application/json',
          cookie: admin.cookie,
          origin: 'http://localhost:3000',
        },
        body: JSON.stringify({ isActive: true }),
      }),
      { params: Promise.resolve({ id: 'old-copy-chem' }) }
    );
    expect(reactivateOldRes.status).toBe(400);

    // Audit logs recorded create and update
    const copyAudits = await db
      .select()
      .from(auditLogs)
      .where(eq(auditLogs.entityType, 'CONTROLLED_COPY'));
    expect(copyAudits.length).toBeGreaterThanOrEqual(4);

    // Search & filter copies via GET /api/copies
    const filteredCopiesRes = await copiesGet(
      new Request('http://localhost:3000/api/copies?q=09/12/2569&department=Chemistry&isActive=true', {
        headers: { cookie: editor.cookie },
      })
    );
    expect(filteredCopiesRes.status).toBe(200);
    const filteredJson = (await filteredCopiesRes.json()) as {
      items: Array<{ id: string; departmentOrLocation: string }>;
      total: number;
    };
    expect(filteredJson.total).toBe(1);
    expect(filteredJson.items[0]!.id).toBe(chemCopyId);

    // Unknown copy id returns 404
    const notFoundPatch = await copyPatch(
      new Request('http://localhost:3000/api/copies/non-existent-copy', {
        method: 'PATCH',
        headers: {
          'content-type': 'application/json',
          cookie: editor.cookie,
          origin: 'http://localhost:3000',
        },
        body: JSON.stringify({ notes: 'test' }),
      }),
      { params: Promise.resolve({ id: 'non-existent-copy' }) }
    );
    expect(notFoundPatch.status).toBe(404);
  });

  it('records VIEW and ACKNOWLEDGE read logs, writes audit_logs on ACKNOWLEDGE, enforces VIEWER active-only (403) and DESTROYED (410), and scopes GET /api/reads', async () => {
    const { db, editor, viewer, approver } = await setupAndAuthenticateUsers();
    const nowIso = new Date().toISOString();
    const todayBe = formatBuddhistDate(nowIso);

    await db.insert(documentRevisions).values([
      {
        id: 'doc-active',
        docNumber: 'SD-MIC-001',
        title: 'มาตรฐานการเพาะเชื้อจุลชีววิทยา',
        revisionNo: '00',
        docType: 'SD',
        docSubtype: 'SD',
        category: 'Microbiology',
        status: 'ACTIVE',
        recordedById: editor.user.id,
        recordedByName: editor.user.fullName,
        recordedAt: nowIso,
        effectiveDate: '2026-12-01',
        nextReviewDate: '2027-12-01',
        lastEditedById: editor.user.id,
        lastEditedByName: editor.user.fullName,
        lastEditedAt: nowIso,
      },
      {
        id: 'doc-draft',
        docNumber: 'SD-MIC-002',
        title: 'เอกสารร่างจุลชีววิทยา',
        revisionNo: '00',
        docType: 'SD',
        docSubtype: 'SD',
        category: 'Microbiology',
        status: 'DRAFT',
        recordedById: editor.user.id,
        recordedByName: editor.user.fullName,
        recordedAt: nowIso,
        effectiveDate: '2026-12-01',
        nextReviewDate: '2027-12-01',
        lastEditedById: editor.user.id,
        lastEditedByName: editor.user.fullName,
        lastEditedAt: nowIso,
      },
      {
        id: 'doc-destroyed',
        docNumber: 'SD-MIC-003',
        title: 'เอกสารที่ทำลายแล้ว',
        revisionNo: '00',
        docType: 'SD',
        docSubtype: 'SD',
        category: 'Microbiology',
        status: 'DESTROYED',
        recordedById: editor.user.id,
        recordedByName: editor.user.fullName,
        recordedAt: nowIso,
        effectiveDate: '2020-01-01',
        nextReviewDate: '2021-01-01',
        lastEditedById: editor.user.id,
        lastEditedByName: editor.user.fullName,
        lastEditedAt: nowIso,
        cancelledAt: '2021-01-01T00:00:00.000Z',
        cancelledById: editor.user.id,
        destroyedAt: nowIso,
        destroyedById: editor.user.id,
        destructionNotes: 'ครบกำหนดทำลาย',
      },
    ]);

    // 1. VIEWER records ACKNOWLEDGE on ACTIVE doc
    const viewerAckRes = await readsPost(
      new Request('http://localhost:3000/api/reads', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          cookie: viewer.cookie,
          origin: 'http://localhost:3000',
        },
        body: JSON.stringify({ revisionId: 'doc-active', actionType: 'ACKNOWLEDGE' }),
      })
    );
    expect(viewerAckRes.status).toBe(201);
    expect(viewerAckRes.headers.get('cache-control')).toBe('no-store');
    const viewerAckJson = (await viewerAckRes.json()) as {
      log: {
        id: string;
        userId: string;
        userName: string;
        department: string | null;
        actionType: string;
        readAtTh: string;
      };
    };
    expect(viewerAckJson.log).toMatchObject({
      userId: viewer.user.id,
      userName: viewer.user.fullName,
      department: 'Hematology',
      actionType: 'ACKNOWLEDGE',
    });
    expect(viewerAckJson.log.readAtTh).toContain(todayBe);

    // Audit log written on ACKNOWLEDGE
    const ackAudits = await db
      .select()
      .from(auditLogs)
      .where(eq(auditLogs.action, 'DOCUMENT_ACKNOWLEDGE'));
    expect(ackAudits).toHaveLength(1);
    expect(ackAudits[0]!.actorId).toBe(viewer.user.id);
    expect(ackAudits[0]!.entityId).toBe('doc-active');

    // 2. EDITOR_REVIEWER records VIEW on ACTIVE doc (no ACKNOWLEDGE audit log added)
    const editorViewRes = await readsPost(
      new Request('http://localhost:3000/api/reads', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          cookie: editor.cookie,
          origin: 'http://localhost:3000',
        },
        body: JSON.stringify({ revisionId: 'doc-active', actionType: 'VIEW' }),
      })
    );
    expect(editorViewRes.status).toBe(201);
    const ackAuditsAfterView = await db
      .select()
      .from(auditLogs)
      .where(eq(auditLogs.action, 'DOCUMENT_ACKNOWLEDGE'));
    expect(ackAuditsAfterView).toHaveLength(1);

    // 3. VIEWER gets 403 on non-ACTIVE (DRAFT) doc
    const viewerDraftRes = await readsPost(
      new Request('http://localhost:3000/api/reads', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          cookie: viewer.cookie,
          origin: 'http://localhost:3000',
        },
        body: JSON.stringify({ revisionId: 'doc-draft', actionType: 'ACKNOWLEDGE' }),
      })
    );
    expect(viewerDraftRes.status).toBe(403);

    // 4. Both VIEWER and EDITOR_REVIEWER get 410 Gone on DESTROYED doc
    for (const cookie of [viewer.cookie, editor.cookie]) {
      const destroyedRes = await readsPost(
        new Request('http://localhost:3000/api/reads', {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            cookie,
            origin: 'http://localhost:3000',
          },
          body: JSON.stringify({ revisionId: 'doc-destroyed', actionType: 'VIEW' }),
        })
      );
      expect(destroyedRes.status).toBe(410);
    }

    // Direct call throws WorkflowError(410) on DESTROYED
    await expect(
      recordDocumentRead(
        'doc-destroyed',
        {
          ...editor.user,
          roleName: 'Editor',
          email: null,
          canDownload: true,
          isActive: true,
          mustChangePassword: false,
          permissions: ['documents:view_active', 'documents:view_non_active'],
        },
        'ACKNOWLEDGE'
      )
    ).rejects.toBeInstanceOf(WorkflowError);

    // 5. GET /api/reads scoping: VIEWER sees only their own logs (even if passing userId query param)
    const viewerReadsRes = await readsGet(
      new Request(`http://localhost:3000/api/reads?userId=${editor.user.id}`, {
        headers: { cookie: viewer.cookie },
      })
    );
    expect(viewerReadsRes.status).toBe(200);
    expect(viewerReadsRes.headers.get('cache-control')).toBe('no-store');
    const viewerReadsJson = (await viewerReadsRes.json()) as {
      items: Array<{ userId: string; actionType: string }>;
      total: number;
    };
    expect(viewerReadsJson.total).toBe(1);
    expect(viewerReadsJson.items.every((item) => item.userId === viewer.user.id)).toBe(true);

    // EDITOR_REVIEWER and APPROVER (reads:view_all) see all logs and can filter
    const editorReadsRes = await readsGet(
      new Request('http://localhost:3000/api/reads', {
        headers: { cookie: editor.cookie },
      })
    );
    expect(editorReadsRes.status).toBe(200);
    const editorReadsJson = (await editorReadsRes.json()) as {
      items: Array<{ userId: string; actionType: string; department: string | null }>;
      total: number;
    };
    expect(editorReadsJson.total).toBe(2);

    // Filter by revisionId, docNumber, actionType, department, date (BE), q
    const filteredByActionAndDept = await readsGet(
      new Request(
        `http://localhost:3000/api/reads?revisionId=doc-active&docNumber=SD-MIC-001&actionType=ACKNOWLEDGE&department=Hematology&date=${encodeURIComponent(todayBe)}&q=${encodeURIComponent('เพาะเชื้อ')}`,
        { headers: { cookie: approver.cookie } }
      )
    );
    expect(filteredByActionAndDept.status).toBe(200);
    const filteredJson = (await filteredByActionAndDept.json()) as {
      items: Array<{ userId: string; actionType: string }>;
      total: number;
    };
    expect(filteredJson.total).toBe(1);
    expect(filteredJson.items[0]!.userId).toBe(viewer.user.id);

    // Direct listReadLogs call with date filter
    const directReads = await listReadLogs({ actionType: 'VIEW', date: todayBe });
    expect(directReads.total).toBe(1);
    expect(directReads.items[0]!.userId).toBe(editor.user.id);

    // Verify DB row persisted
    const persisted = await db.select().from(documentReadLogs);
    expect(persisted).toHaveLength(2);
  });

  it('enforces CSRF same-origin on mutating routes and returns plain Thai 500 JSON on unexpected DB failures', async () => {
    const { dir, admin } = await setupAndAuthenticateUsers();

    // Missing origin -> 403 CSRF
    const csrfCopiesPost = await copiesPost(
      new Request('http://localhost:3000/api/copies', {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie: admin.cookie },
        body: JSON.stringify({}),
      })
    );
    expect(csrfCopiesPost.status).toBe(403);

    const csrfCopyPatch = await copyPatch(
      new Request('http://localhost:3000/api/copies/copy-1', {
        method: 'PATCH',
        headers: {
          'content-type': 'application/json',
          cookie: admin.cookie,
          origin: 'https://evil.example',
        },
        body: JSON.stringify({ isActive: false }),
      }),
      { params: Promise.resolve({ id: 'copy-1' }) }
    );
    expect(csrfCopyPatch.status).toBe(403);

    const csrfReadsPost = await readsPost(
      new Request('http://localhost:3000/api/reads', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          cookie: admin.cookie,
          origin: 'https://evil.example',
        },
        body: JSON.stringify({ revisionId: 'doc-1', actionType: 'VIEW' }),
      })
    );
    expect(csrfReadsPost.status).toBe(403);

    // Break DATA_DIR so DB initialization throws an unexpected error -> plain Thai 500
    const blockingFile = path.join(dir, 'not-a-directory');
    writeFileSync(blockingFile, 'occupied');
    process.env.DATA_DIR = blockingFile;

    const responses = await Promise.all([
      copiesGet(new Request('http://localhost:3000/api/copies', { headers: { cookie: admin.cookie } })),
      copiesPost(
        new Request('http://localhost:3000/api/copies', {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            cookie: admin.cookie,
            origin: 'http://localhost:3000',
          },
          body: JSON.stringify({
            revisionId: 'doc-1',
            copyNumber: 'CC-1',
            copyCount: 1,
            departmentOrLocation: 'Chemistry',
            recipientName: 'Tester',
            copiedAt: '09/12/2569',
          }),
        })
      ),
      copyPatch(
        new Request('http://localhost:3000/api/copies/copy-1', {
          method: 'PATCH',
          headers: {
            'content-type': 'application/json',
            cookie: admin.cookie,
            origin: 'http://localhost:3000',
          },
          body: JSON.stringify({ isActive: false }),
        }),
        { params: Promise.resolve({ id: 'copy-1' }) }
      ),
      readsGet(new Request('http://localhost:3000/api/reads', { headers: { cookie: admin.cookie } })),
      readsPost(
        new Request('http://localhost:3000/api/reads', {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            cookie: admin.cookie,
            origin: 'http://localhost:3000',
          },
          body: JSON.stringify({ revisionId: 'doc-1', actionType: 'ACKNOWLEDGE' }),
        })
      ),
    ]);

    for (const res of responses) {
      expect(res.status).toBe(500);
      expect(res.headers.get('cache-control')).toBe('no-store');
      const body = (await res.json()) as { error: string };
      expect(body.error).toBe('เกิดข้อผิดพลาดภายในระบบ กรุณาลองใหม่อีกครั้ง');
      expect(body.error).not.toMatch(/SQL|EEXIST|ENOTDIR|Error:|stack/i);
    }
  });

  it('denies (403) custom role with only documents:view_non_active when recording read on an ACTIVE document', async () => {
    const { db, editor, approver } = await setupAndAuthenticateUsers();
    const nowIso = new Date().toISOString();

    await db.insert(documentRevisions).values([
      {
        id: 'doc-active-rbac',
        docNumber: 'WI-RBAC-001',
        title: 'เอกสารใช้งานจริง',
        revisionNo: '00',
        docType: 'WI',
        docSubtype: null,
        category: 'Chemistry',
        status: 'ACTIVE',
        recordedById: editor.user.id,
        recordedByName: editor.user.fullName,
        recordedAt: nowIso,
        effectiveDate: '2026-12-09',
        nextReviewDate: '2027-12-09',
        lastEditedById: editor.user.id,
        lastEditedByName: editor.user.fullName,
        lastEditedAt: nowIso,
      },
      {
        id: 'doc-draft-rbac',
        docNumber: 'WI-RBAC-002',
        title: 'เอกสารฉบับร่าง',
        revisionNo: '00',
        docType: 'WI',
        docSubtype: null,
        category: 'Chemistry',
        status: 'DRAFT',
        recordedById: editor.user.id,
        recordedByName: editor.user.fullName,
        recordedAt: nowIso,
        effectiveDate: '2026-12-09',
        nextReviewDate: '2027-12-09',
        lastEditedById: editor.user.id,
        lastEditedByName: editor.user.fullName,
        lastEditedAt: nowIso,
      },
    ]);

    // Custom role holding ONLY documents:view_non_active (without documents:view_active)
    await db.insert(roles).values({
      code: 'NON_ACTIVE_ONLY',
      name: 'Non-Active Reviewer Only',
      description: 'Custom role without documents:view_active',
      isSystem: false,
      permissionsJson: JSON.stringify(['documents:view_non_active']),
      createdAt: nowIso,
      updatedAt: nowIso,
    });
    await db.update(users).set({ role: 'NON_ACTIVE_ONLY' }).where(eq(users.id, approver.user.id));

    // Direct call denied (403) on ACTIVE
    await expect(
      recordDocumentRead(
        'doc-active-rbac',
        {
          ...approver.user,
          role: 'NON_ACTIVE_ONLY',
          roleName: 'Non-Active Reviewer Only',
          email: null,
          canDownload: false,
          isActive: true,
          mustChangePassword: false,
          permissions: ['documents:view_non_active'],
        },
        'VIEW'
      )
    ).rejects.toMatchObject({ name: 'WorkflowError', status: 403 });

    // POST /api/reads denied (403) on ACTIVE
    const activeDeniedRes = await readsPost(
      new Request('http://localhost:3000/api/reads', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          cookie: approver.cookie,
          origin: 'http://localhost:3000',
        },
        body: JSON.stringify({ revisionId: 'doc-active-rbac', actionType: 'ACKNOWLEDGE' }),
      })
    );
    expect(activeDeniedRes.status).toBe(403);

    // POST /api/reads allowed (201) on DRAFT since custom role holds documents:view_non_active
    const draftAllowedRes = await readsPost(
      new Request('http://localhost:3000/api/reads', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          cookie: approver.cookie,
          origin: 'http://localhost:3000',
        },
        body: JSON.stringify({ revisionId: 'doc-draft-rbac', actionType: 'VIEW' }),
      })
    );
    expect(draftAllowedRes.status).toBe(201);
  });

  it('matches Asia/Bangkok calendar boundaries for late-UTC readAt timestamps in listReadLogs q date search', async () => {
    const { db, editor } = await setupAndAuthenticateUsers();
    const nowIso = new Date().toISOString();

    await db.insert(documentRevisions).values({
      id: 'doc-tz-1',
      docNumber: 'QM-TZ-001',
      title: 'เอกสารทดสอบเขตเวลา',
      revisionNo: '00',
      docType: 'QM',
      docSubtype: null,
      category: 'Management',
      status: 'ACTIVE',
      recordedById: editor.user.id,
      recordedByName: editor.user.fullName,
      recordedAt: nowIso,
      effectiveDate: '2026-12-09',
      nextReviewDate: '2027-12-09',
      lastEditedById: editor.user.id,
      lastEditedByName: editor.user.fullName,
      lastEditedAt: nowIso,
    });

    // 2026-12-08T18:30:00.000Z == 2026-12-09 01:30 Asia/Bangkok == 09/12/2569 01:30
    await db.insert(documentReadLogs).values({
      id: 'read-tz-1',
      revisionId: 'doc-tz-1',
      userId: editor.user.id,
      userName: editor.user.fullName,
      department: 'Chemistry',
      actionType: 'ACKNOWLEDGE',
      readAt: '2026-12-08T18:30:00.000Z',
    });

    const matchBangkokDay = await listReadLogs({ q: '09/12/2569' });
    expect(matchBangkokDay.total).toBe(1);
    expect(matchBangkokDay.items[0]!.id).toBe('read-tz-1');
    expect(matchBangkokDay.items[0]!.readAtTh).toBe('09/12/2569 01:30');

    const noMatchPreviousUtcDay = await listReadLogs({ q: '08/12/2569' });
    expect(noMatchPreviousUtcDay.total).toBe(0);

    const apiMatchRes = await readsGet(
      new Request(`http://localhost:3000/api/reads?q=${encodeURIComponent('09/12/2569')}`, {
        headers: { cookie: editor.cookie },
      })
    );
    expect(apiMatchRes.status).toBe(200);
    const apiMatchJson = (await apiMatchRes.json()) as { total: number; items: Array<{ id: string }> };
    expect(apiMatchJson.total).toBe(1);
    expect(apiMatchJson.items[0]!.id).toBe('read-tz-1');

    const apiNoMatchRes = await readsGet(
      new Request(`http://localhost:3000/api/reads?q=${encodeURIComponent('08/12/2569')}`, {
        headers: { cookie: editor.cookie },
      })
    );
    expect(apiNoMatchRes.status).toBe(200);
    const apiNoMatchJson = (await apiNoMatchRes.json()) as { total: number };
    expect(apiNoMatchJson.total).toBe(0);
  });
});
