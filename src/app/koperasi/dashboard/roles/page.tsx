'use client';

import { KoperasiPermissionGate } from '@/components/koperasi/KoperasiDashboardShell';
import { AdminRolesSection } from '@/components/koperasi/AdminRolesSection';

export default function KoperasiRolesPage() {
  return (
    <KoperasiPermissionGate permission="lihat_role">
      <AdminRolesSection />
    </KoperasiPermissionGate>
  );
}
