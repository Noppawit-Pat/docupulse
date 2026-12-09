import { execFile } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { eq } from 'drizzle-orm';
import { strFromU8, unzipSync } from 'fflate';
import { PDFDocument } from 'pdf-lib';
import { afterEach, describe, expect, it, vi } from 'vitest';
import nextConfig from '../next.config';
import { GET as rolesGet, POST as rolesPost } from '../src/app/api/admin/roles/route';
import { DELETE as roleDelete, PATCH as rolePatch } from '../src/app/api/admin/roles/[code]/route';
import { POST as roleResetPost } from '../src/app/api/admin/roles/[code]/reset/route';
import { POST as usersPost } from '../src/app/api/admin/users/route';
import { POST as backupExportPost } from '../src/app/api/admin/backup/export/route';
import { POST as changePwdPost } from '../src/app/api/auth/change-password/route';
import { POST as loginPost } from '../src/app/api/auth/login/route';
import { POST as transitionPost } from '../src/app/api/documents/[id]/transition/route';
import { closeDb, ensureDatabaseReady, getDb, resolveDataDir } from '../src/db';
import { documentRevisions, roles, users } from '../src/db/schema';
import { seedInitialUsersIfEmpty } from '../src/db/seed';
import { getSessionSecret, verifySameOrigin } from '../src/lib/auth';
import { createAtomicBackupStream } from '../src/lib/backup';
import { hashPassword } from '../src/lib/crypto';
import { generateThaiReportPdf } from '../src/lib/pdf-export';
import { getReportData } from '../src/lib/reports';
import { userCreateSchema, userUpdateSchema } from '../src/lib/validation';

const execFileAsync = promisify(execFile);

describe('Final review fixes: security headers, streaming backup, auth/validation, RBAC, PDF truncation, and minor polish', () => {
  const dirs: string[] = [];
  const originalEnv = {
    DATA_DIR: process.env.DATA_DIR,
    SESSION_SECRET: process.env.SESSION_SECRET,
    COOKIE_SECURE: process.env.COOKIE_SECURE,
    NODE_ENV: process.env.NODE_ENV,
    VITEST: process.env.VITEST,
    NEXT_PHASE: process.env.NEXT_PHASE,
  };

  function makeTempDir(prefix = 'docupulse-final-'): string {
    const dir = mkdtempSync(path.join(tmpdir(), prefix));
    dirs.push(dir);
    return dir;
  }

  async function setupDbAndAdmin() {
    const dir = makeTempDir();
    process.env.DATA_DIR = dir;
    process.env.SESSION_SECRET =
      '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
    process.env.COOKIE_SECURE = 'false';

    await ensureDatabaseReady(dir);
    await seedInitialUsersIfEmpty(dir);

    const loginRes = await loginPost(
      new Request('http://localhost:3000/api/auth/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: 'http://localhost:3000' },
        body: JSON.stringify({ username: 'admin', password: 'ChangeMe123!' }),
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
          newPassword: 'AdminStrong#2569',
        }),
      })
    );
    expect(chgRes.status).toBe(200);
    const body = (await chgRes.json()) as {
      user: {
        id: string;
        username: string;
        fullName: string;
        email: string | null;
        department: string | null;
        role: string;
        roleName: string;
        canDownload: boolean;
        isActive: boolean;
        mustChangePassword: boolean;
        permissions: string[];
      };
    };

    return { dir, db: getDb(dir), adminCookie: cookie, adminUser: body.user };
  }

  afterEach(() => {
    vi.restoreAllMocks();
    vi.resetModules();
    for (const dir of dirs.splice(0)) {
      closeDb(dir);
      try {
        rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 25 });
      } catch {
        // On Windows, native libsql Statement finalizers can briefly hold SQLite files.
      }
    }
    if (originalEnv.DATA_DIR === undefined) delete process.env.DATA_DIR;
    else process.env.DATA_DIR = originalEnv.DATA_DIR;
    if (originalEnv.SESSION_SECRET === undefined) delete process.env.SESSION_SECRET;
    else process.env.SESSION_SECRET = originalEnv.SESSION_SECRET;
    if (originalEnv.COOKIE_SECURE === undefined) delete process.env.COOKIE_SECURE;
    else process.env.COOKIE_SECURE = originalEnv.COOKIE_SECURE;
    if (originalEnv.NODE_ENV === undefined) delete (process.env as Record<string, string | undefined>).NODE_ENV;
    else (process.env as Record<string, string | undefined>).NODE_ENV = originalEnv.NODE_ENV;
    if (originalEnv.VITEST === undefined) delete process.env.VITEST;
    else process.env.VITEST = originalEnv.VITEST;
    if (originalEnv.NEXT_PHASE === undefined) delete process.env.NEXT_PHASE;
    else process.env.NEXT_PHASE = originalEnv.NEXT_PHASE;
  });

  it('Critical #1: configures global CSP (no unsafe-inline in script-src), X-Frame-Options: DENY, Referrer-Policy, nosniff, external theme-init.js, and Caddy headers', async () => {
    expect(typeof nextConfig.headers).toBe('function');
    const headerRules = await nextConfig.headers!();
    expect(headerRules.length).toBeGreaterThanOrEqual(1);
    const globalRule = headerRules.find((r) => r.source === '/(.*)');
    expect(globalRule).toBeDefined();

    const headerMap = new Map(globalRule!.headers.map((h) => [h.key, h.value]));
    expect(headerMap.get('X-Content-Type-Options')).toBe('nosniff');
    expect(headerMap.get('X-Frame-Options')).toBe('DENY');
    expect(headerMap.get('Referrer-Policy')).toBe('same-origin');

    const csp = headerMap.get('Content-Security-Policy') ?? '';
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain("script-src 'self' 'wasm-unsafe-eval'");
    expect(csp).toContain("worker-src 'self' blob:");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("object-src 'none'");
    const scriptSrcDirective = csp
      .split(';')
      .map((s) => s.trim())
      .find((s) => s.startsWith('script-src'));
    expect(scriptSrcDirective).toBeDefined();
    expect(scriptSrcDirective).not.toContain("'unsafe-inline'");

    const layoutSrc = readFileSync(path.resolve(process.cwd(), 'src/app/layout.tsx'), 'utf8');
    expect(layoutSrc).toContain('src="/theme-init.js"');
    expect(layoutSrc).not.toContain('dangerouslySetInnerHTML');

    const themeInitJs = readFileSync(path.resolve(process.cwd(), 'public/theme-init.js'), 'utf8');
    expect(themeInitJs).toContain('docupulse-theme');
    expect(themeInitJs).toContain('data-theme');

    const caddyfile = readFileSync(path.resolve(process.cwd(), 'deploy/Caddyfile'), 'utf8');
    expect(caddyfile).toContain('?X-Content-Type-Options "nosniff"');
    expect(caddyfile).toContain('?X-Frame-Options "DENY"');
    expect(caddyfile).toContain('?Referrer-Policy "same-origin"');
    expect(caddyfile).toContain('-Server');

    const psLauncher = readFileSync(
      path.resolve(process.cwd(), 'scripts/start-windows-lan.ps1'),
      'utf8'
    );
    expect(psLauncher).toContain('?X-Content-Type-Options "nosniff"');
    expect(psLauncher).toContain('?X-Frame-Options "DENY"');
    expect(psLauncher).toContain('?Referrer-Policy "same-origin"');
    expect(psLauncher).toContain('-Server');
  });

  it('Critical #2: streams valid ZIP archive via createAtomicBackupStream & POST /api/admin/backup/export and cleans up temp files on completion and cancel', async () => {
    const { dir, adminCookie } = await setupDbAndAdmin();
    writeFileSync(path.join(dir, 'uploads', 'sample-file.enc'), Buffer.from('encrypted-payload-bytes'));

    // 1. Stream via HTTP endpoint
    const res = await backupExportPost(
      new Request('http://localhost:3000/api/admin/backup/export', {
        method: 'POST',
        headers: { cookie: adminCookie, origin: 'http://localhost:3000' },
      })
    );
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('application/zip');
    expect(res.headers.get('x-backup-sha256')).toMatch(/^[0-9a-f]{64}$/);
    const zipBytes = new Uint8Array(await res.arrayBuffer());
    expect(Number(res.headers.get('content-length'))).toBe(zipBytes.byteLength);

    const unzipped = unzipSync(zipBytes);
    expect(Object.keys(unzipped)).toContain('docupulse.db');
    expect(Object.keys(unzipped)).toContain('manifest.json');
    expect(Object.keys(unzipped)).toContain('uploads/sample-file.enc');
    const manifest = JSON.parse(strFromU8(unzipped['manifest.json']!)) as {
      excludesSecrets: boolean;
      uploads: Array<{ file: string }>;
    };
    expect(manifest.excludesSecrets).toBe(true);
    expect(manifest.uploads.map((u) => u.file)).toEqual(['uploads/sample-file.enc']);

    expect(readdirSync(path.join(dir, 'backups')).filter((f) => f.includes('tmp'))).toHaveLength(0);

    // 2. Cancelling stream mid-read cleans up temp .zip without leaks
    const streamResult = await createAtomicBackupStream(dir);
    expect(readdirSync(path.join(dir, 'backups')).filter((f) => f.includes('tmp-backup'))).toHaveLength(1);
    const reader = streamResult.stream.getReader();
    const firstChunk = await reader.read();
    expect(firstChunk.done).toBe(false);
    await reader.cancel('client aborted download');
    expect(readdirSync(path.join(dir, 'backups')).filter((f) => f.includes('tmp'))).toHaveLength(0);
  });

  it('Important #1: rejects >256-char and whitespace-only passwords and resets lockout counters on change-password', async () => {
    const { db, adminCookie } = await setupDbAndAdmin();

    // >256 char password rejected on login (400)
    const tooLongLogin = await loginPost(
      new Request('http://localhost:3000/api/auth/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: 'http://localhost:3000' },
        body: JSON.stringify({ username: 'admin', password: 'A'.repeat(257) }),
      })
    );
    expect(tooLongLogin.status).toBe(400);

    // Whitespace-only password rejected in userCreateSchema & userUpdateSchema & POST /api/admin/users
    expect(
      userCreateSchema.safeParse({
        username: 'ws.user',
        fullName: 'Whitespace User',
        role: 'VIEWER',
        password: '        ',
      }).success
    ).toBe(false);
    expect(userUpdateSchema.safeParse({ password: '        ' }).success).toBe(false);

    const wsUserRes = await usersPost(
      new Request('http://localhost:3000/api/admin/users', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          cookie: adminCookie,
          origin: 'http://localhost:3000',
        },
        body: JSON.stringify({
          username: 'ws.user',
          fullName: 'Whitespace User',
          role: 'VIEWER',
          password: '        ',
        }),
      })
    );
    expect(wsUserRes.status).toBe(400);

    // Whitespace-only and >256-char passwords rejected on change-password (400)
    const wsChangeRes = await changePwdPost(
      new Request('http://localhost:3000/api/auth/change-password', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          cookie: adminCookie,
          origin: 'http://localhost:3000',
        },
        body: JSON.stringify({
          currentPassword: 'AdminStrong#2569',
          newPassword: '        ',
        }),
      })
    );
    expect(wsChangeRes.status).toBe(400);

    const longChangeRes = await changePwdPost(
      new Request('http://localhost:3000/api/auth/change-password', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          cookie: adminCookie,
          origin: 'http://localhost:3000',
        },
        body: JSON.stringify({
          currentPassword: 'A'.repeat(257),
          newPassword: 'B'.repeat(257),
        }),
      })
    );
    expect(longChangeRes.status).toBe(400);

    // Pre-existing failedLoginAttempts / lockedUntil cleared on successful change-password
    await db
      .update(users)
      .set({
        failedLoginAttempts: 4,
        lockedUntil: new Date(Date.now() + 60_000).toISOString(),
      })
      .where(eq(users.username, 'admin'));

    const okChangeRes = await changePwdPost(
      new Request('http://localhost:3000/api/auth/change-password', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          cookie: adminCookie,
          origin: 'http://localhost:3000',
        },
        body: JSON.stringify({
          currentPassword: 'AdminStrong#2569',
          newPassword: 'AdminStrong#2570',
        }),
      })
    );
    expect(okChangeRes.status).toBe(200);

    const [updatedAdmin] = await db
      .select({
        failedLoginAttempts: users.failedLoginAttempts,
        lockedUntil: users.lockedUntil,
      })
      .from(users)
      .where(eq(users.username, 'admin'))
      .limit(1);
    expect(updatedAdmin?.failedLoginAttempts).toBe(0);
    expect(updatedAdmin?.lockedUntil).toBeNull();
  });

  it('Important #2 & Minor: allows GET /api/admin/roles for users:manage-only role while blocking RBAC mutations (403) and returning 404 on % role code', async () => {
    const { db, adminCookie } = await setupDbAndAdmin();
    const nowIso = new Date().toISOString();

    await db.insert(roles).values({
      code: 'USER_MANAGER_ONLY',
      name: 'ผู้จัดการผู้ใช้งานเท่านั้น',
      description: 'จัดการบัญชีผู้ใช้โดยไม่มีสิทธิ์ rbac:manage',
      isSystem: false,
      permissionsJson: JSON.stringify(['users:manage', 'documents:view_active']),
      createdAt: nowIso,
      updatedAt: nowIso,
    });

    await db.insert(users).values({
      id: 'u-mgr-only',
      username: 'user.manager',
      fullName: 'User Manager Only',
      email: 'umgr@docupulse.local',
      department: 'HR',
      role: 'USER_MANAGER_ONLY',
      canDownload: false,
      isActive: true,
      mustChangePassword: false,
      passwordHash: hashPassword('ManagerPass#2569'),
      failedLoginAttempts: 0,
      lockedUntil: null,
      createdAt: nowIso,
      updatedAt: nowIso,
    });

    const mgrLoginRes = await loginPost(
      new Request('http://localhost:3000/api/auth/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: 'http://localhost:3000' },
        body: JSON.stringify({ username: 'user.manager', password: 'ManagerPass#2569' }),
      })
    );
    expect(mgrLoginRes.status).toBe(200);
    const mgrCookie = mgrLoginRes.headers.get('set-cookie')!;

    // Allowed: GET /api/admin/roles
    const mgrRolesGet = await rolesGet(
      new Request('http://localhost:3000/api/admin/roles', { headers: { cookie: mgrCookie } })
    );
    expect(mgrRolesGet.status).toBe(200);
    const mgrRolesBody = (await mgrRolesGet.json()) as { roles: Array<{ code: string }> };
    expect(mgrRolesBody.roles.some((r) => r.code === 'USER_MANAGER_ONLY')).toBe(true);

    // Forbidden: POST/PATCH/DELETE/reset stay rbac:manage-only (403)
    const forbiddenMutations = await Promise.all([
      rolesPost(
        new Request('http://localhost:3000/api/admin/roles', {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            cookie: mgrCookie,
            origin: 'http://localhost:3000',
          },
          body: JSON.stringify({
            code: 'ILLEGAL_ROLE',
            name: 'Illegal',
            permissions: ['documents:view_active'],
          }),
        })
      ),
      rolePatch(
        new Request('http://localhost:3000/api/admin/roles/VIEWER', {
          method: 'PATCH',
          headers: {
            'content-type': 'application/json',
            cookie: mgrCookie,
            origin: 'http://localhost:3000',
          },
          body: JSON.stringify({ name: 'Hacked' }),
        }),
        { params: Promise.resolve({ code: 'VIEWER' }) }
      ),
      roleDelete(
        new Request('http://localhost:3000/api/admin/roles/USER_MANAGER_ONLY', {
          method: 'DELETE',
          headers: { cookie: mgrCookie, origin: 'http://localhost:3000' },
        }),
        { params: Promise.resolve({ code: 'USER_MANAGER_ONLY' }) }
      ),
      roleResetPost(
        new Request('http://localhost:3000/api/admin/roles/VIEWER/reset', {
          method: 'POST',
          headers: { cookie: mgrCookie, origin: 'http://localhost:3000' },
        }),
        { params: Promise.resolve({ code: 'VIEWER' }) }
      ),
    ]);
    for (const res of forbiddenMutations) {
      expect(res.status).toBe(403);
    }

    // Literal '%' in role code returns 404 (not URIError 500)
    const percentRes = await roleDelete(
      new Request('http://localhost:3000/api/admin/roles/%', {
        method: 'DELETE',
        headers: { cookie: adminCookie, origin: 'http://localhost:3000' },
      }),
      { params: Promise.resolve({ code: '%' }) }
    );
    expect(percentRes.status).toBe(404);
  });

  it('Important #4: emits PDF truncation metadata, Thai banner notice, and X-Report-Truncated/Total/Exported headers when capped', async () => {
    const { db, adminCookie, adminUser } = await setupDbAndAdmin();
    const nowIso = '2026-12-09T08:00:00.000Z';

    await db.insert(documentRevisions).values([
      {
        id: 'trunc-doc-1',
        docNumber: 'QM-TR-001',
        title: 'เอกสารทดสอบตัดทอน 1',
        revisionNo: '00',
        docType: 'QM',
        docSubtype: null,
        category: 'Management',
        status: 'ACTIVE',
        recordedById: adminUser.id,
        recordedByName: adminUser.fullName,
        recordedAt: nowIso,
        effectiveDate: '2026-12-09',
        nextReviewDate: '2027-12-09',
        lastEditedById: adminUser.id,
        lastEditedByName: adminUser.fullName,
        lastEditedAt: nowIso,
      },
      {
        id: 'trunc-doc-2',
        docNumber: 'QM-TR-002',
        title: 'เอกสารทดสอบตัดทอน 2',
        revisionNo: '00',
        docType: 'QM',
        docSubtype: null,
        category: 'Management',
        status: 'ACTIVE',
        recordedById: adminUser.id,
        recordedByName: adminUser.fullName,
        recordedAt: nowIso,
        effectiveDate: '2026-12-09',
        nextReviewDate: '2027-12-09',
        lastEditedById: adminUser.id,
        lastEditedByName: adminUser.fullName,
        lastEditedAt: nowIso,
      },
      {
        id: 'trunc-doc-3',
        docNumber: 'QM-TR-003',
        title: 'เอกสารทดสอบตัดทอน 3',
        revisionNo: '00',
        docType: 'QM',
        docSubtype: null,
        category: 'Management',
        status: 'ACTIVE',
        recordedById: adminUser.id,
        recordedByName: adminUser.fullName,
        recordedAt: nowIso,
        effectiveDate: '2026-12-09',
        nextReviewDate: '2027-12-09',
        lastEditedById: adminUser.id,
        lastEditedByName: adminUser.fullName,
        lastEditedAt: nowIso,
      },
    ]);

    const fullUser = {
      ...adminUser,
      permissions: adminUser.permissions as import('../src/lib/domain').PermissionCode[],
    };

    const cappedReport = await getReportData('master-list', {}, fullUser, {
      exportAll: true,
      maxExportRows: 2,
    });
    expect(cappedReport.kind).toBe('master-list');
    expect(cappedReport.truncated).toBe(true);
    expect(cappedReport.totalRows).toBe(3);
    expect(cappedReport.exportedRows).toBe(2);
    expect(cappedReport.rows).toHaveLength(2);
    expect(cappedReport.subtitle).toContain(
      'แสดงข้อมูล 2 จากทั้งหมด 3 รายการ (กรุณาระบุตัวกรองเพื่อดูครบทุกแถว)'
    );

    const pdfBytes = await generateThaiReportPdf(
      cappedReport.title,
      cappedReport.headers,
      cappedReport.rows,
      {
        generatedBy: cappedReport.generatedBy,
        generatedAtTh: cappedReport.generatedAtTh,
      },
      { subtitle: cappedReport.subtitle }
    );
    const loadedPdf = await PDFDocument.load(pdfBytes);
    expect(loadedPdf.getPageCount()).toBe(1);

    // Also verify GET /api/reports/pdf emits X-Report-Truncated, X-Report-Total, X-Report-Exported
    vi.resetModules();
    vi.doMock('../src/lib/reports', async (importOriginal) => {
      const actual = await importOriginal<typeof import('../src/lib/reports')>();
      return {
        ...actual,
        getReportData: async (
          kind: import('../src/lib/reports').ReportKind,
          filters: import('../src/lib/reports').ReportFilters,
          actor: import('../src/lib/auth').AuthUser,
          opts?: import('../src/lib/reports').GetReportOptions
        ) => actual.getReportData(kind, filters, actor, { ...opts, maxExportRows: 2 }),
      };
    });

    const { GET: mockedReportsPdfGet } = await import('../src/app/api/reports/pdf/route');
    const pdfRes = await mockedReportsPdfGet(
      new Request('http://localhost:3000/api/reports/pdf?kind=master-list', {
        headers: { cookie: adminCookie },
      })
    );
    expect(pdfRes.status).toBe(200);
    expect(pdfRes.headers.get('x-report-truncated')).toBe('true');
    expect(pdfRes.headers.get('x-report-total')).toBe('3');
    expect(pdfRes.headers.get('x-report-exported')).toBe('2');
    const routePdfBuf = new Uint8Array(await pdfRes.arrayBuffer());
    expect(Buffer.from(routePdfBuf.subarray(0, 5)).toString('ascii')).toBe('%PDF-');
    vi.doUnmock('../src/lib/reports');
  });

  it('Important #6: rejects unset, short, all-zero, or placeholder SESSION_SECRET in production while allowing build phase', () => {
    const envMutable = process.env as Record<string, string | undefined>;
    envMutable.NODE_ENV = 'production';
    delete process.env.VITEST;
    delete process.env.NEXT_PHASE;

    const badSecrets = [
      undefined,
      '',
      'too-short-secret',
      '0'.repeat(64),
      'replace-with-64-char-random-hex-secret-00000000000000000000000000',
    ];

    for (const candidate of badSecrets) {
      if (candidate === undefined) delete process.env.SESSION_SECRET;
      else process.env.SESSION_SECRET = candidate;
      expect(() => getSessionSecret()).toThrow(/SESSION_SECRET/i);
    }

    // Valid >=32 char secret works in production
    process.env.SESSION_SECRET = 'a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f90';
    expect(getSessionSecret()).toBe(process.env.SESSION_SECRET);

    // Static build phase does not throw even without SESSION_SECRET
    delete process.env.SESSION_SECRET;
    process.env.NEXT_PHASE = 'phase-production-build';
    expect(getSessionSecret()).toMatch(/^[0-9a-f]{64}$/);
  });

  it('Minor polish: empty DATA_DIR defaults to ./data, transition wraps early returns with no-store, verifySameOrigin validates x-forwarded-proto, and backup-cli rejects missing arg values', async () => {
    process.env.DATA_DIR = '   ';
    expect(resolveDataDir()).toBe(path.resolve('./data'));

    // verifySameOrigin rejects spoofed x-forwarded-proto
    const spoofedProtoRes = verifySameOrigin(
      new Request('http://127.0.0.1:3000/api/auth/login', {
        method: 'POST',
        headers: {
          host: 'example.com',
          'x-forwarded-proto': 'javascript',
          origin: 'javascript://example.com',
        },
      })
    );
    expect(spoofedProtoRes).not.toBeNull();
    expect(spoofedProtoRes?.status).toBe(403);

    // POST /api/documents/[id]/transition early CSRF & auth returns include Cache-Control: no-store
    const transitionCsrfRes = await transitionPost(
      new Request('http://localhost:3000/api/documents/doc-1/transition', {
        method: 'POST',
      }),
      { params: Promise.resolve({ id: 'doc-1' }) }
    );
    expect(transitionCsrfRes.status).toBe(403);
    expect(transitionCsrfRes.headers.get('cache-control')).toBe('no-store');

    const transitionAuthRes = await transitionPost(
      new Request('http://localhost:3000/api/documents/doc-1/transition', {
        method: 'POST',
        headers: { origin: 'http://localhost:3000' },
      }),
      { params: Promise.resolve({ id: 'doc-1' }) }
    );
    expect(transitionAuthRes.status).toBe(401);
    expect(transitionAuthRes.headers.get('cache-control')).toBe('no-store');

    // backup-cli.mjs guards missing --out / --data-dir arg values
    await expect(
      execFileAsync(process.execPath, [
        path.resolve(process.cwd(), 'scripts', 'backup-cli.mjs'),
        '--out',
      ])
    ).rejects.toThrow();
  });
});
