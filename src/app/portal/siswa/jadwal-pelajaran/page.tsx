import type { Metadata } from 'next';
import { PersonalWorkspace } from '@/components/portal/personal/personal-workspace';

export const metadata: Metadata = {
  title: 'Jadwal Pelajaran Sepekan',
};

export default function SiswaJadwalPelajaranPage() {
  return (
    <PersonalWorkspace
      scope="siswa"
      section="jadwal-pelajaran"
      title="Jadwal Pelajaran Sepekan"
      subtitle="Jadwal mata pelajaran aktif selama satu pekan (Senin–Sabtu) sesuai rombel kelas Anda."
    />
  );
}
