import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createClient, type Client } from '@libsql/client';
import { drizzle, type LibSQLDatabase } from 'drizzle-orm/libsql';
import { runMigrations } from './migrate';
import * as schema from './schema';

export type AppDatabase = LibSQLDatabase<typeof schema> & {
  $client: Client;
};

interface DbEntry {
  client: Client;
  db: AppDatabase;
  readyPromise: Promise<void> | null;
}

const globalForDb = globalThis as unknown as {
  __docupulseDbRegistry?: Map<string, DbEntry>;
};

function getRegistry(): Map<string, DbEntry> {
  if (!globalForDb.__docupulseDbRegistry) {
    globalForDb.__docupulseDbRegistry = new Map<string, DbEntry>();
  }
  return globalForDb.__docupulseDbRegistry;
}

export function resolveDataDir(dataDir?: string): string {
  return path.resolve(dataDir ?? process.env.DATA_DIR ?? './data');
}

export function getDbPath(dataDir?: string): string {
  return path.join(resolveDataDir(dataDir), 'db', 'docupulse.db');
}

function ensureDataDirectories(resolvedDir: string): void {
  mkdirSync(path.join(resolvedDir, 'db'), { recursive: true });
  mkdirSync(path.join(resolvedDir, 'uploads'), { recursive: true });
  mkdirSync(path.join(resolvedDir, 'backups'), { recursive: true });
}

function getOrCreateEntry(dataDir?: string): { resolvedDir: string; entry: DbEntry } {
  const resolvedDir = resolveDataDir(dataDir);
  const registry = getRegistry();
  const existing = registry.get(resolvedDir);
  if (existing) {
    return { resolvedDir, entry: existing };
  }

  ensureDataDirectories(resolvedDir);
  const dbPath = path.join(resolvedDir, 'db', 'docupulse.db');
  // Single connection per DATA_DIR keeps per-connection SQLite pragmas (foreign_keys, busy_timeout) uniform.
  const client = createClient({
    url: pathToFileURL(dbPath).href,
    concurrency: 1,
  });
  const db = drizzle(client, { schema });
  const entry: DbEntry = { client, db, readyPromise: null };
  registry.set(resolvedDir, entry);
  return { resolvedDir, entry };
}

export function getDb(dataDir?: string): AppDatabase {
  return getOrCreateEntry(dataDir).entry.db;
}

async function applyPragmas(client: Client): Promise<void> {
  await client.execute('PRAGMA journal_mode = WAL;');
  await client.execute('PRAGMA synchronous = NORMAL;');
  await client.execute('PRAGMA foreign_keys = ON;');
  await client.execute('PRAGMA busy_timeout = 5000;');
}

export async function ensureDatabaseReady(dataDir?: string): Promise<void> {
  const { resolvedDir, entry } = getOrCreateEntry(dataDir);
  if (!entry.readyPromise) {
    entry.readyPromise = (async () => {
      await applyPragmas(entry.client);
      await runMigrations(entry.db);
    })().catch((error) => {
      entry.readyPromise = null;
      getRegistry().delete(resolvedDir);
      try {
        entry.client.close();
      } catch {
        // Ignore cleanup errors when initialization fails.
      }
      throw error;
    });
  }
  await entry.readyPromise;
}

export function closeDb(dataDir?: string): void {
  const resolvedDir = resolveDataDir(dataDir);
  const registry = getRegistry();
  const entry = registry.get(resolvedDir);
  if (!entry) return;
  registry.delete(resolvedDir);
  try {
    entry.client.close();
  } catch {
    // Ignore close errors during teardown.
  }
}
