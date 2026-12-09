#!/usr/bin/env node
/**
 * Streaming atomic backup CLI for DocuPulse (shared by Windows PowerShell & Synology Docker scripts).
 * Executes SQLite `VACUUM INTO` snapshot, streams `docupulse.db`, encrypted `./data/uploads/*.enc`,
 * and `manifest.json` (strictly excluding `.env` and `FILE_ENCRYPTION_KEY`) via `fflate.Zip`
 * directly to disk (`.tmp` -> rename) or `--stdout` to stay well inside `mem_limit: 384m`.
 */
import { createHash, randomUUID } from 'node:crypto';
import { createReadStream, createWriteStream, existsSync, realpathSync } from 'node:fs';
import { mkdir, readdir, rename, unlink } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createClient } from '@libsql/client';
import { strToU8, Zip, ZipDeflate, ZipPassThrough } from 'fflate';

const READ_CHUNK_BYTES = 64 * 1024;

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
      const nextVal = argv[i + 1];
      if (!nextVal || nextVal.startsWith('--')) {
        throw new Error('Missing value for --data-dir');
      }
      result.dataDir = nextVal;
      i += 1;
    } else if (arg === '--out') {
      const nextVal = argv[i + 1];
      if (!nextVal || nextVal.startsWith('--')) {
        throw new Error('Missing value for --out');
      }
      result.outPath = nextVal;
      i += 1;
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }

  return result;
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

async function openFileWriteStream(filePath) {
  const stream = createWriteStream(filePath);
  await new Promise((resolve, reject) => {
    const onOpen = () => {
      stream.off('error', onErr);
      resolve();
    };
    const onErr = (err) => {
      stream.off('open', onOpen);
      reject(err);
    };
    stream.once('open', onOpen);
    stream.once('error', onErr);
  });
  return stream;
}

async function closeFileWriteStream(stream) {
  if (stream.closed) return;
  await new Promise((resolve, reject) => {
    let settled = false;
    const finish = (err) => {
      if (settled) return;
      settled = true;
      stream.off('error', onErr);
      stream.off('close', onClose);
      if (err) reject(err);
      else resolve();
    };
    const onErr = (err) => finish(err);
    const onClose = () => finish();
    stream.once('error', onErr);
    stream.once('close', onClose);
    stream.end();
  });
}

async function destroyWriteStreamAndWait(stream) {
  if (!stream || stream.closed) return;
  await new Promise((resolve) => {
    let settled = false;
    const done = () => {
      if (settled) return;
      settled = true;
      stream.off('close', done);
      stream.off('error', done);
      resolve();
    };
    stream.once('close', done);
    stream.once('error', done);
    stream.destroy();
  });
}

async function destroyReadStreamAndWait(stream) {
  if (!stream || stream.closed) return;
  await new Promise((resolve) => {
    let settled = false;
    const done = () => {
      if (settled) return;
      settled = true;
      stream.off('close', done);
      stream.off('error', done);
      resolve();
    };
    stream.once('close', done);
    stream.once('error', done);
    stream.destroy();
  });
}

export function createZipStreamSink(outStream) {
  let streamError = null;
  let zipFinalReceived = false;
  let zipDoneSettled = false;
  let drainPromise = null;
  let rejectDrain = null;
  let drainCleanup = null;
  let resolveZipDone;
  let rejectZipDone;

  const zipDonePromise = new Promise((resolve, reject) => {
    resolveZipDone = resolve;
    rejectZipDone = reject;
  });
  // Observe rejections eagerly so early stream/zip errors never trigger UnhandledPromiseRejection.
  zipDonePromise.catch(() => {});

  const clearDrain = () => {
    if (drainCleanup) {
      drainCleanup();
      drainCleanup = null;
    }
    drainPromise = null;
    rejectDrain = null;
  };

  const failSink = (err) => {
    const normalized = err instanceof Error ? err : new Error(String(err));
    if (!streamError) {
      streamError = normalized;
    }
    if (!zipDoneSettled) {
      zipDoneSettled = true;
      rejectZipDone(streamError);
    }
    if (rejectDrain) {
      const rej = rejectDrain;
      clearDrain();
      rej(streamError);
    }
  };

  const onOutError = (err) => {
    failSink(err);
  };
  const onOutClose = () => {
    if (!zipFinalReceived) {
      failSink(new Error('Output stream closed before backup archive finished'));
    }
  };

  outStream.on('error', onOutError);
  outStream.on('close', onOutClose);

  const waitForDrain = async () => {
    if (streamError) throw streamError;
    if (drainPromise) {
      await drainPromise;
    }
    if (streamError) throw streamError;
  };

  const zip = new Zip((err, chunk, final) => {
    if (err) {
      failSink(err);
      return;
    }
    if (streamError) {
      return;
    }
    if (chunk && chunk.byteLength > 0) {
      if (outStream.destroyed || outStream.writableEnded) {
        failSink(new Error('Output stream is closed and cannot accept backup chunks'));
        return;
      }
      const buf = Buffer.from(chunk.buffer, chunk.byteOffset, chunk.byteLength);
      let canContinue;
      try {
        canContinue = outStream.write(buf);
      } catch (writeErr) {
        failSink(writeErr);
        return;
      }
      if (!canContinue && !drainPromise) {
        drainPromise = new Promise((resolve, reject) => {
          rejectDrain = reject;
          const onDrain = () => {
            clearDrain();
            resolve();
          };
          const onDrainErr = (drainErr) => {
            failSink(drainErr);
          };
          const onDrainClose = () => {
            failSink(new Error('Output stream closed while waiting for drain'));
          };
          drainCleanup = () => {
            outStream.off('drain', onDrain);
            outStream.off('error', onDrainErr);
            outStream.off('close', onDrainClose);
          };
          outStream.once('drain', onDrain);
          outStream.once('error', onDrainErr);
          outStream.once('close', onDrainClose);
        });
        drainPromise.catch(() => {});
      }
    }
    if (final) {
      zipFinalReceived = true;
      Promise.resolve(drainPromise)
        .then(() => {
          if (streamError) {
            failSink(streamError);
          } else if (!zipDoneSettled) {
            zipDoneSettled = true;
            resolveZipDone();
          }
        })
        .catch(failSink);
    }
  });

  return {
    zip,
    waitForDrain,
    waitDone: () => zipDonePromise,
    cleanupListener: () => {
      outStream.off('error', onOutError);
      outStream.off('close', onOutClose);
      clearDrain();
    },
  };
}

async function streamFileIntoZip(zip, waitForDrain, zipPath, diskPath, opts) {
  const entry = opts.compress
    ? new ZipDeflate(zipPath, { level: 6 })
    : new ZipPassThrough(zipPath);
  zip.add(entry);

  const hash = createHash('sha256');
  let sizeBytes = 0;

  const readStream = createReadStream(diskPath, { highWaterMark: READ_CHUNK_BYTES });
  try {
    for await (const rawChunk of readStream) {
      const chunk = Buffer.isBuffer(rawChunk) ? rawChunk : Buffer.from(rawChunk);
      hash.update(chunk);
      sizeBytes += chunk.length;
      entry.push(chunk, false);
      await waitForDrain();
    }
  } finally {
    await destroyReadStreamAndWait(readStream);
  }

  entry.push(new Uint8Array(0), true);
  await waitForDrain();

  return {
    file: zipPath,
    sizeBytes,
    sha256: hash.digest('hex'),
  };
}

export async function runBackup(opts = {}) {
  const resolvedDir = path.resolve(opts.dataDir?.trim() || process.env.DATA_DIR?.trim() || './data');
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

  let tmpZipPath = null;
  let fileOutStream = null;
  let sink = null;

  try {
    await client.execute('PRAGMA busy_timeout = 5000;');
    await client.execute(`VACUUM INTO '${sqlLiteralPath}';`);
    client.close();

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

    const now = new Date();
    const useCustomOutStream = Boolean(opts.outStream);
    const targetPath = opts.stdout || useCustomOutStream
      ? null
      : opts.outPath
        ? path.resolve(opts.outPath)
        : path.join(backupsDir, `docupulse-backup-${formatBackupFilenameTimestamp(now)}.zip`);

    let outStream;
    if (useCustomOutStream) {
      outStream = opts.outStream;
    } else if (opts.stdout) {
      outStream = process.stdout;
    } else {
      await mkdir(path.dirname(targetPath), { recursive: true });
      tmpZipPath = `${targetPath}.tmp-${randomUUID()}`;
      fileOutStream = await openFileWriteStream(tmpZipPath);
      outStream = fileOutStream;
    }

    sink = createZipStreamSink(outStream);

    const dbMeta = await streamFileIntoZip(
      sink.zip,
      sink.waitForDrain,
      'docupulse.db',
      tmpSnapshotPath,
      { compress: true }
    );
    await unlink(tmpSnapshotPath).catch(() => {});

    const uploadManifestEntries = [];
    for (const fileName of encFileNames) {
      const entryMeta = await streamFileIntoZip(
        sink.zip,
        sink.waitForDrain,
        `uploads/${fileName}`,
        path.join(uploadsDir, fileName),
        { compress: false }
      );
      uploadManifestEntries.push(entryMeta);
    }

    if (uploadManifestEntries.length === 0) {
      const emptyUploadsDir = new ZipPassThrough('uploads/');
      sink.zip.add(emptyUploadsDir);
      emptyUploadsDir.push(new Uint8Array(0), true);
      await sink.waitForDrain();
    }

    const manifest = {
      app: 'DocuPulse',
      appVersion: '1.0.0',
      schemaVersion: 1,
      createdAt: now.toISOString(),
      createdAtTh: formatBuddhistDateTime(now),
      database: dbMeta,
      uploads: uploadManifestEntries,
      totalFiles: 1 + uploadManifestEntries.length,
      excludesSecrets: true,
      keyCustodyNote:
        'ชุดสำรองข้อมูลนี้ไม่รวมไฟล์การตั้งค่าความลับและกุญแจเข้ารหัส ผู้ดูแลระบบต้องเก็บรักษาแยกต่างหากอย่างปลอดภัย',
    };

    const manifestEntry = new ZipDeflate('manifest.json', { level: 6 });
    sink.zip.add(manifestEntry);
    manifestEntry.push(strToU8(JSON.stringify(manifest, null, 2)), true);
    await sink.waitForDrain();

    sink.zip.end();
    await sink.waitDone();
    sink.cleanupListener();

    if (fileOutStream) {
      await closeFileWriteStream(fileOutStream);
      fileOutStream = null;
      await rename(tmpZipPath, targetPath);
      tmpZipPath = null;
      if (!opts.outPath) {
        process.stdout.write(`${targetPath}\n`);
      }
    }

    return { targetPath, manifest };
  } finally {
    if (sink) {
      sink.cleanupListener();
    }
    if (fileOutStream) {
      await destroyWriteStreamAndWait(fileOutStream);
      fileOutStream = null;
    }
    if (tmpZipPath) {
      await unlink(tmpZipPath).catch(() => {});
    }
    try {
      client.close();
    } catch {
      // Already closed after VACUUM INTO.
    }
    await unlink(tmpSnapshotPath).catch(() => {});
  }
}

function isDirectCliExecution() {
  if (typeof process.argv[1] !== 'string' || !process.argv[1]) {
    return false;
  }
  try {
    const invoked = realpathSync(path.resolve(process.argv[1]));
    const current = realpathSync(fileURLToPath(import.meta.url));
    return invoked === current;
  } catch {
    return false;
  }
}

if (isDirectCliExecution()) {
  const opts = parseArgs(process.argv.slice(2));
  runBackup(opts).catch((err) => {
    process.stderr.write(`[backup-cli] ERROR: ${err instanceof Error ? err.message : String(err)}\n`);
    process.exit(1);
  });
}
