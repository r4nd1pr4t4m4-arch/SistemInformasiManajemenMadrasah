'use client';

import { useCallback, useEffect, useState } from 'react';
import * as XLSX from 'xlsx';
import {
  Copy,
  FileSpreadsheet,
  Key,
  Mail,
  MessageSquare,
  Play,
  RotateCcw,
  Send,
} from 'lucide-react';

interface WaLog {
  id: string;
  phone: string;
  message_preview: string;
  provider: string;
  status: string;
  created_at: string;
}

export function AdminWaExportSection({
  canManageSettings,
  onToast,
}: {
  canManageSettings: boolean;
  onToast: (msg: string, type?: 'success' | 'error') => void;
}) {
  const [provider, setProvider] = useState<'fonnte' | 'wablas'>('fonnte');
  const [apiToken, setApiToken] = useState('');
  const [adminNo, setAdminNo] = useState('');
  const [apiKeyPublik, setApiKeyPublik] = useState('');
  const [execEmail, setExecEmail] = useState('');
  const [waLogs, setWaLogs] = useState<WaLog[]>([]);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const res = await fetch('/api/koperasi/reports?view=wa-ekspor', { cache: 'no-store' });
    if (!res.ok) return;
    const d = await res.json();
    setProvider(d.waProvider || 'fonnte');
    setAdminNo(d.waAdminNo || '');
    setApiKeyPublik(d.apiKeyPublik || '');
    setExecEmail(d.laporanEksekutifEmail || '');
    setWaLogs(d.waLogs || []);
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const callAction = async (payload: Record<string, unknown>) => {
    setBusy(true);
    try {
      const res = await fetch('/api/koperasi/reports', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const d = await res.json();
      if (!res.ok || d.ok === false) {
        return onToast(d.error || d.message || 'Aksi gagal.', 'error');
      }
      if (d.apiKey) setApiKeyPublik(d.apiKey);
      onToast(d.message || 'Berhasil.', 'success');
      load();
    } finally {
      setBusy(false);
    }
  };

  const quickExportXlsx = async (dataset: 'anggota' | 'produk' | 'transaksi' | 'simpanan' | 'poin') => {
    const res = await fetch(`/api/koperasi/reports?view=quick-export&dataset=${dataset}`, {
      cache: 'no-store',
    });
    const d = await res.json();
    if (!res.ok) return onToast(d.error || 'Gagal ekspor data.', 'error');
    const rows = Array.isArray(d.rows) && d.rows.length > 0 ? d.rows : [{ Info: 'Tidak ada data' }];
    const ws = XLSX.utils.json_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, dataset);
    XLSX.writeFile(wb, `koperasi_${dataset}_${new Date().toISOString().slice(0, 10)}.xlsx`);
    onToast(`Ekspor ${dataset}.xlsx berhasil diunduh.`, 'success');
  };

  const apiUrlExample =
    typeof window !== 'undefined'
      ? `${window.location.origin}/api/koperasi/public?api=true&key=${apiKeyPublik || 'API_KEY_ANDA'}&resource=produk`
      : '';

  return (
    <div className="grid gap-5 lg:grid-cols-2">
      {/* 1. Notifikasi WhatsApp */}
      <div className="rounded-2xl border border-slate-200 bg-white p-5 space-y-3 text-xs">
        <h3 className="font-bold text-sm text-slate-900 flex items-center gap-2">
          <MessageSquare className="h-4 w-4 text-emerald-600" /> Notifikasi WhatsApp Gateway
        </h3>
        <div className="grid gap-2 sm:grid-cols-2">
          <select
            value={provider}
            onChange={(e) => setProvider(e.target.value as 'fonnte' | 'wablas')}
            className="rounded-xl border border-slate-300 px-3 py-2"
          >
            <option value="fonnte">Fonnte</option>
            <option value="wablas">Wablas</option>
          </select>
          <input
            value={adminNo}
            onChange={(e) => setAdminNo(e.target.value)}
            placeholder="No. WA Admin (08xxx)"
            className="rounded-xl border border-slate-300 px-3 py-2"
          />
        </div>
        <input
          type="password"
          value={apiToken}
          onChange={(e) => setApiToken(e.target.value)}
          placeholder="API Token WA (kosongkan jika tidak mengubah)"
          className="w-full rounded-xl border border-slate-300 px-3 py-2"
        />
        <div className="flex gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={() => callAction({ action: 'SAVE_WA', provider, adminNo, apiToken })}
            className="rounded-xl bg-emerald-600 px-4 py-2 font-bold text-white"
          >
            Simpan WA
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => callAction({ action: 'TEST_WA', adminNo, apiToken })}
            className="inline-flex items-center gap-1 rounded-xl border border-slate-300 px-4 py-2 font-semibold"
          >
            <Send className="h-3.5 w-3.5" /> Test Kirim
          </button>
        </div>
      </div>

      {/* 2. Export XLSX Cepat (5 Dataset) */}
      <div className="rounded-2xl border border-slate-200 bg-white p-5 space-y-3 text-xs">
        <h3 className="font-bold text-sm text-slate-900 flex items-center gap-2">
          <FileSpreadsheet className="h-4 w-4 text-emerald-600" /> Export XLSX Cepat (SheetJS)
        </h3>
        <p className="text-slate-500">Unduh data bersih tanpa kolom sensitif dalam format Excel (.xlsx):</p>
        <div className="flex flex-wrap gap-2">
          {(['anggota', 'produk', 'transaksi', 'simpanan', 'poin'] as const).map((ds) => (
            <button
              key={ds}
              type="button"
              onClick={() => quickExportXlsx(ds)}
              className="rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2 font-bold text-emerald-800 capitalize hover:bg-emerald-100"
            >
              Export {ds}
            </button>
          ))}
        </div>
      </div>

      {/* 3. REST API Publik */}
      <div className="rounded-2xl border border-slate-200 bg-white p-5 space-y-3 text-xs">
        <h3 className="font-bold text-sm text-slate-900 flex items-center gap-2">
          <Key className="h-4 w-4 text-indigo-600" /> REST API Publik (Produk & Kategori)
        </h3>
        <div className="flex flex-col sm:flex-row gap-2">
          <input
            value={apiKeyPublik}
            onChange={(e) => setApiKeyPublik(e.target.value)}
            placeholder="Kosongkan untuk generate otomatis"
            className="flex-1 min-w-0 rounded-xl border border-slate-300 px-3 py-2 font-mono"
          />
          <button
            type="button"
            disabled={busy}
            onClick={() => callAction({ action: 'SAVE_API_KEY', apiKey: apiKeyPublik })}
            className="rounded-xl bg-indigo-600 px-4 py-2 font-bold text-white"
          >
            Simpan / Generate
          </button>
        </div>
        {apiUrlExample && (
          <div className="rounded-xl bg-slate-50 border border-slate-200 p-2.5 flex items-center justify-between gap-2">
            <code className="truncate text-[11px] text-slate-700">{apiUrlExample}</code>
            <button
              type="button"
              onClick={() => {
                navigator.clipboard.writeText(apiUrlExample);
                onToast('URL API Publik disalin!', 'success');
              }}
              className="shrink-0 text-indigo-700 font-bold"
            >
              <Copy className="h-3.5 w-3.5" />
            </button>
          </div>
        )}
      </div>

      {/* 4. Laporan Eksekutif Bulanan & Cron Manual */}
      <div className="rounded-2xl border border-slate-200 bg-white p-5 space-y-3 text-xs">
        <h3 className="font-bold text-sm text-slate-900 flex items-center gap-2">
          <Mail className="h-4 w-4 text-emerald-600" /> Laporan Eksekutif & Otomatisasi Cron
        </h3>
        <div className="flex flex-col sm:flex-row gap-2">
          <input
            type="email"
            value={execEmail}
            onChange={(e) => setExecEmail(e.target.value)}
            placeholder="email-pimpinan@madrasah.sch.id"
            className="flex-1 min-w-0 rounded-xl border border-slate-300 px-3 py-2"
          />
          <button
            type="button"
            disabled={busy}
            onClick={() => callAction({ action: 'SAVE_EXEC_EMAIL', email: execEmail })}
            className="rounded-xl border border-slate-300 px-3 py-2 font-semibold"
          >
            Simpan
          </button>
        </div>
        <div className="flex flex-wrap gap-2 pt-1">
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              if (confirm('Kirim Laporan Eksekutif ke email sekarang?')) {
                callAction({ action: 'SEND_EXEC_NOW' });
              }
            }}
            className="inline-flex items-center gap-1 rounded-xl bg-emerald-600 px-3.5 py-2 font-bold text-white"
          >
            <Send className="h-3.5 w-3.5" /> Kirim Laporan Sekarang
          </button>
          {canManageSettings && (
            <>
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  if (confirm('Jalankan seluruh 9 tugas cron Koperasi secara manual sekarang?')) {
                    callAction({ action: 'RUN_CRON_MANUAL' });
                  }
                }}
                className="inline-flex items-center gap-1 rounded-xl bg-slate-900 px-3.5 py-2 font-bold text-white"
              >
                <Play className="h-3.5 w-3.5" /> Jalankan 9 Cron Manual
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  if (confirm('PERINGATAN: Reset saldo poin seluruh anggota menjadi 0 sekarang?')) {
                    callAction({ action: 'RESET_POIN_MANUAL' });
                  }
                }}
                className="inline-flex items-center gap-1 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2 font-bold text-rose-700"
              >
                <RotateCcw className="h-3.5 w-3.5" /> Reset Poin Tahunan
              </button>
            </>
          )}
        </div>
      </div>

      {/* 5. Log Pengiriman WA (20 Terakhir) */}
      <div className="rounded-2xl border border-slate-200 bg-white p-5 lg:col-span-2">
        <h3 className="font-bold text-sm text-slate-900 mb-3">Log Pengiriman WhatsApp (20 Terakhir)</h3>
        <div className="divide-y divide-slate-100 text-xs max-h-60 overflow-y-auto">
          {waLogs.length === 0 ? (
            <p className="py-4 text-center text-slate-500">Belum ada riwayat pengiriman WA.</p>
          ) : (
            waLogs.map((l) => (
              <div key={l.id} className="py-2 flex justify-between gap-2">
                <div>
                  <span className="font-mono font-bold">{l.phone}</span> ({l.provider}) —{' '}
                  <span className="text-slate-600">{l.message_preview}</span>
                </div>
                <span className={l.status === 'SENT' ? 'font-bold text-emerald-700' : 'font-bold text-rose-600'}>
                  {l.status}
                </span>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
