import type { Metadata } from 'next';
import { PublicShell } from '@/components/layout/public-shell';
import { TransparansiClient } from '@/components/transparansi/transparansi-client';

export const metadata: Metadata = {
  title: 'Transparansi Keuangan Publik — SiM-M',
  description:
    'Papan transparansi keuangan agregat lembaga: realisasi BOS/BOSP & RKAM/RKAS berbasis 8 SNP, tarif & subsidi silang SPP/Komite, serta tata kelola tabungan digital.',
};

export default function TransparansiPage() {
  return (
    <PublicShell>
      <TransparansiClient />
    </PublicShell>
  );
}
