'use client';

import { useKoperasiDashboard } from '@/components/koperasi/KoperasiDashboardShell';
import { InstallmentsSection } from '@/components/koperasi/InstallmentsSection';

export default function KoperasiCicilanSayaPage() {
  const { showToast } = useKoperasiDashboard();
  return <InstallmentsSection isAdminMode={false} onToast={showToast} />;
}
