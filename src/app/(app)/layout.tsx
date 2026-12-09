import type { ReactNode } from 'react';
import { redirect } from 'next/navigation';
import { AppShell } from '@/components/AppShell';
import { getAuthenticatedUserFromCookies } from '@/lib/auth';

export const dynamic = 'force-dynamic';

export default async function ProtectedAppLayout({ children }: { children: ReactNode }) {
  const user = await getAuthenticatedUserFromCookies();

  if (!user) {
    redirect('/login');
  }

  if (user.mustChangePassword) {
    redirect('/change-password');
  }

  return <AppShell user={user}>{children}</AppShell>;
}
