import type { ReactNode } from 'react';
import { redirect } from 'next/navigation';
import { AppShell } from '@/components/AppShell';
import { getAuthenticatedUserFromCookies } from '@/lib/auth';
import { getSidebarNavCounts } from '@/lib/documents-query';

export const dynamic = 'force-dynamic';

export default async function ProtectedAppLayout({ children }: { children: ReactNode }) {
  const user = await getAuthenticatedUserFromCookies();

  if (!user) {
    redirect('/login');
  }

  if (user.mustChangePassword) {
    redirect('/change-password');
  }

  const initialNavCounts = await getSidebarNavCounts(user);

  return (
    <AppShell user={user} initialNavCounts={initialNavCounts}>
      {children}
    </AppShell>
  );
}
