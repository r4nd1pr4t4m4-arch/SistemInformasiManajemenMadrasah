import type { Metadata } from 'next';
import { BukuTamuPortalClient } from '@/components/layanan/buku-tamu-portal-client';

export const metadata: Metadata = {
  title: 'Manajemen Buku Tamu Digital — SiM-M',
};

export default function LayananBukuTamuPage() {
  return <BukuTamuPortalClient mode="admin" />;
}
