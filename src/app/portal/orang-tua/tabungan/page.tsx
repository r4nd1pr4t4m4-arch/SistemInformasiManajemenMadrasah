import { redirect } from 'next/navigation';
import { PersonalWorkspace } from '@/components/portal/personal/personal-workspace';
import { getCurrentUserWithRoles, hasAnyRole } from '@/lib/auth/session';

export default async function OrtuTabunganPage() {
  const session = await getCurrentUserWithRoles();
  if (!session) {
    redirect('/login?next=/portal/orang-tua/tabungan');
  }
  if (!hasAnyRole(session, ['ORANG_TUA'])) {
    redirect('/portal');
  }

  return (
    <PersonalWorkspace
      scope="orang-tua"
      section="tabungan"
      title="Tabungan Digital Anak"
      subtitle="Pantau saldo tabungan dan riwayat transaksi setor/tarik putra/putri Anda."
    />
  );
}
