import { randomBytes, randomUUID } from 'node:crypto';
import { and, eq, ne } from 'drizzle-orm';
import { NextResponse } from 'next/server';
import { ensureDatabaseReady, getDb } from '@/db';
import { roles, sessions, users } from '@/db/schema';
import { hmacSha256Hex, safeCompareHex, sha256Hex } from '@/lib/crypto';
import { PERMISSION_CODES, type PermissionCode } from '@/lib/domain';
import { hasPermission } from '@/lib/rbac';

export const SESSION_COOKIE_NAME = 'docupulse_session';
export const SESSION_MAX_LIFETIME_MS = 12 * 60 * 60 * 1000;
export const SESSION_MAX_AGE_SECONDS = 12 * 60 * 60;
const DEFAULT_IDLE_MINUTES = 60;
const SAFE_HTTP_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
const VALID_PERMISSION_SET = new Set<string>(PERMISSION_CODES);

export interface AuthUser {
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
  permissions: PermissionCode[];
}

export interface RequireAuthOptions {
  allowMustChangePassword?: boolean;
  roles?: string[];
  permission?: PermissionCode;
}

export interface RequireAuthResult {
  user: AuthUser;
  sessionId: string;
}

const globalForSecret = globalThis as unknown as {
  __docupulseEphemeralSessionSecret?: string;
};

function isWeakOrPlaceholderSessionSecret(secret: string): boolean {
  if (secret.length < 32) {
    return true;
  }
  if (/^0+$/.test(secret)) {
    return true;
  }
  if (secret.toLowerCase().includes('replace-with-')) {
    return true;
  }
  return false;
}

export function getSessionSecret(): string {
  const configured = process.env.SESSION_SECRET?.trim() ?? '';
  const isProdRuntime =
    process.env.NODE_ENV === 'production' &&
    process.env.VITEST !== 'true' &&
    process.env.NEXT_PHASE !== 'phase-production-build';

  if (isProdRuntime) {
    if (!configured || isWeakOrPlaceholderSessionSecret(configured)) {
      throw new Error(
        'SESSION_SECRET must be configured in production with at least 32 non-placeholder characters'
      );
    }
    return configured;
  }

  if (configured) {
    return configured;
  }
  if (!globalForSecret.__docupulseEphemeralSessionSecret) {
    globalForSecret.__docupulseEphemeralSessionSecret = randomBytes(32).toString('hex');
  }
  return globalForSecret.__docupulseEphemeralSessionSecret;
}

function getIdleTimeoutMs(): number {
  const raw = process.env.SESSION_IDLE_MINUTES;
  if (!raw) {
    return DEFAULT_IDLE_MINUTES * 60 * 1000;
  }
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return DEFAULT_IDLE_MINUTES * 60 * 1000;
  }
  return parsed * 60 * 1000;
}

/**
 * Logs an unexpected server-side error without exposing internal details and returns a friendly Thai 500 JSON response.
 */
export function internalServerErrorResponse(context: string, err: unknown): NextResponse {
  console.error(`[DocuPulse] ${context}:`, err);
  return NextResponse.json(
    { error: 'เกิดข้อผิดพลาดภายในระบบ กรุณาลองใหม่อีกครั้ง' },
    { status: 500, headers: { 'Cache-Control': 'no-store' } }
  );
}

/**
 * Extracts client IP address from reverse-proxy headers if present.
 */
export function getRequestIp(req: Request): string | null {
  const forwardedFor = req.headers.get('x-forwarded-for');
  if (forwardedFor) {
    const first = forwardedFor.split(',')[0]?.trim();
    if (first) {
      return first;
    }
  }
  const realIp = req.headers.get('x-real-ip')?.trim();
  return realIp || null;
}

/**
 * Determines whether the `Secure` cookie attribute should be set based on HTTPS proxy headers or `COOKIE_SECURE`.
 */
export function isSecureRequest(req: Request): boolean {
  const forwardedProto = req.headers
    .get('x-forwarded-proto')
    ?.split(',')[0]
    ?.trim()
    .toLowerCase();
  if (forwardedProto === 'https') {
    return true;
  }
  if (process.env.COOKIE_SECURE === 'true') {
    return true;
  }
  if (process.env.COOKIE_SECURE === 'false') {
    return false;
  }
  try {
    return new URL(req.url).protocol === 'https:';
  } catch {
    return false;
  }
}

/**
 * Parses a role's `permissionsJson` column safely into valid `PermissionCode[]`.
 */
export function parsePermissionsJson(raw: string): PermissionCode[] {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      return [];
    }
    const unique: PermissionCode[] = [];
    for (const item of parsed) {
      if (typeof item === 'string' && VALID_PERMISSION_SET.has(item)) {
        const perm = item as PermissionCode;
        if (!unique.includes(perm)) {
          unique.push(perm);
        }
      }
    }
    return unique;
  } catch {
    return [];
  }
}

function extractSessionCookie(req: Request): string | null {
  const header = req.headers.get('cookie');
  if (!header) {
    return null;
  }

  const prefix = `${SESSION_COOKIE_NAME}=`;
  for (const segment of header.split(';')) {
    const trimmed = segment.trim();
    if (trimmed.startsWith(prefix)) {
      const value = trimmed.slice(prefix.length).trim();
      return value || null;
    }
  }
  return null;
}

function signToken(rawToken: string): string {
  const signature = hmacSha256Hex(rawToken, getSessionSecret());
  return `${rawToken}.${signature}`;
}

function verifySignedToken(cookieValue: string): string | null {
  const parts = cookieValue.split('.');
  if (parts.length !== 2) {
    return null;
  }
  const [rawToken, signature] = parts;
  if (!rawToken || !signature || !/^[0-9a-f]{64}$/i.test(rawToken)) {
    return null;
  }
  const expectedSig = hmacSha256Hex(rawToken, getSessionSecret());
  if (!safeCompareHex(signature, expectedSig)) {
    return null;
  }
  return rawToken;
}

/**
 * Verifies same-origin CSRF protection on mutating requests (`POST`, `PATCH`, `DELETE`, `PUT`).
 * Returns `null` when valid, or a `403` `NextResponse` in friendly Thai when blocked.
 */
export function verifySameOrigin(req: Request): NextResponse | null {
  if (SAFE_HTTP_METHODS.has(req.method.toUpperCase())) {
    return null;
  }

  const allowedOrigins = new Set<string>();
  let reqProtocol = 'http';
  try {
    const reqUrl = new URL(req.url);
    allowedOrigins.add(reqUrl.origin);
    reqProtocol = reqUrl.protocol.replace(':', '');
  } catch {
    // Ignore unparseable request URLs and fall back to Host headers.
  }

  const rawForwardedProto = req.headers
    .get('x-forwarded-proto')
    ?.split(',')[0]
    ?.trim()
    .toLowerCase();
  const forwardedProto =
    rawForwardedProto === 'http' || rawForwardedProto === 'https'
      ? rawForwardedProto
      : undefined;
  const effectiveProto = forwardedProto || reqProtocol;

  const forwardedHost = req.headers.get('x-forwarded-host')?.split(',')[0]?.trim();
  if (forwardedHost) {
    try {
      allowedOrigins.add(new URL(`${effectiveProto}://${forwardedHost}`).origin);
    } catch {
      // Ignore malformed forwarded host header.
    }
  }

  const hostHeader = req.headers.get('host')?.trim();
  if (hostHeader) {
    try {
      allowedOrigins.add(new URL(`${effectiveProto}://${hostHeader}`).origin);
    } catch {
      // Ignore malformed host header.
    }
  }

  const originHeader = req.headers.get('origin')?.trim();
  const refererHeader = req.headers.get('referer')?.trim();
  const sourceHeader = originHeader || refererHeader;

  if (!sourceHeader || sourceHeader.toLowerCase() === 'null') {
    return NextResponse.json(
      { error: 'คำขอไม่ผ่านการตรวจสอบความปลอดภัยของแหล่งที่มา กรุณารีเฟรชหน้าแล้วลองใหม่' },
      { status: 403 }
    );
  }

  try {
    const sourceOrigin = new URL(sourceHeader).origin;
    if (!allowedOrigins.has(sourceOrigin)) {
      return NextResponse.json(
        { error: 'คำขอไม่ผ่านการตรวจสอบความปลอดภัยของแหล่งที่มา กรุณารีเฟรชหน้าแล้วลองใหม่' },
        { status: 403 }
      );
    }
    return null;
  } catch {
    return NextResponse.json(
      { error: 'คำขอไม่ผ่านการตรวจสอบความปลอดภัยของแหล่งที่มา กรุณารีเฟรชหน้าแล้วลองใหม่' },
      { status: 403 }
    );
  }
}

/**
 * Creates a new HMAC-signed DB session for a user, storing only the SHA-256 token hash in SQLite.
 */
export async function createSessionForUser(
  userId: string,
  req: Request,
  dataDir?: string
): Promise<{ sessionId: string; token: string; expiresAt: string }> {
  await ensureDatabaseReady(dataDir);
  const db = getDb(dataDir);

  const sessionId = randomUUID();
  const rawToken = randomBytes(32).toString('hex');
  const signedToken = signToken(rawToken);
  const tokenHash = sha256Hex(rawToken);
  const now = new Date();
  const nowIso = now.toISOString();
  const expiresAt = new Date(now.getTime() + SESSION_MAX_LIFETIME_MS).toISOString();

  await db.insert(sessions).values({
    id: sessionId,
    userId,
    tokenHash,
    expiresAt,
    lastActivityAt: nowIso,
    ipAddress: getRequestIp(req),
    userAgent: req.headers.get('user-agent') || null,
    createdAt: nowIso,
  });

  return { sessionId, token: signedToken, expiresAt };
}

/**
 * Attaches the HttpOnly session cookie with `SameSite=Lax` and `Secure` derived from proxy/env.
 */
export function attachSessionCookie(res: NextResponse, token: string, req: Request): void {
  res.cookies.set(SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: 'lax',
    path: '/',
    secure: isSecureRequest(req),
    maxAge: SESSION_MAX_AGE_SECONDS,
  });
}

/**
 * Clears the session cookie on the response.
 */
export function clearSessionCookie(res: NextResponse, req: Request): void {
  res.cookies.set(SESSION_COOKIE_NAME, '', {
    httpOnly: true,
    sameSite: 'lax',
    path: '/',
    secure: isSecureRequest(req),
    maxAge: 0,
    expires: new Date(0),
  });
}

/**
 * Revokes the session matching the request's cookie, returning its metadata if found.
 */
export async function revokeSessionFromRequest(
  req: Request,
  dataDir?: string
): Promise<{ sessionId: string; userId: string } | null> {
  const cookieVal = extractSessionCookie(req);
  if (!cookieVal) {
    return null;
  }
  const rawToken = verifySignedToken(cookieVal);
  if (!rawToken) {
    return null;
  }

  await ensureDatabaseReady(dataDir);
  const db = getDb(dataDir);
  const tokenHash = sha256Hex(rawToken);

  const found = await db
    .select({ id: sessions.id, userId: sessions.userId })
    .from(sessions)
    .where(eq(sessions.tokenHash, tokenHash))
    .limit(1);

  if (found.length === 0) {
    return null;
  }

  const target = found[0]!;
  await db.delete(sessions).where(eq(sessions.id, target.id));
  return { sessionId: target.id, userId: target.userId };
}

/**
 * Deletes all other sessions belonging to a user after sensitive credential changes.
 */
export async function revokeOtherUserSessions(
  userId: string,
  keepSessionId: string,
  dataDir?: string
): Promise<void> {
  await ensureDatabaseReady(dataDir);
  const db = getDb(dataDir);
  await db
    .delete(sessions)
    .where(and(eq(sessions.userId, userId), ne(sessions.id, keepSessionId)));
}

export type AuthenticateTokenResult =
  | { ok: true; user: AuthUser; sessionId: string }
  | { ok: false; status: number; error: string; code?: string };

/**
 * Validates a signed session cookie value against the DB, enforces idle/absolute expiry,
 * updates `lastActivityAt`, hydrates live `roles` permissions, and evaluates options.
 */
export async function authenticateSessionCookieValue(
  cookieVal: string | null | undefined,
  opts?: RequireAuthOptions
): Promise<AuthenticateTokenResult> {
  if (!cookieVal) {
    return { ok: false, status: 401, error: 'กรุณาเข้าสู่ระบบก่อนใช้งาน' };
  }

  const rawToken = verifySignedToken(cookieVal);
  if (!rawToken) {
    return {
      ok: false,
      status: 401,
      error: 'เซสชันไม่ถูกต้อง กรุณาเข้าสู่ระบบใหม่อีกครั้ง',
    };
  }

  await ensureDatabaseReady();
  const db = getDb();
  const tokenHash = sha256Hex(rawToken);

  const rows = await db
    .select({
      session: sessions,
      user: users,
      role: roles,
    })
    .from(sessions)
    .innerJoin(users, eq(sessions.userId, users.id))
    .innerJoin(roles, eq(users.role, roles.code))
    .where(eq(sessions.tokenHash, tokenHash))
    .limit(1);

  if (rows.length === 0) {
    return {
      ok: false,
      status: 401,
      error: 'เซสชันหมดอายุหรือไม่พบข้อมูลผู้ใช้งาน กรุณาเข้าสู่ระบบใหม่',
    };
  }

  const { session, user, role } = rows[0]!;
  const nowMs = Date.now();
  const expiresAtMs = Date.parse(session.expiresAt);
  const createdAtMs = Date.parse(session.createdAt);

  if (
    Number.isNaN(expiresAtMs) ||
    nowMs >= expiresAtMs ||
    (!Number.isNaN(createdAtMs) && nowMs - createdAtMs >= SESSION_MAX_LIFETIME_MS)
  ) {
    await db.delete(sessions).where(eq(sessions.id, session.id));
    return {
      ok: false,
      status: 401,
      error: 'เซสชันหมดอายุการใช้งานแล้ว กรุณาเข้าสู่ระบบใหม่อีกครั้ง',
    };
  }

  const idleMs = getIdleTimeoutMs();
  const lastActivityMs = Date.parse(session.lastActivityAt);
  if (Number.isNaN(lastActivityMs) || nowMs - lastActivityMs >= idleMs) {
    await db.delete(sessions).where(eq(sessions.id, session.id));
    return {
      ok: false,
      status: 401,
      error: 'เซสชันหมดอายุเนื่องจากไม่มีการใช้งาน กรุณาเข้าสู่ระบบใหม่อีกครั้ง',
    };
  }

  if (!user.isActive) {
    await db.delete(sessions).where(eq(sessions.id, session.id));
    return {
      ok: false,
      status: 403,
      error: 'บัญชีผู้ใช้นี้ถูกระงับการใช้งาน กรุณาติดต่อผู้ดูแลระบบ',
    };
  }

  await db
    .update(sessions)
    .set({ lastActivityAt: new Date(nowMs).toISOString() })
    .where(eq(sessions.id, session.id));

  const authUser: AuthUser = {
    id: user.id,
    username: user.username,
    fullName: user.fullName,
    email: user.email,
    department: user.department,
    role: user.role,
    roleName: role.name,
    canDownload: user.canDownload,
    isActive: user.isActive,
    mustChangePassword: user.mustChangePassword,
    permissions: parsePermissionsJson(role.permissionsJson),
  };

  if (authUser.mustChangePassword && !opts?.allowMustChangePassword) {
    return {
      ok: false,
      status: 403,
      error: 'กรุณาเปลี่ยนรหัสผ่านครั้งแรกก่อนเริ่มใช้งานระบบ',
      code: 'MUST_CHANGE_PASSWORD',
    };
  }

  if (opts?.roles && opts.roles.length > 0 && !opts.roles.includes(authUser.role)) {
    return {
      ok: false,
      status: 403,
      error: 'คุณไม่มีสิทธิ์เข้าถึงส่วนงานนี้',
    };
  }

  if (opts?.permission && !hasPermission(authUser, opts.permission)) {
    return {
      ok: false,
      status: 403,
      error: 'คุณไม่มีสิทธิ์ดำเนินการในรายการนี้',
    };
  }

  return { ok: true, user: authUser, sessionId: session.id };
}

/**
 * Validates the DB session, enforces idle/absolute expiry, hydrates live `roles` permissions,
 * and enforces `mustChangePassword`, `roles`, and `permission` checks.
 */
export async function requireAuth(
  req: Request,
  opts?: RequireAuthOptions
): Promise<RequireAuthResult | NextResponse> {
  const result = await authenticateSessionCookieValue(extractSessionCookie(req), opts);
  if (!result.ok) {
    return NextResponse.json(
      result.code ? { error: result.error, code: result.code } : { error: result.error },
      { status: result.status }
    );
  }
  return { user: result.user, sessionId: result.sessionId };
}

/**
 * Resolves the currently authenticated user from Next.js App Router `cookies()` in Server Components.
 * Returns `null` when unauthenticated, expired, or inactive.
 */
export async function getAuthenticatedUserFromCookies(): Promise<AuthUser | null> {
  const { cookies } = await import('next/headers');
  const cookieStore = await cookies();
  const token = cookieStore.get(SESSION_COOKIE_NAME)?.value;
  const result = await authenticateSessionCookieValue(token, { allowMustChangePassword: true });
  return result.ok ? result.user : null;
}
