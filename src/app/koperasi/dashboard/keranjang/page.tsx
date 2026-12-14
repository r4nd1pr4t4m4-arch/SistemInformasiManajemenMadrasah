'use client';

import { useRouter } from 'next/navigation';
import { useKoperasiDashboard } from '@/components/koperasi/KoperasiDashboardShell';
import { MemberCartCheckoutSection } from '@/components/koperasi/MemberCartCheckoutSection';

export default function KoperasiKeranjangPage() {
  const router = useRouter();
  const { user, refreshCartCount, reloadOverview, showToast } = useKoperasiDashboard();

  return (
    <MemberCartCheckoutSection
      userId={user.userId}
      onCartChanged={refreshCartCount}
      onCheckoutDone={async () => {
        await reloadOverview();
        router.push('/koperasi/dashboard/transaksi');
      }}
      onToast={showToast}
    />
  );
}
