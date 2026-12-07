import type { Metadata } from 'next';
import { PersonalWorkspace } from '@/components/portal/personal/personal-workspace';

export const metadata: Metadata = {
  title: 'Riwayat Absensi Siswa',
};

export default function SiswaAbsensiPage() {
  return (
    <PersonalWorkspace
      scope="siswa"
      section="absensi"
      title="Riwayat Absensi Siswa"
      subtitle="Rekapitulasi dan riwayat kehadiran harian maupun per mata pelajaran."
    />
  );
}
