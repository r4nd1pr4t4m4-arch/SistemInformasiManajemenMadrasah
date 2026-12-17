import type { Metadata } from 'next';
import { PublicShell } from '@/components/layout/public-shell';
import { BukuTamuPublicClient } from '@/components/layanan/buku-tamu-public-client';

export const metadata: Metadata = {
  title: 'Buku Tamu Digital — SiM-M',
  description:
    'Layanan Buku Tamu Digital resmi madrasah untuk pendaftaran kunjungan individu/rombongan, cek status verifikasi, check-out mandiri, dan ulasan layanan.',
};

export default function BukuTamuPublicPage() {
  return (
    <PublicShell>
      <BukuTamuPublicClient />
    </PublicShell>
  );
}
