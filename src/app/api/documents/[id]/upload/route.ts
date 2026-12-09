import path from 'node:path';
import { eq } from 'drizzle-orm';
import { NextResponse } from 'next/server';
import { ensureDatabaseReady, getDb } from '@/db';
import { appSettings, documentRevisions } from '@/db/schema';
import { writeAuditLogWithDb } from '@/lib/audit';
import {
  getRequestIp,
  internalServerErrorResponse,
  requireAuth,
  verifySameOrigin,
} from '@/lib/auth';
import { DEFAULT_APP_SETTINGS } from '@/lib/domain';
import {
  deleteStoredFileIfExists,
  detectAllowedFileSignature,
  encryptAndStoreFile,
} from '@/lib/file-vault';
import { hasPermission } from '@/lib/rbac';
import { toPublicDocumentRevision, WorkflowError } from '@/lib/workflow';

export const dynamic = 'force-dynamic';

const NO_STORE_HEADERS = { 'Cache-Control': 'no-store' };

interface UploadedFileLike {
  name?: string;
  size?: number;
  arrayBuffer: () => Promise<ArrayBuffer>;
}

function isUploadedFileLike(value: unknown): value is UploadedFileLike {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as UploadedFileLike).arrayBuffer === 'function'
  );
}

function extractUploadedFile(formData: FormData): UploadedFileLike | null {
  const named = formData.get('file');
  if (isUploadedFileLike(named)) {
    return named;
  }
  for (const entry of formData.values()) {
    if (isUploadedFileLike(entry)) {
      return entry;
    }
  }
  return null;
}

export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  let newlyStoredKey: string | null = null;

  try {
    const csrfError = verifySameOrigin(req);
    if (csrfError) {
      return csrfError;
    }

    const auth = await requireAuth(req);
    if (auth instanceof NextResponse) {
      return auth;
    }

    if (
      !hasPermission(auth.user, 'documents:edit_draft') &&
      !hasPermission(auth.user, 'documents:create')
    ) {
      return NextResponse.json(
        { error: 'คุณไม่มีสิทธิ์อัปโหลดไฟล์เอกสาร' },
        { status: 403, headers: NO_STORE_HEADERS }
      );
    }

    const { id } = await context.params;
    const revisionId = id?.trim();
    if (!revisionId) {
      return NextResponse.json(
        { error: 'ไม่พบรหัสเอกสารที่ระบุ' },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }

    await ensureDatabaseReady();
    const db = getDb();

    const [existingRev] = await db
      .select()
      .from(documentRevisions)
      .where(eq(documentRevisions.id, revisionId))
      .limit(1);

    if (!existingRev) {
      return NextResponse.json(
        { error: 'ไม่พบข้อมูลเอกสารที่ระบุ' },
        { status: 404, headers: NO_STORE_HEADERS }
      );
    }

    if (existingRev.status !== 'DRAFT') {
      return NextResponse.json(
        { error: 'สามารถอัปโหลดไฟล์ได้เฉพาะเอกสารในสถานะฉบับร่าง (DRAFT) เท่านั้น' },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }

    let formData: FormData;
    try {
      formData = await req.formData();
    } catch {
      return NextResponse.json(
        { error: 'รูปแบบข้อมูลการอัปโหลดไฟล์ไม่ถูกต้อง' },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }

    const uploadedFile = extractUploadedFile(formData);
    if (!uploadedFile) {
      return NextResponse.json(
        { error: 'กรุณาเลือกไฟล์เอกสารที่ต้องการอัปโหลด' },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }

    const [settingsRow] = await db
      .select({ maxUploadSizeMb: appSettings.maxUploadSizeMb })
      .from(appSettings)
      .where(eq(appSettings.id, 1))
      .limit(1);

    const maxUploadSizeMb =
      settingsRow && settingsRow.maxUploadSizeMb > 0
        ? settingsRow.maxUploadSizeMb
        : DEFAULT_APP_SETTINGS.maxUploadSizeMb;
    const maxBytes = maxUploadSizeMb * 1024 * 1024;

    if (typeof uploadedFile.size === 'number' && uploadedFile.size > maxBytes) {
      return NextResponse.json(
        { error: `ไฟล์มีขนาดใหญ่เกินกว่าที่ระบบกำหนด (สูงสุด ${maxUploadSizeMb} MB)` },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }

    const buffer = Buffer.from(await uploadedFile.arrayBuffer());
    if (buffer.length > maxBytes) {
      return NextResponse.json(
        { error: `ไฟล์มีขนาดใหญ่เกินกว่าที่ระบบกำหนด (สูงสุด ${maxUploadSizeMb} MB)` },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }

    const rawName = typeof uploadedFile.name === 'string' ? uploadedFile.name : '';
    const safeFileName =
      path.posix.basename(rawName.trim().replace(/\\/g, '/')) || 'document';

    const signature = detectAllowedFileSignature(buffer, safeFileName);
    if (!signature.valid) {
      return NextResponse.json(
        { error: signature.message },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }

    const stored = await encryptAndStoreFile(buffer);
    newlyStoredKey = stored.storedFileKey;

    const nowIso = new Date().toISOString();
    const { updatedRow, previousKey } = await db.transaction(async (tx) => {
      const [current] = await tx
        .select()
        .from(documentRevisions)
        .where(eq(documentRevisions.id, revisionId))
        .limit(1);

      if (!current) {
        throw new WorkflowError(404, 'ไม่พบข้อมูลเอกสารที่ระบุ');
      }

      if (current.status !== 'DRAFT') {
        throw new WorkflowError(
          400,
          'สามารถอัปโหลดไฟล์ได้เฉพาะเอกสารในสถานะฉบับร่าง (DRAFT) เท่านั้น'
        );
      }

      const oldKey = current.storedFileKey;

      await tx
        .update(documentRevisions)
        .set({
          fileUrl: `/api/documents/${current.id}/preview`,
          storedFileKey: stored.storedFileKey,
          originalFileName: safeFileName,
          fileMimeType: signature.mime,
          fileSizeBytes: buffer.length,
          fileIv: stored.ivHex,
          fileAuthTag: stored.authTagHex,
          fileSha256: stored.sha256Hex,
          lastEditedById: auth.user.id,
          lastEditedByName: auth.user.fullName,
          lastEditedAt: nowIso,
        })
        .where(eq(documentRevisions.id, current.id));

      await writeAuditLogWithDb(tx, {
        actorId: auth.user.id,
        actorName: auth.user.fullName,
        actorRole: auth.user.role,
        action: 'DOCUMENT_FILE_UPLOAD',
        entityType: 'DOCUMENT_REVISION',
        entityId: current.id,
        summary: `อัปโหลดไฟล์เอกสาร: ${current.docNumber} Rev ${current.revisionNo} (${safeFileName})`,
        metadata: {
          docNumber: current.docNumber,
          revisionNo: current.revisionNo,
          originalFileName: safeFileName,
          fileMimeType: signature.mime,
          fileSizeBytes: buffer.length,
          fileSha256: stored.sha256Hex,
        },
        ipAddress: getRequestIp(req),
        createdAt: nowIso,
      });

      const [updated] = await tx
        .select()
        .from(documentRevisions)
        .where(eq(documentRevisions.id, current.id))
        .limit(1);

      return { updatedRow: updated!, previousKey: oldKey };
    });

    newlyStoredKey = null;

    if (previousKey && previousKey !== updatedRow.storedFileKey) {
      await deleteStoredFileIfExists(previousKey);
    }

    return NextResponse.json(
      { document: toPublicDocumentRevision(updatedRow) },
      { status: 200, headers: NO_STORE_HEADERS }
    );
  } catch (err) {
    if (newlyStoredKey) {
      await deleteStoredFileIfExists(newlyStoredKey).catch(() => {});
    }

    if (err instanceof WorkflowError) {
      return NextResponse.json(
        { error: err.message },
        { status: err.status, headers: NO_STORE_HEADERS }
      );
    }

    return internalServerErrorResponse('POST /api/documents/[id]/upload error', err);
  }
}
