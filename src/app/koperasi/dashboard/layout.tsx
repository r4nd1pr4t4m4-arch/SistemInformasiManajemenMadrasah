import type { Metadata } from 'next';
import { KoperasiDashboardShell } from '@/components/koperasi/KoperasiDashboardShell';

export const metadata: Metadata = {
  title: {
    default: 'Dashboard Koperasi',
    template: '%s | Koperasi Madrasah',
  },
  robots: { index: false, follow: false },
};

export default function KoperasiDashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return <KoperasiDashboardShell>{children}</KoperasiDashboardShell>;
}
