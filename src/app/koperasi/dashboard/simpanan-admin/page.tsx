'use client';

import {
  KoperasiPermissionGate,
  useKoperasiDashboard,
} from '@/components/koperasi/KoperasiDashboardShell';
import { SavingsSection } from '@/components/koperasi/SavingsSection';

export default function KoperasiAdminSimpananPage() {
  const { showToast } = useKoperasiDashboard();
  return (
    <KoperasiPermissionGate permission="kelola_simpanan">
      <SavingsSection isAdminMode={true} onToast={showToast} />
    </KoperasiPermissionGate>
  );
}
