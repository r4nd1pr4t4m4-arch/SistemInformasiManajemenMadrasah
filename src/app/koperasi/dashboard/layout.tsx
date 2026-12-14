import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { KoperasiDashboardShell } from '@/components/koperasi/KoperasiDashboardShell';
import { getKoperasiConfig } from '@/lib/koperasi/config';
import { getCurrentKoperasiSession } from '@/lib/koperasi/session';

export const metadata: Metadata = {
  title: {
    default: 'Dashboard Koperasi',
    template: '%s | Koperasi Madrasah',
  },
  robots: { index: false, follow: false },
};

export default async function KoperasiDashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const [session, config] = await Promise.all([
    getCurrentKoperasiSession(),
    getKoperasiConfig(),
  ]);

  if (!session) {
    redirect('/koperasi/login');
  }

  return (
    <KoperasiDashboardShell
      initialUser={session}
      initialBranding={{
        nama_koperasi: config.nama_koperasi,
        logo_url: config.logo_url,
        no_wa: config.no_wa,
        email_koperasi: config.email_koperasi,
        jam_operasional: config.jam_operasional,
      }}
    >
      {children}
    </KoperasiDashboardShell>
  );
}
