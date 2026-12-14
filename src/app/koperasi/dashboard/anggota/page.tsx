'use client';

import {
  KoperasiPermissionGate,
  useKoperasiDashboard,
} from '@/components/koperasi/KoperasiDashboardShell';
import { AdminMembersSection } from '@/components/koperasi/AdminMembersSection';

export default function KoperasiAdminAnggotaPage() {
  const { hasPerm, showToast } = useKoperasiDashboard();
  return (
    <KoperasiPermissionGate permission="kelola_anggota">
      <AdminMembersSection canDelete={hasPerm('hapus_anggota')} onToast={showToast} />
    </KoperasiPermissionGate>
  );
}
