'use client';

import {
  KoperasiPermissionGate,
  useKoperasiDashboard,
} from '@/components/koperasi/KoperasiDashboardShell';
import { VouchersSection } from '@/components/koperasi/VouchersSection';

export default function KoperasiAdminVoucherPage() {
  const { showToast } = useKoperasiDashboard();
  return (
    <KoperasiPermissionGate permission="kelola_voucher">
      <VouchersSection mode="admin-vouchers" onToast={showToast} />
    </KoperasiPermissionGate>
  );
}
