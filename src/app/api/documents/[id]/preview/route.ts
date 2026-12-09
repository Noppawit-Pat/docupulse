import { randomUUID } from 'node:crypto';
import { NextResponse } from 'next/server';
import { ensureDatabaseReady, getDb } from '@/db';
import { documentReadLogs } from '@/db/schema';
import { writeAuditLogWithDb } from '@/lib/audit';
import { getRequestIp, internalServerErrorResponse, requireAuth } from '@/lib/auth';
import { formatBuddhistDateTime } from '@/lib/dates';
import {
  decryptStoredFile,
  loadAuthorizedDocumentFile,
  resolveAllowedExtFromMeta,
} from '@/lib/file-vault';
import { buildSafePreviewPayload } from '@/lib/preview';

export const dynamic = 'force-dynamic';

const PREVIEW_HEADERS = {
  'Cache-Control': 'no-store, private',
  Pragma: 'no-cache',
  'X-Content-Type-Options': 'nosniff',
};

export async function GET(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const auth = await requireAuth(req);
    if (auth instanceof NextResponse) {
      return auth;
    }

    const { id } = await context.params;
    const revisionId = id?.trim();
    if (!revisionId) {
      return NextResponse.json(
        { error: 'ไม่พบรหัสเอกสารที่ระบุ' },
        { status: 400, headers: PREVIEW_HEADERS }
      );
    }

    const access = await loadAuthorizedDocumentFile(revisionId, auth.user);
    if (!access.ok) {
      return NextResponse.json(
        { error: access.error },
        { status: access.status, headers: PREVIEW_HEADERS }
      );
    }

    const rev = access.revision;
    if (!rev.storedFileKey || !rev.fileIv || !rev.fileAuthTag) {
      return NextResponse.json(
        { error: 'เอกสารนี้ยังไม่มีไฟล์แนบในระบบ' },
        { status: 404, headers: PREVIEW_HEADERS }
      );
    }

    const ext = resolveAllowedExtFromMeta(rev.originalFileName, rev.fileMimeType);
    if (!ext) {
      return NextResponse.json(
        { error: 'ไม่รองรับการแสดงตัวอย่างไฟล์ประเภทนี้' },
        { status: 400, headers: PREVIEW_HEADERS }
      );
    }

    let decryptedBuffer: Buffer;
    try {
      decryptedBuffer = await decryptStoredFile({
        storedFileKey: rev.storedFileKey,
        ivHex: rev.fileIv,
        authTagHex: rev.fileAuthTag,
        sha256Hex: rev.fileSha256,
      });
    } catch (err) {
      const code = (err as { code?: string } | null)?.code;
      if (code === 'ENOENT') {
        return NextResponse.json(
          { error: 'ไม่พบไฟล์เอกสารที่จัดเก็บในระบบ' },
          { status: 404, headers: PREVIEW_HEADERS }
        );
      }
      throw err;
    }

    const preview = await buildSafePreviewPayload(decryptedBuffer, ext);
    const nowIso = new Date().toISOString();
    const watermarkText = auth.user.canDownload
      ? null
      : `${auth.user.fullName} · ${auth.user.username} · ${formatBuddhistDateTime(nowIso)}`;

    await ensureDatabaseReady();
    const db = getDb();
    await db.transaction(async (tx) => {
      await tx.insert(documentReadLogs).values({
        id: randomUUID(),
        revisionId: rev.id,
        userId: auth.user.id,
        userName: auth.user.fullName,
        department: auth.user.department ?? null,
        actionType: 'VIEW',
        readAt: nowIso,
      });

      await writeAuditLogWithDb(tx, {
        actorId: auth.user.id,
        actorName: auth.user.fullName,
        actorRole: auth.user.role,
        action: 'FILE_PREVIEW',
        entityType: 'DOCUMENT_REVISION',
        entityId: rev.id,
        summary: `เปิดดูตัวอย่างเอกสาร: ${rev.docNumber} Rev ${rev.revisionNo}`,
        metadata: {
          docNumber: rev.docNumber,
          revisionNo: rev.revisionNo,
          originalFileName: rev.originalFileName,
          watermarked: !auth.user.canDownload,
        },
        ipAddress: getRequestIp(req),
        createdAt: nowIso,
      });
    });

    return NextResponse.json(
      {
        documentId: rev.id,
        docNumber: rev.docNumber,
        title: rev.title,
        revisionNo: rev.revisionNo,
        status: rev.status,
        originalFileName: rev.originalFileName,
        fileMimeType: rev.fileMimeType ?? preview.mime,
        fileSizeBytes: rev.fileSizeBytes ?? decryptedBuffer.length,
        canDownload: auth.user.canDownload,
        watermarkText,
        preview,
      },
      { status: 200, headers: PREVIEW_HEADERS }
    );
  } catch (err) {
    return internalServerErrorResponse('GET /api/documents/[id]/preview error', err);
  }
}
