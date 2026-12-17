import type { Metadata } from 'next';
import { PublicShell } from '@/components/layout/public-shell';
import { KelulusanPublicClient } from '@/components/layanan/kelulusan-public-client';

export const metadata: Metadata = {
  title: 'Pengumuman Kelulusan — SiM-M',
  description:
    'Layanan resmi Pengumuman Kelulusan peserta didik dengan verifikasi NISN, kartu pengumuman digital ber-QR validasi, dan informasi jadwal kelulusan.',
};

export default function KelulusanPublicPage() {
  return (
    <PublicShell>
      <KelulusanPublicClient />
    </PublicShell>
  );
}
