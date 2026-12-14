'use client';

import {
  KoperasiPermissionGate,
  useKoperasiDashboard,
} from '@/components/koperasi/KoperasiDashboardShell';
import { AdminReportsSection } from '@/components/koperasi/AdminReportsSection';

export default function KoperasiLaporanPage() {
  const { showToast } = useKoperasiDashboard();
  return (
    <KoperasiPermissionGate permission="lihat_laporan">
      <AdminReportsSection onToast={showToast} />
    </KoperasiPermissionGate>
  );
}
