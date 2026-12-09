import { createHash, randomUUID } from 'node:crypto';
import { createReadStream, createWriteStream, type ReadStream, type WriteStream } from 'node:fs';
import { mkdir, readdir, readFile, unlink } from 'node:fs/promises';
import path from 'node:path';
import { strToU8, Zip, ZipDeflate, ZipPassThrough } from 'fflate';
import { ensureDatabaseReady, getDb, resolveDataDir } from '@/db';
import { formatBuddhistDateTime } from '@/lib/dates';

const READ_CHUNK_BYTES = 64 * 1024;

export interface BackupArchiveResult {
  zipBuffer: Buffer;
  filename: string;
  sha256: string;
}

export interface BackupStreamResult {
  stream: ReadableStream<Uint8Array>;
  filename: string;
  sha256: string;
  sizeBytes: number;
  cleanup: () => Promise<void>;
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

async function openFileWriteStream(filePath: string): Promise<WriteStream> {
  const stream = createWriteStream(/*turbopackIgnore: true*/ filePath);
  await new Promise<void>((resolve, reject) => {
    const onOpen = () => {
      stream.off('error', onErr);
      resolve();
    };
    const onErr = (err: Error) => {
      stream.off('open', onOpen);
      reject(err);
    };
    stream.once('open', onOpen);
    stream.once('error', onErr);
  });
  return stream;
}

async function closeFileWriteStream(stream: WriteStream): Promise<void> {
  if (stream.closed) return;
  await new Promise<void>((resolve, reject) => {
    let settled = false;
    const finish = (err?: Error) => {
      if (settled) return;
      settled = true;
      stream.off('error', onErr);
      stream.off('close', onClose);
      if (err) reject(err);
      else resolve();
    };
    const onErr = (err: Error) => finish(err);
    const onClose = () => finish();
    stream.once('error', onErr);
    stream.once('close', onClose);
    stream.end();
  });
}

async function destroyWriteStreamAndWait(stream: WriteStream): Promise<void> {
  if (stream.closed) return;
  await new Promise<void>((resolve) => {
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

async function destroyReadStreamAndWait(stream: ReadStream): Promise<void> {
  if (stream.closed) return;
  await new Promise<void>((resolve) => {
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

function createZipFileSink(outStream: WriteStream) {
  const zipHash = createHash('sha256');
  let zipSizeBytes = 0;
  let streamError: Error | null = null;
  let zipFinalReceived = false;
  let zipDoneSettled = false;
  let drainPromise: Promise<void> | null = null;
  let rejectDrain: ((err: Error) => void) | null = null;
  let drainCleanup: (() => void) | null = null;
  let resolveZipDone!: () => void;
  let rejectZipDone!: (err: Error) => void;

  const zipDonePromise = new Promise<void>((resolve, reject) => {
    resolveZipDone = resolve;
    rejectZipDone = reject;
  });
  zipDonePromise.catch(() => {});

  const clearDrain = () => {
    if (drainCleanup) {
      drainCleanup();
      drainCleanup = null;
    }
    drainPromise = null;
    rejectDrain = null;
  };

  const failSink = (err: unknown) => {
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

  const onOutError = (err: Error) => {
    failSink(err);
  };
  const onOutClose = () => {
    if (!zipFinalReceived) {
      failSink(new Error('Backup output stream closed before archive completed'));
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
        failSink(new Error('Backup output stream is closed and cannot accept chunks'));
        return;
      }
      const buf = Buffer.from(chunk.buffer, chunk.byteOffset, chunk.byteLength);
      zipHash.update(buf);
      zipSizeBytes += buf.length;
      let canContinue: boolean;
      try {
        canContinue = outStream.write(buf);
      } catch (writeErr) {
        failSink(writeErr);
        return;
      }
      if (!canContinue && !drainPromise) {
        drainPromise = new Promise<void>((resolve, reject) => {
          rejectDrain = reject;
          const onDrain = () => {
            clearDrain();
            resolve();
          };
          const onDrainErr = (drainErr: Error) => {
            failSink(drainErr);
          };
          const onDrainClose = () => {
            failSink(new Error('Backup output stream closed while waiting for drain'));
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
    getDigestAndSize: () => ({
      sha256: zipHash.digest('hex'),
      sizeBytes: zipSizeBytes,
    }),
    cleanupListener: () => {
      outStream.off('error', onOutError);
      outStream.off('close', onOutClose);
      clearDrain();
    },
  };
}

async function streamFileIntoZip(
  zip: Zip,
  waitForDrain: () => Promise<void>,
  zipPath: string,
  diskPath: string,
  opts: { compress: boolean }
): Promise<{ file: string; sizeBytes: number; sha256: string }> {
  const entry = opts.compress
    ? new ZipDeflate(zipPath, { level: 6 })
    : new ZipPassThrough(zipPath);
  zip.add(entry);

  const hash = createHash('sha256');
  let sizeBytes = 0;

  const readStream = createReadStream(/*turbopackIgnore: true*/ diskPath, {
    highWaterMark: READ_CHUNK_BYTES,
  });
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

/**
 * Streams an atomic SQLite `VACUUM INTO` snapshot, encrypted `./data/uploads/*.enc` files,
 * and `manifest.json` (excluding all secrets/.env/keys) into a temporary `.zip` file on disk
 * using `fflate.Zip` + 64 KB streams so memory stays bounded well below container limits.
 */
async function buildAtomicBackupZipFile(dataDir?: string): Promise<{
  tmpZipPath: string;
  filename: string;
  sha256: string;
  sizeBytes: number;
}> {
  await ensureDatabaseReady(dataDir);
  const db = getDb(dataDir);
  const resolvedDir = resolveDataDir(dataDir);
  const backupsDir = path.join(resolvedDir, 'backups');
  const uploadsDir = path.join(resolvedDir, 'uploads');

  await mkdir(backupsDir, { recursive: true });
  const tmpSnapshotPath = path.join(backupsDir, `tmp-snapshot-${randomUUID()}.db`);
  const tmpZipPath = path.join(backupsDir, `tmp-backup-${randomUUID()}.zip`);
  const sqlLiteralPath = tmpSnapshotPath.replace(/'/g, "''");

  let fileOutStream: WriteStream | null = null;
  let sink: ReturnType<typeof createZipFileSink> | null = null;

  try {
    await db.$client.execute(`VACUUM INTO '${sqlLiteralPath}';`);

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

    fileOutStream = await openFileWriteStream(tmpZipPath);
    sink = createZipFileSink(fileOutStream);

    const dbMeta = await streamFileIntoZip(
      sink.zip,
      sink.waitForDrain,
      'docupulse.db',
      tmpSnapshotPath,
      { compress: true }
    );
    await unlink(tmpSnapshotPath).catch(() => {});

    const uploadManifestEntries: BackupManifest['uploads'] = [];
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

    const now = new Date();
    const nowIso = now.toISOString();
    const manifest: BackupManifest = {
      app: 'DocuPulse',
      appVersion: '1.0.0',
      schemaVersion: 1,
      createdAt: nowIso,
      createdAtTh: formatBuddhistDateTime(nowIso),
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
    const { sha256, sizeBytes } = sink.getDigestAndSize();
    sink.cleanupListener();
    sink = null;

    await closeFileWriteStream(fileOutStream);
    fileOutStream = null;

    const filename = `docupulse-backup-${formatBackupFilenameTimestamp(now)}.zip`;
    return {
      tmpZipPath,
      filename,
      sha256,
      sizeBytes,
    };
  } catch (err) {
    if (sink) {
      sink.cleanupListener();
    }
    if (fileOutStream) {
      await destroyWriteStreamAndWait(fileOutStream);
    }
    await unlink(tmpZipPath).catch(() => {});
    throw err;
  } finally {
    await unlink(tmpSnapshotPath).catch(() => {});
  }
}

/**
 * Builds an atomic backup `.zip` file via streaming `fflate.Zip` and returns a Web `ReadableStream`
 * over 64 KB chunks with guaranteed cleanup of the temporary `.zip` on completion, cancel, or error.
 */
export async function createAtomicBackupStream(dataDir?: string): Promise<BackupStreamResult> {
  const { tmpZipPath, filename, sha256, sizeBytes } = await buildAtomicBackupZipFile(dataDir);
  const readStream = createReadStream(/*turbopackIgnore: true*/ tmpZipPath, {
    highWaterMark: READ_CHUNK_BYTES,
  });
  const iterator = readStream[Symbol.asyncIterator]();
  let cleaned = false;
  let cancelled = false;

  const cleanup = async (): Promise<void> => {
    if (cleaned) return;
    cleaned = true;
    await destroyReadStreamAndWait(readStream);
    await unlink(tmpZipPath).catch(() => {});
  };

  const stream = new ReadableStream<Uint8Array>({
    async pull(controller) {
      if (cancelled) return;
      try {
        const { value, done } = await iterator.next();
        if (cancelled) return;
        if (done) {
          await cleanup();
          if (!cancelled) {
            controller.close();
          }
          return;
        }
        const buf = Buffer.isBuffer(value) ? value : Buffer.from(value);
        controller.enqueue(new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength));
      } catch (err) {
        await cleanup();
        if (!cancelled) {
          controller.error(err);
        }
      }
    },
    async cancel() {
      cancelled = true;
      if (iterator.return) {
        await iterator.return().catch(() => {});
      }
      await cleanup();
    },
  });

  return {
    stream,
    filename,
    sha256,
    sizeBytes,
    cleanup,
  };
}

/**
 * Executes an atomic SQLite `VACUUM INTO` snapshot, streams `docupulse.db`, encrypted
 * `./data/uploads/*.enc` files, and `manifest.json` into a `.zip` via `fflate.Zip`,
 * returning a `Buffer` for callers that need an in-memory archive while keeping intermediate
 * packing memory-bounded.
 */
export async function createAtomicBackupArchive(dataDir?: string): Promise<BackupArchiveResult> {
  const { tmpZipPath, filename, sha256 } = await buildAtomicBackupZipFile(dataDir);
  try {
    const zipBuffer = await readFile(/*turbopackIgnore: true*/ tmpZipPath);
    return {
      zipBuffer,
      filename,
      sha256,
    };
  } finally {
    await unlink(tmpZipPath).catch(() => {});
  }
}
