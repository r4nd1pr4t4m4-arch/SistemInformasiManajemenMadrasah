import type { Metadata } from 'next';
import type { ReactNode } from 'react';

export const metadata: Metadata = {
  title: 'Masuk Peserta CBT',
  description:
    'Halaman login resmi peserta didik untuk mengikuti Ujian Berbasis Komputer (CBT) SiM-M.',
  robots: { index: false, follow: false },
};

export default function CbtLoginLayout({ children }: { children: ReactNode }) {
  return children;
}
