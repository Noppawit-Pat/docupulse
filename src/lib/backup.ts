import { randomUUID } from 'node:crypto';
import { mkdir, readdir, readFile, unlink } from 'node:fs/promises';
import path from 'node:path';
import { strToU8, zipSync } from 'fflate';
import { ensureDatabaseReady, getDb, resolveDataDir } from '@/db';
import { sha256Hex } from '@/lib/crypto';
import { formatBuddhistDateTime } from '@/lib/dates';

export interface BackupArchiveResult {
  zipBuffer: Buffer;
  filename: string;
  sha256: string;
}

export interface BackupManifest {
  app: string;
  appVersion: string;
  schemaVersion: number;
  createdAt: string;
  createdAtTh: string;
  database: {
    file: string;
    sizeBytes: number;
    sha256: string;
  };
  uploads: Array<{
    file: string;
    sizeBytes: number;
    sha256: string;
  }>;
  totalFiles: number;
  excludesSecrets: boolean;
  keyCustodyNote: string;
}

function formatBackupFilenameTimestamp(date: Date): string {
  const formatter = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Bangkok',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  });
  const parts: Record<string, string> = {};
  for (const part of formatter.formatToParts(date)) {
    if (part.type !== 'literal') {
      parts[part.type] = part.value;
    }
  }
  return `${parts.year}${parts.month}${parts.day}-${parts.hour}${parts.minute}${parts.second}`;
}

/**
 * Executes an atomic SQLite `VACUUM INTO` snapshot into a temporary file, packages `docupulse.db`,
 * encrypted `./data/uploads/*.enc` files, and `manifest.json` (excluding all secrets/.env/keys)
 * into a `.zip` buffer via `fflate.zipSync`, and cleans up the temporary snapshot file.
 */
export async function createAtomicBackupArchive(dataDir?: string): Promise<BackupArchiveResult> {
  await ensureDatabaseReady(dataDir);
  const db = getDb(dataDir);
  const resolvedDir = resolveDataDir(dataDir);
  const backupsDir = path.join(resolvedDir, 'backups');
  const uploadsDir = path.join(resolvedDir, 'uploads');

  await mkdir(backupsDir, { recursive: true });
  const tmpSnapshotPath = path.join(backupsDir, `tmp-snapshot-${randomUUID()}.db`);
  const sqlLiteralPath = tmpSnapshotPath.replace(/'/g, "''");

  try {
    await db.$client.execute(`VACUUM INTO '${sqlLiteralPath}';`);
    const dbBuffer = await readFile(tmpSnapshotPath);

    let encFileNames: string[] = [];
    try {
      const dirEntries = await readdir(uploadsDir, { withFileTypes: true });
      encFileNames = dirEntries
        .filter(
          (entry) =>
            entry.isFile() &&
            entry.name.endsWith('.enc') &&
            !entry.name.includes('.tmp-')
        )
        .map((entry) => entry.name)
        .sort((a, b) => a.localeCompare(b));
    } catch (err) {
      const code = (err as { code?: string } | null)?.code;
      if (code !== 'ENOENT') {
        throw err;
      }
    }

    const zipEntries: Record<string, Uint8Array> = {
      'docupulse.db': new Uint8Array(dbBuffer),
    };

    const uploadManifestEntries: BackupManifest['uploads'] = [];
    for (const fileName of encFileNames) {
      const fileBytes = await readFile(path.join(uploadsDir, fileName));
      const zipPath = `uploads/${fileName}`;
      zipEntries[zipPath] = new Uint8Array(fileBytes);
      uploadManifestEntries.push({
        file: zipPath,
        sizeBytes: fileBytes.length,
        sha256: sha256Hex(fileBytes),
      });
    }

    if (uploadManifestEntries.length === 0) {
      zipEntries['uploads/'] = new Uint8Array(0);
    }

    const now = new Date();
    const nowIso = now.toISOString();
    const manifest: BackupManifest = {
      app: 'DocuPulse',
      appVersion: '1.0.0',
      schemaVersion: 1,
      createdAt: nowIso,
      createdAtTh: formatBuddhistDateTime(nowIso),
      database: {
        file: 'docupulse.db',
        sizeBytes: dbBuffer.length,
        sha256: sha256Hex(dbBuffer),
      },
      uploads: uploadManifestEntries,
      totalFiles: 1 + uploadManifestEntries.length,
      excludesSecrets: true,
      keyCustodyNote:
        'ชุดสำรองข้อมูลนี้ไม่รวมไฟล์การตั้งค่าความลับและกุญแจเข้ารหัส ผู้ดูแลระบบต้องเก็บรักษาแยกต่างหากอย่างปลอดภัย',
    };

    zipEntries['manifest.json'] = strToU8(JSON.stringify(manifest, null, 2));

    const zipBytes = zipSync(zipEntries, { level: 6 });
    const zipBuffer = Buffer.from(zipBytes);
    const filename = `docupulse-backup-${formatBackupFilenameTimestamp(now)}.zip`;

    return {
      zipBuffer,
      filename,
      sha256: sha256Hex(zipBuffer),
    };
  } finally {
    await unlink(tmpSnapshotPath).catch(() => {});
  }
}
