'use client';

import {
  KoperasiPermissionGate,
  useKoperasiDashboard,
} from '@/components/koperasi/KoperasiDashboardShell';
import { AdminWaExportSection } from '@/components/koperasi/AdminWaExportSection';

export default function KoperasiWaEksporPage() {
  const { hasPerm, showToast } = useKoperasiDashboard();
  return (
    <KoperasiPermissionGate anyOf={['kirim_wa', 'export_data']}>
      <AdminWaExportSection
        canManageSettings={hasPerm('kelola_pengaturan')}
        canSendWa={hasPerm('kirim_wa')}
        canExportData={hasPerm('export_data')}
        canViewReport={hasPerm('lihat_laporan')}
        onToast={showToast}
      />
    </KoperasiPermissionGate>
  );
}
