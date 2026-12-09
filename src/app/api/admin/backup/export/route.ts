import { NextResponse } from 'next/server';
import { writeAuditLog } from '@/lib/audit';
import { handleRouteError, withNoStore } from '@/lib/api-helpers';
import { getRequestIp, requireAuth, verifySameOrigin } from '@/lib/auth';
import { createAtomicBackupArchive } from '@/lib/backup';

export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  try {
    const csrfError = verifySameOrigin(req);
    if (csrfError) {
      return withNoStore(csrfError);
    }

    const auth = await requireAuth(req, { permission: 'backup:export' });
    if (auth instanceof NextResponse) {
      return withNoStore(auth);
    }

    const { zipBuffer, filename, sha256 } = await createAtomicBackupArchive();

    await writeAuditLog({
      actorId: auth.user.id,
      actorName: auth.user.fullName,
      actorRole: auth.user.role,
      action: 'BACKUP_EXPORT',
      entityType: 'SYSTEM_BACKUP',
      entityId: filename,
      summary: `ส่งออกไฟล์สำรองข้อมูลระบบ (${filename})`,
      metadata: {
        filename,
        sha256,
        sizeBytes: zipBuffer.length,
      },
      ipAddress: getRequestIp(req),
    });

    return new NextResponse(new Uint8Array(zipBuffer), {
      status: 200,
      headers: {
        'Content-Type': 'application/zip',
        'Content-Disposition': `attachment; filename="${filename}"`,
        'Content-Length': String(zipBuffer.length),
        'X-Backup-Sha256': sha256,
        'Cache-Control': 'no-store, private',
        Pragma: 'no-cache',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  } catch (err) {
    return handleRouteError('POST /api/admin/backup/export error', err);
  }
}
