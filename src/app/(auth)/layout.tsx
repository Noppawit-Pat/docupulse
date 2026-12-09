import type { ReactNode } from 'react';
import { connection } from 'next/server';

export const dynamic = 'force-dynamic';

export default async function AuthLayout({ children }: { children: ReactNode }) {
  await connection();
  return <>{children}</>;
}
