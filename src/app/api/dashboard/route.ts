import { NextResponse } from 'next/server';
import { internalServerErrorResponse, requireAuth } from '@/lib/auth';
import { getDashboardSummary } from '@/lib/documents-query';

export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  try {
    const auth = await requireAuth(req, { permission: 'documents:view_active' });
    if (auth instanceof NextResponse) {
      return auth;
    }

    const summary = await getDashboardSummary(auth.user);
    return NextResponse.json(summary, {
      status: 200,
      headers: { 'Cache-Control': 'no-store' },
    });
  } catch (err) {
    return internalServerErrorResponse('GET /api/dashboard error', err);
  }
}
