import path from 'node:path';
import { NextResponse } from 'next/server';
import { writeAuditLog } from '@/lib/audit';
import { getRequestIp, internalServerErrorResponse, requireAuth } from '@/lib/auth';
import { decryptStoredFile, loadAuthorizedDocumentFile } from '@/lib/file-vault';

export const dynamic = 'force-dynamic';

const NO_STORE_HEADERS = {
  'Cache-Control': 'no-store, private',
  Pragma: 'no-cache',
  'X-Content-Type-Options': 'nosniff',
};

function buildAttachmentContentDisposition(fileName: string): string {
  const safeBase = path.posix
    .basename((fileName || 'document').replace(/\\/g, '/'))
    .replace(/[\r\n"\\;]/g, '_');
  const asciiFallback = safeBase.replace(/[^\x20-\x7E]/g, '_') || 'document';
  const utf8Encoded = encodeURIComponent(safeBase).replace(
    /['()*!]/g,
    (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`
  );
  return `attachment; filename="${asciiFallback}"; filename*=UTF-8''${utf8Encoded}`;
}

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
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }

    const access = await loadAuthorizedDocumentFile(revisionId, auth.user);
    if (!access.ok) {
      return NextResponse.json(
        { error: access.error },
        { status: access.status, headers: NO_STORE_HEADERS }
      );
    }

    const rev = access.revision;
    const clientIp = getRequestIp(req);

    if (!auth.user.canDownload) {
      await writeAuditLog({
        actorId: auth.user.id,
        actorName: auth.user.fullName,
        actorRole: auth.user.role,
        action: 'DOWNLOAD_DENIED',
        entityType: 'DOCUMENT_REVISION',
        entityId: rev.id,
        summary: `ปฏิเสธการดาวน์โหลดไฟล์เอกสาร (ไม่มีสิทธิ์ดาวน์โหลด): ${rev.docNumber} Rev ${rev.revisionNo}`,
        metadata: {
          docNumber: rev.docNumber,
          revisionNo: rev.revisionNo,
          originalFileName: rev.originalFileName,
        },
        ipAddress: clientIp,
      });

      return NextResponse.json(
        { error: 'บัญชีของคุณไม่ได้รับสิทธิ์ดาวน์โหลดไฟล์เอกสารต้นฉบับ' },
        { status: 403, headers: NO_STORE_HEADERS }
      );
    }

    if (!rev.storedFileKey || !rev.fileIv || !rev.fileAuthTag) {
      return NextResponse.json(
        { error: 'เอกสารนี้ยังไม่มีไฟล์แนบในระบบ' },
        { status: 404, headers: NO_STORE_HEADERS }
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
          { status: 404, headers: NO_STORE_HEADERS }
        );
      }
      throw err;
    }

    const downloadFileName =
      rev.originalFileName || `${rev.docNumber}-Rev${rev.revisionNo}`;

    await writeAuditLog({
      actorId: auth.user.id,
      actorName: auth.user.fullName,
      actorRole: auth.user.role,
      action: 'FILE_DOWNLOAD',
      entityType: 'DOCUMENT_REVISION',
      entityId: rev.id,
      summary: `ดาวน์โหลดไฟล์เอกสาร: ${rev.docNumber} Rev ${rev.revisionNo} (${downloadFileName})`,
      metadata: {
        docNumber: rev.docNumber,
        revisionNo: rev.revisionNo,
        originalFileName: downloadFileName,
        fileMimeType: rev.fileMimeType,
        fileSizeBytes: decryptedBuffer.length,
      },
      ipAddress: clientIp,
    });

    return new NextResponse(new Uint8Array(decryptedBuffer), {
      status: 200,
      headers: {
        ...NO_STORE_HEADERS,
        'Content-Type': rev.fileMimeType || 'application/octet-stream',
        'Content-Disposition': buildAttachmentContentDisposition(downloadFileName),
        'Content-Length': String(decryptedBuffer.length),
      },
    });
  } catch (err) {
    return internalServerErrorResponse('GET /api/documents/[id]/download error', err);
  }
}
