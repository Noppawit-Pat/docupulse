import { createCipheriv, createDecipheriv, randomBytes, randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { eq } from 'drizzle-orm';
import { unzipSync } from 'fflate';
import { ensureDatabaseReady, getDb, resolveDataDir } from '@/db';
import { documentRevisions, type DocumentRevisionRow } from '@/db/schema';
import type { AuthUser } from '@/lib/auth';
import { safeCompareHex, sha256Hex } from '@/lib/crypto';
import { hasPermission } from '@/lib/rbac';

export type AllowedExt = 'pdf' | 'doc' | 'docx' | 'xls' | 'xlsx' | 'jpg' | 'png';

export const FILE_TYPE_ERROR_TH =
  'รองรับเฉพาะไฟล์ PDF, Word (DOC/DOCX), Excel (XLS/XLSX) และรูปภาพ (JPG/PNG) เท่านั้น';

export const DESTROYED_DOCUMENT_MESSAGE_TH =
  'เอกสารฉบับนี้ถูกทำลายตามรอบระยะเวลาการเก็บรักษาแล้ว';

export const ALLOWED_MIME_BY_EXT: Record<AllowedExt, string> = {
  pdf: 'application/pdf',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xls: 'application/vnd.ms-excel',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  jpg: 'image/jpeg',
  png: 'image/png',
};

const EXT_BY_MIME: Record<string, AllowedExt> = {
  'application/pdf': 'pdf',
  'application/msword': 'doc',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
  'application/vnd.ms-excel': 'xls',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx',
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/png': 'png',
};

const PDF_MAGIC = Buffer.from('%PDF-', 'ascii');
const SAFE_KEY_PATTERN = /^[a-zA-Z0-9_-]{8,128}$/;
const HEX_64_PATTERN = /^[0-9a-f]{64}$/i;
const HEX_24_PATTERN = /^[0-9a-f]{24}$/i;
const HEX_32_PATTERN = /^[0-9a-f]{32}$/i;

export interface StoredFileMeta {
  storedFileKey: string;
  ivHex: string;
  authTagHex: string;
  sha256Hex?: string | null;
}

export interface EncryptedFileReceipt {
  storedFileKey: string;
  ivHex: string;
  authTagHex: string;
  sha256Hex: string;
}

export type FileSignatureResult =
  | { valid: true; ext: AllowedExt; mime: string }
  | { valid: false; message: string };

function normalizeExtension(fileName: string): AllowedExt | null {
  const ext = path.extname(fileName.trim()).toLowerCase();
  switch (ext) {
    case '.pdf':
      return 'pdf';
    case '.doc':
      return 'doc';
    case '.docx':
      return 'docx';
    case '.xls':
      return 'xls';
    case '.xlsx':
      return 'xlsx';
    case '.jpg':
    case '.jpeg':
      return 'jpg';
    case '.png':
      return 'png';
    default:
      return null;
  }
}

function hasMagicPrefix(buffer: Buffer, bytes: readonly number[]): boolean {
  if (buffer.length < bytes.length) {
    return false;
  }
  for (let i = 0; i < bytes.length; i++) {
    if (buffer[i] !== bytes[i]) {
      return false;
    }
  }
  return true;
}

function hasZipEntryPrefix(buffer: Buffer, prefix: string): boolean {
  try {
    const entryNames: string[] = [];
    unzipSync(new Uint8Array(buffer), {
      filter: (file) => {
        entryNames.push(file.name);
        return false;
      },
    });
    return entryNames.some((name) => name.replace(/\\/g, '/').startsWith(prefix));
  } catch {
    return false;
  }
}

function matchesMagicSignature(buffer: Buffer, ext: AllowedExt): boolean {
  switch (ext) {
    case 'pdf':
      return buffer.length >= PDF_MAGIC.length && buffer.subarray(0, PDF_MAGIC.length).equals(PDF_MAGIC);
    case 'png':
      return hasMagicPrefix(buffer, [0x89, 0x50, 0x4e, 0x47]);
    case 'jpg':
      return hasMagicPrefix(buffer, [0xff, 0xd8, 0xff]);
    case 'doc':
    case 'xls':
      return hasMagicPrefix(buffer, [0xd0, 0xcf, 0x11, 0xe0]);
    case 'docx':
      return hasMagicPrefix(buffer, [0x50, 0x4b, 0x03, 0x04]) && hasZipEntryPrefix(buffer, 'word/');
    case 'xlsx':
      return hasMagicPrefix(buffer, [0x50, 0x4b, 0x03, 0x04]) && hasZipEntryPrefix(buffer, 'xl/');
  }
}

/**
 * Validates both filename extension and binary magic-byte signature (including OOXML ZIP entries).
 */
export function detectAllowedFileSignature(buffer: Buffer, fileName: string): FileSignatureResult {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0 || typeof fileName !== 'string') {
    return { valid: false, message: FILE_TYPE_ERROR_TH };
  }

  const ext = normalizeExtension(fileName);
  if (!ext || !matchesMagicSignature(buffer, ext)) {
    return { valid: false, message: FILE_TYPE_ERROR_TH };
  }

  return {
    valid: true,
    ext,
    mime: ALLOWED_MIME_BY_EXT[ext],
  };
}

/**
 * Resolves the canonical `AllowedExt` from stored original filename or MIME type metadata.
 */
export function resolveAllowedExtFromMeta(
  originalFileName?: string | null,
  fileMimeType?: string | null
): AllowedExt | null {
  if (originalFileName) {
    const fromName = normalizeExtension(originalFileName);
    if (fromName) {
      return fromName;
    }
  }
  if (fileMimeType) {
    return EXT_BY_MIME[fileMimeType.trim().toLowerCase()] ?? null;
  }
  return null;
}

function getEncryptionKey(): Buffer {
  const raw = process.env.FILE_ENCRYPTION_KEY?.trim() ?? '';
  if (!HEX_64_PATTERN.test(raw)) {
    throw new Error('FILE_ENCRYPTION_KEY must be configured as a 64-character hex string');
  }
  return Buffer.from(raw, 'hex');
}

function assertSafeStorageKey(storedFileKey: string): string {
  const trimmed = storedFileKey.trim();
  if (!SAFE_KEY_PATTERN.test(trimmed)) {
    throw new Error('Invalid stored file key');
  }
  return trimmed;
}

function getEncryptedFilePath(storedFileKey: string, dataDir?: string): string {
  const safeKey = assertSafeStorageKey(storedFileKey);
  const uploadsDir = path.join(resolveDataDir(dataDir), 'uploads');
  return path.join(uploadsDir, `${safeKey}.enc`);
}

/**
 * Encrypts a validated file buffer with AES-256-GCM and writes `<storedFileKey>.enc` atomically under `./data/uploads/`.
 */
export async function encryptAndStoreFile(
  buffer: Buffer,
  dataDir?: string
): Promise<EncryptedFileReceipt> {
  const key = getEncryptionKey();
  const storedFileKey = randomUUID();
  const iv = randomBytes(12);
  const digest = sha256Hex(buffer);

  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const ciphertext = Buffer.concat([cipher.update(buffer), cipher.final()]);
  const authTag = cipher.getAuthTag();

  const uploadsDir = path.join(resolveDataDir(dataDir), 'uploads');
  await mkdir(uploadsDir, { recursive: true });

  const targetPath = path.join(uploadsDir, `${storedFileKey}.enc`);
  const tempPath = path.join(uploadsDir, `${storedFileKey}.enc.tmp-${randomUUID()}`);

  try {
    await writeFile(tempPath, ciphertext);
    await rename(tempPath, targetPath);
  } catch (err) {
    await unlink(tempPath).catch(() => {});
    throw err;
  }

  return {
    storedFileKey,
    ivHex: iv.toString('hex'),
    authTagHex: authTag.toString('hex'),
    sha256Hex: digest,
  };
}

/**
 * Decrypts an AES-256-GCM `.enc` file into memory and verifies its GCM auth tag and optional SHA-256 digest.
 */
export async function decryptStoredFile(
  meta: StoredFileMeta,
  dataDir?: string
): Promise<Buffer> {
  const key = getEncryptionKey();
  if (!HEX_24_PATTERN.test(meta.ivHex) || !HEX_32_PATTERN.test(meta.authTagHex)) {
    throw new Error('Invalid encryption metadata for stored file');
  }

  const filePath = getEncryptedFilePath(meta.storedFileKey, dataDir);
  const ciphertext = await readFile(filePath);
  const iv = Buffer.from(meta.ivHex, 'hex');
  const authTag = Buffer.from(meta.authTagHex, 'hex');

  const decipher = createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(authTag);
  const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]);

  if (meta.sha256Hex && !safeCompareHex(sha256Hex(plaintext), meta.sha256Hex)) {
    throw new Error('Decrypted file integrity check failed');
  }

  return plaintext;
}

/**
 * Deletes `<storedFileKey>.enc` from disk if it exists; ignores `ENOENT` when already removed.
 */
export async function deleteStoredFileIfExists(
  storedFileKey: string,
  dataDir?: string
): Promise<void> {
  if (!storedFileKey || !storedFileKey.trim()) {
    return;
  }
  const filePath = getEncryptedFilePath(storedFileKey, dataDir);
  try {
    await unlink(filePath);
  } catch (err) {
    const code = (err as { code?: string } | null)?.code;
    if (code === 'ENOENT') {
      return;
    }
    throw err;
  }
}

export type AuthorizedDocumentFileResult =
  | { ok: true; revision: DocumentRevisionRow }
  | { ok: false; status: number; error: string };

/**
 * Loads a document revision for file preview/download and enforces `VIEW` and `DESTROYED` (`410`) rules.
 */
export async function loadAuthorizedDocumentFile(
  revisionId: string,
  user: AuthUser,
  dataDir?: string
): Promise<AuthorizedDocumentFileResult> {
  if (
    !hasPermission(user, 'documents:view_active') &&
    !hasPermission(user, 'documents:view_non_active')
  ) {
    return { ok: false, status: 403, error: 'คุณไม่มีสิทธิ์เข้าถึงเอกสารนี้' };
  }

  await ensureDatabaseReady(dataDir);
  const db = getDb(dataDir);

  const [rev] = await db
    .select()
    .from(documentRevisions)
    .where(eq(documentRevisions.id, revisionId))
    .limit(1);

  if (!rev) {
    return { ok: false, status: 404, error: 'ไม่พบข้อมูลเอกสารที่ระบุ' };
  }

  if (rev.status === 'DESTROYED') {
    return { ok: false, status: 410, error: DESTROYED_DOCUMENT_MESSAGE_TH };
  }

  if (rev.status !== 'ACTIVE' && !hasPermission(user, 'documents:view_non_active')) {
    return {
      ok: false,
      status: 403,
      error: 'คุณไม่มีสิทธิ์เข้าถึงเอกสารที่ไม่ได้อยู่ในสถานะใช้งาน',
    };
  }

  return { ok: true, revision: rev };
}
