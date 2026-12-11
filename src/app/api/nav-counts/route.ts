import { NextResponse } from 'next/server';
import { internalServerErrorResponse, requireAuth } from '@/lib/auth';
import { getSidebarNavCounts } from '@/lib/documents-query';

export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  try {
    const auth = await requireAuth(req);
    if (auth instanceof NextResponse) {
      return auth;
    }

    const counts = await getSidebarNavCounts(auth.user);
    return NextResponse.json(
      { counts },
      {
        status: 200,
        headers: { 'Cache-Control': 'no-store' },
      }
    );
  } catch (err) {
    return internalServerErrorResponse('GET /api/nav-counts error', err);
  }
}
