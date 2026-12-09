import { NextResponse } from 'next/server';
import { internalServerErrorResponse, requireAuth } from '@/lib/auth';

export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  try {
    const auth = await requireAuth(req, { allowMustChangePassword: true });
    if (auth instanceof NextResponse) {
      return auth;
    }

    return NextResponse.json(
      { user: auth.user },
      { status: 200, headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (err) {
    return internalServerErrorResponse('GET /api/auth/me error', err);
  }
}
