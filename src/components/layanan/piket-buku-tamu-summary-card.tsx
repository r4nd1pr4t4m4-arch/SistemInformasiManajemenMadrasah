'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { BookOpenCheck, Users, ExternalLink } from 'lucide-react';

interface TodaySummaryItem {
  id: string;
  visit_code: string;
  guest_name: string;
  institution_name: string;
  visit_type: string;
  total_guests: number;
  unit_name_snapshot: string;
  target_gtk_name_snapshot: string | null;
  purpose: string;
  status: string;
}

interface TodaySummaryResponse {
  available: boolean;
  date: string;
  totalVisits: number;
  totalGuests: number;
  visits: TodaySummaryItem[];
}

/**
 * Ringkasan otomatis tamu terverifikasi hari ini untuk halaman Laporan Harian Guru Piket.
 * Dirancang fail-safe: jika DB-6 Buku Tamu belum aktif/gangguan, tidak memblokir halaman laporan piket.
 */
export function PiketBukuTamuSummaryCard({ date }: { date?: string }) {
  const [data, setData] = useState<TodaySummaryResponse | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    const qs = date ? `?date=${encodeURIComponent(date)}` : '';
    fetch(`/api/layanan/buku-tamu/today-summary${qs}`)
      .then((r) => (r.ok ? r.json() : { available: false }))
      .then((json: TodaySummaryResponse) => {
        if (!cancelled) setData(json);
      })
      .catch(() => {
        if (!cancelled) setData({ available: false, date: date || '', totalVisits: 0, totalGuests: 0, visits: [] });
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [date]);

  if (loading) {
    return (
      <div className="rounded-2xl border border-slate-200 bg-white p-4 animate-pulse">
        <div className="h-4 w-48 bg-slate-200 rounded mb-2" />
        <div className="h-3 w-72 bg-slate-100 rounded" />
      </div>
    );
  }

  if (!data?.available) {
    return (
      <div className="rounded-2xl border border-slate-200 bg-slate-50/70 px-4 py-3 text-xs text-slate-500 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <BookOpenCheck className="w-4 h-4 text-slate-400 shrink-0" />
          <span>Ringkasan Buku Tamu Digital hari ini belum tersedia (DB Layanan belum aktif).</span>
        </div>
      </div>
    );
  }

  return (
    <div className="rounded-2xl border border-emerald-200 bg-emerald-50/40 p-4 space-y-3 min-w-0 max-w-full overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <div className="w-8 h-8 rounded-xl bg-emerald-600 text-white flex items-center justify-center">
            <BookOpenCheck className="w-4 h-4" />
          </div>
          <div>
            <h3 className="text-sm font-bold text-slate-900">
              Ringkasan Buku Tamu Terverifikasi ({data.date})
            </h3>
            <p className="text-xs text-slate-600 flex items-center gap-1.5">
              <Users className="w-3.5 h-3.5 text-emerald-700" />
              <span>
                <strong>{data.totalVisits}</strong> Kunjungan ({data.totalGuests} Orang)
              </span>
            </p>
          </div>
        </div>
        <Link
          href="/portal/akademik/presensi/buku-tamu"
          className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700 hover:text-emerald-800 bg-white border border-emerald-200 px-3 py-1.5 rounded-xl"
        >
          Kelola Buku Tamu
          <ExternalLink className="w-3.5 h-3.5" />
        </Link>
      </div>

      {data.visits.length === 0 ? (
        <p className="text-xs text-slate-500 bg-white/80 rounded-xl px-3 py-2.5 border border-emerald-100">
          Belum ada tamu terverifikasi tercatat pada tanggal ini.
        </p>
      ) : (
        <div className="overflow-x-auto bg-white rounded-xl border border-emerald-100">
          <table className="w-full text-xs text-left">
            <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
              <tr>
                <th className="px-3 py-2 font-semibold">Kode</th>
                <th className="px-3 py-2 font-semibold">Nama Tamu / Instansi</th>
                <th className="px-3 py-2 font-semibold">Tujuan</th>
                <th className="px-3 py-2 font-semibold">Keperluan</th>
                <th className="px-3 py-2 font-semibold">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {data.visits.map((v) => (
                <tr key={v.id}>
                  <td className="px-3 py-2 font-mono font-semibold text-slate-700 whitespace-nowrap">
                    {v.visit_code}
                  </td>
                  <td className="px-3 py-2">
                    <div className="font-semibold text-slate-900">
                      {v.guest_name}
                      {v.total_guests > 1 && (
                        <span className="ml-1.5 text-[10px] font-semibold bg-emerald-100 text-emerald-800 px-1.5 py-0.5 rounded-full">
                          {v.total_guests} org
                        </span>
                      )}
                    </div>
                    <div className="text-[11px] text-slate-500">{v.institution_name}</div>
                  </td>
                  <td className="px-3 py-2">
                    <div className="text-slate-800">{v.unit_name_snapshot}</div>
                    {v.target_gtk_name_snapshot && (
                      <div className="text-[11px] text-slate-500">GTK: {v.target_gtk_name_snapshot}</div>
                    )}
                  </td>
                  <td className="px-3 py-2 text-slate-700 max-w-xs truncate">{v.purpose}</td>
                  <td className="px-3 py-2 whitespace-nowrap">
                    <span
                      className={`inline-flex px-2 py-0.5 rounded-full text-[10px] font-semibold ${
                        v.status === 'SELESAI'
                          ? 'bg-slate-100 text-slate-700'
                          : 'bg-emerald-100 text-emerald-800'
                      }`}
                    >
                      {v.status === 'SELESAI' ? 'Selesai' : 'Berkunjung'}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
