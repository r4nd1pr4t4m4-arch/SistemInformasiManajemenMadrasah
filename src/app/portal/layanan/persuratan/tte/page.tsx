import type { Metadata } from 'next';
import { TteManagementClient } from '@/components/persuratan/tte-management-client';

export const metadata: Metadata = {
  title: 'TTE QR Code PDF — Tata Usaha & Persuratan | SiM-M',
  description:
    'Unggah surat PDF, atur posisi blok stempel TTE QR Code secara interaktif, lakukan persetujuan berlapis, dan pantau jejak audit TTE.',
};

export default function TtePersuratanPage() {
  return <TteManagementClient />;
}
