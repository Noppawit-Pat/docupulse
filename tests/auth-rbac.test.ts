import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { eq } from 'drizzle-orm';
import { afterEach, describe, expect, it } from 'vitest';
import { closeDb, ensureDatabaseReady, getDb } from '../src/db';
import { auditLogs, roles, sessions, users } from '../src/db/schema';
import { seedInitialUsersIfEmpty } from '../src/db/seed';
import { POST as changePwdPost } from '../src/app/api/auth/change-password/route';
import { POST as loginPost } from '../src/app/api/auth/login/route';
import { POST as logoutPost } from '../src/app/api/auth/logout/route';
import { GET as meGet } from '../src/app/api/auth/me/route';
import { requireAuth, verifySameOrigin } from '../src/lib/auth';
import { hashPassword, sha256Hex, verifyPassword } from '../src/lib/crypto';
import { DEFAULT_ROLE_PERMISSIONS } from '../src/lib/domain';
import { canPerformAction, hasPermission } from '../src/lib/rbac';

describe('4-role seeding, crypto, session security, dynamic RBAC, and audit logging', () => {
  const dirs: string[] = [];
  const originalEnv = {
    DATA_DIR: process.env.DATA_DIR,
    SESSION_SECRET: process.env.SESSION_SECRET,
    SESSION_IDLE_MINUTES: process.env.SESSION_IDLE_MINUTES,
    COOKIE_SECURE: process.env.COOKIE_SECURE,
    INITIAL_EDITOR_USERNAME: process.env.INITIAL_EDITOR_USERNAME,
    INITIAL_EDITOR_PASSWORD: process.env.INITIAL_EDITOR_PASSWORD,
  };

  function makeTempDir(prefix = 'docupulse-t3-'): string {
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

  it('hashes and verifies scrypt passwords with random salts and computes sha256Hex', () => {
    const h1 = hashPassword('StrongPass#2569');
    const h2 = hashPassword('StrongPass#2569');

    expect(h1).toMatch(/^scrypt\$[0-9a-f]{32}\$[0-9a-f]{128}$/);
    expect(h1).not.toBe(h2);
    expect(verifyPassword('StrongPass#2569', h1)).toBe(true);
    expect(verifyPassword('WrongPass', h1)).toBe(false);
    expect(verifyPassword('StrongPass#2569', 'invalid-format')).toBe(false);
    expect(sha256Hex('docupulse')).toMatch(/^[0-9a-f]{64}$/);
  });

  it('seeds all 4 roles idempotently, locks after 5 bad logins, blocks API calls until password changed, and logs audits', async () => {
    const dir = makeTempDir();
    process.env.DATA_DIR = dir;
    process.env.SESSION_SECRET =
      '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
    await ensureDatabaseReady(dir);
    await seedInitialUsersIfEmpty(dir);
    await seedInitialUsersIfEmpty(dir); // idempotent

    const db = getDb(dir);
    const allRoles = await db.select().from(roles);
    expect(allRoles.map((r) => r.code).sort()).toEqual([
      'ADMIN',
      'APPROVER',
      'EDITOR_REVIEWER',
      'VIEWER',
    ]);
    for (const roleRow of allRoles) {
      expect(roleRow.isSystem).toBe(true);
      const perms = JSON.parse(roleRow.permissionsJson);
      expect(perms).toEqual(
        DEFAULT_ROLE_PERMISSIONS[roleRow.code as keyof typeof DEFAULT_ROLE_PERMISSIONS]
      );
    }

    const allUsers = await db.select().from(users);
    expect(allUsers.map((u) => u.role).sort()).toEqual([
      'ADMIN',
      'APPROVER',
      'EDITOR_REVIEWER',
      'VIEWER',
    ]);
    expect(allUsers.find((u) => u.role === 'VIEWER')?.canDownload).toBe(false);
    expect(allUsers.find((u) => u.role === 'ADMIN')?.canDownload).toBe(true);
    expect(allUsers.every((u) => u.mustChangePassword === true)).toBe(true);

    // Login as seeded admin
    const loginReq = new Request('http://localhost:3000/api/auth/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'http://localhost:3000' },
      body: JSON.stringify({
        username: 'admin',
        password: process.env.INITIAL_ADMIN_PASSWORD || 'ChangeMe123!',
      }),
    });
    const loginRes = await loginPost(loginReq);
    expect(loginRes.status).toBe(200);
    const cookie = loginRes.headers.get('set-cookie')!;
    expect(cookie).toContain('HttpOnly');
    expect(cookie).toMatch(/SameSite=Lax/i);

    // /api/auth/me works even while mustChangePassword=true
    const meWhileMustChange = await meGet(
      new Request('http://localhost:3000/api/auth/me', { headers: { cookie } })
    );
    expect(meWhileMustChange.status).toBe(200);
    const meBody = await meWhileMustChange.json();
    expect(meBody.user.mustChangePassword).toBe(true);
    expect(meBody.user.permissions).toEqual(DEFAULT_ROLE_PERMISSIONS.ADMIN);

    // Review Focus #3: direct API call blocked while mustChangePassword=true
    const gated = await requireAuth(
      new Request('http://localhost:3000/api/documents', { headers: { cookie } })
    );
    expect(gated).toBeInstanceOf(Response);
    expect((gated as Response).status).toBe(403);

    // Change password unlocks API
    const chgRes = await changePwdPost(
      new Request('http://localhost:3000/api/auth/change-password', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          cookie,
          origin: 'http://localhost:3000',
        },
        body: JSON.stringify({
          currentPassword: process.env.INITIAL_ADMIN_PASSWORD || 'ChangeMe123!',
          newPassword: 'NewStrongPassword#2026',
        }),
      })
    );
    expect(chgRes.status).toBe(200);
    const ok = await requireAuth(
      new Request('http://localhost:3000/api/documents', { headers: { cookie } })
    );
    expect(ok).not.toBeInstanceOf(Response);

    // 5 failed logins lock viewer
    for (let i = 0; i < 5; i++) {
      const badRes = await loginPost(
        new Request('http://localhost:3000/api/auth/login', {
          method: 'POST',
          headers: { 'content-type': 'application/json', origin: 'http://localhost:3000' },
          body: JSON.stringify({ username: 'viewer', password: 'wrong' }),
        })
      );
      expect(badRes.status).toBe(i < 4 ? 401 : 423);
    }
    const lockedRes = await loginPost(
      new Request('http://localhost:3000/api/auth/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: 'http://localhost:3000' },
        body: JSON.stringify({
          username: 'viewer',
          password: process.env.INITIAL_VIEWER_PASSWORD || 'ChangeMe123!',
        }),
      })
    );
    expect(lockedRes.status).toBe(423);

    // Verify audit_logs recorded login, failed logins, lockout, and password change
    const logs = await db.select().from(auditLogs);
    const actions = logs.map((l) => l.action);
    expect(actions).toContain('LOGIN_SUCCESS');
    expect(actions).toContain('LOGIN_FAILED');
    expect(actions).toContain('LOGIN_LOCKED');
    expect(actions).toContain('PASSWORD_CHANGED');
  });

  it('enforces verifySameOrigin CSRF checks on mutating requests', async () => {
    const dir = makeTempDir();
    process.env.DATA_DIR = dir;
    process.env.SESSION_SECRET =
      '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
    await ensureDatabaseReady(dir);
    await seedInitialUsersIfEmpty(dir);

    // Safe GET allowed without origin
    expect(verifySameOrigin(new Request('http://localhost:3000/api/auth/me'))).toBeNull();

    // Missing Origin and Referer on POST rejected
    const missingOriginRes = verifySameOrigin(
      new Request('http://localhost:3000/api/documents', { method: 'POST' })
    );
    expect(missingOriginRes).toBeInstanceOf(Response);
    expect(missingOriginRes!.status).toBe(403);

    // Cross-site Origin on PATCH / DELETE rejected
    const evilPatchRes = verifySameOrigin(
      new Request('http://localhost:3000/api/documents/1', {
        method: 'PATCH',
        headers: { origin: 'https://evil.example' },
      })
    );
    expect(evilPatchRes!.status).toBe(403);

    const nullOriginDelete = verifySameOrigin(
      new Request('http://localhost:3000/api/documents/1', {
        method: 'DELETE',
        headers: { origin: 'null' },
      })
    );
    expect(nullOriginDelete!.status).toBe(403);

    // Matching Referer fallback allowed
    expect(
      verifySameOrigin(
        new Request('http://localhost:3000/api/documents', {
          method: 'POST',
          headers: { referer: 'http://localhost:3000/documents/new' },
        })
      )
    ).toBeNull();

    // Reverse-proxy forwarded host + proto allowed
    expect(
      verifySameOrigin(
        new Request('http://127.0.0.1:3000/api/auth/login', {
          method: 'POST',
          headers: {
            origin: 'https://qms.lab.local',
            'x-forwarded-proto': 'https',
            'x-forwarded-host': 'qms.lab.local',
          },
        })
      )
    ).toBeNull();

    // Login endpoint enforces CSRF
    const csrfLogin = await loginPost(
      new Request('http://localhost:3000/api/auth/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: 'https://evil.example' },
        body: JSON.stringify({ username: 'admin', password: 'ChangeMe123!' }),
      })
    );
    expect(csrfLogin.status).toBe(403);
  });

  it('enforces idle session expiry, 12h max lifetime, Secure cookie derivation, and logout revocation', async () => {
    const dir = makeTempDir();
    process.env.DATA_DIR = dir;
    process.env.SESSION_SECRET =
      '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
    process.env.SESSION_IDLE_MINUTES = '15';
    await ensureDatabaseReady(dir);
    await seedInitialUsersIfEmpty(dir);

    // X-Forwarded-Proto: https sets Secure flag
    const httpsLogin = await loginPost(
      new Request('http://127.0.0.1:3000/api/auth/login', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          origin: 'https://lab.local',
          'x-forwarded-proto': 'https',
          'x-forwarded-host': 'lab.local',
        },
        body: JSON.stringify({ username: 'admin', password: 'ChangeMe123!' }),
      })
    );
    expect(httpsLogin.status).toBe(200);
    const cookie = httpsLogin.headers.get('set-cookie')!;
    expect(cookie).toContain('Secure');

    // Change password so API checks are unlocked
    await changePwdPost(
      new Request('http://127.0.0.1:3000/api/auth/change-password', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          cookie,
          origin: 'https://lab.local',
          'x-forwarded-proto': 'https',
          'x-forwarded-host': 'lab.local',
        },
        body: JSON.stringify({
          currentPassword: 'ChangeMe123!',
          newPassword: 'UpdatedPassword#123',
        }),
      })
    );

    const db = getDb(dir);
    const activeAuth = await requireAuth(
      new Request('http://localhost:3000/api/documents', { headers: { cookie } })
    );
    expect(activeAuth).not.toBeInstanceOf(Response);
    const sessionId = (activeAuth as { sessionId: string }).sessionId;

    // Simulate 16 minutes of idle time (> 15 min SESSION_IDLE_MINUTES)
    const staleActivity = new Date(Date.now() - 16 * 60 * 1000).toISOString();
    await db
      .update(sessions)
      .set({ lastActivityAt: staleActivity })
      .where(eq(sessions.id, sessionId));

    const idleExpired = await requireAuth(
      new Request('http://localhost:3000/api/documents', { headers: { cookie } })
    );
    expect(idleExpired).toBeInstanceOf(Response);
    expect((idleExpired as Response).status).toBe(401);

    // Session row should be cleaned up on expiry
    const remaining = await db.select().from(sessions).where(eq(sessions.id, sessionId));
    expect(remaining).toHaveLength(0);

    // Re-login and test logout revocation + audit log
    const login2 = await loginPost(
      new Request('http://localhost:3000/api/auth/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: 'http://localhost:3000' },
        body: JSON.stringify({ username: 'admin', password: 'UpdatedPassword#123' }),
      })
    );
    const cookie2 = login2.headers.get('set-cookie')!;
    const logoutRes = await logoutPost(
      new Request('http://localhost:3000/api/auth/logout', {
        method: 'POST',
        headers: { cookie: cookie2, origin: 'http://localhost:3000' },
      })
    );
    expect(logoutRes.status).toBe(200);
    expect(logoutRes.headers.get('set-cookie')).toContain('Max-Age=0');

    const afterLogout = await requireAuth(
      new Request('http://localhost:3000/api/documents', { headers: { cookie: cookie2 } })
    );
    expect(afterLogout).toBeInstanceOf(Response);
    expect((afterLogout as Response).status).toBe(401);

    const logs = await db.select().from(auditLogs);
    expect(logs.some((l) => l.action === 'LOGOUT')).toBe(true);
  });

  it('hydrates live permissions from roles including custom roles and enforces self-review guard', async () => {
    const dir = makeTempDir();
    process.env.DATA_DIR = dir;
    process.env.SESSION_SECRET =
      '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
    await ensureDatabaseReady(dir);
    await seedInitialUsersIfEmpty(dir);

    const db = getDb(dir);
    const now = new Date().toISOString();

    // Create a custom role in DB roles table
    await db.insert(roles).values({
      code: 'QA_OFFICER',
      name: 'เจ้าหน้าที่ QA',
      description: 'Custom QA role',
      isSystem: false,
      permissionsJson: JSON.stringify(['documents:view_active', 'documents:approve', 'audit:view']),
      createdAt: now,
      updatedAt: now,
    });

    await db.insert(users).values({
      id: 'user-qa-1',
      username: 'qa.officer',
      fullName: 'QA Officer',
      email: 'qa.officer@docupulse.local',
      department: 'QA',
      role: 'QA_OFFICER',
      canDownload: true,
      isActive: true,
      mustChangePassword: false,
      passwordHash: hashPassword('CustomRolePass#1'),
      failedLoginAttempts: 0,
      lockedUntil: null,
      createdAt: now,
      updatedAt: now,
    });

    const loginRes = await loginPost(
      new Request('http://localhost:3000/api/auth/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: 'http://localhost:3000' },
        body: JSON.stringify({ username: 'qa.officer', password: 'CustomRolePass#1' }),
      })
    );
    expect(loginRes.status).toBe(200);
    const cookie = loginRes.headers.get('set-cookie')!;

    const authResult = await requireAuth(
      new Request('http://localhost:3000/api/documents', { headers: { cookie } })
    );
    expect(authResult).not.toBeInstanceOf(Response);
    const qaUser = (authResult as { user: import('../src/lib/auth').AuthUser }).user;

    expect(hasPermission(qaUser, 'documents:approve')).toBe(true);
    expect(hasPermission(qaUser, 'documents:publish')).toBe(false);
    expect(canPerformAction(qaUser, 'APPROVE', { status: 'PENDING_APPROVED' })).toBe(true);
    expect(canPerformAction(qaUser, 'PUBLISH_ACTIVE', { status: 'APPROVED' })).toBe(false);

    // Permission check in requireAuth denies missing permission in plain Thai
    const forbidden = await requireAuth(
      new Request('http://localhost:3000/api/documents', { headers: { cookie } }),
      { permission: 'documents:publish' }
    );
    expect(forbidden).toBeInstanceOf(Response);
    expect((forbidden as Response).status).toBe(403);
    const forbiddenJson = await (forbidden as Response).json();
    expect(forbiddenJson.error).not.toMatch(/SQL|Error:|Exception/i);

    // Update QA_OFFICER role permissions dynamically in DB -> next request picks it up live!
    await db
      .update(roles)
      .set({
        permissionsJson: JSON.stringify(['documents:view_active', 'documents:publish']),
        updatedAt: new Date().toISOString(),
      })
      .where(eq(roles.code, 'QA_OFFICER'));

    const allowedNow = await requireAuth(
      new Request('http://localhost:3000/api/documents', { headers: { cookie } }),
      { permission: 'documents:publish' }
    );
    expect(allowedNow).not.toBeInstanceOf(Response);
    const updatedUser = (allowedNow as { user: import('../src/lib/auth').AuthUser }).user;
    expect(hasPermission(updatedUser, 'documents:publish')).toBe(true);
    expect(hasPermission(updatedUser, 'documents:approve')).toBe(false);

    // Self-review guard: non-ADMIN cannot review own recorded document; ADMIN can
    const editorUser: import('../src/lib/auth').AuthUser = {
      id: 'ed-1',
      username: 'editor',
      fullName: 'Editor',
      email: null,
      department: null,
      role: 'EDITOR_REVIEWER',
      roleName: 'Editor',
      canDownload: true,
      isActive: true,
      mustChangePassword: false,
      permissions: [...DEFAULT_ROLE_PERMISSIONS.EDITOR_REVIEWER],
    };
    expect(
      canPerformAction(editorUser, 'REVIEW_PASS', {
        recordedById: 'ed-1',
        status: 'PENDING_REVIEW',
      })
    ).toBe(false);
    expect(
      canPerformAction(editorUser, 'REVIEW_PASS', {
        recordedById: 'other-user',
        status: 'PENDING_REVIEW',
      })
    ).toBe(true);

    const adminUser: import('../src/lib/auth').AuthUser = {
      ...editorUser,
      id: 'adm-1',
      role: 'ADMIN',
      permissions: [...DEFAULT_ROLE_PERMISSIONS.ADMIN],
    };
    expect(
      canPerformAction(adminUser, 'REVIEW_PASS', {
        recordedById: 'adm-1',
        status: 'PENDING_REVIEW',
      })
    ).toBe(true);
  });

  it('enforces 12h absolute session max lifetime, COOKIE_SECURE flag, lockout recovery, and session revocation on password change', async () => {
    const dir = makeTempDir();
    process.env.DATA_DIR = dir;
    process.env.SESSION_SECRET =
      '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
    process.env.INITIAL_EDITOR_USERNAME = 'chief_editor';
    process.env.INITIAL_EDITOR_PASSWORD = 'EditorInit#2026';
    await ensureDatabaseReady(dir);
    await seedInitialUsersIfEmpty(dir);

    const db = getDb(dir);

    // Verify COOKIE_SECURE=true sets Secure even on localhost HTTP, and COOKIE_SECURE=false omits it
    process.env.COOKIE_SECURE = 'true';
    const secLogin = await loginPost(
      new Request('http://localhost:3000/api/auth/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: 'http://localhost:3000' },
        body: JSON.stringify({ username: 'chief_editor', password: 'EditorInit#2026' }),
      })
    );
    expect(secLogin.status).toBe(200);
    const cookie1 = secLogin.headers.get('set-cookie')!;
    expect(cookie1).toContain('Secure');

    process.env.COOKIE_SECURE = 'false';
    const plainLogin = await loginPost(
      new Request('http://localhost:3000/api/auth/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: 'http://localhost:3000' },
        body: JSON.stringify({ username: 'chief_editor', password: 'EditorInit#2026' }),
      })
    );
    expect(plainLogin.status).toBe(200);
    const cookie2 = plainLogin.headers.get('set-cookie')!;
    expect(cookie2).not.toContain('Secure');

    // Change password with cookie2 -> unlocks cookie2 and revokes cookie1
    const badChg = await changePwdPost(
      new Request('http://localhost:3000/api/auth/change-password', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          cookie: cookie2,
          origin: 'http://localhost:3000',
        },
        body: JSON.stringify({
          currentPassword: 'WrongCurrentPassword',
          newPassword: 'AnotherStrongPass#2026',
        }),
      })
    );
    expect(badChg.status).toBe(400);

    const okChg = await changePwdPost(
      new Request('http://localhost:3000/api/auth/change-password', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          cookie: cookie2,
          origin: 'http://localhost:3000',
        },
        body: JSON.stringify({
          currentPassword: 'EditorInit#2026',
          newPassword: 'EditorStrongPass#2026',
        }),
      })
    );
    expect(okChg.status).toBe(200);

    const oldSessionRes = await requireAuth(
      new Request('http://localhost:3000/api/documents', { headers: { cookie: cookie1 } })
    );
    expect(oldSessionRes).toBeInstanceOf(Response);
    expect((oldSessionRes as Response).status).toBe(401);

    const currentSessionRes = await requireAuth(
      new Request('http://localhost:3000/api/documents', { headers: { cookie: cookie2 } })
    );
    expect(currentSessionRes).not.toBeInstanceOf(Response);
    const currentSessionId = (currentSessionRes as { sessionId: string }).sessionId;

    // Tampered token rejected
    const tamperedCookie = cookie2.replace(/docupulse_session=([^;]+)/, 'docupulse_session=deadbeef.cafebabe');
    const tamperedRes = await requireAuth(
      new Request('http://localhost:3000/api/documents', { headers: { cookie: tamperedCookie } })
    );
    expect(tamperedRes).toBeInstanceOf(Response);
    expect((tamperedRes as Response).status).toBe(401);

    // Role restriction check
    const wrongRoleRes = await requireAuth(
      new Request('http://localhost:3000/api/documents', { headers: { cookie: cookie2 } }),
      { roles: ['ADMIN'] }
    );
    expect(wrongRoleRes).toBeInstanceOf(Response);
    expect((wrongRoleRes as Response).status).toBe(403);

    // Simulate 12h absolute session expiry even when lastActivityAt is fresh
    await db
      .update(sessions)
      .set({
        expiresAt: new Date(Date.now() - 1000).toISOString(),
        lastActivityAt: new Date().toISOString(),
      })
      .where(eq(sessions.id, currentSessionId));

    const maxLifetimeExpired = await requireAuth(
      new Request('http://localhost:3000/api/documents', { headers: { cookie: cookie2 } })
    );
    expect(maxLifetimeExpired).toBeInstanceOf(Response);
    expect((maxLifetimeExpired as Response).status).toBe(401);

    // Lockout expires cleanly after 15 minutes
    await db
      .update(users)
      .set({
        failedLoginAttempts: 5,
        lockedUntil: new Date(Date.now() - 1000).toISOString(),
      })
      .where(eq(users.username, 'viewer'));

    const postLockLogin = await loginPost(
      new Request('http://localhost:3000/api/auth/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: 'http://localhost:3000' },
        body: JSON.stringify({ username: 'viewer', password: 'ChangeMe123!' }),
      })
    );
    expect(postLockLogin.status).toBe(200);
    const [viewerAfter] = await db.select().from(users).where(eq(users.username, 'viewer'));
    expect(viewerAfter?.failedLoginAttempts).toBe(0);
    expect(viewerAfter?.lockedUntil).toBeNull();
  });

  it('serializes concurrent failed login bursts inside a transaction and locks at 5 attempts', async () => {
    const dir = makeTempDir();
    process.env.DATA_DIR = dir;
    process.env.SESSION_SECRET =
      '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
    await ensureDatabaseReady(dir);
    await seedInitialUsersIfEmpty(dir);

    const db = getDb(dir);

    const burstResponses = await Promise.all(
      Array.from({ length: 5 }, () =>
        loginPost(
          new Request('http://localhost:3000/api/auth/login', {
            method: 'POST',
            headers: { 'content-type': 'application/json', origin: 'http://localhost:3000' },
            body: JSON.stringify({ username: 'viewer', password: 'wrong-password' }),
          })
        )
      )
    );

    const statuses = burstResponses.map((res) => res.status).sort((a, b) => a - b);
    expect(statuses).toEqual([401, 401, 401, 401, 423]);

    const [viewerRow] = await db.select().from(users).where(eq(users.username, 'viewer'));
    expect(viewerRow?.failedLoginAttempts).toBe(5);
    expect(viewerRow?.lockedUntil).not.toBeNull();

    const followUpValid = await loginPost(
      new Request('http://localhost:3000/api/auth/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: 'http://localhost:3000' },
        body: JSON.stringify({ username: 'viewer', password: 'ChangeMe123!' }),
      })
    );
    expect(followUpValid.status).toBe(423);
  });

  it('returns plain Thai 500 JSON without leaking internal details when auth routes encounter unexpected errors', async () => {
    const dir = makeTempDir();
    process.env.DATA_DIR = dir;
    process.env.SESSION_SECRET =
      '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
    await ensureDatabaseReady(dir);
    await seedInitialUsersIfEmpty(dir);

    // Obtain a valid signed session cookie before pointing DATA_DIR to an unusable path
    const loginRes = await loginPost(
      new Request('http://localhost:3000/api/auth/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: 'http://localhost:3000' },
        body: JSON.stringify({ username: 'admin', password: 'ChangeMe123!' }),
      })
    );
    expect(loginRes.status).toBe(200);
    const cookie = loginRes.headers.get('set-cookie')!;

    const blockingFile = path.join(dir, 'not-a-directory');
    writeFileSync(blockingFile, 'occupied');
    process.env.DATA_DIR = blockingFile;

    const routes: Array<Promise<Response>> = [
      loginPost(
        new Request('http://localhost:3000/api/auth/login', {
          method: 'POST',
          headers: { 'content-type': 'application/json', origin: 'http://localhost:3000' },
          body: JSON.stringify({ username: 'admin', password: 'ChangeMe123!' }),
        })
      ),
      meGet(new Request('http://localhost:3000/api/auth/me', { headers: { cookie } })),
      logoutPost(
        new Request('http://localhost:3000/api/auth/logout', {
          method: 'POST',
          headers: { cookie, origin: 'http://localhost:3000' },
        })
      ),
      changePwdPost(
        new Request('http://localhost:3000/api/auth/change-password', {
          method: 'POST',
          headers: { 'content-type': 'application/json', cookie, origin: 'http://localhost:3000' },
          body: JSON.stringify({
            currentPassword: 'ChangeMe123!',
            newPassword: 'NewStrongPassword#2026',
          }),
        })
      ),
    ];

    const responses = await Promise.all(routes);
    for (const res of responses) {
      expect(res.status).toBe(500);
      expect(res.headers.get('cache-control')).toBe('no-store');
      const body = (await res.json()) as { error: string };
      expect(body.error).toBe('เกิดข้อผิดพลาดภายในระบบ กรุณาลองใหม่อีกครั้ง');
      expect(body.error).not.toMatch(/SQL|EEXIST|ENOTDIR|Error:|stack/i);
    }
  });
});
