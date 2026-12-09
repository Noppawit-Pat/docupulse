import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { eq } from 'drizzle-orm';
import { afterEach, describe, expect, it } from 'vitest';
import { closeDb, ensureDatabaseReady, getDb } from '../src/db';
import { appSettings, documentRevisions, roles, users } from '../src/db/schema';
import { GET } from '../src/app/api/health/route';

describe('database schema and healthcheck', () => {
  const dirs: string[] = [];
  const originalDataDir = process.env.DATA_DIR;

  function makeTempDir(prefix = 'docupulse-t1-'): string {
    const d = mkdtempSync(path.join(tmpdir(), prefix));
    dirs.push(d);
    return d;
  }

  afterEach(() => {
    for (const d of dirs.splice(0)) {
      closeDb(d);
      try {
        rmSync(d, { recursive: true, force: true, maxRetries: 3, retryDelay: 25 });
      } catch {
        // On Windows, native libsql Statement finalizers can briefly hold SQLite files until GC/exit.
      }
    }
    if (originalDataDir === undefined) {
      delete process.env.DATA_DIR;
    } else {
      process.env.DATA_DIR = originalDataDir;
    }
  });

  it('initializes WAL mode, foreign keys, all 10 tables including roles, partial unique indexes, and returns healthy status', async () => {
    const dir = makeTempDir();
    process.env.DATA_DIR = dir;

    await ensureDatabaseReady(dir);
    // Calling ensureDatabaseReady twice must remain idempotent
    await ensureDatabaseReady(dir);

    expect(existsSync(path.join(dir, 'db', 'docupulse.db'))).toBe(true);
    expect(existsSync(path.join(dir, 'uploads'))).toBe(true);
    expect(existsSync(path.join(dir, 'backups'))).toBe(true);

    const db = getDb(dir);
    const journal = await db.$client.execute('PRAGMA journal_mode;');
    const synchronous = await db.$client.execute('PRAGMA synchronous;');
    const fk = await db.$client.execute('PRAGMA foreign_keys;');
    const busy = await db.$client.execute('PRAGMA busy_timeout;');

    expect(String(journal.rows[0]?.journal_mode).toLowerCase()).toBe('wal');
    expect(Number(synchronous.rows[0]?.synchronous)).toBe(1); // NORMAL = 1
    expect(Number(fk.rows[0]?.foreign_keys)).toBe(1);
    expect(Number(busy.rows[0]?.timeout)).toBe(5000);

    const tablesResult = await db.$client.execute(
      "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name;"
    );
    const tableNames = tablesResult.rows.map((r) => String(r.name));
    expect(tableNames).toEqual([
      'app_settings',
      'audit_logs',
      'controlled_copies',
      'document_read_logs',
      'document_revisions',
      'document_workflow_logs',
      'review_alert_logs',
      'roles',
      'sessions',
      'users',
    ]);
    expect(tableNames).toContain('roles');

    const idx = await db.$client.execute(
      "SELECT name FROM sqlite_master WHERE type='index' AND name IN ('idx_one_active_per_doc','idx_one_wip_per_doc');"
    );
    expect(idx.rows).toHaveLength(2);

    const settingsRows = await db.select().from(appSettings).where(eq(appSettings.id, 1));
    expect(settingsRows).toHaveLength(1);
    expect(settingsRows[0]?.maxUploadSizeMb).toBe(25);
    expect(JSON.parse(settingsRows[0]!.reviewReminderDaysJson)).toEqual([30, 7, 1]);
    expect(JSON.parse(settingsRows[0]!.retentionYearsJson)).toEqual({
      QM: 10,
      PM: 5,
      WI: 5,
      SD: 5,
      FM: 3,
      Other: 3,
    });

    const res = await GET();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: 'ok', db: 'connected' });
  });

  it('enforces users.role FK cascade/restrict and partial unique indexes on document_revisions', async () => {
    const dir = makeTempDir();
    await ensureDatabaseReady(dir);
    const db = getDb(dir);
    const now = '2026-12-09T08:00:00.000Z';

    await db.insert(roles).values({
      code: 'QA_LEAD',
      name: 'QA Lead',
      description: 'Quality lead role',
      isSystem: false,
      permissionsJson: '["documents:view_active"]',
      createdAt: now,
      updatedAt: now,
    });

    await db.insert(users).values({
      id: 'u-1',
      username: 'qa1',
      fullName: 'QA User',
      email: 'qa1@docupulse.local',
      department: 'QA',
      role: 'QA_LEAD',
      canDownload: false,
      isActive: true,
      mustChangePassword: true,
      passwordHash: 'hash',
      failedLoginAttempts: 0,
      createdAt: now,
      updatedAt: now,
    });

    // Deleting a role referenced by a user must fail (ON DELETE RESTRICT)
    await expect(db.delete(roles).where(eq(roles.code, 'QA_LEAD'))).rejects.toThrow();

    // Updating role code must cascade to users.role (ON UPDATE CASCADE)
    await db.update(roles).set({ code: 'QA_CHIEF' }).where(eq(roles.code, 'QA_LEAD'));
    const updatedUsers = await db.select().from(users).where(eq(users.id, 'u-1'));
    expect(updatedUsers[0]?.role).toBe('QA_CHIEF');

    // Partial unique index idx_one_active_per_doc: multiple CANCELLED allowed, two ACTIVE rejected
    const baseRev = {
      docNumber: 'QM-MGT-001',
      title: 'Quality Manual',
      docType: 'QM',
      category: 'Management',
      recordedById: 'u-1',
      recordedByName: 'QA User',
      recordedAt: now,
      effectiveDate: '2026-12-09',
      nextReviewDate: '2027-12-09',
      lastEditedById: 'u-1',
      lastEditedByName: 'QA User',
      lastEditedAt: now,
    };

    await db.insert(documentRevisions).values([
      { ...baseRev, id: 'rev-00', revisionNo: '00', status: 'CANCELLED' },
      { ...baseRev, id: 'rev-01', revisionNo: '01', status: 'CANCELLED' },
      { ...baseRev, id: 'rev-02', revisionNo: '02', status: 'ACTIVE' },
    ]);

    await expect(
      db.insert(documentRevisions).values({ ...baseRev, id: 'rev-03', revisionNo: '03', status: 'ACTIVE' })
    ).rejects.toThrow();

    // Partial unique index idx_one_wip_per_doc: one DRAFT allowed, second WIP rejected
    await db.insert(documentRevisions).values({
      ...baseRev,
      id: 'rev-04',
      revisionNo: '04',
      status: 'DRAFT',
    });

    await expect(
      db.insert(documentRevisions).values({
        ...baseRev,
        id: 'rev-05',
        revisionNo: '05',
        status: 'PENDING_REVIEW',
      })
    ).rejects.toThrow();
  });

  it('throws if getDb is called before ensureDatabaseReady completes', () => {
    const dir = makeTempDir();
    expect(() => getDb(dir)).toThrow(/ensureDatabaseReady/i);
  });

  it('serves concurrent GET /api/health reads and queued transactions without TRANSACTION_ACTIVE while an async db.transaction is open', async () => {
    const dir = makeTempDir();
    process.env.DATA_DIR = dir;
    await ensureDatabaseReady(dir);
    const db = getDb(dir);
    const now = '2026-12-09T09:00:00.000Z';

    let markTx1Started!: () => void;
    const tx1Started = new Promise<void>((resolve) => {
      markTx1Started = resolve;
    });
    let releaseTx1!: () => void;
    const tx1Gate = new Promise<void>((resolve) => {
      releaseTx1 = resolve;
    });

    const tx1Promise = db.transaction(async (tx) => {
      await tx.insert(roles).values({
        code: 'CONCURRENT_A',
        name: 'Concurrent A',
        description: null,
        isSystem: false,
        permissionsJson: '[]',
        createdAt: now,
        updatedAt: now,
      });
      markTx1Started();
      await tx1Gate;
    });

    try {
      await tx1Started;

      // Concurrent GET /api/health must succeed immediately even before tx1Gate releases (no deadlock / no TRANSACTION_ACTIVE)
      const healthRes = await GET();
      expect(healthRes.status).toBe(200);
      expect(await healthRes.json()).toEqual({ status: 'ok', db: 'connected' });

      // Concurrent db.select() read on a pooled connection must also see foreign_keys = 1 and succeed without TRANSACTION_ACTIVE
      const fkOnReader = await db.$client.execute('PRAGMA foreign_keys;');
      expect(Number(fkOnReader.rows[0]?.foreign_keys)).toBe(1);

      // Concurrent second transaction must queue cleanly and succeed once tx1 releases
      let tx2Finished = false;
      const tx2Promise = db.transaction(async (tx) => {
        await tx.insert(roles).values({
          code: 'CONCURRENT_B',
          name: 'Concurrent B',
          description: null,
          isSystem: false,
          permissionsJson: '[]',
          createdAt: now,
          updatedAt: now,
        });
        tx2Finished = true;
      });

      // Give the event loop a tick to ensure tx2 is genuinely waiting while tx1 is open
      await new Promise((resolve) => setTimeout(resolve, 25));
      expect(tx2Finished).toBe(false);

      releaseTx1();
      await Promise.all([tx1Promise, tx2Promise]);
      expect(tx2Finished).toBe(true);
    } finally {
      releaseTx1();
      await Promise.allSettled([tx1Promise]);
    }

    const savedRoles = await db.select().from(roles);
    expect(savedRoles.map((r) => r.code).sort()).toEqual(['CONCURRENT_A', 'CONCURRENT_B']);

    // Verify pooled connections all enforce foreign_keys = ON
    await expect(
      db.insert(users).values({
        id: 'bad-fk-user',
        username: 'badfk',
        fullName: 'Bad FK',
        email: null,
        department: null,
        role: 'MISSING_ROLE',
        canDownload: false,
        isActive: true,
        mustChangePassword: true,
        passwordHash: 'hash',
        failedLoginAttempts: 0,
        createdAt: now,
        updatedAt: now,
      })
    ).rejects.toThrow();
  });

  it('returns 503 disconnected when the database path is unusable', async () => {
    const dir = makeTempDir();
    const blockingFile = path.join(dir, 'not-a-directory');
    writeFileSync(blockingFile, 'occupied');
    process.env.DATA_DIR = blockingFile;

    const res = await GET();
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ status: 'error', db: 'disconnected' });
  });
});
