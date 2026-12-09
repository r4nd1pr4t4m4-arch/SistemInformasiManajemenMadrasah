import { redirect } from 'next/navigation';
import { GtkSurveiClient } from '@/components/survei/gtk-survei-client';
import { PERMISSIONS } from '@/lib/auth/rbac';
import { getCurrentUserWithRoles, hasAnyRole } from '@/lib/auth/session';

export default async function PortalGtkSurveiPage() {
  const session = await getCurrentUserWithRoles();
  if (!session) {
    redirect('/login?next=/portal/gtk/survei');
  }
  if (!hasAnyRole(session, [...PERMISSIONS.GTK_PERSONAL_VIEW, 'SUPERADMIN'])) {
    redirect('/portal');
  }

  return <GtkSurveiClient />;
}
