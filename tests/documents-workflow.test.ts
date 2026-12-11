import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { eq } from 'drizzle-orm';
import { afterEach, describe, expect, it } from 'vitest';
import { POST as changePwdPost } from '../src/app/api/auth/change-password/route';
import { POST as loginPost } from '../src/app/api/auth/login/route';
import { GET as dashboardGet } from '../src/app/api/dashboard/route';
import { GET as docDetailGet, PATCH as docDetailPatch } from '../src/app/api/documents/[id]/route';
import { POST as revisePost } from '../src/app/api/documents/[id]/revise/route';
import { POST as transitionPost } from '../src/app/api/documents/[id]/transition/route';
import { GET as documentsGet, POST as documentsPost } from '../src/app/api/documents/route';
import { GET as navCountsGet } from '../src/app/api/nav-counts/route';
import { GET as revisionsGet } from '../src/app/api/revisions/route';
import { closeDb, ensureDatabaseReady, getDb } from '../src/db';
import {
  auditLogs,
  controlledCopies,
  documentReadLogs,
  documentRevisions,
  documentWorkflowLogs,
  users,
} from '../src/db/schema';
import { seedInitialUsersIfEmpty } from '../src/db/seed';
import { getSidebarNavCounts, queryDocuments } from '../src/lib/documents-query';
import { DEFAULT_ROLE_PERMISSIONS, DOC_TYPES } from '../src/lib/domain';
import { createRevisionFromActive, transitionDocumentRevision, WorkflowError } from '../src/lib/workflow';

describe('9-state workflow, atomic publish, copy recall, Master List query, and Dashboard/Revisions APIs', () => {
  const dirs: string[] = [];
  const originalEnv = {
    DATA_DIR: process.env.DATA_DIR,
    SESSION_SECRET: process.env.SESSION_SECRET,
    COOKIE_SECURE: process.env.COOKIE_SECURE,
  };

  function makeTempDir(prefix = 'docupulse-t4-'): string {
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
        user: { id: string; username: string; fullName: string; role: string };
      };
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

  it('enforces self-review guard (403), reject/reopen, atomic publish cancelling Rev 00 & its copies, and Buddhist Era partial search', async () => {
    const { db, admin, approver, editor } = await setupAndAuthenticateUsers();

    // 1. Editor creates Rev 00 DRAFT with Buddhist Era dates
    const createRes = await documentsPost(
      new Request('http://localhost:3000/api/documents', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          cookie: editor.cookie,
          origin: 'http://localhost:3000',
        },
        body: JSON.stringify({
          docNumber: 'QM-MGT-001',
          title: 'คู่มือคุณภาพห้องปฏิบัติการ',
          docType: 'QM',
          category: 'Management',
          effectiveDate: '09/12/2569',
          nextReviewDate: '09/12/2570',
          notes: 'ฉบับเริ่มต้น',
        }),
      })
    );
    expect(createRes.status).toBe(201);
    const createdJson = (await createRes.json()) as {
      document: { id: string; status: string; revisionNo: string; effectiveDate: string };
    };
    const rev00Id = createdJson.document.id;
    expect(createdJson.document.status).toBe('DRAFT');
    expect(createdJson.document.revisionNo).toBe('00');
    expect(createdJson.document.effectiveDate).toBe('2026-12-09');

    // Submit review without uploaded file / fileUrl fails with 400 Thai message
    const noFileRes = await transitionPost(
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
    expect(noFileRes.status).toBe(400);
    const noFileJson = (await noFileRes.json()) as { error: string };
    expect(noFileJson.error).toContain('อัปโหลดไฟล์');

    // Attach internal virtual fileUrl reference (simulating Task 5 upload)
    await db
      .update(documentRevisions)
      .set({
        fileUrl: `/api/documents/${rev00Id}/preview`,
        originalFileName: 'QM-MGT-001-rev00.pdf',
      })
      .where(eq(documentRevisions.id, rev00Id));

    // Editor submits for review -> PENDING_REVIEW
    const submitRes = await transitionPost(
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
    expect(submitRes.status).toBe(200);
    expect(((await submitRes.json()) as { document: { status: string } }).document.status).toBe(
      'PENDING_REVIEW'
    );

    // Editor self-review must return 403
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

    // Editor self-reject must also return 403
    const selfRejectRes = await transitionPost(
      new Request(`http://localhost:3000/api/documents/${rev00Id}/transition`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          cookie: editor.cookie,
          origin: 'http://localhost:3000',
        },
        body: JSON.stringify({ targetAction: 'REJECT', comment: 'ตีกลับตัวเอง' }),
      }),
      { params: Promise.resolve({ id: rev00Id }) }
    );
    expect(selfRejectRes.status).toBe(403);

    // Reject without comment -> 400
    const rejectEmptyRes = await transitionPost(
      new Request(`http://localhost:3000/api/documents/${rev00Id}/transition`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          cookie: admin.cookie,
          origin: 'http://localhost:3000',
        },
        body: JSON.stringify({ targetAction: 'REJECT', comment: '   ' }),
      }),
      { params: Promise.resolve({ id: rev00Id }) }
    );
    expect(rejectEmptyRes.status).toBe(400);

    // Admin rejects with reason -> REJECTED -> Editor reopens DRAFT -> Patches title -> Re-submits
    const rejectRes = await transitionPost(
      new Request(`http://localhost:3000/api/documents/${rev00Id}/transition`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          cookie: admin.cookie,
          origin: 'http://localhost:3000',
        },
        body: JSON.stringify({ targetAction: 'REJECT', comment: 'ขอปรับชื่อเอกสารให้ชัดเจน' }),
      }),
      { params: Promise.resolve({ id: rev00Id }) }
    );
    expect(rejectRes.status).toBe(200);
    expect(((await rejectRes.json()) as { document: { status: string } }).document.status).toBe(
      'REJECTED'
    );

    const reopenRes = await transitionPost(
      new Request(`http://localhost:3000/api/documents/${rev00Id}/transition`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          cookie: editor.cookie,
          origin: 'http://localhost:3000',
        },
        body: JSON.stringify({ targetAction: 'REOPEN_DRAFT' }),
      }),
      { params: Promise.resolve({ id: rev00Id }) }
    );
    expect(reopenRes.status).toBe(200);
    expect(((await reopenRes.json()) as { document: { status: string } }).document.status).toBe(
      'DRAFT'
    );

    const patchRes = await docDetailPatch(
      new Request(`http://localhost:3000/api/documents/${rev00Id}`, {
        method: 'PATCH',
        headers: {
          'content-type': 'application/json',
          cookie: editor.cookie,
          origin: 'http://localhost:3000',
        },
        body: JSON.stringify({ title: 'คู่มือคุณภาพห้องปฏิบัติการทางการแพทย์' }),
      }),
      { params: Promise.resolve({ id: rev00Id }) }
    );
    expect(patchRes.status).toBe(200);
    expect(((await patchRes.json()) as { document: { title: string } }).document.title).toBe(
      'คู่มือคุณภาพห้องปฏิบัติการทางการแพทย์'
    );

    // Walk Rev 00: SUBMIT_REVIEW -> REVIEW_PASS (admin) -> SUBMIT_APPROVE (editor) -> APPROVE (approver) -> PUBLISH_ACTIVE (editor)
    await transitionPost(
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
    expect(
      ((await reviewPassRes.json()) as { document: { status: string } }).document.status
    ).toBe('REVIEWED');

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
    expect(
      ((await submitApproveRes.json()) as { document: { status: string } }).document.status
    ).toBe('PENDING_APPROVED');

    // Editor cannot approve (403)
    const forbiddenApproveRes = await transitionPost(
      new Request(`http://localhost:3000/api/documents/${rev00Id}/transition`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          cookie: editor.cookie,
          origin: 'http://localhost:3000',
        },
        body: JSON.stringify({ targetAction: 'APPROVE' }),
      }),
      { params: Promise.resolve({ id: rev00Id }) }
    );
    expect(forbiddenApproveRes.status).toBe(403);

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
    expect(
      ((await publishRev00Res.json()) as { document: { status: string } }).document.status
    ).toBe('ACTIVE');

    // 2. Log controlled copy ('Chemistry') on Rev 00
    await db.insert(controlledCopies).values([
      {
        id: 'copy-rev00-1',
        revisionId: rev00Id,
        copyNumber: 'CP-01',
        copyCount: 1,
        departmentOrLocation: 'Chemistry',
        recipientName: 'สมศรี เคมี',
        copiedAt: '2026-12-09',
        recordedById: editor.user.id,
        notes: null,
        isActive: true,
        createdAt: new Date().toISOString(),
      },
      {
        id: 'copy-rev00-2',
        revisionId: rev00Id,
        copyNumber: 'CP-02',
        copyCount: 2,
        departmentOrLocation: 'Chemistry',
        recipientName: 'สมชาย เคมี',
        copiedAt: '2026-12-09',
        recordedById: editor.user.id,
        notes: null,
        isActive: true,
        createdAt: new Date().toISOString(),
      },
    ]);

    const masterBefore = await queryDocuments({ mode: 'master-list', q: '09/12/2569' }, 'VIEWER');
    expect(masterBefore.items).toHaveLength(1);
    expect(masterBefore.items[0]!.revisionNo).toBe('00');
    expect(masterBefore.items[0]!.copyDepartments).toEqual(['Chemistry']);

    // Create Rev 01 from ACTIVE Rev 00
    const reviseRes = await revisePost(
      new Request(`http://localhost:3000/api/documents/${rev00Id}/revise`, {
        method: 'POST',
        headers: { cookie: editor.cookie, origin: 'http://localhost:3000' },
      }),
      { params: Promise.resolve({ id: rev00Id }) }
    );
    expect(reviseRes.status).toBe(201);
    const rev01 = ((await reviseRes.json()) as {
      document: { id: string; revisionNo: string; status: string; previousRevisionId: string | null; fileUrl: string | null };
    }).document;
    expect(rev01.revisionNo).toBe('01');
    expect(rev01.status).toBe('DRAFT');
    expect(rev01.previousRevisionId).toBe(rev00Id);
    expect(rev01.fileUrl).toBeNull();

    // Second revise while Rev 01 is WIP must return 409 friendly Thai error
    const dupReviseRes = await revisePost(
      new Request(`http://localhost:3000/api/documents/${rev00Id}/revise`, {
        method: 'POST',
        headers: { cookie: editor.cookie, origin: 'http://localhost:3000' },
      }),
      { params: Promise.resolve({ id: rev00Id }) }
    );
    expect(dupReviseRes.status).toBe(409);
    const dupReviseJson = (await dupReviseRes.json()) as { error: string };
    expect(dupReviseJson.error).toBe('เอกสารเลขที่นี้มีฉบับร่างหรือฉบับรอดำเนินการอยู่แล้ว');
    expect(dupReviseJson.error).not.toMatch(/SQLITE|UNIQUE constraint/i);

    // Walk Rev 01 through to ACTIVE and publish
    await db
      .update(documentRevisions)
      .set({
        fileUrl: `/api/documents/${rev01.id}/preview`,
        originalFileName: 'QM-MGT-001-rev01.pdf',
      })
      .where(eq(documentRevisions.id, rev01.id));

    const [adminRow] = await db.select().from(users).where(eq(users.id, admin.user.id));
    expect(adminRow).toBeDefined();

    await transitionPost(
      new Request(`http://localhost:3000/api/documents/${rev01.id}/transition`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie: editor.cookie, origin: 'http://localhost:3000' },
        body: JSON.stringify({ targetAction: 'SUBMIT_REVIEW' }),
      }),
      { params: Promise.resolve({ id: rev01.id }) }
    );
    await transitionPost(
      new Request(`http://localhost:3000/api/documents/${rev01.id}/transition`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie: admin.cookie, origin: 'http://localhost:3000' },
        body: JSON.stringify({ targetAction: 'REVIEW_PASS' }),
      }),
      { params: Promise.resolve({ id: rev01.id }) }
    );
    await transitionPost(
      new Request(`http://localhost:3000/api/documents/${rev01.id}/transition`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie: editor.cookie, origin: 'http://localhost:3000' },
        body: JSON.stringify({ targetAction: 'SUBMIT_APPROVE' }),
      }),
      { params: Promise.resolve({ id: rev01.id }) }
    );
    await transitionPost(
      new Request(`http://localhost:3000/api/documents/${rev01.id}/transition`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie: approver.cookie, origin: 'http://localhost:3000' },
        body: JSON.stringify({ targetAction: 'APPROVE' }),
      }),
      { params: Promise.resolve({ id: rev01.id }) }
    );

    const publishRev01Res = await transitionPost(
      new Request(`http://localhost:3000/api/documents/${rev01.id}/transition`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie: editor.cookie, origin: 'http://localhost:3000' },
        body: JSON.stringify({
          targetAction: 'PUBLISH_ACTIVE',
          effectiveDate: '15/12/2569',
          nextReviewDate: '15/12/2570',
        }),
      }),
      { params: Promise.resolve({ id: rev01.id }) }
    );
    expect(publishRev01Res.status).toBe(200);

    // Assert Rev 00 is CANCELLED and its controlled copies are deactivated (isActive = false)
    const [rev00After] = await db
      .select()
      .from(documentRevisions)
      .where(eq(documentRevisions.id, rev00Id));
    expect(rev00After?.status).toBe('CANCELLED');
    expect(rev00After?.cancelledAt).not.toBeNull();
    expect(rev00After?.cancelledById).toBe(editor.user.id);

    const rev00Copies = await db
      .select()
      .from(controlledCopies)
      .where(eq(controlledCopies.revisionId, rev00Id));
    expect(rev00Copies).toHaveLength(2);
    expect(rev00Copies.every((c) => c.isActive === false)).toBe(true);

    // Workflow logs contain PUBLISH_ACTIVE for Rev 01 and AUTO_CANCEL_PREVIOUS for Rev 00
    const wfLogs = await db.select().from(documentWorkflowLogs);
    expect(
      wfLogs.some(
        (l) => l.revisionId === rev00Id && l.action === 'AUTO_CANCEL_PREVIOUS' && l.toStatus === 'CANCELLED'
      )
    ).toBe(true);
    expect(
      wfLogs.some(
        (l) => l.revisionId === rev01.id && l.action === 'PUBLISH_ACTIVE' && l.toStatus === 'ACTIVE'
      )
    ).toBe(true);

    // Master list partial search with Buddhist Era '2569', '12/2569', '15/12/2569', and approver/reviewer names
    const masterList = await queryDocuments({ mode: 'master-list', q: '2569' }, 'VIEWER');
    expect(masterList.items).toHaveLength(1);
    expect(masterList.items[0]!.revisionNo).toBe('01');
    expect(masterList.items[0]!.copyDepartments).toEqual([]);
    expect(masterList.items[0]!.effectiveDateTh).toBe('15/12/2569');

    const byMonthBe = await queryDocuments({ mode: 'master-list', q: '12/2569' }, 'VIEWER');
    expect(byMonthBe.items.map((d) => d.id)).toEqual([rev01.id]);

    const byExactBe = await queryDocuments({ mode: 'master-list', q: '15/12/2569' }, 'VIEWER');
    expect(byExactBe.items.map((d) => d.id)).toEqual([rev01.id]);

    const byApprover = await queryDocuments({ mode: 'master-list', q: 'Quality Approver' }, 'VIEWER');
    expect(byApprover.items.map((d) => d.id)).toEqual([rev01.id]);

    const byTitle = await queryDocuments({ mode: 'master-list', q: 'ทางการแพทย์' }, 'VIEWER');
    expect(byTitle.items.map((d) => d.id)).toEqual([rev01.id]);

    // Exact date search for Rev 00's effectiveDate only matches Rev 00 for ADMIN (not VIEWER)
    const rev00SearchAdmin = await queryDocuments({ mode: 'all', q: '09/12/2569' }, 'ADMIN');
    expect(rev00SearchAdmin.items.map((d) => d.id)).toEqual([rev00Id]);
    const rev00SearchViewer = await queryDocuments({ mode: 'all', q: '09/12/2569' }, 'VIEWER');
    expect(rev00SearchViewer.items).toHaveLength(0);
  });

  it('returns friendly Thai 409 on duplicate docNumber, concurrent creation, and concurrent PUBLISH_ACTIVE, and 400 on DESTROY via /transition', async () => {
    const { db, admin, editor } = await setupAndAuthenticateUsers();

    // Create first draft WI-LAB-010
    const res1 = await documentsPost(
      new Request('http://localhost:3000/api/documents', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          cookie: editor.cookie,
          origin: 'http://localhost:3000',
        },
        body: JSON.stringify({
          docNumber: 'WI-LAB-010',
          title: 'การตรวจวิเคราะห์ตัวอย่างเลือด',
          docType: 'WI',
          category: 'Hematology',
          effectiveDate: '09/12/2569',
          nextReviewDate: '09/12/2570',
        }),
      })
    );
    expect(res1.status).toBe(201);

    // Duplicate docNumber on POST /api/documents returns 409 without raw SQLite messages
    const dupRes = await documentsPost(
      new Request('http://localhost:3000/api/documents', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          cookie: editor.cookie,
          origin: 'http://localhost:3000',
        },
        body: JSON.stringify({
          docNumber: 'WI-LAB-010',
          title: 'เอกสารซ้ำ',
          docType: 'WI',
          category: 'Hematology',
          effectiveDate: '09/12/2569',
          nextReviewDate: '09/12/2570',
        }),
      })
    );
    expect(dupRes.status).toBe(409);
    const dupJson = (await dupRes.json()) as { error: string };
    expect(dupJson.error).not.toMatch(/SQLITE|UNIQUE constraint|SQL/i);

    // Concurrent POST /api/documents burst with same new docNumber -> one 201, one 409
    const burstCreate = await Promise.all([
      documentsPost(
        new Request('http://localhost:3000/api/documents', {
          method: 'POST',
          headers: { 'content-type': 'application/json', cookie: editor.cookie, origin: 'http://localhost:3000' },
          body: JSON.stringify({
            docNumber: 'FM-LAB-099',
            title: 'แบบฟอร์มบันทึกผล',
            docType: 'FM',
            docSubtype: 'Internal Form',
            category: 'Chemistry',
            effectiveDate: '10/12/2569',
            nextReviewDate: '10/12/2570',
          }),
        })
      ),
      documentsPost(
        new Request('http://localhost:3000/api/documents', {
          method: 'POST',
          headers: { 'content-type': 'application/json', cookie: editor.cookie, origin: 'http://localhost:3000' },
          body: JSON.stringify({
            docNumber: 'FM-LAB-099',
            title: 'แบบฟอร์มบันทึกผล',
            docType: 'FM',
            docSubtype: 'Internal Form',
            category: 'Chemistry',
            effectiveDate: '10/12/2569',
            nextReviewDate: '10/12/2570',
          }),
        })
      ),
    ]);
    const createStatuses = burstCreate.map((r) => r.status).sort((a, b) => a - b);
    expect(createStatuses).toEqual([201, 409]);

    // Seed an APPROVED document and fire concurrent PUBLISH_ACTIVE requests -> one 200, one 409
    const nowIso = new Date().toISOString();
    const approvedId = 'rev-approved-concurrent';
    await db.insert(documentRevisions).values({
      id: approvedId,
      docNumber: 'PM-MGT-020',
      title: 'ระเบียบปฏิบัติการควบคุมเอกสาร',
      revisionNo: '00',
      docType: 'PM',
      docSubtype: null,
      category: 'Management',
      status: 'APPROVED',
      recordedById: editor.user.id,
      recordedByName: editor.user.fullName,
      recordedAt: nowIso,
      reviewedById: admin.user.id,
      reviewedByName: admin.user.fullName,
      reviewedAt: nowIso,
      approvedById: admin.user.id,
      approvedByName: admin.user.fullName,
      approvedAt: nowIso,
      effectiveDate: '2026-12-09',
      nextReviewDate: '2027-12-09',
      lastEditedById: admin.user.id,
      lastEditedByName: admin.user.fullName,
      lastEditedAt: nowIso,
      fileUrl: `/api/documents/${approvedId}/preview`,
    });

    const burstPublish = await Promise.all([
      transitionPost(
        new Request(`http://localhost:3000/api/documents/${approvedId}/transition`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', cookie: editor.cookie, origin: 'http://localhost:3000' },
          body: JSON.stringify({
            targetAction: 'PUBLISH_ACTIVE',
            effectiveDate: '09/12/2569',
            nextReviewDate: '09/12/2570',
          }),
        }),
        { params: Promise.resolve({ id: approvedId }) }
      ),
      transitionPost(
        new Request(`http://localhost:3000/api/documents/${approvedId}/transition`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', cookie: admin.cookie, origin: 'http://localhost:3000' },
          body: JSON.stringify({
            targetAction: 'PUBLISH_ACTIVE',
            effectiveDate: '09/12/2569',
            nextReviewDate: '09/12/2570',
          }),
        }),
        { params: Promise.resolve({ id: approvedId }) }
      ),
    ]);
    const publishStatuses = burstPublish.map((r) => r.status).sort((a, b) => a - b);
    expect(publishStatuses).toEqual([200, 409]);
    const failedPubBody = (await burstPublish.find((r) => r.status === 409)!.json()) as {
      error: string;
    };
    expect(failedPubBody.error).not.toMatch(/SQLITE|UNIQUE constraint|SQL/i);

    // DESTROY via /transition on an ACTIVE (non-CANCELLED) revision returns clean Thai 400
    const destroyViaTransition = await transitionPost(
      new Request(`http://localhost:3000/api/documents/${approvedId}/transition`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie: admin.cookie, origin: 'http://localhost:3000' },
        body: JSON.stringify({ targetAction: 'DESTROY' }),
      }),
      { params: Promise.resolve({ id: approvedId }) }
    );
    expect(destroyViaTransition.status).toBe(400);
    const destroyMsg = ((await destroyViaTransition.json()) as { error: string }).error;
    expect(destroyMsg).toContain('CANCELLED');
    expect(destroyMsg).not.toMatch(/SQLITE|SQL|Error:/i);
  });

  it('supports CONFIRM_NO_CHANGE without incrementing revisionNo and ADMIN-only MANUAL_CANCEL deactivating copies', async () => {
    const { db, admin, approver, editor } = await setupAndAuthenticateUsers();
    const nowIso = new Date().toISOString();
    const activeId = 'rev-active-confirm';

    await db.insert(documentRevisions).values({
      id: activeId,
      docNumber: 'SD-IMM-005',
      title: 'เอกสารสนับสนุนงานภูมิคุ้มกันวิทยา',
      revisionNo: '02',
      docType: 'SD',
      docSubtype: 'PI',
      category: 'Immunology',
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
      effectiveDate: '2026-01-15',
      nextReviewDate: '2027-01-15',
      lastEditedById: editor.user.id,
      lastEditedByName: editor.user.fullName,
      lastEditedAt: nowIso,
      fileUrl: `/api/documents/${activeId}/preview`,
    });

    await db.insert(controlledCopies).values({
      id: 'copy-imm-1',
      revisionId: activeId,
      copyNumber: 'CP-IMM-01',
      copyCount: 1,
      departmentOrLocation: 'Immunology',
      recipientName: 'วิภา ภูมิคุ้มกัน',
      copiedAt: '2026-01-16',
      recordedById: editor.user.id,
      notes: null,
      isActive: true,
      createdAt: nowIso,
    });

    // Reject CONFIRM_NO_CHANGE if nextReviewDate <= effectiveDate
    const badConfirmRes = await transitionPost(
      new Request(`http://localhost:3000/api/documents/${activeId}/transition`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie: approver.cookie, origin: 'http://localhost:3000' },
        body: JSON.stringify({
          targetAction: 'CONFIRM_NO_CHANGE',
          nextReviewDate: '15/01/2569',
        }),
      }),
      { params: Promise.resolve({ id: activeId }) }
    );
    expect(badConfirmRes.status).toBe(400);

    // Valid CONFIRM_NO_CHANGE by APPROVER keeps status ACTIVE and revisionNo '02'
    const confirmRes = await transitionPost(
      new Request(`http://localhost:3000/api/documents/${activeId}/transition`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie: approver.cookie, origin: 'http://localhost:3000' },
        body: JSON.stringify({
          targetAction: 'CONFIRM_NO_CHANGE',
          nextReviewDate: '15/01/2571',
          comment: 'ทบทวนประจำปีแล้ว เนื้อหายังถูกต้องครบถ้วน',
        }),
      }),
      { params: Promise.resolve({ id: activeId }) }
    );
    expect(confirmRes.status).toBe(200);
    const confirmedDoc = ((await confirmRes.json()) as {
      document: { status: string; revisionNo: string; nextReviewDate: string };
    }).document;
    expect(confirmedDoc.status).toBe('ACTIVE');
    expect(confirmedDoc.revisionNo).toBe('02');
    expect(confirmedDoc.nextReviewDate).toBe('2028-01-15');

    // Non-ADMIN cannot MANUAL_CANCEL (403)
    const editorCancelRes = await transitionPost(
      new Request(`http://localhost:3000/api/documents/${activeId}/transition`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie: editor.cookie, origin: 'http://localhost:3000' },
        body: JSON.stringify({
          targetAction: 'MANUAL_CANCEL',
          cancellationReason: 'ทดลองยกเลิกโดยไม่มีสิทธิ์',
        }),
      }),
      { params: Promise.resolve({ id: activeId }) }
    );
    expect(editorCancelRes.status).toBe(403);

    // ADMIN MANUAL_CANCEL requires reason (400 if blank)
    const missingReasonCancel = await transitionPost(
      new Request(`http://localhost:3000/api/documents/${activeId}/transition`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie: admin.cookie, origin: 'http://localhost:3000' },
        body: JSON.stringify({ targetAction: 'MANUAL_CANCEL', comment: '' }),
      }),
      { params: Promise.resolve({ id: activeId }) }
    );
    expect(missingReasonCancel.status).toBe(400);

    // ADMIN MANUAL_CANCEL cancels revision, deactivates copies, and logs workflow + audit
    const adminCancelRes = await transitionPost(
      new Request(`http://localhost:3000/api/documents/${activeId}/transition`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie: admin.cookie, origin: 'http://localhost:3000' },
        body: JSON.stringify({
          targetAction: 'MANUAL_CANCEL',
          cancellationReason: 'ยกเลิกการใช้งานเนื่องจากเปลี่ยนเครื่องวิเคราะห์',
        }),
      }),
      { params: Promise.resolve({ id: activeId }) }
    );
    expect(adminCancelRes.status).toBe(200);
    const cancelledDoc = ((await adminCancelRes.json()) as {
      document: { status: string; cancelledById: string | null; cancelledAt: string | null };
    }).document;
    expect(cancelledDoc.status).toBe('CANCELLED');
    expect(cancelledDoc.cancelledById).toBe(admin.user.id);
    expect(cancelledDoc.cancelledAt).not.toBeNull();

    const [copyAfterCancel] = await db
      .select()
      .from(controlledCopies)
      .where(eq(controlledCopies.id, 'copy-imm-1'));
    expect(copyAfterCancel?.isActive).toBe(false);

    const logs = await db
      .select()
      .from(documentWorkflowLogs)
      .where(eq(documentWorkflowLogs.revisionId, activeId));
    expect(logs.map((l) => l.action)).toEqual(
      expect.arrayContaining(['CONFIRM_NO_CHANGE', 'MANUAL_CANCEL'])
    );

    const audits = await db.select().from(auditLogs);
    expect(audits.some((a) => a.action === 'DOCUMENT_CONFIRM_NO_CHANGE')).toBe(true);
    expect(audits.some((a) => a.action === 'DOCUMENT_MANUAL_CANCEL')).toBe(true);
  });

  it('enforces VIEWER active-only isolation across queries, detail, revisions, and serves Dashboard KPIs + 6 type breakdowns', async () => {
    const { db, admin, approver, editor, viewer } = await setupAndAuthenticateUsers();
    const nowIso = new Date().toISOString();

    const tomorrowIso = new Date(Date.now() + 2 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    const nextYearIso = new Date(Date.now() + 365 * 24 * 60 * 60 * 1000)
      .toISOString()
      .slice(0, 10);

    await db.insert(documentRevisions).values([
      {
        id: 'doc-active-1',
        docNumber: 'QM-MGT-100',
        title: 'คู่มือคุณภาพ (ใช้งาน)',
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
        effectiveDate: '2026-01-01',
        nextReviewDate: tomorrowIso, // Due within 30-day reminder window
        lastEditedById: editor.user.id,
        lastEditedByName: editor.user.fullName,
        lastEditedAt: nowIso,
        fileUrl: '/api/documents/doc-active-1/preview',
      },
      {
        id: 'doc-cancelled-prev',
        docNumber: 'QM-MGT-100',
        title: 'คู่มือคุณภาพ (ฉบับเก่า)',
        revisionNo: '00',
        docType: 'QM',
        docSubtype: null,
        category: 'Management',
        status: 'CANCELLED',
        recordedById: editor.user.id,
        recordedByName: editor.user.fullName,
        recordedAt: nowIso,
        effectiveDate: '2025-01-01',
        nextReviewDate: '2026-01-01',
        lastEditedById: editor.user.id,
        lastEditedByName: editor.user.fullName,
        lastEditedAt: nowIso,
        cancelledAt: nowIso,
        cancelledById: admin.user.id,
      },
      {
        id: 'doc-draft-secret',
        docNumber: 'WI-MB-200',
        title: 'วิธีปฏิบัติงานลับฉบับร่าง',
        revisionNo: '00',
        docType: 'WI',
        docSubtype: null,
        category: 'Microbiology',
        status: 'DRAFT',
        recordedById: editor.user.id,
        recordedByName: editor.user.fullName,
        recordedAt: nowIso,
        effectiveDate: '2026-12-09',
        nextReviewDate: nextYearIso,
        lastEditedById: editor.user.id,
        lastEditedByName: editor.user.fullName,
        lastEditedAt: nowIso,
      },
      {
        id: 'doc-pending-approve',
        docNumber: 'PM-BB-300',
        title: 'ระเบียบปฏิบัติธนาคารเลือดรออนุมัติ',
        revisionNo: '00',
        docType: 'PM',
        docSubtype: null,
        category: 'Blood Bank',
        status: 'PENDING_APPROVED',
        recordedById: editor.user.id,
        recordedByName: editor.user.fullName,
        recordedAt: nowIso,
        reviewedById: admin.user.id,
        reviewedByName: admin.user.fullName,
        reviewedAt: nowIso,
        effectiveDate: '2026-12-09',
        nextReviewDate: nextYearIso,
        lastEditedById: editor.user.id,
        lastEditedByName: editor.user.fullName,
        lastEditedAt: nowIso,
      },
    ]);

    await db.insert(documentWorkflowLogs).values([
      {
        id: 'wf-log-1',
        revisionId: 'doc-active-1',
        docNumber: 'QM-MGT-100',
        revisionNo: '01',
        action: 'PUBLISH_ACTIVE',
        fromStatus: 'APPROVED',
        toStatus: 'ACTIVE',
        actorId: editor.user.id,
        actorName: editor.user.fullName,
        comment: 'ประกาศใช้ Rev 01',
        createdAt: '2026-12-09T09:00:00.000Z',
      },
      {
        id: 'wf-log-2',
        revisionId: 'doc-cancelled-prev',
        docNumber: 'QM-MGT-100',
        revisionNo: '00',
        action: 'AUTO_CANCEL_PREVIOUS',
        fromStatus: 'ACTIVE',
        toStatus: 'CANCELLED',
        actorId: editor.user.id,
        actorName: editor.user.fullName,
        comment: 'ยกเลิกอัตโนมัติ',
        createdAt: '2026-12-09T09:00:01.000Z',
      },
    ]);

    // VIEWER GET /api/documents (even with status=DRAFT) returns ONLY ACTIVE docs
    const viewerListAll = await documentsGet(
      new Request('http://localhost:3000/api/documents?mode=all', {
        headers: { cookie: viewer.cookie },
      })
    );
    expect(viewerListAll.status).toBe(200);
    const viewerListBody = (await viewerListAll.json()) as {
      items: Array<{ id: string; status: string }>;
      total: number;
    };
    expect(viewerListBody.items.map((i) => i.id)).toEqual(['doc-active-1']);

    const viewerDraftAttempt = await documentsGet(
      new Request('http://localhost:3000/api/documents?status=DRAFT', {
        headers: { cookie: viewer.cookie },
      })
    );
    expect(viewerDraftAttempt.status).toBe(200);
    expect(((await viewerDraftAttempt.json()) as { items: unknown[] }).items).toHaveLength(0);

    // VIEWER GET /api/documents/[draftId] -> 403
    const viewerDraftDetail = await docDetailGet(
      new Request('http://localhost:3000/api/documents/doc-draft-secret', {
        headers: { cookie: viewer.cookie },
      }),
      { params: Promise.resolve({ id: 'doc-draft-secret' }) }
    );
    expect(viewerDraftDetail.status).toBe(403);

    // VIEWER GET /api/documents/[activeId] -> 200, revisionHistory hides CANCELLED Rev 00
    const viewerActiveDetail = await docDetailGet(
      new Request('http://localhost:3000/api/documents/doc-active-1', {
        headers: { cookie: viewer.cookie },
      }),
      { params: Promise.resolve({ id: 'doc-active-1' }) }
    );
    expect(viewerActiveDetail.status).toBe(200);
    const activeDetailBody = (await viewerActiveDetail.json()) as {
      document: { id: string };
      revisionHistory: Array<{ id: string; status: string }>;
    };
    expect(activeDetailBody.revisionHistory.map((r) => r.id)).toEqual(['doc-active-1']);

    // ADMIN GET /api/documents/[activeId] sees full revisionHistory (Rev 01 + Rev 00)
    const adminActiveDetail = await docDetailGet(
      new Request('http://localhost:3000/api/documents/doc-active-1', {
        headers: { cookie: admin.cookie },
      }),
      { params: Promise.resolve({ id: 'doc-active-1' }) }
    );
    expect(adminActiveDetail.status).toBe(200);
    const adminDetailBody = (await adminActiveDetail.json()) as {
      revisionHistory: Array<{ id: string }>;
    };
    expect(adminDetailBody.revisionHistory.map((r) => r.id).sort()).toEqual([
      'doc-active-1',
      'doc-cancelled-prev',
    ]);

    // VIEWER GET /api/revisions -> 403; ADMIN GET /api/revisions -> 200 filtered ledger
    const viewerRevisions = await revisionsGet(
      new Request('http://localhost:3000/api/revisions', {
        headers: { cookie: viewer.cookie },
      })
    );
    expect(viewerRevisions.status).toBe(403);

    const adminRevisions = await revisionsGet(
      new Request('http://localhost:3000/api/revisions?action=AUTO_CANCEL_PREVIOUS', {
        headers: { cookie: admin.cookie },
      })
    );
    expect(adminRevisions.status).toBe(200);
    const revisionsBody = (await adminRevisions.json()) as {
      items: Array<{ action: string; docNumber: string; docTitle: string }>;
      total: number;
    };
    expect(revisionsBody.total).toBe(1);
    expect(revisionsBody.items[0]?.action).toBe('AUTO_CANCEL_PREVIOUS');
    expect(revisionsBody.items[0]?.docNumber).toBe('QM-MGT-100');

    // Dashboard KPIs & 6 docType breakdown
    const adminDashRes = await dashboardGet(
      new Request('http://localhost:3000/api/dashboard', { headers: { cookie: admin.cookie } })
    );
    expect(adminDashRes.status).toBe(200);
    const adminDash = (await adminDashRes.json()) as {
      kpis: {
        totalDocuments: number;
        activeDocuments: number;
        pendingApproval: number;
        reviewDue: number;
        cancelledDocuments: number;
      };
      docTypeCounts: Record<string, number>;
      typeBreakdown: Array<{ docType: string; activeCount: number; totalCount: number }>;
      queues: {
        pendingApprovals: Array<{ id: string }>;
        pendingReviews: Array<{ id: string }>;
        reviewDue: Array<{ id: string }>;
      };
    };
    expect(adminDash.kpis).toEqual({
      totalDocuments: 4,
      activeDocuments: 1,
      pendingApproval: 1,
      reviewDue: 1,
      cancelledDocuments: 1,
    });
    expect(Object.keys(adminDash.docTypeCounts).sort()).toEqual([...DOC_TYPES].sort());
    expect(adminDash.docTypeCounts.QM).toBe(1);
    expect(adminDash.docTypeCounts.WI).toBe(0);
    expect(adminDash.typeBreakdown).toHaveLength(6);
    expect(adminDash.queues.pendingApprovals.map((q) => q.id)).toEqual(['doc-pending-approve']);
    expect(adminDash.queues.reviewDue.map((q) => q.id)).toEqual(['doc-active-1']);

    // VIEWER dashboard hides non-active queues & counts
    const viewerDashRes = await dashboardGet(
      new Request('http://localhost:3000/api/dashboard', { headers: { cookie: viewer.cookie } })
    );
    expect(viewerDashRes.status).toBe(200);
    const viewerDash = (await viewerDashRes.json()) as typeof adminDash;
    expect(viewerDash.kpis.totalDocuments).toBe(1);
    expect(viewerDash.kpis.pendingApproval).toBe(0);
    expect(viewerDash.kpis.cancelledDocuments).toBe(0);
    expect(viewerDash.queues.pendingApprovals).toEqual([]);
    expect(viewerDash.queues.pendingReviews).toEqual([]);
  });

  it('enforces CSRF same-origin on mutating routes and returns plain Thai 500 JSON on unexpected DB failures', async () => {
    const { dir, admin } = await setupAndAuthenticateUsers();

    // Missing Origin on mutating document routes -> 403
    const csrfDocCreate = await documentsPost(
      new Request('http://localhost:3000/api/documents', {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie: admin.cookie },
        body: JSON.stringify({}),
      })
    );
    expect(csrfDocCreate.status).toBe(403);

    // Break DATA_DIR to verify every route traps unexpected errors into plain Thai 500
    const blockingFile = path.join(dir, 'not-a-directory');
    writeFileSync(blockingFile, 'occupied');
    process.env.DATA_DIR = blockingFile;

    const routeCalls = [
      dashboardGet(new Request('http://localhost:3000/api/dashboard', { headers: { cookie: admin.cookie } })),
      documentsGet(new Request('http://localhost:3000/api/documents', { headers: { cookie: admin.cookie } })),
      documentsPost(
        new Request('http://localhost:3000/api/documents', {
          method: 'POST',
          headers: { 'content-type': 'application/json', cookie: admin.cookie, origin: 'http://localhost:3000' },
          body: JSON.stringify({
            docNumber: 'QM-ERR-001',
            title: 'Test',
            docType: 'QM',
            category: 'Management',
            effectiveDate: '09/12/2569',
            nextReviewDate: '09/12/2570',
          }),
        })
      ),
      docDetailGet(
        new Request('http://localhost:3000/api/documents/id-1', { headers: { cookie: admin.cookie } }),
        { params: Promise.resolve({ id: 'id-1' }) }
      ),
      docDetailPatch(
        new Request('http://localhost:3000/api/documents/id-1', {
          method: 'PATCH',
          headers: { 'content-type': 'application/json', cookie: admin.cookie, origin: 'http://localhost:3000' },
          body: JSON.stringify({ title: 'Updated' }),
        }),
        { params: Promise.resolve({ id: 'id-1' }) }
      ),
      transitionPost(
        new Request('http://localhost:3000/api/documents/id-1/transition', {
          method: 'POST',
          headers: { 'content-type': 'application/json', cookie: admin.cookie, origin: 'http://localhost:3000' },
          body: JSON.stringify({ targetAction: 'SUBMIT_REVIEW' }),
        }),
        { params: Promise.resolve({ id: 'id-1' }) }
      ),
      revisePost(
        new Request('http://localhost:3000/api/documents/id-1/revise', {
          method: 'POST',
          headers: { cookie: admin.cookie, origin: 'http://localhost:3000' },
        }),
        { params: Promise.resolve({ id: 'id-1' }) }
      ),
      revisionsGet(new Request('http://localhost:3000/api/revisions', { headers: { cookie: admin.cookie } })),
    ];

    const responses = await Promise.all(routeCalls);
    for (const res of responses) {
      expect(res.status).toBe(500);
      expect(res.headers.get('cache-control')).toBe('no-store');
      const body = (await res.json()) as { error: string };
      expect(body.error).toBe('เกิดข้อผิดพลาดภายในระบบ กรุณาลองใหม่อีกครั้ง');
      expect(body.error).not.toMatch(/SQL|EEXIST|ENOTDIR|Error:|stack/i);
    }
  });

  it('supports direct workflow calls, PATCH draft guards, sorting/pagination, and Buddhist Era date filters on /api/revisions', async () => {
    const { dir, db, admin, editor, viewer } = await setupAndAuthenticateUsers();
    const nowIso = new Date().toISOString();

    await db.insert(documentRevisions).values([
      {
        id: 'doc-sort-a',
        docNumber: 'WI-CHE-002',
        title: 'Beta Instruction',
        revisionNo: '00',
        docType: 'WI',
        docSubtype: null,
        category: 'Chemistry',
        status: 'ACTIVE',
        recordedById: editor.user.id,
        recordedByName: editor.user.fullName,
        recordedAt: nowIso,
        effectiveDate: '2026-05-01',
        nextReviewDate: '2027-05-01',
        lastEditedById: editor.user.id,
        lastEditedByName: editor.user.fullName,
        lastEditedAt: nowIso,
        fileUrl: '/api/documents/doc-sort-a/preview',
      },
      {
        id: 'doc-sort-b',
        docNumber: 'FM-CHE-001',
        title: 'Alpha Form',
        revisionNo: '00',
        docType: 'FM',
        docSubtype: 'Internal Form',
        category: 'Chemistry',
        status: 'ACTIVE',
        recordedById: editor.user.id,
        recordedByName: editor.user.fullName,
        recordedAt: nowIso,
        effectiveDate: '2026-06-01',
        nextReviewDate: '2027-06-01',
        lastEditedById: editor.user.id,
        lastEditedByName: editor.user.fullName,
        lastEditedAt: nowIso,
        fileUrl: '/api/documents/doc-sort-b/preview',
      },
    ]);

    // Sorting + pagination + docType/category filters on GET /api/documents
    const page1Res = await documentsGet(
      new Request(
        'http://localhost:3000/api/documents?mode=master-list&category=Chemistry&sortBy=docNumber&sortDir=asc&page=1&pageSize=1',
        { headers: { cookie: viewer.cookie } }
      )
    );
    expect(page1Res.status).toBe(200);
    const page1 = (await page1Res.json()) as {
      items: Array<{ docNumber: string }>;
      total: number;
      totalPages: number;
    };
    expect(page1.total).toBe(2);
    expect(page1.totalPages).toBe(2);
    expect(page1.items.map((i) => i.docNumber)).toEqual(['FM-CHE-001']);

    const page2Res = await documentsGet(
      new Request(
        'http://localhost:3000/api/documents?mode=master-list&category=Chemistry&sortBy=docNumber&sortDir=asc&page=2&pageSize=1',
        { headers: { cookie: viewer.cookie } }
      )
    );
    const page2 = (await page2Res.json()) as { items: Array<{ docNumber: string }> };
    expect(page2.items.map((i) => i.docNumber)).toEqual(['WI-CHE-002']);

    // Direct createRevisionFromActive + transitionDocumentRevision + PATCH guards
    const adminActor = {
      id: admin.user.id,
      username: admin.user.username,
      fullName: admin.user.fullName,
      email: null,
      department: null,
      role: 'ADMIN',
      roleName: 'Admin',
      canDownload: true,
      isActive: true,
      mustChangePassword: false,
      permissions: [...DEFAULT_ROLE_PERMISSIONS.ADMIN],
    };

    const rev01 = await createRevisionFromActive('doc-sort-a', adminActor, { dataDir: dir });
    expect(rev01.revisionNo).toBe('01');
    expect(rev01.status).toBe('DRAFT');

    // PATCH on ACTIVE doc rejected with 400
    const patchActiveRes = await docDetailPatch(
      new Request('http://localhost:3000/api/documents/doc-sort-a', {
        method: 'PATCH',
        headers: { 'content-type': 'application/json', cookie: editor.cookie, origin: 'http://localhost:3000' },
        body: JSON.stringify({ title: 'Should Fail' }),
      }),
      { params: Promise.resolve({ id: 'doc-sort-a' }) }
    );
    expect(patchActiveRes.status).toBe(400);

    // PATCH changing docNumber on revision (previousRevisionId != null) rejected with 400
    const patchRevDocNumRes = await docDetailPatch(
      new Request(`http://localhost:3000/api/documents/${rev01.id}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json', cookie: editor.cookie, origin: 'http://localhost:3000' },
        body: JSON.stringify({ docNumber: 'WI-CHE-999' }),
      }),
      { params: Promise.resolve({ id: rev01.id }) }
    );
    expect(patchRevDocNumRes.status).toBe(400);

    // Direct transitionDocumentRevision with invalid targetAction DESTROY throws WorkflowError(400)
    await expect(
      transitionDocumentRevision({
        revisionId: 'doc-sort-a',
        targetAction: 'DESTROY',
        actor: adminActor,
        dataDir: dir,
      })
    ).rejects.toMatchObject({ name: 'WorkflowError', status: 400 } satisfies Partial<WorkflowError>);

    // Direct CONFIRM_NO_CHANGE via transitionDocumentRevision normalizes Buddhist Era date
    const confirmedDirect = await transitionDocumentRevision({
      revisionId: 'doc-sort-a',
      targetAction: 'CONFIRM_NO_CHANGE',
      actor: adminActor,
      nextReviewDate: '01/05/2571',
      dataDir: dir,
    });
    expect(confirmedDirect.nextReviewDate).toBe('2028-05-01');
    expect(confirmedDirect.revisionNo).toBe('00');

    // GET /api/revisions with Buddhist Era fromDate/toDate filter
    const todayBkkParts = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Bangkok',
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
    }).formatToParts(new Date());
    const day = todayBkkParts.find((p) => p.type === 'day')!.value;
    const month = todayBkkParts.find((p) => p.type === 'month')!.value;
    const beYear = Number(todayBkkParts.find((p) => p.type === 'year')!.value) + 543;
    const todayBe = `${day}/${month}/${beYear}`;

    const ledgerRes = await revisionsGet(
      new Request(
        `http://localhost:3000/api/revisions?fromDate=${encodeURIComponent(todayBe)}&toDate=${encodeURIComponent(todayBe)}&q=WI-CHE-002`,
        { headers: { cookie: admin.cookie } }
      )
    );
    expect(ledgerRes.status).toBe(200);
    const ledgerBody = (await ledgerRes.json()) as {
      items: Array<{ action: string; docNumber: string }>;
    };
    expect(ledgerBody.items.map((i) => i.action).sort()).toEqual([
      'CONFIRM_NO_CHANGE',
      'CREATE_REVISION',
    ]);
  });

  it('syncs documentWorkflowLogs.docNumber when renaming docNumber on a Rev 00 DRAFT', async () => {
    const { admin, editor } = await setupAndAuthenticateUsers();

    // 1. Create a Rev 00 DRAFT under initial docNumber
    const createRes = await documentsPost(
      new Request('http://localhost:3000/api/documents', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          cookie: editor.cookie,
          origin: 'http://localhost:3000',
        },
        body: JSON.stringify({
          docNumber: 'WI-OLD-001',
          title: 'เอกสารทดสอบเปลี่ยนเลขที่',
          docType: 'WI',
          category: 'Microbiology',
          effectiveDate: '09/12/2569',
          nextReviewDate: '09/12/2570',
        }),
      })
    );
    expect(createRes.status).toBe(201);
    const createdDoc = ((await createRes.json()) as { document: { id: string; docNumber: string } })
      .document;
    expect(createdDoc.docNumber).toBe('WI-OLD-001');

    // 2. Rename docNumber via PATCH /api/documents/[id]
    const renameRes = await docDetailPatch(
      new Request(`http://localhost:3000/api/documents/${createdDoc.id}`, {
        method: 'PATCH',
        headers: {
          'content-type': 'application/json',
          cookie: editor.cookie,
          origin: 'http://localhost:3000',
        },
        body: JSON.stringify({ docNumber: 'WI-NEW-001' }),
      }),
      { params: Promise.resolve({ id: createdDoc.id }) }
    );
    expect(renameRes.status).toBe(200);
    const renamedDoc = ((await renameRes.json()) as { document: { docNumber: string } }).document;
    expect(renamedDoc.docNumber).toBe('WI-NEW-001');

    // 3. GET /api/documents/[id] workflowLogs must still include CREATE_DRAFT under the new docNumber
    const detailRes = await docDetailGet(
      new Request(`http://localhost:3000/api/documents/${createdDoc.id}`, {
        headers: { cookie: admin.cookie },
      }),
      { params: Promise.resolve({ id: createdDoc.id }) }
    );
    expect(detailRes.status).toBe(200);
    const detailBody = (await detailRes.json()) as {
      workflowLogs: Array<{ action: string; docNumber: string; revisionId: string }>;
    };
    expect(detailBody.workflowLogs).toHaveLength(1);
    expect(detailBody.workflowLogs[0]?.action).toBe('CREATE_DRAFT');
    expect(detailBody.workflowLogs[0]?.docNumber).toBe('WI-NEW-001');

    // 4. GET /api/revisions?docNumber=WI-NEW-001 includes CREATE_DRAFT; old docNumber returns empty
    const newRevisionsRes = await revisionsGet(
      new Request('http://localhost:3000/api/revisions?docNumber=WI-NEW-001', {
        headers: { cookie: admin.cookie },
      })
    );
    expect(newRevisionsRes.status).toBe(200);
    const newRevisionsBody = (await newRevisionsRes.json()) as {
      items: Array<{ action: string; docNumber: string; revisionId: string }>;
      total: number;
    };
    expect(newRevisionsBody.total).toBe(1);
    expect(newRevisionsBody.items[0]?.action).toBe('CREATE_DRAFT');
    expect(newRevisionsBody.items[0]?.docNumber).toBe('WI-NEW-001');

    const oldRevisionsRes = await revisionsGet(
      new Request('http://localhost:3000/api/revisions?docNumber=WI-OLD-001', {
        headers: { cookie: admin.cookie },
      })
    );
    expect(oldRevisionsRes.status).toBe(200);
    const oldRevisionsBody = (await oldRevisionsRes.json()) as { total: number; items: unknown[] };
    expect(oldRevisionsBody.total).toBe(0);
    expect(oldRevisionsBody.items).toHaveLength(0);
  });

  it('forwards fromDate and toDate Buddhist Era filters on GET /api/documents and rejects invalid dates with 400', async () => {
    const { admin, editor, viewer } = await setupAndAuthenticateUsers();
    const db = getDb();
    const nowIso = new Date().toISOString();

    await db.insert(documentRevisions).values([
      {
        id: 'doc-date-oct',
        docNumber: 'WI-DT-001',
        title: 'เอกสารเดือนตุลาคม',
        revisionNo: '00',
        docType: 'WI',
        docSubtype: null,
        category: 'Chemistry',
        status: 'ACTIVE',
        recordedById: editor.user.id,
        recordedByName: editor.user.fullName,
        recordedAt: nowIso,
        approvedById: admin.user.id,
        approvedByName: admin.user.fullName,
        approvedAt: nowIso,
        effectiveDate: '2026-10-15',
        nextReviewDate: '2027-10-15',
        lastEditedById: editor.user.id,
        lastEditedByName: editor.user.fullName,
        lastEditedAt: nowIso,
      },
      {
        id: 'doc-date-dec',
        docNumber: 'WI-DT-002',
        title: 'เอกสารเดือนธันวาคม',
        revisionNo: '00',
        docType: 'WI',
        docSubtype: null,
        category: 'Chemistry',
        status: 'ACTIVE',
        recordedById: editor.user.id,
        recordedByName: editor.user.fullName,
        recordedAt: nowIso,
        approvedById: admin.user.id,
        approvedByName: admin.user.fullName,
        approvedAt: nowIso,
        effectiveDate: '2026-12-10',
        nextReviewDate: '2027-12-10',
        lastEditedById: editor.user.id,
        lastEditedByName: editor.user.fullName,
        lastEditedAt: nowIso,
      },
    ]);

    const filteredRes = await documentsGet(
      new Request(
        'http://localhost:3000/api/documents?mode=master-list&fromDate=01/12/2569&toDate=31/12/2569',
        { headers: { cookie: viewer.cookie } }
      )
    );
    expect(filteredRes.status).toBe(200);
    const filteredBody = (await filteredRes.json()) as {
      items: Array<{ docNumber: string }>;
      total: number;
    };
    expect(filteredBody.total).toBe(1);
    expect(filteredBody.items.map((i) => i.docNumber)).toEqual(['WI-DT-002']);

    const invalidRes = await documentsGet(
      new Request('http://localhost:3000/api/documents?mode=master-list&fromDate=09/12', {
        headers: { cookie: viewer.cookie },
      })
    );
    expect(invalidRes.status).toBe(400);
    const invalidBody = (await invalidRes.json()) as { error: string };
    expect(invalidBody.error).toMatch(/รูปแบบวันที่เริ่มต้นไม่ถูกต้อง/);

    // includeStatusCounts=true returns aggregated counts across all pre-active statuses even when filtering to a single stage
    const extraDraftRes = await documentsPost(
      new Request('http://localhost:3000/api/documents', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          cookie: editor.cookie,
          origin: 'http://localhost:3000',
        },
        body: JSON.stringify({
          docNumber: 'SD-PRE-001',
          title: 'เอกสารร่างระหว่างดำเนินการ',
          docType: 'SD',
          docSubtype: 'RF',
          category: 'Management',
          effectiveDate: '09/12/2569',
          nextReviewDate: '09/12/2570',
        }),
      })
    );
    expect(extraDraftRes.status).toBe(201);

    const groupedRes = await documentsGet(
      new Request(
        'http://localhost:3000/api/documents?mode=all&status=DRAFT&includeStatusCounts=true',
        { headers: { cookie: editor.cookie } }
      )
    );
    expect(groupedRes.status).toBe(200);
    const groupedBody = (await groupedRes.json()) as {
      items: Array<{ docNumber: string }>;
      total: number;
      statusCounts?: Record<string, number>;
    };
    expect(groupedBody.total).toBe(1);
    expect(groupedBody.items.map((i) => i.docNumber)).toEqual(['SD-PRE-001']);
    expect(groupedBody.statusCounts?.DRAFT).toBe(1);
    expect(groupedBody.statusCounts?.ACTIVE).toBe(2);
  });

  it('computes RBAC-scoped sidebar nav counts via getSidebarNavCounts and GET /api/nav-counts', async () => {
    const { dir, db, admin, approver, editor, viewer } = await setupAndAuthenticateUsers();

    const unauthRes = await navCountsGet(new Request('http://localhost:3000/api/nav-counts'));
    expect(unauthRes.status).toBe(401);

    const nowIso = new Date().toISOString();
    await db.insert(documentRevisions).values([
      {
        id: 'nc-active-overdue',
        docNumber: 'QM-NC-001',
        title: 'Active Overdue',
        revisionNo: '01',
        docType: 'QM',
        docSubtype: null,
        category: 'Management',
        status: 'ACTIVE',
        recordedById: editor.user.id,
        recordedByName: editor.user.fullName,
        recordedAt: nowIso,
        effectiveDate: '2024-01-01',
        nextReviewDate: '2025-01-01',
        lastEditedById: editor.user.id,
        lastEditedByName: editor.user.fullName,
        lastEditedAt: nowIso,
      },
      {
        id: 'nc-active-ok',
        docNumber: 'PM-NC-002',
        title: 'Active Not Due',
        revisionNo: '00',
        docType: 'PM',
        docSubtype: null,
        category: 'Management',
        status: 'ACTIVE',
        recordedById: editor.user.id,
        recordedByName: editor.user.fullName,
        recordedAt: nowIso,
        effectiveDate: '2026-12-01',
        nextReviewDate: '2099-01-01',
        lastEditedById: editor.user.id,
        lastEditedByName: editor.user.fullName,
        lastEditedAt: nowIso,
      },
      {
        id: 'nc-draft',
        docNumber: 'WI-NC-003',
        title: 'Draft Doc',
        revisionNo: '00',
        docType: 'WI',
        docSubtype: null,
        category: 'Hematology',
        status: 'DRAFT',
        recordedById: editor.user.id,
        recordedByName: editor.user.fullName,
        recordedAt: nowIso,
        effectiveDate: '2026-12-10',
        nextReviewDate: '2027-12-10',
        lastEditedById: editor.user.id,
        lastEditedByName: editor.user.fullName,
        lastEditedAt: nowIso,
      },
      {
        id: 'nc-approved',
        docNumber: 'SD-NC-004',
        title: 'Approved Doc',
        revisionNo: '00',
        docType: 'SD',
        docSubtype: 'PI',
        category: 'Hematology',
        status: 'APPROVED',
        recordedById: editor.user.id,
        recordedByName: editor.user.fullName,
        recordedAt: nowIso,
        effectiveDate: '2026-12-10',
        nextReviewDate: '2027-12-10',
        lastEditedById: approver.user.id,
        lastEditedByName: approver.user.fullName,
        lastEditedAt: nowIso,
      },
      {
        id: 'nc-cancelled',
        docNumber: 'FM-NC-005',
        title: 'Cancelled Doc',
        revisionNo: '00',
        docType: 'FM',
        docSubtype: 'R',
        category: 'Chemistry',
        status: 'CANCELLED',
        recordedById: editor.user.id,
        recordedByName: editor.user.fullName,
        recordedAt: nowIso,
        effectiveDate: '2025-01-01',
        nextReviewDate: '2026-01-01',
        lastEditedById: admin.user.id,
        lastEditedByName: admin.user.fullName,
        lastEditedAt: nowIso,
        cancelledAt: nowIso,
      },
      {
        id: 'nc-destroyed',
        docNumber: 'FM-NC-006',
        title: 'Destroyed Doc',
        revisionNo: '00',
        docType: 'FM',
        docSubtype: 'R',
        category: 'Chemistry',
        status: 'DESTROYED',
        recordedById: editor.user.id,
        recordedByName: editor.user.fullName,
        recordedAt: nowIso,
        effectiveDate: '2020-01-01',
        nextReviewDate: '2021-01-01',
        lastEditedById: admin.user.id,
        lastEditedByName: admin.user.fullName,
        lastEditedAt: nowIso,
        cancelledAt: nowIso,
        destroyedAt: nowIso,
      },
    ]);

    await db.insert(controlledCopies).values([
      {
        id: 'nc-copy-1',
        revisionId: 'nc-active-overdue',
        copyNumber: 'CP-01',
        copyCount: 1,
        departmentOrLocation: 'Chemistry',
        recipientName: 'User A',
        copiedAt: '2026-12-10',
        recordedById: admin.user.id,
        notes: null,
        isActive: true,
        createdAt: nowIso,
      },
      {
        id: 'nc-copy-2',
        revisionId: 'nc-active-ok',
        copyNumber: 'CP-02',
        copyCount: 1,
        departmentOrLocation: 'Hematology',
        recipientName: 'User B',
        copiedAt: '2026-12-10',
        recordedById: admin.user.id,
        notes: null,
        isActive: false,
        createdAt: nowIso,
      },
    ]);

    await db.insert(documentWorkflowLogs).values({
      id: 'nc-log-1',
      revisionId: 'nc-active-overdue',
      docNumber: 'QM-NC-001',
      revisionNo: '01',
      action: 'PUBLISH_ACTIVE',
      fromStatus: 'APPROVED',
      toStatus: 'ACTIVE',
      actorId: admin.user.id,
      actorName: admin.user.fullName,
      comment: null,
      createdAt: nowIso,
    });

    await db.insert(documentReadLogs).values([
      {
        id: 'nc-read-1',
        revisionId: 'nc-active-overdue',
        userId: admin.user.id,
        userName: admin.user.fullName,
        department: 'Management',
        actionType: 'VIEW',
        readAt: nowIso,
      },
      {
        id: 'nc-read-2',
        revisionId: 'nc-active-overdue',
        userId: viewer.user.id,
        userName: viewer.user.fullName,
        department: 'Laboratory',
        actionType: 'ACKNOWLEDGE',
        readAt: nowIso,
      },
    ]);

    const adminRes = await navCountsGet(
      new Request('http://localhost:3000/api/nav-counts', { headers: { cookie: admin.cookie } })
    );
    expect(adminRes.status).toBe(200);
    const adminBody = (await adminRes.json()) as { counts: Record<string, number> };
    expect(adminBody.counts).toEqual({
      masterList: 2,
      inProgress: 2,
      reviewDue: 1,
      reviewDueOverdue: 1,
      publications: 1,
      revisions: 1,
      copies: 2,
      reads: 2,
      cancellations: 2,
    });

    const viewerRes = await navCountsGet(
      new Request('http://localhost:3000/api/nav-counts', { headers: { cookie: viewer.cookie } })
    );
    expect(viewerRes.status).toBe(200);
    const viewerBody = (await viewerRes.json()) as { counts: Record<string, number | undefined> };
    expect(viewerBody.counts).toEqual({
      masterList: 2,
      reviewDue: 1,
      reviewDueOverdue: 1,
      reads: 1,
    });
    expect(viewerBody.counts.inProgress).toBeUndefined();
    expect(viewerBody.counts.publications).toBeUndefined();
    expect(viewerBody.counts.revisions).toBeUndefined();
    expect(viewerBody.counts.copies).toBeUndefined();
    expect(viewerBody.counts.cancellations).toBeUndefined();

    const directViewer = await getSidebarNavCounts(
      {
        id: viewer.user.id,
        username: viewer.user.username,
        fullName: viewer.user.fullName,
        email: null,
        department: null,
        role: viewer.user.role,
        roleName: 'VIEWER',
        canDownload: false,
        isActive: true,
        mustChangePassword: false,
        permissions: [...DEFAULT_ROLE_PERMISSIONS.VIEWER],
      },
      dir
    );
    expect(directViewer).toEqual({
      masterList: 2,
      reviewDue: 1,
      reviewDueOverdue: 1,
      reads: 1,
    });
  });
});
