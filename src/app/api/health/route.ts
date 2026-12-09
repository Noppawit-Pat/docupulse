import { NextResponse } from 'next/server';
import { ensureDatabaseReady, getDb } from '@/db';

export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    await ensureDatabaseReady();
    const db = getDb();
    await db.$client.execute('SELECT 1;');
    return NextResponse.json({ status: 'ok', db: 'connected' }, { status: 200 });
  } catch {
    return NextResponse.json({ status: 'error', db: 'disconnected' }, { status: 503 });
  }
}
