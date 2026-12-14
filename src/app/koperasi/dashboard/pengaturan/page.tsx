'use client';

import {
  KoperasiPermissionGate,
  useKoperasiDashboard,
} from '@/components/koperasi/KoperasiDashboardShell';
import { AdminSettingsSection } from '@/components/koperasi/AdminSettingsSection';

export default function KoperasiPengaturanPage() {
  const { hasPerm, showToast } = useKoperasiDashboard();
  return (
    <KoperasiPermissionGate permission="kelola_pengaturan">
      <AdminSettingsSection canBackup={hasPerm('backup_data')} onToast={showToast} />
    </KoperasiPermissionGate>
  );
}
