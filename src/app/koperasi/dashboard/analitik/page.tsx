'use client';

import { KoperasiPermissionGate } from '@/components/koperasi/KoperasiDashboardShell';
import { AdminAnalyticsSection } from '@/components/koperasi/AdminAnalyticsSection';

export default function KoperasiAnalitikPage() {
  return (
    <KoperasiPermissionGate permission="lihat_analitik">
      <AdminAnalyticsSection />
    </KoperasiPermissionGate>
  );
}
