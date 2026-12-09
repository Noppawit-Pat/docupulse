import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  createClient,
  type Client,
  type InArgs,
  type InStatement,
  type Replicated,
  type ResultSet,
  type Transaction,
  type TransactionMode,
} from '@libsql/client';
import { drizzle, type LibSQLDatabase } from 'drizzle-orm/libsql';
import { runMigrations } from './migrate';
import * as schema from './schema';

export type AppDatabase = LibSQLDatabase<typeof schema> & {
  $client: Client;
};

const MAX_POOL_CONNECTIONS = 16;
const BUSY_TIMEOUT_MS = 5000;

class AsyncMutex {
  private locked = false;
  private waiters: Array<() => void> = [];

  async acquire(): Promise<() => void> {
    if (this.locked) {
      await new Promise<void>((resolve) => {
        this.waiters.push(resolve);
      });
    }
    this.locked = true;
    let released = false;
    return () => {
      if (released) return;
      released = true;
      const next = this.waiters.shift();
      if (next) {
        next();
      } else {
        this.locked = false;
      }
    };
  }
}

async function applyConnectionPragmas(client: Client, includeJournalMode: boolean): Promise<void> {
  if (includeJournalMode) {
    await client.execute('PRAGMA journal_mode = WAL;');
  }
  await client.execute('PRAGMA synchronous = NORMAL;');
  await client.execute('PRAGMA foreign_keys = ON;');
  await client.execute(`PRAGMA busy_timeout = ${BUSY_TIMEOUT_MS};`);
}

interface ConnectionWaiter {
  resolve: (conn: Client) => void;
  reject: (err: Error) => void;
}

function isReadOnlySql(sqlText: string): boolean {
  let trimmed = sqlText.trimStart();
  while (trimmed.startsWith('--') || trimmed.startsWith('/*')) {
    if (trimmed.startsWith('--')) {
      const nl = trimmed.indexOf('\n');
      trimmed = nl === -1 ? '' : trimmed.slice(nl + 1).trimStart();
    } else {
      const end = trimmed.indexOf('*/');
      trimmed = end === -1 ? '' : trimmed.slice(end + 2).trimStart();
    }
  }

  const upper = trimmed.toUpperCase();
  if (upper.startsWith('SELECT') || upper.startsWith('EXPLAIN') || upper.startsWith('VALUES')) {
    return true;
  }
  if (upper.startsWith('PRAGMA')) {
    return !upper.includes('=') && !/^PRAGMA\s+(WAL_CHECKPOINT|OPTIMIZE|SHRINK_MEMORY)\b/.test(upper);
  }
  if (upper.startsWith('WITH')) {
    return !/\b(INSERT|UPDATE|DELETE|REPLACE)\b/.test(upper);
  }
  return false;
}

/**
 * Pool of single-connection `@libsql/client` handles so every pooled SQLite connection
 * receives per-connection pragmas (`foreign_keys`, `synchronous`, `busy_timeout`),
 * concurrent readers never fail with `TRANSACTION_ACTIVE` during an open transaction,
 * and all writes (transactions and standalone DML/DDL) serialize cleanly without `SQLITE_BUSY`.
 */
class PooledSqliteClient implements Client {
  readonly protocol = 'file';
  closed = false;

  private readonly url: string;
  private readonly maxConnections: number;
  private readonly idle: Client[] = [];
  private readonly active = new Set<Client>();
  private readonly waiters: ConnectionWaiter[] = [];
  private readonly txMutex = new AsyncMutex();
  private pendingCreates = 0;
  private walInitialized = false;

  constructor(url: string, maxConnections = MAX_POOL_CONNECTIONS) {
    this.url = url;
    this.maxConnections = maxConnections;
  }

  private async openInitializedConnection(): Promise<Client> {
    const conn = createClient({
      url: this.url,
      concurrency: 1,
      timeout: BUSY_TIMEOUT_MS,
    });
    try {
      const shouldSetWal = !this.walInitialized;
      await applyConnectionPragmas(conn, shouldSetWal);
      if (shouldSetWal) {
        this.walInitialized = true;
      }
      if (this.closed) {
        conn.close();
        throw new Error('The database client is closed');
      }
      return conn;
    } catch (error) {
      try {
        conn.close();
      } catch {
        // Ignore cleanup errors on failed connection setup.
      }
      throw error;
    }
  }

  private async acquireConnection(): Promise<Client> {
    if (this.closed) {
      throw new Error('The database client is closed');
    }

    while (this.idle.length > 0) {
      const conn = this.idle.pop()!;
      if (!conn.closed) {
        this.active.add(conn);
        return conn;
      }
    }

    const totalInFlight = this.active.size + this.pendingCreates;
    if (totalInFlight < this.maxConnections) {
      this.pendingCreates += 1;
      try {
        const conn = await this.openInitializedConnection();
        this.active.add(conn);
        return conn;
      } finally {
        this.pendingCreates -= 1;
        this.dispatchWaiters();
      }
    }

    return new Promise<Client>((resolve, reject) => {
      this.waiters.push({ resolve, reject });
    });
  }

  private dispatchWaiters(): void {
    while (this.waiters.length > 0 && !this.closed) {
      if (this.idle.length > 0) {
        const conn = this.idle.pop()!;
        if (conn.closed) continue;
        const waiter = this.waiters.shift()!;
        this.active.add(conn);
        waiter.resolve(conn);
        continue;
      }

      if (this.active.size + this.pendingCreates < this.maxConnections) {
        const waiter = this.waiters.shift()!;
        this.pendingCreates += 1;
        this.openInitializedConnection()
          .then((conn) => {
            this.active.add(conn);
            waiter.resolve(conn);
          })
          .catch((error) => {
            waiter.reject(error instanceof Error ? error : new Error(String(error)));
          })
          .finally(() => {
            this.pendingCreates -= 1;
            this.dispatchWaiters();
          });
        continue;
      }

      break;
    }
  }

  private releaseConnection(conn: Client): void {
    this.active.delete(conn);
    if (this.closed || conn.closed) {
      try {
        conn.close();
      } catch {
        // Ignore teardown errors.
      }
      this.dispatchWaiters();
      return;
    }

    this.idle.push(conn);
    this.dispatchWaiters();
  }

  private async withConnection<T>(fn: (conn: Client) => Promise<T>): Promise<T> {
    const conn = await this.acquireConnection();
    try {
      return await fn(conn);
    } finally {
      this.releaseConnection(conn);
    }
  }

  private async withWriteLock<T>(fn: () => Promise<T>): Promise<T> {
    const release = await this.txMutex.acquire();
    try {
      return await fn();
    } finally {
      release();
    }
  }

  execute(stmt: InStatement): Promise<ResultSet>;
  execute(sql: string, args?: InArgs): Promise<ResultSet>;
  execute(stmtOrSql: InStatement | string, args?: InArgs): Promise<ResultSet> {
    const sqlText = typeof stmtOrSql === 'string' ? stmtOrSql : stmtOrSql.sql;
    const run = () =>
      this.withConnection((conn) =>
        typeof stmtOrSql === 'string' ? conn.execute(stmtOrSql, args) : conn.execute(stmtOrSql)
      );
    return isReadOnlySql(sqlText) ? run() : this.withWriteLock(run);
  }

  batch(
    stmts: Array<InStatement | [string, InArgs?]>,
    mode?: TransactionMode
  ): Promise<Array<ResultSet>> {
    const run = () => this.withConnection((conn) => conn.batch(stmts, mode));
    return mode === 'read' ? run() : this.withWriteLock(run);
  }

  migrate(stmts: Array<InStatement>): Promise<Array<ResultSet>> {
    return this.withWriteLock(() => this.withConnection((conn) => conn.migrate(stmts)));
  }

  executeMultiple(sql: string): Promise<void> {
    return this.withWriteLock(() => this.withConnection((conn) => conn.executeMultiple(sql)));
  }

  sync(): Promise<Replicated> {
    return this.withConnection((conn) => conn.sync());
  }

  async transaction(mode?: TransactionMode): Promise<Transaction> {
    const releaseTxLock = mode === 'read' ? () => {} : await this.txMutex.acquire();
    let conn: Client;
    try {
      conn = await this.acquireConnection();
    } catch (error) {
      releaseTxLock();
      throw error;
    }

    let innerTx: Transaction;
    try {
      innerTx = mode === undefined ? await conn.transaction() : await conn.transaction(mode);
    } catch (error) {
      this.releaseConnection(conn);
      releaseTxLock();
      throw error;
    }

    let settled = false;
    const settle = () => {
      if (settled) return;
      settled = true;
      this.releaseConnection(conn);
      releaseTxLock();
    };

    const pooledClient = this;
    return {
      get closed() {
        return settled || pooledClient.closed || innerTx.closed;
      },
      execute(stmt: InStatement): Promise<ResultSet> {
        return innerTx.execute(stmt);
      },
      batch(stmts: Array<InStatement>): Promise<Array<ResultSet>> {
        return innerTx.batch(stmts);
      },
      executeMultiple(sql: string): Promise<void> {
        return innerTx.executeMultiple(sql);
      },
      async commit(): Promise<void> {
        try {
          await innerTx.commit();
        } finally {
          settle();
        }
      },
      async rollback(): Promise<void> {
        try {
          await innerTx.rollback();
        } finally {
          settle();
        }
      },
      close(): void {
        try {
          innerTx.close();
        } finally {
          settle();
        }
      },
    };
  }

  close(): void {
    this.closed = true;
    const closeErr = new Error('The database client is closed');
    while (this.waiters.length > 0) {
      const waiter = this.waiters.shift()!;
      waiter.reject(closeErr);
    }
    for (const conn of this.idle.splice(0)) {
      try {
        conn.close();
      } catch {
        // Ignore teardown errors.
      }
    }
    for (const conn of Array.from(this.active)) {
      try {
        conn.close();
      } catch {
        // Ignore teardown errors.
      }
    }
    this.active.clear();
  }

  reconnect(): void {
    this.close();
    this.closed = false;
  }
}

interface DbEntry {
  client: Client;
  db: AppDatabase;
  initialized: boolean;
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
  return path.resolve(
    /*turbopackIgnore: true*/ dataDir?.trim() || process.env.DATA_DIR?.trim() || './data'
  );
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
  const client = new PooledSqliteClient(pathToFileURL(dbPath).href);
  const db = drizzle(client, { schema });
  const entry: DbEntry = { client, db, initialized: false, readyPromise: null };
  registry.set(resolvedDir, entry);
  return { resolvedDir, entry };
}

export function getDb(dataDir?: string): AppDatabase {
  const resolvedDir = resolveDataDir(dataDir);
  const entry = getRegistry().get(resolvedDir);
  if (!entry || !entry.initialized) {
    throw new Error(
      `Database for "${resolvedDir}" is not initialized. Call and await ensureDatabaseReady() before calling getDb().`
    );
  }
  return entry.db;
}

export async function ensureDatabaseReady(dataDir?: string): Promise<void> {
  const { resolvedDir, entry } = getOrCreateEntry(dataDir);
  if (!entry.readyPromise) {
    entry.readyPromise = (async () => {
      // Prime the initial pooled connection (WAL mode + pragmas) before DDL migrations run.
      await entry.client.execute('SELECT 1;');
      await runMigrations(entry.db);
      entry.initialized = true;
    })().catch((error) => {
      entry.initialized = false;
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
