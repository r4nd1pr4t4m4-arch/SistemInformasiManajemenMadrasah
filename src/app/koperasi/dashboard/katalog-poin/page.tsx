'use client';

import {
  KoperasiPermissionGate,
  useKoperasiDashboard,
} from '@/components/koperasi/KoperasiDashboardShell';
import { PointsSection } from '@/components/koperasi/PointsSection';

export default function KoperasiKatalogPoinPage() {
  const { showToast } = useKoperasiDashboard();
  return (
    <KoperasiPermissionGate permission="kelola_poin">
      <PointsSection mode="admin-catalog" onToast={showToast} />
    </KoperasiPermissionGate>
  );
}
