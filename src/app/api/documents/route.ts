import { NextResponse } from 'next/server';
import {
  getRequestIp,
  internalServerErrorResponse,
  requireAuth,
  verifySameOrigin,
} from '@/lib/auth';
import { queryDocuments } from '@/lib/documents-query';
import { createDocumentDraft, toPublicDocumentRevision, WorkflowError } from '@/lib/workflow';

export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  try {
    const auth = await requireAuth(req, { permission: 'documents:view_active' });
    if (auth instanceof NextResponse) {
      return auth;
    }

    const { searchParams } = new URL(req.url);
    const modeParam = searchParams.get('mode');
    const sortDirParam = searchParams.get('sortDir');

    const result = await queryDocuments(
      {
        mode: modeParam === 'master-list' ? 'master-list' : 'all',
        q: searchParams.get('q') ?? undefined,
        docType: searchParams.get('docType') ?? undefined,
        docSubtype: searchParams.get('docSubtype') ?? undefined,
        category: searchParams.get('category') ?? undefined,
        status: searchParams.get('status') ?? undefined,
        fromDate: searchParams.get('fromDate') ?? undefined,
        toDate: searchParams.get('toDate') ?? undefined,
        sortBy: searchParams.get('sortBy') ?? undefined,
        sortDir: sortDirParam === 'asc' || sortDirParam === 'desc' ? sortDirParam : undefined,
        page: Number(searchParams.get('page')) || 1,
        pageSize: Number(searchParams.get('pageSize')) || 20,
        includeStatusCounts: searchParams.get('includeStatusCounts') === 'true',
      },
      auth.user
    );

    return NextResponse.json(result, {
      status: 200,
      headers: { 'Cache-Control': 'no-store' },
    });
  } catch (err) {
    if (err instanceof WorkflowError) {
      return NextResponse.json(
        { error: err.message },
        { status: err.status, headers: { 'Cache-Control': 'no-store' } }
      );
    }
    return internalServerErrorResponse('GET /api/documents error', err);
  }
}

export async function POST(req: Request) {
  try {
    const csrfError = verifySameOrigin(req);
    if (csrfError) {
      return csrfError;
    }

    const auth = await requireAuth(req, { permission: 'documents:create' });
    if (auth instanceof NextResponse) {
      return auth;
    }

    let rawBody: unknown;
    try {
      rawBody = await req.json();
    } catch {
      return NextResponse.json(
        { error: 'รูปแบบข้อมูลคำขอไม่ถูกต้อง' },
        { status: 400, headers: { 'Cache-Control': 'no-store' } }
      );
    }

    const created = await createDocumentDraft(rawBody, auth.user, {
      ipAddress: getRequestIp(req),
    });

    return NextResponse.json(
      { document: toPublicDocumentRevision(created) },
      { status: 201, headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (err) {
    if (err instanceof WorkflowError) {
      return NextResponse.json(
        { error: err.message },
        { status: err.status, headers: { 'Cache-Control': 'no-store' } }
      );
    }
    return internalServerErrorResponse('POST /api/documents error', err);
  }
}
