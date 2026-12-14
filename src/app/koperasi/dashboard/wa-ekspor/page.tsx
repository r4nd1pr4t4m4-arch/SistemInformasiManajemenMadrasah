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
        onToast={showToast}
      />
    </KoperasiPermissionGate>
  );
}
