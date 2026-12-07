import { redirect } from 'next/navigation';
import { PersonalWorkspace } from '@/components/portal/personal/personal-workspace';
import { getCurrentUserWithRoles, hasAnyRole } from '@/lib/auth/session';

export default async function OrtuAbsensiPage() {
  const session = await getCurrentUserWithRoles();
  if (!session) {
    redirect('/login?next=/portal/orang-tua/absensi');
  }
  if (!hasAnyRole(session, ['ORANG_TUA'])) {
    redirect('/portal');
  }

  return (
    <PersonalWorkspace
      scope="orang-tua"
      section="absensi"
      title="Riwayat Absensi Anak"
      subtitle="Pantau rekapitulasi dan riwayat kehadiran harian maupun per mata pelajaran anak."
    />
  );
}
