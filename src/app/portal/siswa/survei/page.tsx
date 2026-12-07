import { redirect } from 'next/navigation';
import { SiswaSurveiClient } from '@/components/survei/siswa-survei-client';
import { getCurrentUserWithRoles, hasAnyRole } from '@/lib/auth/session';

export default async function PortalSiswaSurveiPage() {
  const session = await getCurrentUserWithRoles();
  if (!session) {
    redirect('/login?next=/portal/siswa/survei');
  }
  if (!hasAnyRole(session, ['SISWA', 'SUPERADMIN'])) {
    redirect('/portal');
  }

  return <SiswaSurveiClient />;
}
