import { eq } from 'drizzle-orm';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { ensureDatabaseReady, getDb } from '@/db';
import { roles, users } from '@/db/schema';
import { writeAuditLog } from '@/lib/audit';
import {
  attachSessionCookie,
  createSessionForUser,
  getRequestIp,
  parsePermissionsJson,
  verifySameOrigin,
  type AuthUser,
} from '@/lib/auth';
import { verifyPassword } from '@/lib/crypto';
import { formatZodErrorThai } from '@/lib/validation';

const LOCKOUT_MAX_ATTEMPTS = 5;
const LOCKOUT_DURATION_MS = 15 * 60 * 1000;
const DUMMY_SCRYPT_HASH = `scrypt$${'00'.repeat(16)}$${'00'.repeat(64)}`;

const loginSchema = z.object({
  username: z
    .string({
      required_error: 'กรุณาระบุชื่อผู้ใช้งาน',
      invalid_type_error: 'กรุณาระบุชื่อผู้ใช้งาน',
    })
    .trim()
    .min(1, 'กรุณาระบุชื่อผู้ใช้งาน'),
  password: z
    .string({
      required_error: 'กรุณาระบุรหัสผ่าน',
      invalid_type_error: 'กรุณาระบุรหัสผ่าน',
    })
    .min(1, 'กรุณาระบุรหัสผ่าน'),
});

export async function POST(req: Request) {
  const csrfError = verifySameOrigin(req);
  if (csrfError) {
    return csrfError;
  }

  let rawBody: unknown;
  try {
    rawBody = await req.json();
  } catch {
    return NextResponse.json({ error: 'รูปแบบข้อมูลคำขอไม่ถูกต้อง' }, { status: 400 });
  }

  const parsed = loginSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json({ error: formatZodErrorThai(parsed.error) }, { status: 400 });
  }

  const { username, password } = parsed.data;
  const ipAddress = getRequestIp(req);

  await ensureDatabaseReady();
  const db = getDb();

  const found = await db
    .select({
      user: users,
      role: roles,
    })
    .from(users)
    .innerJoin(roles, eq(users.role, roles.code))
    .where(eq(users.username, username))
    .limit(1);

  if (found.length === 0) {
    verifyPassword(password, DUMMY_SCRYPT_HASH);
    await writeAuditLog({
      actorId: null,
      actorName: username,
      actorRole: null,
      action: 'LOGIN_FAILED',
      entityType: 'USER',
      entityId: null,
      summary: `เข้าสู่ระบบไม่สำเร็จ: ไม่พบบัญชีผู้ใช้ ${username}`,
      ipAddress,
    });
    return NextResponse.json({ error: 'ชื่อผู้ใช้งานหรือรหัสผ่านไม่ถูกต้อง' }, { status: 401 });
  }

  const { user, role } = found[0]!;

  if (!user.isActive) {
    await writeAuditLog({
      actorId: user.id,
      actorName: user.fullName,
      actorRole: user.role,
      action: 'LOGIN_FAILED',
      entityType: 'USER',
      entityId: user.id,
      summary: `เข้าสู่ระบบไม่สำเร็จ: บัญชี ${user.username} ถูกระงับการใช้งาน`,
      ipAddress,
    });
    return NextResponse.json(
      { error: 'บัญชีผู้ใช้นี้ถูกระงับการใช้งาน กรุณาติดต่อผู้ดูแลระบบ' },
      { status: 403 }
    );
  }

  const nowMs = Date.now();
  const lockedUntilMs = user.lockedUntil ? Date.parse(user.lockedUntil) : NaN;
  if (Number.isFinite(lockedUntilMs) && nowMs < lockedUntilMs) {
    await writeAuditLog({
      actorId: user.id,
      actorName: user.fullName,
      actorRole: user.role,
      action: 'LOGIN_FAILED',
      entityType: 'USER',
      entityId: user.id,
      summary: `พยายามเข้าสู่ระบบระหว่างบัญชี ${user.username} ถูกล็อกชั่วคราว`,
      metadata: { lockedUntil: user.lockedUntil },
      ipAddress,
    });
    return NextResponse.json(
      {
        error:
          'บัญชีถูกระงับการเข้าสู่ระบบชั่วคราว 15 นาที เนื่องจากกรอกรหัสผ่านผิดติดต่อกันเกินกำหนด',
      },
      { status: 423 }
    );
  }

  const isPasswordValid = verifyPassword(password, user.passwordHash);
  const nowIso = new Date(nowMs).toISOString();

  if (!isPasswordValid) {
    const expiredLockElapsed =
      user.lockedUntil !== null && (!Number.isFinite(lockedUntilMs) || nowMs >= lockedUntilMs);
    const baseAttempts = expiredLockElapsed ? 0 : user.failedLoginAttempts;
    const nextAttempts = baseAttempts + 1;

    if (nextAttempts >= LOCKOUT_MAX_ATTEMPTS) {
      const lockedUntil = new Date(nowMs + LOCKOUT_DURATION_MS).toISOString();
      await db
        .update(users)
        .set({
          failedLoginAttempts: nextAttempts,
          lockedUntil,
          updatedAt: nowIso,
        })
        .where(eq(users.id, user.id));

      await writeAuditLog({
        actorId: user.id,
        actorName: user.fullName,
        actorRole: user.role,
        action: 'LOGIN_LOCKED',
        entityType: 'USER',
        entityId: user.id,
        summary: `ล็อกบัญชี ${user.username} ชั่วคราว 15 นาที หลังกรอกรหัสผ่านผิดครบ ${LOCKOUT_MAX_ATTEMPTS} ครั้ง`,
        metadata: { failedLoginAttempts: nextAttempts, lockedUntil },
        ipAddress,
      });

      return NextResponse.json(
        {
          error:
            'บัญชีถูกระงับการเข้าสู่ระบบชั่วคราว 15 นาที เนื่องจากกรอกรหัสผ่านผิดติดต่อกัน 5 ครั้ง',
        },
        { status: 423 }
      );
    }

    await db
      .update(users)
      .set({
        failedLoginAttempts: nextAttempts,
        lockedUntil: null,
        updatedAt: nowIso,
      })
      .where(eq(users.id, user.id));

    await writeAuditLog({
      actorId: user.id,
      actorName: user.fullName,
      actorRole: user.role,
      action: 'LOGIN_FAILED',
      entityType: 'USER',
      entityId: user.id,
      summary: `เข้าสู่ระบบไม่สำเร็จสำหรับผู้ใช้ ${user.username} (ครั้งที่ ${nextAttempts}/${LOCKOUT_MAX_ATTEMPTS})`,
      metadata: { failedLoginAttempts: nextAttempts },
      ipAddress,
    });

    return NextResponse.json({ error: 'ชื่อผู้ใช้งานหรือรหัสผ่านไม่ถูกต้อง' }, { status: 401 });
  }

  if (user.failedLoginAttempts > 0 || user.lockedUntil !== null) {
    await db
      .update(users)
      .set({
        failedLoginAttempts: 0,
        lockedUntil: null,
        updatedAt: nowIso,
      })
      .where(eq(users.id, user.id));
  }

  const { sessionId, token } = await createSessionForUser(user.id, req);

  await writeAuditLog({
    actorId: user.id,
    actorName: user.fullName,
    actorRole: user.role,
    action: 'LOGIN_SUCCESS',
    entityType: 'SESSION',
    entityId: sessionId,
    summary: `เข้าสู่ระบบสำเร็จ: ${user.username}`,
    ipAddress,
  });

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

  const res = NextResponse.json(
    { user: authUser },
    { status: 200, headers: { 'Cache-Control': 'no-store' } }
  );
  attachSessionCookie(res, token, req);
  return res;
}
