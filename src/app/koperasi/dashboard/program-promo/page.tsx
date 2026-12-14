'use client';

import {
  KoperasiPermissionGate,
  useKoperasiDashboard,
} from '@/components/koperasi/KoperasiDashboardShell';
import { VouchersSection } from '@/components/koperasi/VouchersSection';

export default function KoperasiProgramPromoPage() {
  const { showToast } = useKoperasiDashboard();
  return (
    <KoperasiPermissionGate permission="kelola_voucher">
      <VouchersSection mode="admin-programs" onToast={showToast} />
    </KoperasiPermissionGate>
  );
}
