'use client';

import {
  KoperasiPermissionGate,
  useKoperasiDashboard,
} from '@/components/koperasi/KoperasiDashboardShell';
import { AdminAnnouncementsSection } from '@/components/koperasi/AdminAnnouncementsSection';

export default function KoperasiPengumumanPage() {
  const { showToast } = useKoperasiDashboard();
  return (
    <KoperasiPermissionGate permission="kelola_pengumuman">
      <AdminAnnouncementsSection onToast={showToast} />
    </KoperasiPermissionGate>
  );
}
