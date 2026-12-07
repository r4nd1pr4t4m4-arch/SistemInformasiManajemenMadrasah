import type { Metadata } from 'next';
import { StudentGradesWorkspace } from '@/components/portal/penilaian/student-grades-workspace';

export const metadata: Metadata = {
  title: 'Nilai & Penilaian Siswa',
};

export default function SiswaNilaiPage() {
  return <StudentGradesWorkspace scope="siswa" />;
}
