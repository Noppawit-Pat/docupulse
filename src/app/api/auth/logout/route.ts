import { eq } from 'drizzle-orm';
import { NextResponse } from 'next/server';
import { ensureDatabaseReady, getDb } from '@/db';
import { users } from '@/db/schema';
import { writeAuditLog } from '@/lib/audit';
import {
  clearSessionCookie,
  getRequestIp,
  internalServerErrorResponse,
  revokeSessionFromRequest,
  verifySameOrigin,
} from '@/lib/auth';

export async function POST(req: Request) {
  try {
    const csrfError = verifySameOrigin(req);
    if (csrfError) {
      return csrfError;
    }

    const revoked = await revokeSessionFromRequest(req);
    if (revoked) {
      await ensureDatabaseReady();
      const db = getDb();
      const userRows = await db
        .select({
          id: users.id,
          username: users.username,
          fullName: users.fullName,
          role: users.role,
        })
        .from(users)
        .where(eq(users.id, revoked.userId))
        .limit(1);

      const actor = userRows[0];
      await writeAuditLog({
        actorId: actor?.id ?? revoked.userId,
        actorName: actor?.fullName ?? 'Unknown User',
        actorRole: actor?.role ?? null,
        action: 'LOGOUT',
        entityType: 'SESSION',
        entityId: revoked.sessionId,
        summary: `ออกจากระบบ: ${actor?.username ?? revoked.userId}`,
        ipAddress: getRequestIp(req),
      });
    }

    const res = NextResponse.json(
      { ok: true },
      { status: 200, headers: { 'Cache-Control': 'no-store' } }
    );
    clearSessionCookie(res, req);
    return res;
  } catch (err) {
    return internalServerErrorResponse('POST /api/auth/logout error', err);
  }
}
