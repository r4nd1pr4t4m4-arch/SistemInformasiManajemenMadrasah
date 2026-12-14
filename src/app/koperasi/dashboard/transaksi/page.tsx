'use client';

import { useKoperasiDashboard } from '@/components/koperasi/KoperasiDashboardShell';
import { TransactionsSection } from '@/components/koperasi/TransactionsSection';

export default function KoperasiTransaksiPage() {
  const { user, hasPerm, showToast } = useKoperasiDashboard();
  return (
    <TransactionsSection
      isStaff={user.isStaff}
      canVerify={hasPerm('approve_cicilan')}
      onToast={showToast}
    />
  );
}
