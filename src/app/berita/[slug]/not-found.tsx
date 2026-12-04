import Link from 'next/link';
import { ArrowLeft, Home, Newspaper } from 'lucide-react';
import { PublicShell } from '@/components/layout/public-shell';

export default function BeritaDetailNotFound() {
  return (
    <PublicShell>
      <div className="max-w-2xl mx-auto py-12 sm:py-16 px-4 sm:px-6">
        <div className="glass-card rounded-3xl p-7 sm:p-10 text-center flex flex-col items-center gap-4 border border-slate-200/80">
          <div className="w-14 h-14 rounded-2xl bg-emerald-50 border border-emerald-200/70 text-emerald-700 flex items-center justify-center shadow-xs">
            <Newspaper className="w-6 h-6" />
          </div>
          <div className="space-y-1.5 max-w-md">
            <span className="inline-flex items-center px-2.5 py-0.5 rounded-full bg-slate-100 text-slate-600 text-[11px] font-bold uppercase tracking-wide">
              404 • Publikasi Tidak Ditemukan
            </span>
            <h1 className="text-lg sm:text-xl font-bold text-slate-900 tracking-tight">
              Artikel Tidak Tersedia atau Telah Diarsipkan
            </h1>
            <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
              Tautan berita yang Anda buka mungkin sudah berubah, belum dipublikasikan, atau telah
              dihapus oleh redaksi lembaga.
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-2.5 pt-1 w-full sm:w-auto">
            <Link
              href="/berita"
              className="w-full sm:w-auto min-h-[42px] inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs sm:text-sm font-semibold shadow-xs transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 focus-visible:ring-offset-2"
            >
              <ArrowLeft className="w-4 h-4 shrink-0" />
              <span>Kembali ke Daftar Berita</span>
            </Link>
            <Link
              href="/"
              className="w-full sm:w-auto min-h-[42px] inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-white hover:bg-slate-50 border border-slate-200 text-slate-700 text-xs sm:text-sm font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
            >
              <Home className="w-4 h-4 shrink-0" />
              <span>Ke Beranda</span>
            </Link>
          </div>
        </div>
      </div>
    </PublicShell>
  );
}
