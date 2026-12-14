'use client';

import {
  KoperasiPermissionGate,
  useKoperasiDashboard,
} from '@/components/koperasi/KoperasiDashboardShell';
import { AdminPaymentVerificationSection } from '@/components/koperasi/AdminPaymentVerificationSection';

export default function KoperasiVerifikasiPembayaranPage() {
  const { reloadOverview, showToast } = useKoperasiDashboard();
  return (
    <KoperasiPermissionGate permission="approve_cicilan">
      <AdminPaymentVerificationSection onToast={showToast} onVerified={reloadOverview} />
    </KoperasiPermissionGate>
  );
}
