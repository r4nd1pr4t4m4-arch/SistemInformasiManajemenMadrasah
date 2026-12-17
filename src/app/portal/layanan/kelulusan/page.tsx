import type { Metadata } from 'next';
import { KelulusanPortalClient } from '@/components/layanan/kelulusan-portal-client';

export const metadata: Metadata = {
  title: 'Pengumuman Kelulusan — SiM-M',
};

export default function LayananKelulusanPage() {
  return <KelulusanPortalClient />;
}
