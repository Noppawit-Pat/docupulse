import { eq } from 'drizzle-orm';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { ensureDatabaseReady, getDb } from '@/db';
import { users } from '@/db/schema';
import { writeAuditLog } from '@/lib/audit';
import {
  getRequestIp,
  internalServerErrorResponse,
  requireAuth,
  revokeOtherUserSessions,
  verifySameOrigin,
} from '@/lib/auth';
import { hashPassword, verifyPassword } from '@/lib/crypto';
import { formatZodErrorThai } from '@/lib/validation';

const changePasswordSchema = z
  .object({
    currentPassword: z
      .string({
        required_error: 'กรุณาระบุรหัสผ่านปัจจุบัน',
        invalid_type_error: 'กรุณาระบุรหัสผ่านปัจจุบัน',
      })
      .min(1, 'กรุณาระบุรหัสผ่านปัจจุบัน')
      .max(256, 'รหัสผ่านปัจจุบันต้องมีความยาวไม่เกิน 256 ตัวอักษร'),
    newPassword: z
      .string({
        required_error: 'กรุณาระบุรหัสผ่านใหม่',
        invalid_type_error: 'กรุณาระบุรหัสผ่านใหม่',
      })
      .min(8, 'รหัสผ่านใหม่ต้องมีอย่างน้อย 8 ตัวอักษร')
      .max(256, 'รหัสผ่านใหม่ต้องมีความยาวไม่เกิน 256 ตัวอักษร')
      .refine((v) => v.trim().length > 0, {
        message: 'รหัสผ่านใหม่ต้องไม่เป็นช่องว่างทั้งหมด',
      }),
  })
  .refine((val) => val.newPassword !== val.currentPassword, {
    path: ['newPassword'],
    message: 'รหัสผ่านใหม่ต้องแตกต่างจากรหัสผ่านปัจจุบัน',
  });

export async function POST(req: Request) {
  try {
    const csrfError = verifySameOrigin(req);
    if (csrfError) {
      return csrfError;
    }

    const auth = await requireAuth(req, { allowMustChangePassword: true });
    if (auth instanceof NextResponse) {
      return auth;
    }

    let rawBody: unknown;
    try {
      rawBody = await req.json();
    } catch {
      return NextResponse.json({ error: 'รูปแบบข้อมูลคำขอไม่ถูกต้อง' }, { status: 400 });
    }

    const parsed = changePasswordSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json({ error: formatZodErrorThai(parsed.error) }, { status: 400 });
    }

    const { currentPassword, newPassword } = parsed.data;
    await ensureDatabaseReady();
    const db = getDb();

    const userRows = await db
      .select({
        id: users.id,
        passwordHash: users.passwordHash,
      })
      .from(users)
      .where(eq(users.id, auth.user.id))
      .limit(1);

    const userRow = userRows[0];
    if (!userRow || !verifyPassword(currentPassword, userRow.passwordHash)) {
      return NextResponse.json({ error: 'รหัสผ่านปัจจุบันไม่ถูกต้อง' }, { status: 400 });
    }

    const nowIso = new Date().toISOString();
    await db
      .update(users)
      .set({
        passwordHash: hashPassword(newPassword),
        mustChangePassword: false,
        failedLoginAttempts: 0,
        lockedUntil: null,
        updatedAt: nowIso,
      })
      .where(eq(users.id, auth.user.id));

    await revokeOtherUserSessions(auth.user.id, auth.sessionId);

    await writeAuditLog({
      actorId: auth.user.id,
      actorName: auth.user.fullName,
      actorRole: auth.user.role,
      action: 'PASSWORD_CHANGED',
      entityType: 'USER',
      entityId: auth.user.id,
      summary: `เปลี่ยนรหัสผ่านสำเร็จ: ${auth.user.username}`,
      ipAddress: getRequestIp(req),
    });

    return NextResponse.json(
      {
        ok: true,
        user: {
          ...auth.user,
          mustChangePassword: false,
        },
      },
      { status: 200, headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (err) {
    return internalServerErrorResponse('POST /api/auth/change-password error', err);
  }
}
