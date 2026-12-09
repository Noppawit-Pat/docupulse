/**
 * Next.js server startup hook that automatically runs SQLite WAL migrations
 * and idempotently seeds system roles and initial 4-role user accounts.
 * Dynamic imports keep Node-only modules out of the Edge Instrumentation bundle.
 */
export async function register(): Promise<void> {
  if (!process.env.NEXT_RUNTIME || process.env.NEXT_RUNTIME === 'nodejs') {
    const [{ ensureDatabaseReady }, { seedInitialUsersIfEmpty }] = await Promise.all([
      import('@/db'),
      import('@/db/seed'),
    ]);
    await ensureDatabaseReady();
    await seedInitialUsersIfEmpty();
  }
}
