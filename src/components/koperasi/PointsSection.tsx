'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  AlertCircle,
  Award,
  Coins,
  Copy,
  Loader2,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import type { LoyaltyLevelInfo } from '@/lib/koperasi/payment-calc';
import { useFocusTrap } from '@/lib/hooks/use-focus-trap';

interface CatalogItem {
  id: string;
  name: string;
  reward_type: 'DISKON_PEMBELIAN' | 'DISKON_ANGSURAN' | 'SALDO_SUKARELA';
  points_required: number;
  reward_value: number;
  validity_days: number;
  min_purchase: number;
  terms_text: string;
  is_active: boolean;
  redeemed_count: number;
}

type ConfirmDialogState =
  | { kind: 'REDEEM'; item: CatalogItem }
  | { kind: 'DELETE_CATALOG'; item: CatalogItem }
  | null;

const EMPTY_CAT_FORM = {
  id: '',
  name: '',
  reward_type: 'DISKON_PEMBELIAN' as CatalogItem['reward_type'],
  points_required: 50,
  reward_value: 5000,
  validity_days: 30,
  min_purchase: 0,
  terms_text: '',
  is_active: true,
};

function fmtRp(n: number): string {
  return `Rp ${Number(Number.isFinite(n) ? n : 0).toLocaleString('id-ID')}`;
}

function formatDateTimeSafe(raw: string): string {
  if (!raw) return '-';
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return '-';
  return d.toLocaleString('id-ID', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

async function parseJsonSafe<T = Record<string, unknown>>(res: Response): Promise<T | null> {
  try {
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

export function PointsSection({
  mode,
  onToast,
}: {
  mode: 'member' | 'admin-leaderboard' | 'admin-catalog';
  onToast: (msg: string, type?: 'success' | 'error') => void;
}) {
  const router = useRouter();
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Member state
  const [balance, setBalance] = useState(0);
  const [currentLevel, setCurrentLevel] = useState<LoyaltyLevelInfo | null>(null);
  const [nextLevel, setNextLevel] = useState<LoyaltyLevelInfo | null>(null);
  const [levels, setLevels] = useState<LoyaltyLevelInfo[]>([]);
  const [catalog, setCatalog] = useState<CatalogItem[]>([]);
  const [history, setHistory] = useState<
    {
      id: string;
      direction: string;
      points: number;
      source_type: string;
      notes: string;
      created_at: string;
    }[]
  >([]);
  const [redeemResult, setRedeemResult] = useState<{
    rewardType: string;
    voucherCode?: string;
    rewardValue: number;
  } | null>(null);

  // Admin Leaderboard state
  const [adminStats, setAdminStats] = useState<{
    totalPoints: number;
    totalMembers: number;
    levelDistribution: { name: string; multiplier: number; count: number }[];
    leaderboard: {
      id: string;
      member_code: string;
      full_name: string;
      poin_balance: number;
      level: LoyaltyLevelInfo;
    }[];
  } | null>(null);
  const [lbSearch, setLbSearch] = useState('');
  const [lbLevelFilter, setLbLevelFilter] = useState('ALL');

  // Admin Catalog Modal & Confirm Dialog (pengganti window.confirm)
  const [catModal, setCatModal] = useState(false);
  const [catForm, setCatForm] = useState(EMPTY_CAT_FORM);
  const [confirmDialog, setConfirmDialog] = useState<ConfirmDialogState>(null);

  const catModalRef = useRef<HTMLDivElement | null>(null);
  const redeemModalRef = useRef<HTMLDivElement | null>(null);
  const confirmModalRef = useRef<HTMLDivElement | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const loadSeqRef = useRef(0);
  const busyRef = useRef(false);

  useFocusTrap(catModalRef, catModal && !confirmDialog);
  useFocusTrap(redeemModalRef, Boolean(redeemResult) && !confirmDialog);
  useFocusTrap(confirmModalRef, Boolean(confirmDialog));

  const closeCatModal = useCallback((force = false) => {
    if (!force && busyRef.current) return;
    setCatModal(false);
    setCatForm(EMPTY_CAT_FORM);
  }, []);

  const closeConfirmDialog = useCallback((force = false) => {
    if (!force && busyRef.current) return;
    setConfirmDialog(null);
  }, []);

  // Unified body scroll lock & Escape handler
  const anyModalOpen = Boolean(catModal || redeemResult || confirmDialog);
  useEffect(() => {
    if (!anyModalOpen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || busyRef.current) return;
      e.preventDefault();
      if (confirmDialog) closeConfirmDialog();
      else if (redeemResult) setRedeemResult(null);
      else if (catModal) closeCatModal();
    };
    document.addEventListener('keydown', onKeyDown);

    return () => {
      document.body.style.overflow = prevOverflow;
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [anyModalOpen, confirmDialog, redeemResult, catModal, closeConfirmDialog, closeCatModal]);

  const handleAuthExpired = useCallback(
    (status: number): boolean => {
      if (status === 401) {
        closeConfirmDialog(true);
        closeCatModal(true);
        setRedeemResult(null);
        onToast('Sesi Koperasi Anda telah berakhir. Silakan masuk kembali.', 'error');
        router.replace('/koperasi/login?expired=1');
        return true;
      }
      return false;
    },
    [closeConfirmDialog, closeCatModal, onToast, router]
  );

  const fetchPoints = useCallback(async () => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const reqId = ++loadSeqRef.current;

    try {
      const view =
        mode === 'admin-catalog' ? 'catalog' : mode === 'admin-leaderboard' ? 'admin' : 'member';
      const res = await fetch(`/api/koperasi/points?view=${view}`, {
        cache: 'no-store',
        signal: controller.signal,
      });
      if (reqId !== loadSeqRef.current) return;
      if (handleAuthExpired(res.status)) return;

      const d = await parseJsonSafe<Record<string, unknown>>(res);
      if (reqId !== loadSeqRef.current) return;

      if (!res.ok || !d) {
        setLoadError((d?.error as string) || 'Gagal memuat data poin Koperasi.');
        return;
      }

      if (mode === 'member') {
        setBalance(Number(d.balance || 0));
        setCurrentLevel((d.currentLevel as LoyaltyLevelInfo) || null);
        setNextLevel((d.nextLevel as LoyaltyLevelInfo) || null);
        setLevels(Array.isArray(d.levels) ? (d.levels as LoyaltyLevelInfo[]) : []);
        setCatalog(Array.isArray(d.catalog) ? (d.catalog as CatalogItem[]) : []);
        setHistory(Array.isArray(d.history) ? (d.history as typeof history) : []);
      } else if (mode === 'admin-leaderboard') {
        setAdminStats(d as unknown as NonNullable<typeof adminStats>);
      } else {
        setCatalog(Array.isArray(d.catalog) ? (d.catalog as CatalogItem[]) : []);
      }
      setLoadError(null);
    } catch (err) {
      if ((err as { name?: string })?.name === 'AbortError') return;
      if (reqId !== loadSeqRef.current) return;
      setLoadError('Gagal terhubung ke server saat memuat data poin.');
    } finally {
      if (reqId === loadSeqRef.current) {
        setLoading(false);
      }
    }
  }, [mode, handleAuthExpired]);

  const handleRefresh = useCallback(() => {
    setLoading(true);
    setLoadError(null);
    void fetchPoints();
  }, [fetchPoints]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void fetchPoints();
    }, 0);
    return () => {
      window.clearTimeout(timer);
      abortRef.current?.abort();
    };
  }, [fetchPoints]);

  const executeConfirmDialog = async () => {
    if (!confirmDialog || busyRef.current) return;

    if (confirmDialog.kind === 'REDEEM' && balance < confirmDialog.item.points_required) {
      onToast('Saldo poin tidak mencukupi untuk penukaran ini.', 'error');
      closeConfirmDialog(true);
      return;
    }
    if (confirmDialog.kind === 'DELETE_CATALOG' && mode !== 'admin-catalog') return;

    busyRef.current = true;
    setBusy(true);
    try {
      const payload =
        confirmDialog.kind === 'REDEEM'
          ? { action: 'REDEEM', catalogId: confirmDialog.item.id }
          : { action: 'DELETE_CATALOG', id: confirmDialog.item.id };

      const res = await fetch('/api/koperasi/points', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      if (handleAuthExpired(res.status)) return;

      const d = await parseJsonSafe<{
        ok?: boolean;
        rewardType?: string;
        voucherCode?: string;
        rewardValue?: number;
        message?: string;
        error?: string;
      }>(res);
      if (!res.ok || !d) {
        onToast(
          d?.error ||
            (confirmDialog.kind === 'REDEEM' ? 'Gagal menukar poin.' : 'Gagal menghapus item.'),
          'error'
        );
        return;
      }

      if (confirmDialog.kind === 'REDEEM') {
        setRedeemResult({
          rewardType: d.rewardType || confirmDialog.item.reward_type,
          voucherCode: d.voucherCode,
          rewardValue: Number(d.rewardValue ?? confirmDialog.item.reward_value),
        });
      }
      onToast(d.message || 'Aksi berhasil diproses.', 'success');
      closeConfirmDialog(true);
      handleRefresh();
    } catch {
      onToast('Gagal terhubung ke server. Silakan coba lagi.', 'error');
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  const saveCatalogItem = async () => {
    if (mode !== 'admin-catalog' || busyRef.current) return;
    if (catForm.name.trim().length < 2) {
      onToast('Nama reward minimal 2 karakter.', 'error');
      return;
    }
    if (catForm.reward_type === 'SALDO_SUKARELA' && catForm.reward_value % 1000 !== 0) {
      onToast('Nilai Saldo Sukarela harus kelipatan Rp 1.000.', 'error');
      return;
    }

    busyRef.current = true;
    setBusy(true);
    try {
      const res = await fetch('/api/koperasi/points', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'SAVE_CATALOG',
          ...catForm,
          name: catForm.name.trim(),
          id: catForm.id || null,
        }),
      });
      if (handleAuthExpired(res.status)) return;

      const d = await parseJsonSafe<{ ok?: boolean; message?: string; error?: string }>(res);
      if (!res.ok || !d) {
        onToast(d?.error || 'Gagal menyimpan item katalog.', 'error');
        return;
      }
      onToast(d.message || 'Item katalog berhasil disimpan.', 'success');
      closeCatModal(true);
      handleRefresh();
    } catch {
      onToast('Gagal terhubung ke server saat menyimpan katalog.', 'error');
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  const handleCopyVoucher = async (code: string) => {
    try {
      await navigator.clipboard.writeText(code);
      onToast('Kode voucher disalin!', 'success');
    } catch {
      onToast('Gagal menyalin otomatis. Silakan salin kode secara manual.', 'error');
    }
  };

  const errorBanner = loadError ? (
    <div
      role="alert"
      className="rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-medium text-rose-800 flex flex-wrap items-center justify-between gap-2"
    >
      <span className="flex items-center gap-2 min-w-0">
        <AlertCircle className="h-4 w-4 text-rose-600 shrink-0" aria-hidden="true" />
        <span className="break-words">{loadError}</span>
      </span>
      <button
        type="button"
        disabled={loading}
        onClick={handleRefresh}
        className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl bg-rose-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-rose-700 shrink-0"
      >
        Coba Lagi
      </button>
    </div>
  ) : null;

  // ==================== ADMIN CATALOG ====================
  if (mode === 'admin-catalog') {
    return (
      <div className="min-w-0 space-y-4">
        {errorBanner}
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-xs text-slate-500">
            Item jenis <b>SALDO SUKARELA</b> wajib kelipatan Rp 1.000 agar sinkron ke Tabungan DB-1.
          </p>
          <div className="flex flex-wrap gap-2 shrink-0">
            <button
              type="button"
              disabled={loading}
              onClick={handleRefresh}
              className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-60 transition"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
              Refresh
            </button>
            <button
              type="button"
              onClick={() => {
                setCatForm(EMPTY_CAT_FORM);
                setCatModal(true);
              }}
              className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-bold text-white hover:bg-emerald-700 transition"
            >
              <Plus className="h-4 w-4" aria-hidden="true" /> Tambah Item Katalog
            </button>
          </div>
        </div>

        {loading && catalog.length === 0 ? (
          <div className="space-y-2.5" aria-busy="true">
            {[1, 2, 3].map((i) => (
              <div key={i} className="h-16 animate-pulse rounded-2xl bg-slate-200/80" />
            ))}
          </div>
        ) : catalog.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-10 text-center text-xs text-slate-500">
            Belum ada item katalog tukar poin. Klik &ldquo;Tambah Item Katalog&rdquo; untuk memulai.
          </div>
        ) : (
          <>
            {/* Mobile Cards (< md) */}
            <div className="space-y-3 md:hidden">
              {catalog.map((c) => (
                <div
                  key={c.id}
                  className="rounded-2xl border border-slate-200 bg-white p-4 text-slate-900 shadow-2xs space-y-2.5 text-xs"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="font-bold text-sm text-slate-900 break-words">{c.name}</p>
                      <p className="text-[11px] text-slate-500">
                        {c.reward_type.replace(/_/g, ' ')} • Ditukar {c.redeemed_count || 0}×
                      </p>
                    </div>
                    <span
                      className={`rounded-full px-2.5 py-0.5 text-[10px] font-bold shrink-0 ${
                        c.is_active
                          ? 'bg-emerald-100 text-emerald-800'
                          : 'bg-slate-200 text-slate-600'
                      }`}
                    >
                      {c.is_active ? 'Aktif' : 'Nonaktif'}
                    </span>
                  </div>
                  <div className="flex items-center justify-between pt-1 border-t border-slate-100">
                    <div>
                      <span className="font-bold text-amber-700">{c.points_required} poin</span>
                      <span className="mx-1.5 text-slate-300">•</span>
                      <span className="font-bold text-emerald-700">{fmtRp(c.reward_value)}</span>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setCatForm({ ...c });
                          setCatModal(true);
                        }}
                        className="min-h-[38px] rounded-xl border border-indigo-200 bg-indigo-50 px-3 py-1 font-semibold text-indigo-700"
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        disabled={Number(c.redeemed_count || 0) > 0}
                        title={
                          Number(c.redeemed_count || 0) > 0
                            ? 'Sudah pernah ditukar anggota; nonaktifkan melalui tombol Edit'
                            : `Hapus ${c.name}`
                        }
                        aria-label={`Hapus ${c.name}`}
                        onClick={() => setConfirmDialog({ kind: 'DELETE_CATALOG', item: c })}
                        className="inline-flex h-[38px] w-[38px] items-center justify-center rounded-xl border border-rose-200 bg-rose-50 text-rose-600 disabled:cursor-not-allowed disabled:opacity-40"
                      >
                        <Trash2 className="h-4 w-4" aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                </div>
              ))}
            </div>

            {/* Desktop Table (md+) */}
            <div className="hidden md:block overflow-x-auto rounded-2xl border border-slate-200 bg-white shadow-2xs">
              <table className="min-w-full divide-y divide-slate-200 text-xs text-slate-900">
                <thead className="bg-slate-50 text-left font-semibold uppercase text-slate-600">
                  <tr>
                    <th className="px-4 py-3.5">Item</th>
                    <th className="px-4 py-3.5">Jenis</th>
                    <th className="px-4 py-3.5">Poin</th>
                    <th className="px-4 py-3.5">Nilai</th>
                    <th className="px-4 py-3.5">Ditukar</th>
                    <th className="px-4 py-3.5">Status</th>
                    <th className="px-4 py-3.5 text-right">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {catalog.map((c) => (
                    <tr key={c.id} className="hover:bg-slate-50/80">
                      <td className="px-4 py-3 font-bold text-slate-900">{c.name}</td>
                      <td className="px-4 py-3">{c.reward_type.replace(/_/g, ' ')}</td>
                      <td className="px-4 py-3 font-bold text-amber-700">
                        {c.points_required} poin
                      </td>
                      <td className="px-4 py-3 font-bold text-emerald-700">
                        {fmtRp(c.reward_value)}
                      </td>
                      <td className="px-4 py-3 text-slate-600">{c.redeemed_count || 0}×</td>
                      <td className="px-4 py-3">
                        <span
                          className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                            c.is_active
                              ? 'bg-emerald-100 text-emerald-800'
                              : 'bg-slate-200 text-slate-600'
                          }`}
                        >
                          {c.is_active ? 'Aktif' : 'Nonaktif'}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-right space-x-2">
                        <button
                          type="button"
                          onClick={() => {
                            setCatForm({ ...c });
                            setCatModal(true);
                          }}
                          className="text-indigo-700 font-semibold hover:underline"
                        >
                          Edit
                        </button>
                        <button
                          type="button"
                          disabled={Number(c.redeemed_count || 0) > 0}
                          title={
                            Number(c.redeemed_count || 0) > 0
                              ? 'Sudah pernah ditukar anggota; nonaktifkan melalui tombol Edit'
                              : `Hapus ${c.name}`
                          }
                          aria-label={`Hapus ${c.name}`}
                          onClick={() => setConfirmDialog({ kind: 'DELETE_CATALOG', item: c })}
                          className="text-rose-600 hover:text-rose-700 disabled:cursor-not-allowed disabled:opacity-35"
                        >
                          <Trash2 className="h-3.5 w-3.5 inline" aria-hidden="true" />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}

        {/* Modal Tambah/Edit Katalog */}
        {catModal && (
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="koperasi-cat-modal-title"
            onClick={(e) => {
              if (e.target === e.currentTarget) closeCatModal();
            }}
            className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-900/60 backdrop-blur-[1px] p-3 sm:p-4"
          >
            <div
              ref={catModalRef}
              className="flex flex-col w-full max-w-md max-h-[90dvh] overflow-hidden rounded-2xl bg-white text-slate-900 shadow-2xl border border-slate-200 text-xs"
            >
              <div className="flex items-center justify-between px-5 py-4 border-b border-slate-100 shrink-0">
                <h3 id="koperasi-cat-modal-title" className="text-sm font-bold">
                  {catForm.id ? 'Edit Item Katalog Tukar Poin' : 'Tambah Item Katalog Tukar Poin'}
                </h3>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => closeCatModal()}
                  aria-label="Tutup modal katalog"
                  className="inline-flex h-10 w-10 items-center justify-center rounded-xl text-slate-400 hover:bg-slate-100 hover:text-slate-600"
                >
                  <X className="h-5 w-5" aria-hidden="true" />
                </button>
              </div>
              <div className="flex-1 overflow-y-auto px-5 py-4 space-y-3">
                <div>
                  <label htmlFor="kop-cat-name" className="block font-semibold text-slate-700 mb-1">
                    Nama Reward
                  </label>
                  <input
                    id="kop-cat-name"
                    data-autofocus="true"
                    disabled={busy}
                    value={catForm.name}
                    onChange={(e) => setCatForm({ ...catForm, name: e.target.value })}
                    placeholder="Mis. Voucher Diskon Rp 10.000"
                    className="w-full min-h-[42px] rounded-xl border border-slate-300 px-3 py-2"
                  />
                </div>
                <div>
                  <label htmlFor="kop-cat-type" className="block font-semibold text-slate-700 mb-1">
                    Jenis Manfaat
                  </label>
                  <select
                    id="kop-cat-type"
                    disabled={busy}
                    value={catForm.reward_type}
                    onChange={(e) =>
                      setCatForm({
                        ...catForm,
                        reward_type: e.target.value as CatalogItem['reward_type'],
                      })
                    }
                    className="w-full min-h-[42px] rounded-xl border border-slate-300 bg-white px-3 py-2"
                  >
                    <option value="DISKON_PEMBELIAN">DISKON PEMBELIAN</option>
                    <option value="DISKON_ANGSURAN">DISKON ANGSURAN</option>
                    <option value="SALDO_SUKARELA">SALDO SUKARELA (Kelipatan Rp 1.000)</option>
                  </select>
                </div>
                <div className="grid grid-cols-2 gap-2.5">
                  <div>
                    <label htmlFor="kop-cat-pts" className="block font-semibold text-slate-700 mb-1">
                      Poin Dibutuhkan
                    </label>
                    <input
                      id="kop-cat-pts"
                      type="number"
                      min={1}
                      disabled={busy}
                      value={catForm.points_required}
                      onChange={(e) =>
                        setCatForm({
                          ...catForm,
                          points_required: Math.max(1, Number(e.target.value) || 0),
                        })
                      }
                      className="w-full min-h-[42px] rounded-xl border border-slate-300 px-3 py-2"
                    />
                  </div>
                  <div>
                    <label htmlFor="kop-cat-val" className="block font-semibold text-slate-700 mb-1">
                      Nilai Manfaat (Rp)
                    </label>
                    <input
                      id="kop-cat-val"
                      type="number"
                      step={1000}
                      min={1000}
                      disabled={busy}
                      value={catForm.reward_value}
                      onChange={(e) =>
                        setCatForm({
                          ...catForm,
                          reward_value: Math.max(0, Number(e.target.value) || 0),
                        })
                      }
                      className="w-full min-h-[42px] rounded-xl border border-slate-300 px-3 py-2"
                    />
                  </div>
                </div>
                {catForm.reward_type !== 'SALDO_SUKARELA' && (
                  <div className="grid grid-cols-2 gap-2.5">
                    <div>
                      <label htmlFor="kop-cat-min" className="block font-semibold text-slate-700 mb-1">
                        Min. Transaksi (Rp)
                      </label>
                      <input
                        id="kop-cat-min"
                        type="number"
                        min={0}
                        step={1000}
                        disabled={busy}
                        value={catForm.min_purchase}
                        onChange={(e) =>
                          setCatForm({
                            ...catForm,
                            min_purchase: Math.max(0, Number(e.target.value) || 0),
                          })
                        }
                        className="w-full min-h-[42px] rounded-xl border border-slate-300 px-3 py-2"
                      />
                    </div>
                    <div>
                      <label htmlFor="kop-cat-days" className="block font-semibold text-slate-700 mb-1">
                        Masa Berlaku (Hari)
                      </label>
                      <input
                        id="kop-cat-days"
                        type="number"
                        min={1}
                        max={365}
                        disabled={busy}
                        value={catForm.validity_days}
                        onChange={(e) =>
                          setCatForm({
                            ...catForm,
                            validity_days: Math.max(1, Math.min(365, Number(e.target.value) || 1)),
                          })
                        }
                        className="w-full min-h-[42px] rounded-xl border border-slate-300 px-3 py-2"
                      />
                    </div>
                  </div>
                )}
                {catForm.reward_type === 'SALDO_SUKARELA' && catForm.reward_value % 1000 !== 0 && (
                  <p className="text-[11px] font-semibold text-rose-600">
                    Nilai Saldo Sukarela wajib kelipatan Rp 1.000.
                  </p>
                )}
                <div>
                  <label htmlFor="kop-cat-terms" className="block font-semibold text-slate-700 mb-1">
                    Syarat &amp; Ketentuan (Opsional)
                  </label>
                  <textarea
                    id="kop-cat-terms"
                    rows={2}
                    disabled={busy}
                    value={catForm.terms_text}
                    onChange={(e) => setCatForm({ ...catForm, terms_text: e.target.value })}
                    placeholder="Syarat & Ketentuan (opsional)"
                    className="w-full rounded-xl border border-slate-300 px-3 py-2"
                  />
                </div>
                <label className="flex items-center gap-2 font-semibold text-slate-700 cursor-pointer pt-1">
                  <input
                    type="checkbox"
                    disabled={busy}
                    checked={catForm.is_active}
                    onChange={(e) => setCatForm({ ...catForm, is_active: e.target.checked })}
                    className="h-4 w-4 rounded border-slate-300 text-emerald-600"
                  />
                  <span>Item Aktif (dapat ditukar oleh anggota)</span>
                </label>
              </div>
              <div className="flex justify-end gap-2 px-5 py-3.5 border-t border-slate-100 bg-slate-50/70 shrink-0">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => closeCatModal()}
                  className="min-h-[42px] rounded-xl border border-slate-300 bg-white px-4 py-2 font-semibold text-slate-700 disabled:opacity-50"
                >
                  Batal
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void saveCatalogItem()}
                  className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl bg-emerald-600 px-5 py-2 font-bold text-white hover:bg-emerald-700 disabled:opacity-50"
                >
                  {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />}
                  <span>{busy ? 'Menyimpan...' : 'Simpan'}</span>
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Modal Konfirmasi Hapus Item Katalog */}
        {confirmDialog && (
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="koperasi-poin-confirm-title"
            onClick={(e) => {
              if (e.target === e.currentTarget) closeConfirmDialog();
            }}
            className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-900/65 p-4"
          >
            <div
              ref={confirmModalRef}
              className="w-full max-w-sm rounded-2xl bg-white p-6 text-slate-900 shadow-2xl space-y-4"
            >
              <h4 id="koperasi-poin-confirm-title" className="text-sm font-bold">
                Hapus Item Katalog?
              </h4>
              <p className="text-xs text-slate-600 leading-relaxed">
                Item <b>{confirmDialog.item.name}</b> akan dihapus permanen.
              </p>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  data-autofocus="true"
                  disabled={busy}
                  onClick={() => closeConfirmDialog()}
                  className="min-h-[42px] rounded-xl border border-slate-300 px-4 py-2 text-xs font-semibold"
                >
                  Batal
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void executeConfirmDialog()}
                  className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl bg-rose-600 px-4 py-2 text-xs font-bold text-white disabled:opacity-50"
                >
                  {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />}
                  <span>Ya, Hapus</span>
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    );
  }

  // ==================== ADMIN LEADERBOARD ====================
  if (mode === 'admin-leaderboard') {
    if (loading && !adminStats) {
      return (
        <div className="space-y-4" aria-busy="true">
          <div className="grid gap-3 sm:grid-cols-3">
            {[1, 2, 3].map((i) => (
              <div key={i} className="h-24 animate-pulse rounded-2xl bg-slate-200/80" />
            ))}
          </div>
          <div className="h-56 animate-pulse rounded-2xl bg-slate-200/80" />
        </div>
      );
    }

    const rankedLeaderboard = (adminStats?.leaderboard || []).map((m, idx) => ({
      ...m,
      rank: idx + 1,
    }));
    const q = lbSearch.trim().toLowerCase();
    const filteredLeaderboard = rankedLeaderboard.filter((m) => {
      if (lbLevelFilter !== 'ALL' && m.level.name !== lbLevelFilter) return false;
      if (q) {
        const hay = `${m.full_name} ${m.member_code} ${m.level.name}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    return (
      <div className="min-w-0 space-y-5">
        {errorBanner}
        {adminStats && (
          <>
            <div className="grid gap-3 sm:grid-cols-3">
              <div className="rounded-2xl border border-slate-200 bg-white p-4 text-slate-900">
                <p className="text-xs text-slate-500">Total Poin Beredar</p>
                <p className="text-2xl font-extrabold text-amber-700 mt-0.5">
                  {adminStats.totalPoints}
                </p>
              </div>
              <div className="rounded-2xl border border-slate-200 bg-white p-4 text-slate-900">
                <p className="text-xs text-slate-500">Total Anggota</p>
                <p className="text-2xl font-extrabold text-slate-900 mt-0.5">
                  {adminStats.totalMembers}
                </p>
              </div>
              <div className="rounded-2xl border border-slate-200 bg-white p-4 text-slate-900">
                <p className="text-xs text-slate-500">Distribusi 6 Level (Klik untuk filter)</p>
                <div className="mt-1.5 flex flex-wrap gap-1.5 text-[11px]">
                  {adminStats.levelDistribution.map((lv) => {
                    const active = lbLevelFilter === lv.name;
                    return (
                      <button
                        key={lv.name}
                        type="button"
                        onClick={() => setLbLevelFilter(active ? 'ALL' : lv.name)}
                        className={`rounded px-2 py-0.5 font-semibold transition ${
                          active
                            ? 'bg-amber-600 text-white'
                            : 'bg-amber-50 text-amber-900 hover:bg-amber-100'
                        }`}
                      >
                        {lv.name}: {lv.count}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            <div className="rounded-2xl border border-slate-200 bg-white text-slate-900 overflow-hidden shadow-2xs">
              <div className="px-4 py-3 border-b bg-slate-50 flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
                <span className="font-bold text-sm">
                  Leaderboard Poin Anggota ({filteredLeaderboard.length})
                </span>
                <div className="flex flex-wrap items-center gap-2">
                  <div className="relative flex-1 sm:w-56">
                    <Search
                      className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400"
                      aria-hidden="true"
                    />
                    <input
                      type="search"
                      value={lbSearch}
                      onChange={(e) => setLbSearch(e.target.value)}
                      placeholder="Cari nama atau kode..."
                      aria-label="Cari anggota pada leaderboard poin"
                      className="min-h-[40px] w-full rounded-xl border border-slate-300 bg-white pl-8 pr-3 text-xs text-slate-800 placeholder:text-slate-400 focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
                    />
                  </div>
                  {lbLevelFilter !== 'ALL' && (
                    <button
                      type="button"
                      onClick={() => setLbLevelFilter('ALL')}
                      className="min-h-[40px] rounded-xl border border-amber-200 bg-amber-50 px-3 py-1 text-xs font-semibold text-amber-800 hover:bg-amber-100 transition"
                    >
                      Level: {lbLevelFilter} ×
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={loading}
                    onClick={handleRefresh}
                    className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-60 transition"
                  >
                    <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
                    Refresh
                  </button>
                </div>
              </div>
              <div className="divide-y divide-slate-100 text-xs">
                {filteredLeaderboard.length === 0 ? (
                  <p className="py-6 text-center text-slate-500">
                    {q || lbLevelFilter !== 'ALL'
                      ? 'Tidak ada anggota yang cocok dengan filter.'
                      : 'Belum ada data anggota.'}
                  </p>
                ) : (
                  filteredLeaderboard.map((m) => (
                    <div
                      key={m.id}
                      className="px-4 py-3 flex items-center justify-between gap-2 hover:bg-slate-50/70"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <span className="font-extrabold text-slate-400 w-8 shrink-0">
                          #{m.rank}
                        </span>
                        <div className="min-w-0">
                          <p className="font-bold text-slate-900 truncate">{m.full_name}</p>
                          <p className="text-slate-500 truncate">{m.member_code}</p>
                        </div>
                      </div>
                      <div className="text-right shrink-0">
                        <p className="font-extrabold text-amber-700">{m.poin_balance} poin</p>
                        <p className="text-[11px] text-slate-500">
                          {m.level.name} ({m.level.multiplier}x)
                        </p>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          </>
        )}
      </div>
    );
  }

  // ==================== VIEW ANGGOTA: POIN SAYA ====================
  const progressPct = nextLevel
    ? Math.min(100, Math.round((balance / Math.max(1, nextLevel.minPoints)) * 100))
    : 100;

  return (
    <div className="min-w-0 space-y-5">
      {errorBanner}

      <div className="rounded-2xl bg-gradient-to-r from-amber-500 via-amber-600 to-orange-600 p-5 sm:p-6 text-white space-y-3 shadow-sm">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="text-xs font-semibold text-amber-100 flex items-center gap-1.5">
              <Award className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>
                Level {currentLevel?.name || 'Basic'} ({currentLevel?.multiplier || 1}x Poin)
              </span>
            </p>
            <p className="text-3xl font-extrabold mt-1">{balance} Poin</p>
          </div>
          <button
            type="button"
            disabled={loading}
            onClick={handleRefresh}
            aria-label="Muat ulang poin saya"
            className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-white/15 hover:bg-white/25 disabled:opacity-60 shrink-0 transition"
          >
            <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
        {nextLevel && (
          <div>
            <div className="flex justify-between text-[11px] text-amber-100 mb-1">
              <span>
                Menuju {nextLevel.name} ({nextLevel.multiplier}x)
              </span>
              <span>
                {balance} / {nextLevel.minPoints} poin
              </span>
            </div>
            <div className="h-2 rounded-full bg-white/25 overflow-hidden">
              <div
                className="h-full bg-white rounded-full transition-all"
                style={{ width: `${progressPct}%` }}
              />
            </div>
          </div>
        )}
      </div>

      {/* Katalog Tukar Poin */}
      <div className="space-y-3">
        <h3 className="font-bold text-sm flex items-center gap-2">
          <Sparkles className="h-4 w-4 text-amber-600 shrink-0" aria-hidden="true" />
          <span>Katalog Tukar Poin</span>
        </h3>
        {loading && catalog.length === 0 ? (
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3" aria-busy="true">
            {[1, 2, 3].map((i) => (
              <div key={i} className="h-40 animate-pulse rounded-2xl bg-slate-200/80" />
            ))}
          </div>
        ) : catalog.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center text-xs text-slate-500">
            Belum ada reward tukar poin aktif saat ini.
          </div>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {catalog.map((c) => (
              <div
                key={c.id}
                className="rounded-2xl border border-slate-200 bg-white p-4 text-slate-900 shadow-2xs flex flex-col justify-between gap-3"
              >
                <div>
                  <span className="rounded bg-amber-50 px-2 py-0.5 text-[10px] font-bold text-amber-800">
                    {c.reward_type.replace(/_/g, ' ')}
                  </span>
                  <h4 className="font-bold text-sm text-slate-900 mt-1.5 break-words">{c.name}</h4>
                  <p className="text-lg font-extrabold text-emerald-700 mt-1">
                    {fmtRp(c.reward_value)}
                  </p>
                  {c.terms_text && (
                    <p className="text-[11px] text-slate-500 mt-1 leading-relaxed break-words">
                      {c.terms_text}
                    </p>
                  )}
                </div>
                <button
                  type="button"
                  disabled={busy || balance < c.points_required}
                  onClick={() => setConfirmDialog({ kind: 'REDEEM', item: c })}
                  className="w-full min-h-[42px] rounded-xl bg-amber-500 py-2 text-xs font-bold text-white hover:bg-amber-600 disabled:cursor-not-allowed disabled:opacity-45 transition"
                >
                  Tukar ({c.points_required} Poin)
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Daftar 6 Level & Riwayat */}
      <div className="grid gap-4 lg:grid-cols-2">
        <div className="rounded-2xl border border-slate-200 bg-white p-5 text-slate-900 shadow-2xs">
          <h4 className="font-bold text-sm text-slate-900 mb-3">
            6 Level Loyalitas (Reset 1 Januari)
          </h4>
          <div className="space-y-2 text-xs">
            {levels.map((lv) => {
              const isCurrent = currentLevel?.name === lv.name;
              return (
                <div
                  key={lv.name}
                  className={`flex justify-between py-1.5 px-2 rounded-lg border-b border-slate-100 ${
                    isCurrent ? 'bg-amber-50/80 font-bold text-amber-900' : ''
                  }`}
                >
                  <span className="font-semibold">
                    {lv.name}
                    {isCurrent ? ' (Level Anda)' : ''}
                  </span>
                  <span className="text-slate-600">
                    Min. {lv.minPoints} poin • <b>{lv.multiplier}x</b>
                  </span>
                </div>
              );
            })}
          </div>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-5 text-slate-900 shadow-2xs">
          <h4 className="font-bold text-sm text-slate-900 mb-3 flex items-center gap-1.5">
            <Coins className="h-4 w-4 text-amber-600 shrink-0" aria-hidden="true" />
            <span>Riwayat Poin (20 Terakhir)</span>
          </h4>
          <div className="divide-y divide-slate-100 text-xs max-h-64 overflow-y-auto">
            {history.length === 0 ? (
              <p className="py-6 text-center text-slate-500">Belum ada mutasi poin.</p>
            ) : (
              history.map((h) => (
                <div key={h.id} className="py-2.5 flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="font-semibold text-slate-900">
                      {h.source_type.replace(/_/g, ' ')}
                    </p>
                    <p className="text-slate-500 break-words">{h.notes}</p>
                    <p className="text-[11px] text-slate-400 mt-0.5">
                      {formatDateTimeSafe(h.created_at)}
                    </p>
                  </div>
                  <span
                    className={`shrink-0 ${
                      h.direction === 'IN'
                        ? 'font-bold text-emerald-700'
                        : 'font-bold text-rose-600'
                    }`}
                  >
                    {h.direction === 'IN' ? '+' : '-'}
                    {h.points}
                  </span>
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      {/* Modal Konfirmasi Penukaran Poin (pengganti window.confirm) */}
      {confirmDialog && confirmDialog.kind === 'REDEEM' && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="koperasi-redeem-confirm-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) closeConfirmDialog();
          }}
          className="fixed inset-0 z-[65] flex items-center justify-center bg-slate-900/60 backdrop-blur-[1px] p-4"
        >
          <div
            ref={confirmModalRef}
            className="w-full max-w-sm rounded-2xl border border-slate-200 bg-white p-6 text-slate-900 shadow-2xl space-y-4"
          >
            <h3 id="koperasi-redeem-confirm-title" className="text-sm font-bold text-slate-900">
              Konfirmasi Penukaran Poin
            </h3>
            <p className="text-xs text-slate-600 leading-relaxed">
              Tukarkan <b>{confirmDialog.item.points_required} poin</b> untuk{' '}
              <b>{confirmDialog.item.name}</b> ({fmtRp(confirmDialog.item.reward_value)})? Penukaran
              tidak dapat dibatalkan.
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                data-autofocus="true"
                disabled={busy}
                onClick={() => closeConfirmDialog()}
                className="min-h-[42px] rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void executeConfirmDialog()}
                className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl bg-amber-600 px-4 py-2 text-xs font-bold text-white hover:bg-amber-700 disabled:opacity-50"
              >
                {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />}
                <span>{busy ? 'Menukarkan...' : 'Ya, Tukarkan'}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal Hasil Penukaran Poin */}
      {redeemResult && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="koperasi-redeem-result-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) setRedeemResult(null);
          }}
          className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-900/60 backdrop-blur-[1px] p-4"
        >
          <div
            ref={redeemModalRef}
            className="w-full max-w-sm rounded-2xl border border-slate-200 bg-white p-6 text-center text-slate-900 shadow-2xl space-y-3"
          >
            <h3 id="koperasi-redeem-result-title" className="text-lg font-extrabold text-emerald-700">
              Penukaran Berhasil!
            </h3>
            <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">
              {redeemResult.rewardType.replace(/_/g, ' ')}
            </p>
            {redeemResult.voucherCode ? (
              <>
                <p className="text-xs text-slate-600">
                  Kode Voucher Anda ({fmtRp(redeemResult.rewardValue)}):
                </p>
                <div className="rounded-xl bg-emerald-50 border border-emerald-200 py-3 font-mono text-xl font-extrabold text-emerald-800 break-all px-2">
                  {redeemResult.voucherCode}
                </div>
                <button
                  type="button"
                  data-autofocus="true"
                  onClick={() => void handleCopyVoucher(redeemResult.voucherCode || '')}
                  className="inline-flex min-h-[42px] w-full items-center justify-center gap-1.5 rounded-xl bg-emerald-600 py-2 text-xs font-bold text-white hover:bg-emerald-700 transition"
                >
                  <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Salin Kode Voucher</span>
                </button>
              </>
            ) : (
              <p className="text-sm text-slate-700">
                Saldo Simpanan Sukarela Anda bertambah <b>{fmtRp(redeemResult.rewardValue)}</b>!
              </p>
            )}
            <button
              type="button"
              onClick={() => setRedeemResult(null)}
              className="min-h-[42px] w-full rounded-xl border border-slate-300 bg-white py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 transition"
            >
              Tutup
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
