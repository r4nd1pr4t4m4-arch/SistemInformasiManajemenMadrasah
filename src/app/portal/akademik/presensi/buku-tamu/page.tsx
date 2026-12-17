import type { Metadata } from 'next';
import { BukuTamuPortalClient } from '@/components/layanan/buku-tamu-portal-client';

export const metadata: Metadata = {
  title: 'Buku Tamu Hari Ini (Operasional Piket) — SiM-M',
};

export default function PiketBukuTamuPage() {
  return <BukuTamuPortalClient mode="picket" />;
}
