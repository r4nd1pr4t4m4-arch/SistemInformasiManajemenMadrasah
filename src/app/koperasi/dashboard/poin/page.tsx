'use client';

import { useKoperasiDashboard } from '@/components/koperasi/KoperasiDashboardShell';
import { PointsSection } from '@/components/koperasi/PointsSection';

export default function KoperasiPoinSayaPage() {
  const { showToast } = useKoperasiDashboard();
  return <PointsSection mode="member" onToast={showToast} />;
}
