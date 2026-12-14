'use client';

import { useKoperasiDashboard } from '@/components/koperasi/KoperasiDashboardShell';
import { SavingsSection } from '@/components/koperasi/SavingsSection';

export default function KoperasiSimpananSayaPage() {
  const { showToast } = useKoperasiDashboard();
  return <SavingsSection isAdminMode={false} onToast={showToast} />;
}
