'use client';

import { useKoperasiDashboard } from '@/components/koperasi/KoperasiDashboardShell';
import { VouchersSection } from '@/components/koperasi/VouchersSection';

export default function KoperasiVoucherSayaPage() {
  const { showToast } = useKoperasiDashboard();
  return <VouchersSection mode="member-my" onToast={showToast} />;
}
