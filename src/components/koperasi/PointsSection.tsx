'use client';

import { useCallback, useEffect, useState } from 'react';
import { Award, Coins, Plus, RefreshCw, Sparkles, Trash2, X } from 'lucide-react';
import type { LoyaltyLevelInfo } from '@/lib/koperasi/payment-calc';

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

function fmtRp(n: number): string {
  return `Rp ${Number(n || 0).toLocaleString('id-ID')}`;
}

export function PointsSection({
  mode,
  onToast,
}: {
  mode: 'member' | 'admin-leaderboard' | 'admin-catalog';
  onToast: (msg: string, type?: 'success' | 'error') => void;
}) {
  const [loading, setLoading] = useState(true);

  // Member state
  const [balance, setBalance] = useState(0);
  const [currentLevel, setCurrentLevel] = useState<LoyaltyLevelInfo | null>(null);
  const [nextLevel, setNextLevel] = useState<LoyaltyLevelInfo | null>(null);
  const [levels, setLevels] = useState<LoyaltyLevelInfo[]>([]);
  const [catalog, setCatalog] = useState<CatalogItem[]>([]);
  const [history, setHistory] = useState<
    { id: string; direction: string; points: number; source_type: string; notes: string; created_at: string }[]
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
    leaderboard: { id: string; member_code: string; full_name: string; poin_balance: number; level: LoyaltyLevelInfo }[];
  } | null>(null);

  // Admin Catalog Modal
  const [catModal, setCatModal] = useState(false);
  const [catForm, setCatForm] = useState({
    id: '',
    name: '',
    reward_type: 'DISKON_PEMBELIAN' as CatalogItem['reward_type'],
    points_required: 50,
    reward_value: 5000,
    validity_days: 30,
    min_purchase: 0,
    terms_text: '',
    is_active: true,
  });

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const view =
        mode === 'admin-catalog' ? 'catalog' : mode === 'admin-leaderboard' ? 'admin' : 'member';
      const res = await fetch(`/api/koperasi/points?view=${view}`, { cache: 'no-store' });
      const d = await res.json();
      if (!res.ok) return;
      if (mode === 'member') {
        setBalance(d.balance || 0);
        setCurrentLevel(d.currentLevel || null);
        setNextLevel(d.nextLevel || null);
        setLevels(d.levels || []);
        setCatalog(d.catalog || []);
        setHistory(d.history || []);
      } else if (mode === 'admin-leaderboard') {
        setAdminStats(d);
      } else {
        setCatalog(d.catalog || []);
      }
    } finally {
      setLoading(false);
    }
  }, [mode]);

  useEffect(() => {
    load();
  }, [load]);

  const redeemItem = async (item: CatalogItem) => {
    if (
      !confirm(
        `Tukarkan ${item.points_required} poin untuk "${item.name}" (${fmtRp(item.reward_value)})? Penukaran tidak dapat dibatalkan.`
      )
    ) {
      return;
    }
    const res = await fetch('/api/koperasi/points', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'REDEEM', catalogId: item.id }),
    });
    const d = await res.json();
    if (!res.ok) return onToast(d.error || 'Gagal menukar poin.', 'error');
    setRedeemResult({
      rewardType: d.rewardType,
      voucherCode: d.voucherCode,
      rewardValue: d.rewardValue,
    });
    onToast(d.message, 'success');
    load();
  };

  const saveCatalogItem = async () => {
    const res = await fetch('/api/koperasi/points', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'SAVE_CATALOG', ...catForm, id: catForm.id || null }),
    });
    const d = await res.json();
    if (!res.ok) return onToast(d.error || 'Gagal menyimpan item katalog.', 'error');
    onToast(d.message, 'success');
    setCatModal(false);
    load();
  };

  const deleteCatalogItem = async (id: string) => {
    if (!confirm('Hapus item katalog tukar poin ini?')) return;
    const res = await fetch('/api/koperasi/points', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'DELETE_CATALOG', id }),
    });
    const d = await res.json();
    if (!res.ok) return onToast(d.error || 'Gagal menghapus item.', 'error');
    onToast(d.message, 'success');
    load();
  };

  if (mode === 'admin-catalog') {
    return (
      <div className="space-y-4">
        <div className="flex justify-between items-center">
          <p className="text-xs text-slate-500">
            Item jenis <b>SALDO_SUKARELA</b> wajib kelipatan Rp 1.000 agar sinkron ke Tabungan DB-1.
          </p>
          <button
            type="button"
            onClick={() => {
              setCatForm({
                id: '',
                name: '',
                reward_type: 'DISKON_PEMBELIAN',
                points_required: 50,
                reward_value: 5000,
                validity_days: 30,
                min_purchase: 0,
                terms_text: '',
                is_active: true,
              });
              setCatModal(true);
            }}
            className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-bold text-white"
          >
            <Plus className="h-4 w-4" /> Tambah Item Katalog
          </button>
        </div>

        <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white">
          <table className="min-w-full divide-y divide-slate-200 text-xs">
            <thead className="bg-slate-50 text-left font-semibold uppercase text-slate-600">
              <tr>
                <th className="px-4 py-3">Item</th>
                <th className="px-4 py-3">Jenis</th>
                <th className="px-4 py-3">Poin</th>
                <th className="px-4 py-3">Nilai</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3 text-right">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {catalog.map((c) => (
                <tr key={c.id}>
                  <td className="px-4 py-3 font-bold text-slate-900">{c.name}</td>
                  <td className="px-4 py-3">{c.reward_type.replace('_', ' ')}</td>
                  <td className="px-4 py-3 font-bold text-amber-700">{c.points_required} poin</td>
                  <td className="px-4 py-3 font-bold text-emerald-700">{fmtRp(c.reward_value)}</td>
                  <td className="px-4 py-3">{c.is_active ? 'Aktif' : 'Nonaktif'}</td>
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
                      onClick={() => deleteCatalogItem(c.id)}
                      className="text-rose-600"
                    >
                      <Trash2 className="h-3.5 w-3.5 inline" />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {catModal && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
            <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-xl space-y-3 text-xs">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold">Item Katalog Tukar Poin</h3>
                <button type="button" onClick={() => setCatModal(false)}>
                  <X className="h-5 w-5 text-slate-400" />
                </button>
              </div>
              <input
                value={catForm.name}
                onChange={(e) => setCatForm({ ...catForm, name: e.target.value })}
                placeholder="Nama reward (mis. Voucher Diskon Rp 10.000)"
                className="w-full rounded-xl border border-slate-300 px-3 py-2"
              />
              <select
                value={catForm.reward_type}
                onChange={(e) =>
                  setCatForm({ ...catForm, reward_type: e.target.value as CatalogItem['reward_type'] })
                }
                className="w-full rounded-xl border border-slate-300 px-3 py-2"
              >
                <option value="DISKON_PEMBELIAN">DISKON PEMBELIAN</option>
                <option value="DISKON_ANGSURAN">DISKON ANGSURAN</option>
                <option value="SALDO_SUKARELA">SALDO SUKARELA (Kelipatan Rp 1.000)</option>
              </select>
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="number"
                  min={1}
                  value={catForm.points_required}
                  onChange={(e) => setCatForm({ ...catForm, points_required: Number(e.target.value) })}
                  placeholder="Poin dibutuhkan"
                  className="rounded-xl border border-slate-300 px-3 py-2"
                />
                <input
                  type="number"
                  step={1000}
                  min={1000}
                  value={catForm.reward_value}
                  onChange={(e) => setCatForm({ ...catForm, reward_value: Number(e.target.value) })}
                  placeholder="Nilai Rp"
                  className="rounded-xl border border-slate-300 px-3 py-2"
                />
              </div>
              <textarea
                rows={2}
                value={catForm.terms_text}
                onChange={(e) => setCatForm({ ...catForm, terms_text: e.target.value })}
                placeholder="Syarat & Ketentuan (opsional)"
                className="w-full rounded-xl border border-slate-300 px-3 py-2"
              />
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setCatModal(false)}
                  className="rounded-xl border border-slate-300 px-4 py-2 font-semibold"
                >
                  Batal
                </button>
                <button
                  type="button"
                  onClick={saveCatalogItem}
                  className="rounded-xl bg-emerald-600 px-5 py-2 font-bold text-white"
                >
                  Simpan
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    );
  }

  if (mode === 'admin-leaderboard' && adminStats) {
    return (
      <div className="space-y-5">
        <div className="grid gap-3 sm:grid-cols-3">
          <div className="rounded-2xl border border-slate-200 bg-white p-4">
            <p className="text-xs text-slate-500">Total Poin Beredar</p>
            <p className="text-2xl font-extrabold text-amber-700">{adminStats.totalPoints}</p>
          </div>
          <div className="rounded-2xl border border-slate-200 bg-white p-4">
            <p className="text-xs text-slate-500">Total Anggota</p>
            <p className="text-2xl font-extrabold text-slate-900">{adminStats.totalMembers}</p>
          </div>
          <div className="rounded-2xl border border-slate-200 bg-white p-4">
            <p className="text-xs text-slate-500">Distribusi 6 Level</p>
            <div className="mt-1 flex flex-wrap gap-1.5 text-[11px]">
              {adminStats.levelDistribution.map((lv) => (
                <span key={lv.name} className="rounded bg-amber-50 px-2 py-0.5 font-semibold text-amber-900">
                  {lv.name}: {lv.count}
                </span>
              ))}
            </div>
          </div>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white overflow-hidden">
          <div className="px-4 py-3 border-b bg-slate-50 font-bold text-sm">Leaderboard Poin Anggota</div>
          <div className="divide-y divide-slate-100 text-xs">
            {adminStats.leaderboard.map((m, idx) => (
              <div key={m.id} className="px-4 py-3 flex items-center justify-between">
                <div className="flex items-center gap-3">
                  <span className="font-extrabold text-slate-400 w-6">#{idx + 1}</span>
                  <div>
                    <p className="font-bold text-slate-900">{m.full_name}</p>
                    <p className="text-slate-500">{m.member_code}</p>
                  </div>
                </div>
                <div className="text-right">
                  <p className="font-extrabold text-amber-700">{m.poin_balance} poin</p>
                  <p className="text-[11px] text-slate-500">
                    {m.level.name} ({m.level.multiplier}x)
                  </p>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    );
  }

  // VIEW ANGGOTA: POIN SAYA
  const progressPct = nextLevel
    ? Math.min(100, Math.round((balance / nextLevel.minPoints) * 100))
    : 100;

  return (
    <div className="space-y-5">
      <div className="rounded-2xl bg-gradient-to-r from-amber-500 via-amber-600 to-orange-600 p-6 text-white space-y-3">
        <div className="flex items-center justify-between">
          <div>
            <p className="text-xs font-semibold text-amber-100 flex items-center gap-1.5">
              <Award className="h-4 w-4" /> Level {currentLevel?.name || 'Basic'} ({currentLevel?.multiplier || 1}x Poin)
            </p>
            <p className="text-3xl font-extrabold mt-1">{balance} Poin</p>
          </div>
          <button
            type="button"
            onClick={load}
            className="rounded-xl bg-white/15 p-2 hover:bg-white/25"
          >
            <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
        {nextLevel && (
          <div>
            <div className="flex justify-between text-[11px] text-amber-100 mb-1">
              <span>Menuju {nextLevel.name} ({nextLevel.multiplier}x)</span>
              <span>
                {balance} / {nextLevel.minPoints} poin
              </span>
            </div>
            <div className="h-2 rounded-full bg-white/25 overflow-hidden">
              <div className="h-full bg-white rounded-full" style={{ width: `${progressPct}%` }} />
            </div>
          </div>
        )}
      </div>

      {/* Katalog Tukar Poin */}
      <div className="space-y-3">
        <h3 className="font-bold text-sm text-slate-900 flex items-center gap-2">
          <Sparkles className="h-4 w-4 text-amber-600" /> Katalog Tukar Poin
        </h3>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {catalog.length === 0 ? (
            <p className="text-xs text-slate-500">Belum ada reward tukar poin aktif.</p>
          ) : (
            catalog.map((c) => (
              <div key={c.id} className="rounded-2xl border border-slate-200 bg-white p-4 flex flex-col justify-between gap-3">
                <div>
                  <span className="rounded bg-amber-50 px-2 py-0.5 text-[10px] font-bold text-amber-800">
                    {c.reward_type.replace('_', ' ')}
                  </span>
                  <h4 className="font-bold text-sm text-slate-900 mt-1.5">{c.name}</h4>
                  <p className="text-lg font-extrabold text-emerald-700 mt-1">{fmtRp(c.reward_value)}</p>
                  {c.terms_text && <p className="text-[11px] text-slate-500 mt-1">{c.terms_text}</p>}
                </div>
                <button
                  type="button"
                  disabled={balance < c.points_required}
                  onClick={() => redeemItem(c)}
                  className="w-full rounded-xl bg-amber-500 py-2 text-xs font-bold text-white hover:bg-amber-600 disabled:opacity-45"
                >
                  Tukar ({c.points_required} Poin)
                </button>
              </div>
            ))
          )}
        </div>
      </div>

      {/* Daftar 6 Level & Riwayat */}
      <div className="grid gap-4 lg:grid-cols-2">
        <div className="rounded-2xl border border-slate-200 bg-white p-5">
          <h4 className="font-bold text-sm text-slate-900 mb-3">6 Level Loyalitas (Reset 1 Januari)</h4>
          <div className="space-y-2 text-xs">
            {levels.map((lv) => (
              <div key={lv.name} className="flex justify-between py-1.5 border-b border-slate-100">
                <span className="font-semibold">{lv.name}</span>
                <span className="text-slate-600">
                  Min. {lv.minPoints} poin • <b>{lv.multiplier}x</b>
                </span>
              </div>
            ))}
          </div>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-5">
          <h4 className="font-bold text-sm text-slate-900 mb-3 flex items-center gap-1.5">
            <Coins className="h-4 w-4 text-amber-600" /> Riwayat Poin (20 Terakhir)
          </h4>
          <div className="divide-y divide-slate-100 text-xs max-h-60 overflow-y-auto">
            {history.length === 0 ? (
              <p className="py-4 text-center text-slate-500">Belum ada mutasi poin.</p>
            ) : (
              history.map((h) => (
                <div key={h.id} className="py-2 flex justify-between">
                  <div>
                    <p className="font-semibold text-slate-900">{h.source_type}</p>
                    <p className="text-slate-500">{h.notes}</p>
                  </div>
                  <span className={h.direction === 'IN' ? 'font-bold text-emerald-700' : 'font-bold text-rose-600'}>
                    {h.direction === 'IN' ? '+' : '-'}
                    {h.points}
                  </span>
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      {/* Modal Hasil Penukaran Poin */}
      {redeemResult && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4">
          <div className="w-full max-w-sm rounded-2xl bg-white p-6 text-center shadow-2xl space-y-3">
            <h3 className="text-lg font-extrabold text-emerald-700">Penukaran Berhasil!</h3>
            {redeemResult.voucherCode ? (
              <>
                <p className="text-xs text-slate-600">Kode Voucher Anda ({fmtRp(redeemResult.rewardValue)}):</p>
                <div className="rounded-xl bg-emerald-50 border border-emerald-200 py-3 font-mono text-xl font-extrabold text-emerald-800">
                  {redeemResult.voucherCode}
                </div>
                <button
                  type="button"
                  onClick={() => {
                    navigator.clipboard.writeText(redeemResult.voucherCode || '');
                    onToast('Kode voucher disalin!', 'success');
                  }}
                  className="w-full rounded-xl bg-emerald-600 py-2 text-xs font-bold text-white"
                >
                  Salin Kode Voucher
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
              className="w-full rounded-xl border border-slate-300 py-2 text-xs font-semibold text-slate-700"
            >
              Tutup
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
