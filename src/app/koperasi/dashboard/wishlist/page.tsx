'use client';

import { useKoperasiDashboard } from '@/components/koperasi/KoperasiDashboardShell';
import { MemberWishlistSection } from '@/components/koperasi/MemberWishlistSection';

export default function KoperasiWishlistPage() {
  const { user, refreshCartCount, showToast } = useKoperasiDashboard();
  return (
    <MemberWishlistSection
      userId={user.userId}
      onCartChanged={refreshCartCount}
      onToast={showToast}
    />
  );
}
