import { redirect } from 'next/navigation';
import { PersonalWorkspace } from '@/components/portal/personal/personal-workspace';
import { getCurrentUserWithRoles, hasAnyRole } from '@/lib/auth/session';

export default async function OrtuJadwalPiketPage() {
  const session = await getCurrentUserWithRoles();
  if (!session) {
    redirect('/login?next=/portal/orang-tua/jadwal-piket');
  }
  if (!hasAnyRole(session, ['ORANG_TUA'])) {
    redirect('/portal');
  }

  return (
    <PersonalWorkspace
      scope="orang-tua"
      section="jadwal-piket"
      title="Jadwal Piket Kelas Anak"
      subtitle="Jadwal piket kelas putra/putri Anda dengan penanda khusus pada hari tugas piketnya."
    />
  );
}
