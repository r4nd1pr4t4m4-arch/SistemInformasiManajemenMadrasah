'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import * as XLSX from 'xlsx';
import {
  AlertCircle,
  Copy,
  FileSpreadsheet,
  Key,
  Mail,
  MessageSquare,
  Play,
  RefreshCw,
  RotateCcw,
  Send,
  X,
} from 'lucide-react';
import { useFocusTrap } from '@/lib/hooks/use-focus-trap';

interface WaLog {
  id: string;
  phone: string;
  message_preview: string;
  provider: string;
  status: string;
  created_at: string;
}

type ConfirmActionKind = 'SEND_EXEC_NOW' | 'RUN_CRON_MANUAL' | 'RESET_POIN_MANUAL';

function formatDateTimeSafe(val?: string | null): string {
  if (!val) return '-';
  const d = new Date(val);
  if (Number.isNaN(d.getTime())) return val;
  return d.toLocaleString('id-ID', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function sanitizeSpreadsheetCell(val: unknown): unknown {
  if (typeof val === 'string' && /^[=+\-@\t\r]/.test(val)) {
    return `'${val}`;
  }
  return val;
}

function sanitizeRowsForExcel(rows: Record<string, unknown>[]): Record<string, unknown>[] {
  return rows.map((row) => {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(row)) {
      out[k] = sanitizeSpreadsheetCell(v);
    }
    return out;
  });
}

async function parseJsonSafe<T = Record<string, unknown>>(res: Response): Promise<T | null> {
  try {
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

export function AdminWaExportSection({
  canManageSettings,
  canSendWa = true,
  canExportData = true,
  canViewReport = true,
  onToast,
}: {
  canManageSettings: boolean;
  canSendWa?: boolean;
  canExportData?: boolean;
  canViewReport?: boolean;
  onToast: (msg: string, type?: 'success' | 'error') => void;
}) {
  const router = useRouter();
  const [provider, setProvider] = useState<'fonnte' | 'wablas'>('fonnte');
  const [apiToken, setApiToken] = useState('');
  const [adminNo, setAdminNo] = useState('');
  const [apiKeyPublik, setApiKeyPublik] = useState('');
  const [execEmail, setExecEmail] = useState('');
  const [waLogs, setWaLogs] = useState<WaLog[]>([]);
  const [origin, setOrigin] = useState('');

  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [exportingDs, setExportingDs] = useState<string | null>(null);
  const [confirmAction, setConfirmAction] = useState<ConfirmActionKind | null>(null);
  const [resetConfirmed, setResetConfirmed] = useState(false);

  const busyRef = useRef(false);
  const abortRef = useRef<AbortController | null>(null);
  const loadSeqRef = useRef(0);
  const modalRef = useRef<HTMLDivElement>(null);

  useFocusTrap(modalRef, Boolean(confirmAction));

  const redirectExpired = useCallback(() => {
    onToast('Sesi Anda telah berakhir. Mengarahkan ke halaman masuk...', 'error');
    router.replace('/koperasi/login?expired=1');
  }, [onToast, router]);

  const load = useCallback(async () => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const seq = ++loadSeqRef.current;

    setLoading(true);
    setLoadError(null);
    try {
      const res = await fetch('/api/koperasi/reports?view=wa-ekspor', {
        cache: 'no-store',
        signal: controller.signal,
      });
      if (seq !== loadSeqRef.current) return;

      if (res.status === 401) {
        redirectExpired();
        return;
      }

      const d = await parseJsonSafe<{
        waProvider?: 'fonnte' | 'wablas';
        waAdminNo?: string;
        apiKeyPublik?: string;
        laporanEksekutifEmail?: string;
        waLogs?: WaLog[];
        error?: string;
      }>(res);

      if (!res.ok) {
        setLoadError(d?.error || 'Gagal memuat konfigurasi WA & Ekspor.');
        return;
      }

      setProvider(d?.waProvider === 'wablas' ? 'wablas' : 'fonnte');
      setAdminNo(d?.waAdminNo || '');
      setApiKeyPublik(d?.apiKeyPublik || '');
      setExecEmail(d?.laporanEksekutifEmail || '');
      setWaLogs(Array.isArray(d?.waLogs) ? d.waLogs : []);
    } catch (err) {
      if ((err as { name?: string })?.name === 'AbortError') return;
      if (seq === loadSeqRef.current) {
        setLoadError('Koneksi terputus saat memuat konfigurasi WA & Ekspor.');
      }
    } finally {
      if (seq === loadSeqRef.current) {
        setLoading(false);
      }
    }
  }, [redirectExpired]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setOrigin(window.location.origin);
      void load();
    }, 0);
    return () => {
      window.clearTimeout(timer);
      abortRef.current?.abort();
    };
  }, [load]);

  const closeConfirm = useCallback(() => {
    if (busyRef.current) return;
    setConfirmAction(null);
    setResetConfirmed(false);
  }, []);

  useEffect(() => {
    if (!confirmAction) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busyRef.current) {
        closeConfirm();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [confirmAction, closeConfirm]);

  const callAction = async (payload: Record<string, unknown>) => {
    if (busyRef.current) return;
    const action = String(payload.action || '');
    if ((action === 'SAVE_WA' || action === 'TEST_WA') && !canSendWa) return;
    if (action === 'SAVE_API_KEY' && !canExportData) return;
    if ((action === 'SAVE_EXEC_EMAIL' || action === 'SEND_EXEC_NOW') && !canViewReport) return;
    if ((action === 'RUN_CRON_MANUAL' || action === 'RESET_POIN_MANUAL') && !canManageSettings) {
      return;
    }

    busyRef.current = true;
    setBusy(true);
    try {
      const res = await fetch('/api/koperasi/reports', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      if (res.status === 401) {
        redirectExpired();
        return;
      }
      const d = await parseJsonSafe<{
        ok?: boolean;
        apiKey?: string;
        message?: string;
        error?: string;
      }>(res);
      if (!res.ok || d?.ok === false) {
        onToast(d?.error || d?.message || 'Aksi gagal diproses.', 'error');
        return;
      }
      if (d?.apiKey) setApiKeyPublik(d.apiKey);
      if (action === 'SAVE_WA') setApiToken('');
      setConfirmAction(null);
      setResetConfirmed(false);
      onToast(d?.message || 'Berhasil.', 'success');
      void load();
    } catch {
      onToast('Koneksi terputus saat memproses aksi.', 'error');
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  const quickExportXlsx = async (
    dataset: 'anggota' | 'produk' | 'transaksi' | 'simpanan' | 'poin'
  ) => {
    if (!canExportData || exportingDs) return;
    setExportingDs(dataset);
    try {
      const res = await fetch(`/api/koperasi/reports?view=quick-export&dataset=${dataset}`, {
        cache: 'no-store',
      });
      if (res.status === 401) {
        redirectExpired();
        return;
      }
      const d = await parseJsonSafe<{ rows?: Record<string, unknown>[]; error?: string }>(res);
      if (!res.ok) {
        onToast(d?.error || 'Gagal ekspor data.', 'error');
        return;
      }
      const rawRows = Array.isArray(d?.rows) && d.rows.length > 0 ? d.rows : [{ Info: 'Tidak ada data' }];
      const ws = XLSX.utils.json_to_sheet(sanitizeRowsForExcel(rawRows));
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, dataset);
      XLSX.writeFile(wb, `koperasi_${dataset}_${new Date().toISOString().slice(0, 10)}.xlsx`);
      onToast(`Ekspor ${dataset}.xlsx berhasil diunduh.`, 'success');
    } catch {
      onToast(`Gagal mengunduh ekspor ${dataset}.xlsx.`, 'error');
    } finally {
      setExportingDs(null);
    }
  };

  const copyApiUrl = async (url: string) => {
    try {
      if (!navigator.clipboard?.writeText) {
        onToast('Clipboard tidak tersedia. Salin URL secara manual.', 'error');
        return;
      }
      await navigator.clipboard.writeText(url);
      onToast('URL API Publik disalin!', 'success');
    } catch {
      onToast('Gagal menyalin otomatis. Salin URL secara manual.', 'error');
    }
  };

  const apiUrlExample = `${origin}/api/koperasi/public?api=true&key=${apiKeyPublik || 'API_KEY_ANDA'}&resource=produk`;

  return (
    <div className="min-w-0 space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-slate-200 bg-white p-4">
        <div>
          <h2 className="text-sm font-bold text-slate-900">Integrasi WA, Ekspor Data &amp; Otomatisasi</h2>
          <p className="mt-0.5 text-xs text-slate-500">
            Kelola gateway WhatsApp, ekspor XLSX cepat, API publik, dan tugas cron Koperasi.
          </p>
        </div>
        <button
          type="button"
          disabled={loading}
          onClick={() => void load()}
          className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-60"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      </div>

      {loadError && (
        <div
          role="alert"
          className="flex flex-col gap-3 rounded-2xl border border-rose-200 bg-rose-50 p-4 text-xs text-rose-800 sm:flex-row sm:items-center sm:justify-between"
        >
          <div className="flex items-start gap-2.5">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
            <p className="font-medium leading-relaxed">{loadError}</p>
          </div>
          <button
            type="button"
            onClick={() => void load()}
            disabled={loading}
            className="inline-flex min-h-[40px] shrink-0 items-center justify-center gap-1.5 rounded-xl bg-rose-600 px-3.5 py-2 text-xs font-bold text-white transition hover:bg-rose-700 disabled:opacity-60"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            Coba Lagi
          </button>
        </div>
      )}

      {loading && waLogs.length === 0 && !adminNo && !apiKeyPublik ? (
        <div className="grid gap-5 lg:grid-cols-2" aria-busy="true">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="h-44 animate-pulse rounded-2xl bg-slate-200/80" />
          ))}
        </div>
      ) : (
        <div className="grid gap-5 lg:grid-cols-2">
          {/* 1. Notifikasi WhatsApp */}
          {canSendWa && (
            <div className="space-y-3 rounded-2xl border border-slate-200 bg-white p-5 text-xs">
              <h3 className="flex items-center gap-2 text-sm font-bold text-slate-900">
                <MessageSquare className="h-4 w-4 text-emerald-600" /> Notifikasi WhatsApp Gateway
              </h3>
              <div className="grid gap-2 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block font-semibold text-slate-600">Provider</label>
                  <select
                    value={provider}
                    onChange={(e) => setProvider(e.target.value as 'fonnte' | 'wablas')}
                    className="min-h-[42px] w-full rounded-xl border border-slate-300 px-3 py-2"
                  >
                    <option value="fonnte">Fonnte</option>
                    <option value="wablas">Wablas</option>
                  </select>
                </div>
                <div>
                  <label className="mb-1 block font-semibold text-slate-600">No. WA Admin</label>
                  <input
                    value={adminNo}
                    onChange={(e) => setAdminNo(e.target.value)}
                    placeholder="08xxxxxxxxxx"
                    className="min-h-[42px] w-full rounded-xl border border-slate-300 px-3 py-2"
                  />
                </div>
              </div>
              <div>
                <label className="mb-1 block font-semibold text-slate-600">
                  API Token WA (Opsional)
                </label>
                <input
                  type="password"
                  value={apiToken}
                  onChange={(e) => setApiToken(e.target.value)}
                  placeholder="Kosongkan jika tidak mengubah token tersimpan"
                  className="min-h-[42px] w-full rounded-xl border border-slate-300 px-3 py-2"
                />
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void callAction({ action: 'SAVE_WA', provider, adminNo, apiToken })}
                  className="min-h-[42px] rounded-xl bg-emerald-600 px-4 py-2 font-bold text-white transition hover:bg-emerald-700 disabled:opacity-50"
                >
                  Simpan WA
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void callAction({ action: 'TEST_WA', adminNo, apiToken })}
                  className="inline-flex min-h-[42px] items-center gap-1 rounded-xl border border-slate-300 bg-white px-4 py-2 font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-50"
                >
                  <Send className="h-3.5 w-3.5" /> Test Kirim
                </button>
              </div>
            </div>
          )}

          {/* 2. Export XLSX Cepat (5 Dataset) */}
          {canExportData && (
            <div className="space-y-3 rounded-2xl border border-slate-200 bg-white p-5 text-xs">
              <h3 className="flex items-center gap-2 text-sm font-bold text-slate-900">
                <FileSpreadsheet className="h-4 w-4 text-emerald-600" /> Export XLSX Cepat (SheetJS)
              </h3>
              <p className="text-slate-500">
                Unduh data bersih tanpa kolom sensitif dalam format Excel (.xlsx):
              </p>
              <div className="flex flex-wrap gap-2">
                {(['anggota', 'produk', 'transaksi', 'simpanan', 'poin'] as const).map((ds) => (
                  <button
                    key={ds}
                    type="button"
                    disabled={Boolean(exportingDs)}
                    onClick={() => void quickExportXlsx(ds)}
                    className="min-h-[42px] rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2 font-bold capitalize text-emerald-800 transition hover:bg-emerald-100 disabled:opacity-50"
                  >
                    {exportingDs === ds ? `Mengunduh ${ds}...` : `Export ${ds}`}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* 3. REST API Publik */}
          {canExportData && (
            <div className="space-y-3 rounded-2xl border border-slate-200 bg-white p-5 text-xs">
              <h3 className="flex items-center gap-2 text-sm font-bold text-slate-900">
                <Key className="h-4 w-4 text-indigo-600" /> REST API Publik (Produk &amp; Kategori)
              </h3>
              <div>
                <label className="mb-1 block font-semibold text-slate-600">API Key Publik</label>
                <div className="flex flex-col gap-2 sm:flex-row">
                  <input
                    value={apiKeyPublik}
                    onChange={(e) => setApiKeyPublik(e.target.value)}
                    placeholder="Kosongkan untuk generate otomatis"
                    className="min-h-[42px] min-w-0 flex-1 rounded-xl border border-slate-300 px-3 py-2 font-mono"
                  />
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void callAction({ action: 'SAVE_API_KEY', apiKey: apiKeyPublik })}
                    className="min-h-[42px] rounded-xl bg-indigo-600 px-4 py-2 font-bold text-white transition hover:bg-indigo-700 disabled:opacity-50"
                  >
                    Simpan / Generate
                  </button>
                </div>
              </div>
              <div className="flex items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50 p-2.5">
                <code className="truncate text-[11px] text-slate-700">{apiUrlExample}</code>
                <button
                  type="button"
                  aria-label="Salin URL API Publik"
                  onClick={() => void copyApiUrl(apiUrlExample)}
                  className="inline-flex min-h-[36px] shrink-0 items-center justify-center rounded-lg px-2 text-indigo-700 transition hover:bg-indigo-50"
                >
                  <Copy className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          )}

          {/* 4. Laporan Eksekutif Bulanan & Cron Manual */}
          {(canViewReport || canManageSettings) && (
            <div className="space-y-3 rounded-2xl border border-slate-200 bg-white p-5 text-xs">
              <h3 className="flex items-center gap-2 text-sm font-bold text-slate-900">
                <Mail className="h-4 w-4 text-emerald-600" /> Laporan Eksekutif &amp; Otomatisasi Cron
              </h3>
              {canViewReport && (
                <div>
                  <label className="mb-1 block font-semibold text-slate-600">
                    Email Penerima Laporan Eksekutif
                  </label>
                  <div className="flex flex-col gap-2 sm:flex-row">
                    <input
                      type="email"
                      value={execEmail}
                      onChange={(e) => setExecEmail(e.target.value)}
                      placeholder="email-pimpinan@madrasah.sch.id"
                      className="min-h-[42px] min-w-0 flex-1 rounded-xl border border-slate-300 px-3 py-2"
                    />
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => {
                        if (execEmail.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(execEmail.trim())) {
                          onToast('Format email penerima tidak valid.', 'error');
                          return;
                        }
                        void callAction({ action: 'SAVE_EXEC_EMAIL', email: execEmail.trim() });
                      }}
                      className="min-h-[42px] rounded-xl border border-slate-300 bg-white px-4 py-2 font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-50"
                    >
                      Simpan
                    </button>
                  </div>
                </div>
              )}
              <div className="flex flex-wrap gap-2 pt-1">
                {canViewReport && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => setConfirmAction('SEND_EXEC_NOW')}
                    className="inline-flex min-h-[42px] items-center gap-1 rounded-xl bg-emerald-600 px-3.5 py-2 font-bold text-white transition hover:bg-emerald-700 disabled:opacity-50"
                  >
                    <Send className="h-3.5 w-3.5" /> Kirim Laporan Sekarang
                  </button>
                )}
                {canManageSettings && (
                  <>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => setConfirmAction('RUN_CRON_MANUAL')}
                      className="inline-flex min-h-[42px] items-center gap-1 rounded-xl bg-slate-900 px-3.5 py-2 font-bold text-white transition hover:bg-slate-800 disabled:opacity-50"
                    >
                      <Play className="h-3.5 w-3.5" /> Jalankan 9 Cron Manual
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => {
                        setResetConfirmed(false);
                        setConfirmAction('RESET_POIN_MANUAL');
                      }}
                      className="inline-flex min-h-[42px] items-center gap-1 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2 font-bold text-rose-700 transition hover:bg-rose-100 disabled:opacity-50"
                    >
                      <RotateCcw className="h-3.5 w-3.5" /> Reset Poin Tahunan
                    </button>
                  </>
                )}
              </div>
            </div>
          )}

          {/* 5. Log Pengiriman WA (20 Terakhir) */}
          {canSendWa && (
            <div className="rounded-2xl border border-slate-200 bg-white p-5 lg:col-span-2">
              <h3 className="mb-3 text-sm font-bold text-slate-900">
                Log Pengiriman WhatsApp (20 Terakhir)
              </h3>
              <div className="max-h-60 divide-y divide-slate-100 overflow-y-auto text-xs">
                {waLogs.length === 0 ? (
                  <p className="py-4 text-center text-slate-500">Belum ada riwayat pengiriman WA.</p>
                ) : (
                  waLogs.map((l) => (
                    <div key={l.id} className="flex flex-col gap-1 py-2.5 sm:flex-row sm:items-center sm:justify-between">
                      <div className="min-w-0">
                        <span className="font-mono font-bold text-slate-900">{l.phone}</span>{' '}
                        <span className="text-slate-500">({l.provider})</span> —{' '}
                        <span className="break-words text-slate-600">{l.message_preview}</span>
                        <p className="text-[11px] text-slate-400">{formatDateTimeSafe(l.created_at)}</p>
                      </div>
                      <span
                        className={`shrink-0 font-bold ${
                          l.status === 'SENT' ? 'text-emerald-700' : 'text-rose-600'
                        }`}
                      >
                        {l.status}
                      </span>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Modal Konfirmasi Aksi Sensitif / Destruktif */}
      {confirmAction && (
        <div
          className="fixed inset-0 z-[65] flex items-center justify-center bg-slate-900/60 p-4 backdrop-blur-[1px]"
          onClick={(e) => {
            if (e.target === e.currentTarget) closeConfirm();
          }}
        >
          <div
            ref={modalRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby="koperasi-wa-confirm-title"
            className="flex max-h-[90dvh] w-full max-w-md flex-col overflow-hidden rounded-2xl bg-white shadow-xl text-xs"
          >
            <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4">
              <h3 id="koperasi-wa-confirm-title" className="text-sm font-bold text-slate-900">
                {confirmAction === 'SEND_EXEC_NOW' && 'Kirim Laporan Eksekutif Sekarang?'}
                {confirmAction === 'RUN_CRON_MANUAL' && 'Jalankan 9 Tugas Cron Manual?'}
                {confirmAction === 'RESET_POIN_MANUAL' && 'Peringatan: Reset Poin Tahunan'}
              </h3>
              <button
                type="button"
                onClick={closeConfirm}
                disabled={busy}
                aria-label="Tutup dialog konfirmasi"
                className="rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-100 hover:text-slate-600 disabled:opacity-40"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="overflow-y-auto px-5 py-4 space-y-3 text-slate-600">
              {confirmAction === 'SEND_EXEC_NOW' && (
                <p>
                  Laporan eksekutif bulanan akan segera dikirimkan ke alamat email penerima yang
                  tersimpan.
                </p>
              )}
              {confirmAction === 'RUN_CRON_MANUAL' && (
                <p>
                  Seluruh 9 tugas otomatisasi cron Koperasi (pengingat jatuh tempo, voucher, bonus
                  bulanan, dll.) akan dijalankan sekarang secara manual.
                </p>
              )}
              {confirmAction === 'RESET_POIN_MANUAL' && (
                <>
                  <div className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-[11px] font-medium text-rose-800">
                    Aksi ini akan mereset saldo poin loyalitas <b>seluruh anggota Koperasi</b> menjadi{' '}
                    <b>0</b> dan tidak dapat dibatalkan secara otomatis.
                  </div>
                  <label className="flex cursor-pointer items-start gap-2 font-semibold text-slate-800">
                    <input
                      type="checkbox"
                      checked={resetConfirmed}
                      onChange={(e) => setResetConfirmed(e.target.checked)}
                      className="mt-0.5 h-4 w-4 rounded border-slate-300 text-rose-600"
                    />
                    <span>Saya memahami saldo poin seluruh anggota akan di-reset menjadi 0.</span>
                  </label>
                </>
              )}
            </div>

            <div className="flex flex-col-reverse gap-2 border-t border-slate-100 px-5 py-3.5 sm:flex-row sm:justify-end">
              <button
                type="button"
                onClick={closeConfirm}
                disabled={busy}
                className="min-h-[42px] rounded-xl border border-slate-300 bg-white px-4 py-2 font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-50"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={busy || (confirmAction === 'RESET_POIN_MANUAL' && !resetConfirmed)}
                onClick={() => void callAction({ action: confirmAction })}
                className={`min-h-[42px] rounded-xl px-5 py-2 font-bold text-white transition disabled:opacity-50 ${
                  confirmAction === 'RESET_POIN_MANUAL'
                    ? 'bg-rose-600 hover:bg-rose-700'
                    : confirmAction === 'RUN_CRON_MANUAL'
                      ? 'bg-slate-900 hover:bg-slate-800'
                      : 'bg-emerald-600 hover:bg-emerald-700'
                }`}
              >
                {busy ? 'Memproses...' : 'Ya, Lanjutkan'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
