import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: {
    default: 'CBT Siswa SiM-M',
    template: '%s | CBT SiM-M',
  },
  description: 'Portal Ujian Berbasis Komputer (CBT) khusus peserta didik SiM-M.',
  robots: { index: false, follow: false },
};

export default function CbtStandaloneLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return <div className="min-h-screen bg-slate-50 text-slate-900">{children}</div>;
}
