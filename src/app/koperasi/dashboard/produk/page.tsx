'use client';

import {
  KoperasiPermissionGate,
  useKoperasiDashboard,
} from '@/components/koperasi/KoperasiDashboardShell';
import { AdminProductsSection } from '@/components/koperasi/AdminProductsSection';

export default function KoperasiAdminProdukPage() {
  const { hasPerm, showToast } = useKoperasiDashboard();
  return (
    <KoperasiPermissionGate permission="lihat_stok">
      <AdminProductsSection canManage={hasPerm('kelola_produk')} onToast={showToast} />
    </KoperasiPermissionGate>
  );
}
