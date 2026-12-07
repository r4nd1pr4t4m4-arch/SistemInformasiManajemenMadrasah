import { redirect } from 'next/navigation';
import { SelfServicePersuratanWorkspace } from '@/components/portal/persuratan/self-service-persuratan-workspace';
import { getCurrentUserWithRoles, hasAnyRole } from '@/lib/auth/session';

export default async function SiswaPersuratanPage() {
  const session = await getCurrentUserWithRoles();
  if (!session) {
    redirect('/login?next=/portal/siswa/persuratan');
  }
  if (!hasAnyRole(session, ['SISWA', 'SUPERADMIN'])) {
    redirect('/portal');
  }

  return (
    <SelfServicePersuratanWorkspace
      scope="siswa"
      title="Layanan Persuratan & Izin Siswa"
      subtitle="Ajukan Surat Keterangan Siswa Aktif, Rekomendasi Lomba/Beasiswa, atau Izin Kehadiran serta unduh surat resmi ber-QR Code."
    />
  );
}
