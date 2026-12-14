'use client';

import { useKoperasiDashboard } from '@/components/koperasi/KoperasiDashboardShell';
import { VouchersSection } from '@/components/koperasi/VouchersSection';

export default function KoperasiPromoPage() {
  const { showToast } = useKoperasiDashboard();
  return <VouchersSection mode="member-promo" onToast={showToast} />;
}
