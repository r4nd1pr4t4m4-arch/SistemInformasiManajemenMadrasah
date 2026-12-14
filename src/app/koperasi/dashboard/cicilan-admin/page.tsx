'use client';

import {
  KoperasiPermissionGate,
  useKoperasiDashboard,
} from '@/components/koperasi/KoperasiDashboardShell';
import { InstallmentsSection } from '@/components/koperasi/InstallmentsSection';

export default function KoperasiAdminCicilanPage() {
  const { showToast } = useKoperasiDashboard();
  return (
    <KoperasiPermissionGate permission="approve_cicilan">
      <InstallmentsSection isAdminMode={true} onToast={showToast} />
    </KoperasiPermissionGate>
  );
}
