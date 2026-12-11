import { NextRequest, NextResponse } from 'next/server';

/**
 * Generates a per-request cryptographic CSP nonce for dynamically rendered pages so
 * Next.js 16 App Router inline hydration/RSC Flight scripts execute without `'unsafe-inline'`.
 */
export function proxy(request: NextRequest) {
  const nonce = Buffer.from(crypto.randomUUID()).toString('base64');
  const isDev = process.env.NODE_ENV === 'development';

  const cspValue = [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'wasm-unsafe-eval'${isDev ? " 'unsafe-eval'" : ''}`,
    "worker-src 'self' blob:",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self' data:",
    "connect-src 'self'",
    "object-src 'none'",
    "frame-ancestors 'none'",
    "base-uri 'self'",
    "form-action 'self'",
  ].join('; ');

  const requestHeaders = new Headers(request.headers);
  requestHeaders.set('x-nonce', nonce);
  requestHeaders.set('Content-Security-Policy', cspValue);

  const response = NextResponse.next({
    request: {
      headers: requestHeaders,
    },
  });
  response.headers.set('Content-Security-Policy', cspValue);

  return response;
}

export const config = {
  matcher: [
    {
      source:
        '/((?!api(?:/|$)|_next/static|_next/image|favicon\\.ico|icon\\.svg|apple-touch-icon\\.png|fonts/|theme-init\\.js|pdf\\.worker\\.min\\.mjs).*)',
      missing: [
        { type: 'header', key: 'next-router-prefetch' },
        { type: 'header', key: 'purpose', value: 'prefetch' },
      ],
    },
  ],
};
