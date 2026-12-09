#!/usr/bin/env node
/**
 * Standalone atomic backup CLI for DocuPulse (shared by Windows PowerShell & Synology Docker scripts).
 * Executes SQLite `VACUUM INTO` snapshot, collects encrypted `./data/uploads/*.enc` files,
 * builds `manifest.json` (strictly excluding `.env` and `FILE_ENCRYPTION_KEY`), and writes a `.zip` archive.
 */
import { createHash, randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readdir, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createClient } from '@libsql/client';
import { strToU8, zipSync } from 'fflate';

function parseArgs(argv) {
  const result = {
    dataDir: undefined,
    outPath: undefined,
    stdout: false,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--stdout') {
      result.stdout = true;
    } else if (arg === '--data-dir') {
      result.dataDir = argv[i + 1];
      i += 1;
    } else if (arg === '--out') {
      result.outPath = argv[i + 1];
      i += 1;
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }

  return result;
}

function sha256Hex(buffer) {
  return createHash('sha256').update(buffer).digest('hex');
}

function formatBangkokParts(date) {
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
  const parts = {};
  for (const part of formatter.formatToParts(date)) {
    if (part.type !== 'literal') {
      parts[part.type] = part.value;
    }
  }
  return parts;
}

function formatBackupFilenameTimestamp(date) {
  const p = formatBangkokParts(date);
  return `${p.year}${p.month}${p.day}-${p.hour}${p.minute}${p.second}`;
}

function formatBuddhistDateTime(date) {
  const p = formatBangkokParts(date);
  const buddhistYear = Number(p.year) + 543;
  return `${p.day}/${p.month}/${buddhistYear} ${p.hour}:${p.minute}`;
}

async function writeStdoutBytes(buffer) {
  await new Promise((resolve, reject) => {
    const onError = (err) => {
      process.stdout.off('error', onError);
      reject(err);
    };
    process.stdout.once('error', onError);
    process.stdout.write(buffer, (err) => {
      process.stdout.off('error', onError);
      if (err) {
        reject(err);
      } else {
        resolve();
      }
    });
  });
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const resolvedDir = path.resolve(opts.dataDir ?? process.env.DATA_DIR ?? './data');
  const dbPath = path.join(resolvedDir, 'db', 'docupulse.db');

  if (!existsSync(dbPath)) {
    throw new Error(`SQLite database not found at: ${dbPath}`);
  }

  const backupsDir = path.join(resolvedDir, 'backups');
  const uploadsDir = path.join(resolvedDir, 'uploads');
  await mkdir(backupsDir, { recursive: true });

  const tmpSnapshotPath = path.join(backupsDir, `tmp-snapshot-${randomUUID()}.db`);
  const sqlLiteralPath = tmpSnapshotPath.replace(/'/g, "''");

  const client = createClient({
    url: pathToFileURL(dbPath).href,
    concurrency: 1,
    timeout: 5000,
  });

  try {
    await client.execute('PRAGMA busy_timeout = 5000;');
    await client.execute(`VACUUM INTO '${sqlLiteralPath}';`);
    const dbBuffer = await readFile(tmpSnapshotPath);

    let encFileNames = [];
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
      if (err && typeof err === 'object' && err.code !== 'ENOENT') {
        throw err;
      }
    }

    const zipEntries = {
      'docupulse.db': new Uint8Array(dbBuffer),
    };

    const uploadManifestEntries = [];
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
    const manifest = {
      app: 'DocuPulse',
      appVersion: '1.0.0',
      schemaVersion: 1,
      createdAt: now.toISOString(),
      createdAtTh: formatBuddhistDateTime(now),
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

    const zipBuffer = Buffer.from(zipSync(zipEntries, { level: 6 }));

    if (opts.stdout) {
      await writeStdoutBytes(zipBuffer);
      return;
    }

    const targetPath = opts.outPath
      ? path.resolve(opts.outPath)
      : path.join(backupsDir, `docupulse-backup-${formatBackupFilenameTimestamp(now)}.zip`);
    await mkdir(path.dirname(targetPath), { recursive: true });
    const tmpZipPath = `${targetPath}.tmp-${randomUUID()}`;
    try {
      await writeFile(tmpZipPath, zipBuffer);
      await rename(tmpZipPath, targetPath);
    } catch (err) {
      await unlink(tmpZipPath).catch(() => {});
      throw err;
    }

    if (!opts.outPath) {
      process.stdout.write(`${targetPath}\n`);
    }
  } finally {
    client.close();
    await unlink(tmpSnapshotPath).catch(() => {});
  }
}

main().catch((err) => {
  process.stderr.write(`[backup-cli] ERROR: ${err instanceof Error ? err.message : String(err)}\n`);
  process.exit(1);
});
