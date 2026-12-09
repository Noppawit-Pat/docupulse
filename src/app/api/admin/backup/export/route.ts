import { NextResponse } from 'next/server';
import { writeAuditLog } from '@/lib/audit';
import { handleRouteError, withNoStore } from '@/lib/api-helpers';
import { getRequestIp, requireAuth, verifySameOrigin } from '@/lib/auth';
import { createAtomicBackupStream } from '@/lib/backup';

export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  let backupCleanup: (() => Promise<void>) | null = null;
  try {
    const csrfError = verifySameOrigin(req);
    if (csrfError) {
      return withNoStore(csrfError);
    }

    const auth = await requireAuth(req, { permission: 'backup:export' });
    if (auth instanceof NextResponse) {
      return withNoStore(auth);
    }

    const backup = await createAtomicBackupStream();
    backupCleanup = backup.cleanup;

    await writeAuditLog({
      actorId: auth.user.id,
      actorName: auth.user.fullName,
      actorRole: auth.user.role,
      action: 'BACKUP_EXPORT',
      entityType: 'SYSTEM_BACKUP',
      entityId: backup.filename,
      summary: `ส่งออกไฟล์สำรองข้อมูลระบบ (${backup.filename})`,
      metadata: {
        filename: backup.filename,
        sha256: backup.sha256,
        sizeBytes: backup.sizeBytes,
      },
      ipAddress: getRequestIp(req),
    });

    backupCleanup = null;
    return new NextResponse(backup.stream, {
      status: 200,
      headers: {
        'Content-Type': 'application/zip',
        'Content-Disposition': `attachment; filename="${backup.filename}"`,
        'Content-Length': String(backup.sizeBytes),
        'X-Backup-Sha256': backup.sha256,
        'Cache-Control': 'no-store, private',
        Pragma: 'no-cache',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  } catch (err) {
    if (backupCleanup) {
      await backupCleanup().catch(() => {});
    }
    return handleRouteError('POST /api/admin/backup/export error', err);
  }
}
