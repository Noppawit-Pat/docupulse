import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { eq } from 'drizzle-orm';
import { strToU8, zipSync } from 'fflate';
import { afterEach, describe, expect, it } from 'vitest';
import * as XLSX from 'xlsx';
import { POST as changePwdPost } from '../src/app/api/auth/change-password/route';
import { POST as loginPost } from '../src/app/api/auth/login/route';
import { GET as downloadGet } from '../src/app/api/documents/[id]/download/route';
import { GET as previewGet } from '../src/app/api/documents/[id]/preview/route';
import { POST as transitionPost } from '../src/app/api/documents/[id]/transition/route';
import { POST as uploadPost } from '../src/app/api/documents/[id]/upload/route';
import { POST as documentsPost } from '../src/app/api/documents/route';
import { closeDb, ensureDatabaseReady, getDb } from '../src/db';
import {
  appSettings,
  auditLogs,
  documentReadLogs,
  documentRevisions,
} from '../src/db/schema';
import { seedInitialUsersIfEmpty } from '../src/db/seed';
import {
  decryptStoredFile,
  deleteStoredFileIfExists,
  detectAllowedFileSignature,
  encryptAndStoreFile,
} from '../src/lib/file-vault';
import { buildSafePreviewPayload, sanitizePreviewHtml } from '../src/lib/preview';

function buildMinimalDocxBuffer(paragraphText: string, linkTarget?: string): Buffer {
  const contentTypes = `<?xml version="1.0" encoding="UTF-8"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
</Types>`;

  const rootRels = `<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`;

  const docRels = linkTarget
    ? `<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId5" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="${linkTarget}" TargetMode="External"/>
</Relationships>`
    : `<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"/>`;

  const hyperlinkXml = linkTarget
    ? `<w:p><w:hyperlink r:id="rId5"><w:r><w:t>ลิงก์ทดสอบ</w:t></w:r></w:hyperlink></w:p>`
    : '';

  const docXml = `<?xml version="1.0" encoding="UTF-8"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <w:body>
    <w:p><w:r><w:t>${paragraphText}</w:t></w:r></w:p>
    ${hyperlinkXml}
  </w:body>
</w:document>`;

  return Buffer.from(
    zipSync({
      '[Content_Types].xml': strToU8(contentTypes),
      '_rels/.rels': strToU8(rootRels),
      'word/_rels/document.xml.rels': strToU8(docRels),
      'word/document.xml': strToU8(docXml),
    })
  );
}

function buildXlsxBuffer(sheets: Array<{ name: string; rows: Array<Array<string | number>> }>): Buffer {
  const wb = XLSX.utils.book_new();
  for (const s of sheets) {
    const ws = XLSX.utils.aoa_to_sheet(s.rows);
    XLSX.utils.book_append_sheet(wb, ws, s.name);
  }
  return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
}

function buildXlsBuffer(sheetName: string, rows: Array<Array<string | number>>): Buffer {
  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.aoa_to_sheet(rows);
  XLSX.utils.book_append_sheet(wb, ws, sheetName);
  return XLSX.write(wb, { type: 'buffer', bookType: 'xls' }) as Buffer;
}

describe('encrypted file vault, magic-byte validation, and gated preview/download', () => {
  const dirs: string[] = [];
  const originalEnv = {
    DATA_DIR: process.env.DATA_DIR,
    SESSION_SECRET: process.env.SESSION_SECRET,
    FILE_ENCRYPTION_KEY: process.env.FILE_ENCRYPTION_KEY,
    COOKIE_SECURE: process.env.COOKIE_SECURE,
  };

  function makeTempDir(prefix = 'docupulse-t5-'): string {
    const dir = mkdtempSync(path.join(tmpdir(), prefix));
    dirs.push(dir);
    return dir;
  }

  async function setupAndAuthenticateUsers() {
    const dir = makeTempDir();
    process.env.DATA_DIR = dir;
    process.env.SESSION_SECRET =
      '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
    process.env.FILE_ENCRYPTION_KEY =
      'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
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
        user: { id: string; username: string; fullName: string; role: string; canDownload: boolean };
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

  function makeUploadRequest(
    revisionId: string,
    cookie: string,
    fileName: string,
    bytes: Buffer,
    mimeType = 'application/octet-stream',
    origin: string | null = 'http://localhost:3000'
  ): Request {
    const formData = new FormData();
    formData.append('file', new File([new Uint8Array(bytes)], fileName, { type: mimeType }));
    const headers: Record<string, string> = { cookie };
    if (origin) {
      headers.origin = origin;
    }
    return new Request(`http://localhost:3000/api/documents/${revisionId}/upload`, {
      method: 'POST',
      headers,
      body: formData,
    });
  }

  afterEach(() => {
    for (const dir of dirs.splice(0)) {
      closeDb(dir);
      try {
        rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 25 });
      } catch {
        // Ignore transient Windows file handle release delay.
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

  it('rejects spoofed extensions via magic bytes, encrypts at rest with AES-256-GCM, and deletes cleanly', async () => {
    const dir = makeTempDir();
    process.env.DATA_DIR = dir;
    process.env.FILE_ENCRYPTION_KEY =
      'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
    await ensureDatabaseReady(dir);
    await seedInitialUsersIfEmpty(dir);

    // Review Focus #2: HTML disguised as .pdf
    const fakePdf = Buffer.from('<html><script>alert(1)</script></html>');
    const badPdf = detectAllowedFileSignature(fakePdf, 'evil.pdf');
    expect(badPdf.valid).toBe(false);
    if (!badPdf.valid) {
      expect(badPdf.message).toContain('รองรับเฉพาะไฟล์');
    }

    // EXE disguised as .docx and plain ZIP disguised as .docx / .xlsx
    const fakeExeDocx = Buffer.from('MZ\x90\x00\x03\x00\x00\x00');
    expect(detectAllowedFileSignature(fakeExeDocx, 'malware.docx').valid).toBe(false);

    const plainZip = Buffer.from(zipSync({ 'readme.txt': strToU8('not an office doc') }));
    expect(detectAllowedFileSignature(plainZip, 'fake.docx').valid).toBe(false);
    expect(detectAllowedFileSignature(plainZip, 'fake.xlsx').valid).toBe(false);

    // Swapped OOXML extensions (.xlsx bytes renamed to .docx, .docx bytes renamed to .xlsx)
    const realDocx = buildMinimalDocxBuffer('ทดสอบเอกสาร');
    const realXlsx = buildXlsxBuffer([{ name: 'Sheet1', rows: [['A', 1]] }]);
    expect(detectAllowedFileSignature(realDocx, 'swapped.xlsx').valid).toBe(false);
    expect(detectAllowedFileSignature(realXlsx, 'swapped.docx').valid).toBe(false);
    expect(detectAllowedFileSignature(realDocx, 'valid.docx')).toEqual({
      valid: true,
      ext: 'docx',
      mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    });
    expect(detectAllowedFileSignature(realXlsx, 'valid.xlsx')).toEqual({
      valid: true,
      ext: 'xlsx',
      mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    });

    // Valid PDF, PNG, JPG, DOC, XLS signatures
    const realPdf = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\n');
    const goodPdf = detectAllowedFileSignature(realPdf, 'sop.pdf');
    expect(goodPdf).toEqual({ valid: true, ext: 'pdf', mime: 'application/pdf' });

    const realPng = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]);
    expect(detectAllowedFileSignature(realPng, 'scan.PNG')).toEqual({
      valid: true,
      ext: 'png',
      mime: 'image/png',
    });
    expect(detectAllowedFileSignature(realPng, 'spoof.jpg').valid).toBe(false);

    const realJpg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
    expect(detectAllowedFileSignature(realJpg, 'photo.jpg')).toEqual({
      valid: true,
      ext: 'jpg',
      mime: 'image/jpeg',
    });

    const realOleDoc = Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0x00]);
    expect(detectAllowedFileSignature(realOleDoc, 'legacy.doc')).toEqual({
      valid: true,
      ext: 'doc',
      mime: 'application/msword',
    });
    expect(detectAllowedFileSignature(realOleDoc, 'legacy.xls')).toEqual({
      valid: true,
      ext: 'xls',
      mime: 'application/vnd.ms-excel',
    });

    // Unsupported extension even with PDF bytes
    expect(detectAllowedFileSignature(realPdf, 'script.html').valid).toBe(false);

    // AES-256-GCM encrypt, verify ciphertext differs, decrypt, tamper detection, and delete
    const stored = await encryptAndStoreFile(realPdf, dir);
    const encPath = path.join(dir, 'uploads', `${stored.storedFileKey}.enc`);
    const rawOnDisk = readFileSync(encPath);
    expect(rawOnDisk.equals(realPdf)).toBe(false);

    const decrypted = await decryptStoredFile(stored, dir);
    expect(decrypted.equals(realPdf)).toBe(true);

    // Tampered authTag must reject decryption
    await expect(
      decryptStoredFile(
        {
          ...stored,
          authTagHex: stored.authTagHex.replace(/^./, (c) => (c === '0' ? '1' : '0')),
        },
        dir
      )
    ).rejects.toThrow();

    // Path traversal key must be rejected cleanly
    await expect(
      decryptStoredFile(
        {
          storedFileKey: '../escape',
          ivHex: stored.ivHex,
          authTagHex: stored.authTagHex,
        },
        dir
      )
    ).rejects.toThrow();

    // deleteStoredFileIfExists removes existing file and is idempotent if already absent
    await deleteStoredFileIfExists(stored.storedFileKey, dir);
    expect(existsSync(encPath)).toBe(false);
    await expect(deleteStoredFileIfExists(stored.storedFileKey, dir)).resolves.toBeUndefined();
  });

  it('enforces upload RBAC, DRAFT-only state, magic-byte rejection before disk write, and app_settings.maxUploadSizeMb limit', async () => {
    const { dir, db, admin, approver, editor, viewer } = await setupAndAuthenticateUsers();

    // Editor creates DRAFT document
    const createRes = await documentsPost(
      new Request('http://localhost:3000/api/documents', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          cookie: editor.cookie,
          origin: 'http://localhost:3000',
        },
        body: JSON.stringify({
          docNumber: 'WI-CHM-101',
          title: 'วิธีปฏิบัติงานตรวจวิเคราะห์สารเคมี',
          docType: 'WI',
          category: 'Chemistry',
          effectiveDate: '09/12/2569',
          nextReviewDate: '09/12/2570',
        }),
      })
    );
    expect(createRes.status).toBe(201);
    const docId = ((await createRes.json()) as { document: { id: string } }).document.id;

    const validPdf = Buffer.from('%PDF-1.4\n%Valid Thai Lab SOP\n');

    // CSRF missing origin -> 403
    const csrfRes = await uploadPost(
      makeUploadRequest(docId, editor.cookie, 'sop.pdf', validPdf, 'application/pdf', null),
      { params: Promise.resolve({ id: docId }) }
    );
    expect(csrfRes.status).toBe(403);

    // APPROVER and VIEWER cannot upload -> 403
    const approverRes = await uploadPost(
      makeUploadRequest(docId, approver.cookie, 'sop.pdf', validPdf, 'application/pdf'),
      { params: Promise.resolve({ id: docId }) }
    );
    expect(approverRes.status).toBe(403);

    const viewerRes = await uploadPost(
      makeUploadRequest(docId, viewer.cookie, 'sop.pdf', validPdf, 'application/pdf'),
      { params: Promise.resolve({ id: docId }) }
    );
    expect(viewerRes.status).toBe(403);

    // Spoofed HTML renamed to .pdf must fail with 400 and leave uploads/ empty
    const fakePdf = Buffer.from('<html><script>alert("xss")</script></html>');
    const spoofRes = await uploadPost(
      makeUploadRequest(docId, editor.cookie, 'evil.pdf', fakePdf, 'application/pdf'),
      { params: Promise.resolve({ id: docId }) }
    );
    expect(spoofRes.status).toBe(400);
    const spoofBody = (await spoofRes.json()) as { error: string };
    expect(spoofBody.error).toContain('รองรับเฉพาะไฟล์');
    expect(readdirSync(path.join(dir, 'uploads'))).toHaveLength(0);

    // Lower app_settings.maxUploadSizeMb to 1 MB and upload 1 MB + 1 byte -> 400 in Thai
    await db
      .update(appSettings)
      .set({ maxUploadSizeMb: 1, updatedAt: new Date().toISOString() })
      .where(eq(appSettings.id, 1));

    const oversizedPdf = Buffer.concat([
      Buffer.from('%PDF-1.4\n'),
      Buffer.alloc(1 * 1024 * 1024 + 10, 0x20),
    ]);
    const bigRes = await uploadPost(
      makeUploadRequest(docId, editor.cookie, 'oversized.pdf', oversizedPdf, 'application/pdf'),
      { params: Promise.resolve({ id: docId }) }
    );
    expect(bigRes.status).toBe(400);
    const bigBody = (await bigRes.json()) as { error: string };
    expect(bigBody.error).toContain('ไฟล์มีขนาดใหญ่เกินกว่าที่ระบบกำหนด');
    expect(bigBody.error).toContain('1 MB');
    expect(readdirSync(path.join(dir, 'uploads'))).toHaveLength(0);

    // Valid upload by editor with Thai filename succeeds (200) and replaces cleanly on second upload
    const okRes1 = await uploadPost(
      makeUploadRequest(docId, editor.cookie, 'คู่มือ-rev00.pdf', validPdf, 'application/pdf'),
      { params: Promise.resolve({ id: docId }) }
    );
    expect(okRes1.status).toBe(200);
    const [row1] = await db
      .select()
      .from(documentRevisions)
      .where(eq(documentRevisions.id, docId));
    expect(row1?.storedFileKey).toBeTruthy();
    expect(row1?.fileUrl).toBe(`/api/documents/${docId}/preview`);
    expect(row1?.originalFileName).toBe('คู่มือ-rev00.pdf');
    expect(row1?.fileMimeType).toBe('application/pdf');
    expect(readdirSync(path.join(dir, 'uploads'))).toEqual([`${row1!.storedFileKey}.enc`]);

    // Second upload replaces old .enc file cleanly
    const validPdf2 = Buffer.from('%PDF-1.7\n%Updated draft PDF\n');
    const okRes2 = await uploadPost(
      makeUploadRequest(docId, admin.cookie, 'คู่มือ-rev00-v2.pdf', validPdf2, 'application/pdf'),
      { params: Promise.resolve({ id: docId }) }
    );
    expect(okRes2.status).toBe(200);
    const [row2] = await db
      .select()
      .from(documentRevisions)
      .where(eq(documentRevisions.id, docId));
    expect(row2?.storedFileKey).not.toBe(row1?.storedFileKey);
    expect(readdirSync(path.join(dir, 'uploads'))).toEqual([`${row2!.storedFileKey}.enc`]);

    // Non-DRAFT document rejects upload with 400
    await db
      .update(documentRevisions)
      .set({ status: 'ACTIVE' })
      .where(eq(documentRevisions.id, docId));
    const nonDraftRes = await uploadPost(
      makeUploadRequest(docId, admin.cookie, 'late.pdf', validPdf2, 'application/pdf'),
      { params: Promise.resolve({ id: docId }) }
    );
    expect(nonDraftRes.status).toBe(400);
  });

  it('logs VIEW + enforces no-store + watermark on /preview, enforces 403 + DOWNLOAD_DENIED on /download, and returns 410 on DESTROYED', async () => {
    const { db, admin, editor, viewer } = await setupAndAuthenticateUsers();

    // Create DRAFT doc and upload a real Thai PDF
    const createRes = await documentsPost(
      new Request('http://localhost:3000/api/documents', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          cookie: editor.cookie,
          origin: 'http://localhost:3000',
        },
        body: JSON.stringify({
          docNumber: 'QM-MGT-200',
          title: 'คู่มือคุณภาพฉบับควบคุม',
          docType: 'QM',
          category: 'Management',
          effectiveDate: '09/12/2569',
          nextReviewDate: '09/12/2570',
        }),
      })
    );
    const docId = ((await createRes.json()) as { document: { id: string } }).document.id;
    const pdfBytes = Buffer.from('%PDF-1.4\n%Confidential Lab SOP\n%%EOF\n');

    const upRes = await uploadPost(
      makeUploadRequest(docId, editor.cookie, 'คู่มือคุณภาพ.pdf', pdfBytes, 'application/pdf'),
      { params: Promise.resolve({ id: docId }) }
    );
    expect(upRes.status).toBe(200);

    // VIEWER cannot preview or download a DRAFT document -> 403
    const viewerDraftPreview = await previewGet(
      new Request(`http://localhost:3000/api/documents/${docId}/preview`, {
        headers: { cookie: viewer.cookie },
      }),
      { params: Promise.resolve({ id: docId }) }
    );
    expect(viewerDraftPreview.status).toBe(403);

    const viewerDraftDownload = await downloadGet(
      new Request(`http://localhost:3000/api/documents/${docId}/download`, {
        headers: { cookie: viewer.cookie },
      }),
      { params: Promise.resolve({ id: docId }) }
    );
    expect(viewerDraftDownload.status).toBe(403);

    // Mark document ACTIVE
    await db
      .update(documentRevisions)
      .set({ status: 'ACTIVE' })
      .where(eq(documentRevisions.id, docId));

    // VIEWER (canDownload = false) previews ACTIVE doc -> 200, Cache-Control: no-store, private, watermarkText, VIEW log
    const viewerPreviewRes = await previewGet(
      new Request(`http://localhost:3000/api/documents/${docId}/preview`, {
        headers: { cookie: viewer.cookie },
      }),
      { params: Promise.resolve({ id: docId }) }
    );
    expect(viewerPreviewRes.status).toBe(200);
    const cacheControl = viewerPreviewRes.headers.get('cache-control') ?? '';
    expect(cacheControl).toContain('no-store');
    expect(cacheControl).toContain('private');

    const viewerPreviewJson = (await viewerPreviewRes.json()) as {
      canDownload: boolean;
      watermarkText: string | null;
      originalFileName: string;
      preview: { kind: string; ext: string; mime: string; base64: string; byteLength: number };
    };
    expect(viewerPreviewJson.canDownload).toBe(false);
    expect(viewerPreviewJson.watermarkText).toMatch(
      /^Laboratory Viewer · viewer · \d{2}\/\d{2}\/\d{4} \d{2}:\d{2}$/
    );
    expect(viewerPreviewJson.originalFileName).toBe('คู่มือคุณภาพ.pdf');
    expect(viewerPreviewJson.preview.kind).toBe('binary');
    expect(viewerPreviewJson.preview.ext).toBe('pdf');
    expect(Buffer.from(viewerPreviewJson.preview.base64, 'base64').equals(pdfBytes)).toBe(true);

    const readLogsAfterViewer = await db
      .select()
      .from(documentReadLogs)
      .where(eq(documentReadLogs.revisionId, docId));
    expect(readLogsAfterViewer).toHaveLength(1);
    expect(readLogsAfterViewer[0]!.userId).toBe(viewer.user.id);
    expect(readLogsAfterViewer[0]!.actionType).toBe('VIEW');

    // ADMIN (canDownload = true) previews -> watermarkText is null, logs another VIEW
    const adminPreviewRes = await previewGet(
      new Request(`http://localhost:3000/api/documents/${docId}/preview`, {
        headers: { cookie: admin.cookie },
      }),
      { params: Promise.resolve({ id: docId }) }
    );
    expect(adminPreviewRes.status).toBe(200);
    const adminPreviewJson = (await adminPreviewRes.json()) as {
      canDownload: boolean;
      watermarkText: string | null;
    };
    expect(adminPreviewJson.canDownload).toBe(true);
    expect(adminPreviewJson.watermarkText).toBeNull();

    // VIEWER (canDownload = false) calls /download -> 403 in Thai + DOWNLOAD_DENIED audit log
    const deniedDownloadRes = await downloadGet(
      new Request(`http://localhost:3000/api/documents/${docId}/download`, {
        headers: { cookie: viewer.cookie },
      }),
      { params: Promise.resolve({ id: docId }) }
    );
    expect(deniedDownloadRes.status).toBe(403);
    const deniedBody = (await deniedDownloadRes.json()) as { error: string };
    expect(deniedBody.error).toContain('สิทธิ์ดาวน์โหลด');

    const deniedAudits = await db
      .select()
      .from(auditLogs)
      .where(eq(auditLogs.action, 'DOWNLOAD_DENIED'));
    expect(deniedAudits).toHaveLength(1);
    expect(deniedAudits[0]!.actorId).toBe(viewer.user.id);
    expect(deniedAudits[0]!.entityId).toBe(docId);

    // ADMIN (canDownload = true) downloads -> 200 with exact original bytes, no-store, attachment header, and FILE_DOWNLOAD audit
    const okDownloadRes = await downloadGet(
      new Request(`http://localhost:3000/api/documents/${docId}/download`, {
        headers: { cookie: admin.cookie },
      }),
      { params: Promise.resolve({ id: docId }) }
    );
    expect(okDownloadRes.status).toBe(200);
    expect(okDownloadRes.headers.get('cache-control')).toContain('no-store');
    expect(okDownloadRes.headers.get('content-disposition')).toContain('attachment;');
    expect(okDownloadRes.headers.get('content-disposition')).toContain("filename*=UTF-8''");
    const downloadedBuf = Buffer.from(await okDownloadRes.arrayBuffer());
    expect(downloadedBuf.equals(pdfBytes)).toBe(true);

    const okAudits = await db
      .select()
      .from(auditLogs)
      .where(eq(auditLogs.action, 'FILE_DOWNLOAD'));
    expect(okAudits).toHaveLength(1);
    expect(okAudits[0]!.actorId).toBe(admin.user.id);

    // CANCELLED status: VIEWER gets 403, ADMIN can still preview & download before DESTROYED
    await db
      .update(documentRevisions)
      .set({ status: 'CANCELLED', cancelledAt: new Date().toISOString() })
      .where(eq(documentRevisions.id, docId));

    const cancelledViewerPreview = await previewGet(
      new Request(`http://localhost:3000/api/documents/${docId}/preview`, {
        headers: { cookie: viewer.cookie },
      }),
      { params: Promise.resolve({ id: docId }) }
    );
    expect(cancelledViewerPreview.status).toBe(403);

    const cancelledAdminDownload = await downloadGet(
      new Request(`http://localhost:3000/api/documents/${docId}/download`, {
        headers: { cookie: admin.cookie },
      }),
      { params: Promise.resolve({ id: docId }) }
    );
    expect(cancelledAdminDownload.status).toBe(200);

    // DESTROYED status -> both /preview and /download return 410 Gone in friendly Thai
    await db
      .update(documentRevisions)
      .set({
        status: 'DESTROYED',
        storedFileKey: null,
        fileUrl: null,
        fileIv: null,
        fileAuthTag: null,
        destroyedAt: new Date().toISOString(),
      })
      .where(eq(documentRevisions.id, docId));

    const preview410 = await previewGet(
      new Request(`http://localhost:3000/api/documents/${docId}/preview`, {
        headers: { cookie: admin.cookie },
      }),
      { params: Promise.resolve({ id: docId }) }
    );
    expect(preview410.status).toBe(410);
    expect(((await preview410.json()) as { error: string }).error).toBe(
      'เอกสารฉบับนี้ถูกทำลายตามรอบระยะเวลาการเก็บรักษาแล้ว'
    );

    const download410 = await downloadGet(
      new Request(`http://localhost:3000/api/documents/${docId}/download`, {
        headers: { cookie: admin.cookie },
      }),
      { params: Promise.resolve({ id: docId }) }
    );
    expect(download410.status).toBe(410);
    expect(((await download410.json()) as { error: string }).error).toBe(
      'เอกสารฉบับนี้ถูกทำลายตามรอบระยะเวลาการเก็บรักษาแล้ว'
    );
  });

  it('sanitizes DOCX mammoth HTML and parses XLSX/XLS/DOC safely without XSS leakage', async () => {
    const { editor } = await setupAndAuthenticateUsers();

    // 1. Direct HTML sanitizer coverage against script/on*/svg/iframe/javascript:/data-svg
    const dirtyHtml = [
      '<p onclick="alert(1)">หัวข้อเอกสาร</p>',
      '<script>alert(1)</script>',
      '<scr<script>ipt>alert(2)</script>',
      '<img src="x" onerror=alert(3)>',
      '<img src="data:image/svg+xml;base64,PHN2Zy8+">',
      '<img src="data:image/png;base64,iVBORw0KGgo=" alt="โลโก้">',
      '<svg onload="alert(4)"><circle/></svg>',
      '<iframe src="https://evil.example"></iframe>',
      '<a href="&#106;avascript:alert(5)">bad</a>',
      '<a href="https://lab.local/sop">good</a>',
    ].join('');

    const cleanHtml = sanitizePreviewHtml(dirtyHtml);
    expect(cleanHtml).toContain('หัวข้อเอกสาร');
    expect(cleanHtml).toContain('<img src="data:image/png;base64,iVBORw0KGgo=" alt="โลโก้">');
    expect(cleanHtml).toContain('href="https://lab.local/sop"');
    expect(cleanHtml).not.toMatch(/<script/i);
    expect(cleanHtml).not.toMatch(/on(click|error|load)\s*=/i);
    expect(cleanHtml).not.toMatch(/javascript:/i);
    expect(cleanHtml).not.toMatch(/<svg|<iframe/i);
    expect(cleanHtml).not.toContain('image/svg+xml');

    // 2. End-to-end DOCX upload + /preview with mammoth & javascript: hyperlink sanitization
    const createDocxRes = await documentsPost(
      new Request('http://localhost:3000/api/documents', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          cookie: editor.cookie,
          origin: 'http://localhost:3000',
        },
        body: JSON.stringify({
          docNumber: 'SD-LAB-301',
          title: 'คู่มือประกอบเครื่องมือ Word',
          docType: 'SD',
          docSubtype: 'MN',
          category: 'Chemistry',
          effectiveDate: '09/12/2569',
          nextReviewDate: '09/12/2570',
        }),
      })
    );
    const docxId = ((await createDocxRes.json()) as { document: { id: string } }).document.id;
    const docxBuffer = buildMinimalDocxBuffer('ขั้นตอนการสอบเทียบเครื่องวิเคราะห์', 'javascript:alert(1)');

    const upDocx = await uploadPost(
      makeUploadRequest(
        docxId,
        editor.cookie,
        'manual.docx',
        docxBuffer,
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
      ),
      { params: Promise.resolve({ id: docxId }) }
    );
    expect(upDocx.status).toBe(200);

    const previewDocxRes = await previewGet(
      new Request(`http://localhost:3000/api/documents/${docxId}/preview`, {
        headers: { cookie: editor.cookie },
      }),
      { params: Promise.resolve({ id: docxId }) }
    );
    expect(previewDocxRes.status).toBe(200);
    const previewDocxJson = (await previewDocxRes.json()) as {
      preview: { kind: string; ext: string; html: string };
    };
    expect(previewDocxJson.preview.kind).toBe('html');
    expect(previewDocxJson.preview.ext).toBe('docx');
    expect(previewDocxJson.preview.html).toContain('ขั้นตอนการสอบเทียบเครื่องวิเคราะห์');
    expect(previewDocxJson.preview.html).not.toMatch(/javascript:/i);

    // 3. XLSX & XLS parsing + <script> cell sanitization while keeping clinical '< 5 mg/dL'
    const xlsxBuf = buildXlsxBuffer([
      {
        name: 'ข้อมูลหลัก',
        rows: [
          ['รหัสทดสอบ', 'ค่าปกติ', 'หมายเหตุ'],
          ['GLU', '< 5 mg/dL', '<script>alert(9)</script>ปลอดภัย'],
        ],
      },
    ]);
    const xlsxPreview = await buildSafePreviewPayload(xlsxBuf, 'xlsx');
    expect(xlsxPreview.kind).toBe('sheets');
    if (xlsxPreview.kind === 'sheets') {
      expect(xlsxPreview.sheets).toHaveLength(1);
      expect(xlsxPreview.sheets[0]!.name).toBe('ข้อมูลหลัก');
      expect(xlsxPreview.sheets[0]!.rows[1]![1]).toBe('< 5 mg/dL');
      expect(xlsxPreview.sheets[0]!.rows[1]![2]).toBe('ปลอดภัย');
      expect(JSON.stringify(xlsxPreview)).not.toMatch(/<script/i);
    }

    const xlsBuf = buildXlsBuffer('LabXLS', [['หัวข้อ', 'ผล'], ['HB', '13.5']]);
    const xlsPreview = await buildSafePreviewPayload(xlsBuf, 'xls');
    expect(xlsPreview.kind).toBe('sheets');
    if (xlsPreview.kind === 'sheets') {
      expect(xlsPreview.sheets[0]!.rows[1]).toEqual(['HB', '13.5']);
    }

    // 4. Legacy binary .doc returns clean fallback without throwing
    const stubOleDoc = Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0x00, 0x00]);
    const docPreview = await buildSafePreviewPayload(stubOleDoc, 'doc');
    expect(docPreview.kind).toBe('fallback');
    if (docPreview.kind === 'fallback') {
      expect(docPreview.message).toContain('.doc');
    }

    // 5. PNG upload enables SUBMIT_REVIEW transition and serves binary image preview & download
    const createPngRes = await documentsPost(
      new Request('http://localhost:3000/api/documents', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          cookie: editor.cookie,
          origin: 'http://localhost:3000',
        },
        body: JSON.stringify({
          docNumber: 'FM-LAB-302',
          title: 'แผนผังห้องปฏิบัติการ PNG',
          docType: 'FM',
          docSubtype: 'Electronic Form',
          category: 'Management',
          effectiveDate: '09/12/2569',
          nextReviewDate: '09/12/2570',
        }),
      })
    );
    const pngId = ((await createPngRes.json()) as { document: { id: string } }).document.id;
    const pngBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]);

    const upPng = await uploadPost(
      makeUploadRequest(pngId, editor.cookie, 'floorplan.png', pngBytes, 'image/png'),
      { params: Promise.resolve({ id: pngId }) }
    );
    expect(upPng.status).toBe(200);

    const submitRes = await transitionPost(
      new Request(`http://localhost:3000/api/documents/${pngId}/transition`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          cookie: editor.cookie,
          origin: 'http://localhost:3000',
        },
        body: JSON.stringify({ targetAction: 'SUBMIT_REVIEW' }),
      }),
      { params: Promise.resolve({ id: pngId }) }
    );
    expect(submitRes.status).toBe(200);

    const prevPng = await previewGet(
      new Request(`http://localhost:3000/api/documents/${pngId}/preview`, {
        headers: { cookie: editor.cookie },
      }),
      { params: Promise.resolve({ id: pngId }) }
    );
    expect(prevPng.status).toBe(200);
    const prevPngJson = (await prevPng.json()) as {
      preview: { kind: string; ext: string; mime: string; base64: string };
    };
    expect(prevPngJson.preview).toMatchObject({ kind: 'binary', ext: 'png', mime: 'image/png' });
    expect(Buffer.from(prevPngJson.preview.base64, 'base64').equals(pngBytes)).toBe(true);

    const dlPng = await downloadGet(
      new Request(`http://localhost:3000/api/documents/${pngId}/download`, {
        headers: { cookie: editor.cookie },
      }),
      { params: Promise.resolve({ id: pngId }) }
    );
    expect(dlPng.status).toBe(200);
    expect(dlPng.headers.get('content-type')).toBe('image/png');
    expect(Buffer.from(await dlPng.arrayBuffer()).equals(pngBytes)).toBe(true);
  });

  it('returns plain Thai 500 JSON without leaking paths or crypto secrets on unexpected errors', async () => {
    const { dir, editor } = await setupAndAuthenticateUsers();

    // Corrupt DATA_DIR after login so route handlers encounter an unexpected DB/filesystem error
    const badPath = path.join(dir, 'not-a-directory');
    writeFileSync(badPath, 'blocker');
    process.env.DATA_DIR = badPath;

    const validPdf = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\n');
    const upErr = await uploadPost(
      makeUploadRequest('doc-any', editor.cookie, 'sop.pdf', validPdf, 'application/pdf'),
      { params: Promise.resolve({ id: 'doc-any' }) }
    );
    expect(upErr.status).toBe(500);
    const upBody = (await upErr.json()) as { error: string };
    expect(upBody.error).toContain('เกิดข้อผิดพลาดภายในระบบ');
    expect(upBody.error).not.toMatch(/ENOTDIR|SQLITE|aaaaaaaaaaaaaaaa/i);

    const prevErr = await previewGet(
      new Request('http://localhost:3000/api/documents/doc-any/preview', {
        headers: { cookie: editor.cookie },
      }),
      { params: Promise.resolve({ id: 'doc-any' }) }
    );
    expect(prevErr.status).toBe(500);

    const dlErr = await downloadGet(
      new Request('http://localhost:3000/api/documents/doc-any/download', {
        headers: { cookie: editor.cookie },
      }),
      { params: Promise.resolve({ id: 'doc-any' }) }
    );
    expect(dlErr.status).toBe(500);
  });
});
