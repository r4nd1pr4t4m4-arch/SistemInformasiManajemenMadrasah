'use client';

import { useKoperasiDashboard } from '@/components/koperasi/KoperasiDashboardShell';
import { ProfileSection } from '@/components/koperasi/ProfileSection';

export default function KoperasiProfilPage() {
  const { branding, showToast } = useKoperasiDashboard();
  return <ProfileSection namaKoperasi={branding.nama_koperasi} onToast={showToast} />;
}
