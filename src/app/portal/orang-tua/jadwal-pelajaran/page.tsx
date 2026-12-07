import { redirect } from 'next/navigation';
import { PersonalWorkspace } from '@/components/portal/personal/personal-workspace';
import { getCurrentUserWithRoles, hasAnyRole } from '@/lib/auth/session';

export default async function OrtuJadwalPelajaranPage() {
  const session = await getCurrentUserWithRoles();
  if (!session) {
    redirect('/login?next=/portal/orang-tua/jadwal-pelajaran');
  }
  if (!hasAnyRole(session, ['ORANG_TUA'])) {
    redirect('/portal');
  }

  return (
    <PersonalWorkspace
      scope="orang-tua"
      section="jadwal-pelajaran"
      title="Jadwal Pelajaran Anak"
      subtitle="Pantau jadwal pelajaran putra/putri Anda selama sepekan sesuai rombel kelasnya."
    />
  );
}
