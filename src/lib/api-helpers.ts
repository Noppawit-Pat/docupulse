import { NextResponse } from 'next/server';
import { internalServerErrorResponse } from '@/lib/auth';
import { WorkflowError } from '@/lib/workflow';

export const NO_STORE_HEADERS = { 'Cache-Control': 'no-store' };

/**
 * Sets `Cache-Control: no-store` on an existing `NextResponse`.
 */
export function withNoStore(res: NextResponse): NextResponse {
  res.headers.set('Cache-Control', 'no-store');
  return res;
}

/**
 * Builds a JSON `NextResponse` with `Cache-Control: no-store`.
 */
export function jsonNoStore(data: unknown, status = 200): NextResponse {
  return NextResponse.json(data, { status, headers: NO_STORE_HEADERS });
}

/**
 * Parses a request JSON body safely with friendly Thai 400 error handling.
 */
export async function parseJsonBody(
  req: Request,
  opts?: { allowEmpty?: boolean }
): Promise<{ ok: true; data: unknown } | { ok: false; response: NextResponse }> {
  const rawText = await req.text();
  if (!rawText.trim()) {
    if (opts?.allowEmpty) {
      return { ok: true, data: {} };
    }
    return {
      ok: false,
      response: jsonNoStore({ error: 'รูปแบบข้อมูลคำขอไม่ถูกต้อง' }, 400),
    };
  }

  try {
    return { ok: true, data: JSON.parse(rawText) };
  } catch {
    return {
      ok: false,
      response: jsonNoStore({ error: 'รูปแบบข้อมูลคำขอไม่ถูกต้อง' }, 400),
    };
  }
}

/**
 * Maps `WorkflowError` to its status and friendly Thai JSON, or delegates unexpected errors to `internalServerErrorResponse`.
 */
export function handleRouteError(context: string, err: unknown): NextResponse {
  if (err instanceof WorkflowError) {
    return jsonNoStore({ error: err.message }, err.status);
  }
  return withNoStore(internalServerErrorResponse(context, err));
}
