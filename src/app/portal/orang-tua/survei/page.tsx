import { redirect } from 'next/navigation';
import { OrangTuaSurveiClient } from '@/components/survei/orang-tua-survei-client';
import { getCurrentUserWithRoles, hasAnyRole } from '@/lib/auth/session';

export default async function PortalOrangTuaSurveiPage() {
  const session = await getCurrentUserWithRoles();
  if (!session) {
    redirect('/login?next=/portal/orang-tua/survei');
  }
  if (!hasAnyRole(session, ['ORANG_TUA', 'SUPERADMIN'])) {
    redirect('/portal');
  }

  return <OrangTuaSurveiClient />;
}
