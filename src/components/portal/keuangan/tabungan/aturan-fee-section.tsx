'use client';

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type SetStateAction,
} from 'react';
import {
  AlertCircle,
  Calculator,
  Edit2,
  Loader2,
  Percent,
  Plus,
  RotateCcw,
  Save,
  Trash2,
  Undo2,
  X,
} from 'lucide-react';
import { formatRupiah } from '@/lib/domain/honorarium';
import {
  calculateWithdrawalFee,
  generateTierLabel,
  type SavingsFeeTier,
} from '@/lib/domain/tabungan-fee';
import { useFocusTrap } from '@/lib/hooks/use-focus-trap';
import { EmptyState } from '@/components/ui/state-views';
import type { PostTabunganFn, TierFormState } from './types';
import { parseDecimalInput } from '@/lib/validation/decimal';
import { DecimalInput } from '@/components/ui/decimal-input';

const MAX_TIER_AMOUNT = 999_999_999_999;
const MAX_TIER_COUNT = 30;
const SIM_PRESETS = [250_000, 750_000, 1_500_000, 3_000_000, 6_000_000, 10_000_000] as const;

const DEFAULT_TIER_FORM: TierFormState = {
  tier_order: 1,
  label: '',
  min_amount: 0,
  max_amount: 500000,
  is_unbounded: false,
  fee_percentage: 2.0,
  is_active: true,
};

function parseWholeRupiah(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const num = Number(trimmed);
  if (!Number.isFinite(num) || num < 0 || num > MAX_TIER_AMOUNT) return null;
  return Math.round(num);
}

interface AturanFeeSectionProps {
  canManage: boolean;
  savedTiers: SavingsFeeTier[];
  editingTiers: SavingsFeeTier[];
  setEditingTiers: Dispatch<SetStateAction<SavingsFeeTier[]>>;
  onFeeTiersSaved: (tiers: SavingsFeeTier[]) => void;
  submitting: boolean;
  postTabungan: PostTabunganFn;
  showToast: (type: 'ok' | 'err', msg: string) => void;
}

export function AturanFeeSection({
  canManage,
  savedTiers,
  editingTiers,
  setEditingTiers,
  onFeeTiersSaved,
  submitting,
  postTabungan,
  showToast,
}: AturanFeeSectionProps) {
  const [confirmResetTiers, setConfirmResetTiers] = useState(false);
  const [confirmDeleteTierIdx, setConfirmDeleteTierIdx] = useState<number | null>(null);
  const [tierModalOpen, setTierModalOpen] = useState(false);
  const [tierModalError, setTierModalError] = useState<string | null>(null);
  const [editingTierIdx, setEditingTierIdx] = useState<number | null>(null);
  const [tierForm, setTierForm] = useState<TierFormState>(DEFAULT_TIER_FORM);
  const [minAmountInput, setMinAmountInput] = useState<string>('0');
  const [maxAmountInput, setMaxAmountInput] = useState<string>('500000');
  const [feePctInput, setFeePctInput] = useState<string>('2');
  const [simAmountInput, setSimAmountInput] = useState<string>('1000000');

  const tierModalRef = useRef<HTMLDivElement>(null);
  useFocusTrap(tierModalRef, Boolean(canManage && tierModalOpen));

  const hasUnsavedTiers = useMemo(() => {
    if (editingTiers.length !== savedTiers.length) return true;
    return editingTiers.some((t, i) => {
      const s = savedTiers[i];
      if (!s) return true;
      return (
        (t.label || '') !== (s.label || '') ||
        Number(t.min_amount) !== Number(s.min_amount) ||
        (t.max_amount == null ? null : Number(t.max_amount)) !==
          (s.max_amount == null ? null : Number(s.max_amount)) ||
        Number(t.fee_percentage) !== Number(s.fee_percentage) ||
        Boolean(t.is_active) !== Boolean(s.is_active)
      );
    });
  }, [editingTiers, savedTiers]);

  const closeTierModal = useCallback(() => {
    if (submitting) return;
    setTierModalOpen(false);
    setEditingTierIdx(null);
    setTierModalError(null);
    setTierForm(DEFAULT_TIER_FORM);
    setMinAmountInput('0');
    setMaxAmountInput('500000');
    setFeePctInput('2');
  }, [submitting]);

  useEffect(() => {
    if (!canManage || !tierModalOpen) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape' && !submitting) {
        closeTierModal();
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [canManage, tierModalOpen, submitting, closeTierModal]);

  const simAmountNumeric = useMemo(() => {
    const parsed = parseWholeRupiah(simAmountInput);
    return parsed ?? 0;
  }, [simAmountInput]);

  const simFeeCalc = useMemo(() => {
    return calculateWithdrawalFee(simAmountNumeric, editingTiers);
  }, [simAmountNumeric, editingTiers]);

  async function handleSaveFeeTiers() {
    if (!canManage || submitting) return;
    if (editingTiers.length === 0) {
      showToast('err', 'Minimal harus terdapat 1 rentang aturan fee penarikan.');
      return;
    }

    const res = await postTabungan(
      {
        action: 'UPDATE_FEE_TIERS',
        tiers: editingTiers.map((t, i) => ({
          tier_order: i + 1,
          label: t.label?.trim() || generateTierLabel(t.min_amount, t.max_amount),
          min_amount: Number(t.min_amount) || 0,
          max_amount: t.max_amount != null ? Number(t.max_amount) : null,
          fee_percentage: Number(t.fee_percentage) || 0,
          is_active: Boolean(t.is_active),
        })),
      },
      'Aturan fee penarikan tabungan berhasil diperbarui.'
    );

    if (res && res.feeTiers) {
      setConfirmDeleteTierIdx(null);
      setConfirmResetTiers(false);
      onFeeTiersSaved(res.feeTiers);
    }
  }

  async function handleResetFeeTiers() {
    if (!canManage || submitting) return;

    const res = await postTabungan(
      { action: 'RESET_FEE_TIERS' },
      'Aturan fee dikembalikan ke 6 ketentuan standar.'
    );

    if (res) {
      setConfirmResetTiers(false);
      setConfirmDeleteTierIdx(null);
      if (res.feeTiers) {
        onFeeTiersSaved(res.feeTiers);
      }
    }
  }

  function handleDiscardUnsaved() {
    if (!canManage || submitting) return;
    setEditingTiers(savedTiers);
    setConfirmDeleteTierIdx(null);
    setConfirmResetTiers(false);
  }

  function openAddTierModal() {
    if (!canManage || submitting) return;
    if (editingTiers.length >= MAX_TIER_COUNT) {
      showToast('err', `Maksimal ${MAX_TIER_COUNT} tingkatan aturan fee diperbolehkan.`);
      return;
    }
    setEditingTierIdx(null);
    setTierModalError(null);
    setConfirmDeleteTierIdx(null);
    const lastTier = editingTiers[editingTiers.length - 1];
    const nextMin = lastTier?.max_amount != null ? Number(lastTier.max_amount) : 0;
    const nextMax = nextMin + 1_000_000;
    setTierForm({
      tier_order: editingTiers.length + 1,
      label: '',
      min_amount: nextMin,
      max_amount: nextMax,
      is_unbounded: false,
      fee_percentage: 2.0,
      is_active: true,
    });
    setMinAmountInput(String(nextMin));
    setMaxAmountInput(String(nextMax));
    setFeePctInput('2');
    setTierModalOpen(true);
  }

  function openEditTierModal(idx: number) {
    if (!canManage || submitting) return;
    const target = editingTiers[idx];
    if (!target) return;
    setEditingTierIdx(idx);
    setTierModalError(null);
    setConfirmDeleteTierIdx(null);
    const pct = Number(target.fee_percentage) || 0;
    const minVal = Number(target.min_amount) || 0;
    const maxVal = target.max_amount != null ? Number(target.max_amount) : null;
    setTierForm({
      tier_order: target.tier_order,
      label: target.label || '',
      min_amount: minVal,
      max_amount: maxVal,
      is_unbounded: maxVal == null,
      fee_percentage: pct,
      is_active: Boolean(target.is_active),
    });
    setMinAmountInput(String(minVal));
    setMaxAmountInput(maxVal != null ? String(maxVal) : String(minVal + 1_000_000));
    setFeePctInput(String(pct));
    setTierModalOpen(true);
  }

  function handleSaveTierModal(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!canManage || submitting) return;

    const minVal = parseWholeRupiah(minAmountInput);
    const maxVal = tierForm.is_unbounded ? null : parseWholeRupiah(maxAmountInput);
    const parsedPct = parseDecimalInput(feePctInput);
    const pctVal = parsedPct === null ? NaN : Math.round(parsedPct * 100) / 100;

    if (minVal === null) {
      setTierModalError('Batas bawah harus berupa angka valid minimal Rp 0.');
      return;
    }
    if (!tierForm.is_unbounded && (maxVal === null || maxVal <= minVal)) {
      setTierModalError('Batas atas harus berupa angka valid dan lebih besar dari batas bawah.');
      return;
    }
    if (!Number.isFinite(pctVal) || pctVal < 0 || pctVal > 100) {
      setTierModalError('Persentase fee harus antara 0% sampai 100%.');
      return;
    }

    const trimmedLabel = tierForm.label.trim();
    if (trimmedLabel.length > 120) {
      setTierModalError('Keterangan / label maksimal 120 karakter.');
      return;
    }

    const finalLabel = trimmedLabel || generateTierLabel(minVal, maxVal);
    const updatedItem: SavingsFeeTier = {
      tier_order: tierForm.tier_order,
      label: finalLabel,
      min_amount: minVal,
      max_amount: maxVal,
      fee_percentage: pctVal,
      is_active: tierForm.is_active,
    };

    if (editingTierIdx === null) {
      setEditingTiers([...editingTiers, updatedItem]);
    } else {
      const nextList = [...editingTiers];
      nextList[editingTierIdx] = updatedItem;
      setEditingTiers(nextList);
    }

    closeTierModal();
  }

  function handleDeleteTier(idx: number) {
    if (!canManage || submitting) return;
    const nextList = editingTiers.filter((_, i) => i !== idx);
    setEditingTiers(nextList);
    setConfirmDeleteTierIdx(null);
  }

  if (!canManage) {
    return (
      <div className="glass-card rounded-3xl p-6 text-xs text-slate-500">
        Anda tidak memiliki izin atau sesi telah berakhir untuk mengubah pengaturan tingkatan fee
        penarikan tabungan.
      </div>
    );
  }

  return (
    <>
      <div className="space-y-5 sm:space-y-6 min-w-0">
        {/* Pengaturan Tingkatan Fee */}
        <div className="glass-card rounded-3xl p-5 sm:p-6 space-y-4 min-w-0">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 border-b border-slate-100 pb-4 min-w-0">
            <div className="min-w-0">
              <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
                <Percent className="w-4 h-4 text-emerald-700 shrink-0" />
                <span>Pengaturan Tingkatan Fee Penarikan</span>
              </h2>
              <p className="text-xs text-slate-500 mt-0.5 leading-relaxed">
                Admin dan Pengelola Tabungan dapat mengatur persentase fee serta batas bawah
                (minimum) dan batas atas (maksimum) nominal penarikan.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {confirmResetTiers ? (
                <div className="inline-flex flex-wrap items-center gap-1.5 bg-amber-50 border border-amber-200 px-3 py-1.5 rounded-xl text-xs">
                  <span className="text-amber-900 font-medium">Reset ke 6 standar?</span>
                  <button
                    type="button"
                    aria-busy={submitting || undefined}
                    disabled={submitting}
                    onClick={handleResetFeeTiers}
                    className="min-h-[34px] inline-flex items-center gap-1 px-3 py-1 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-semibold disabled:opacity-50 transition"
                  >
                    {submitting && <Loader2 className="w-3 h-3 animate-spin" />}
                    <span>Ya, Reset</span>
                  </button>
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() => setConfirmResetTiers(false)}
                    className="min-h-[34px] px-2.5 py-1 rounded-lg bg-white hover:bg-amber-50 border border-amber-200 text-slate-600 transition"
                  >
                    Batal
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    setConfirmDeleteTierIdx(null);
                    setConfirmResetTiers(true);
                  }}
                  disabled={submitting}
                  className="min-h-[38px] inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold disabled:opacity-50 transition"
                >
                  <RotateCcw className="w-3.5 h-3.5 text-slate-500" /> Reset Default
                </button>
              )}
              <button
                type="button"
                onClick={openAddTierModal}
                disabled={submitting || editingTiers.length >= MAX_TIER_COUNT}
                className="min-h-[38px] inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold disabled:opacity-50 transition"
              >
                <Plus className="w-3.5 h-3.5" /> Tambah Aturan
              </button>
              <button
                type="button"
                onClick={handleSaveFeeTiers}
                disabled={submitting || editingTiers.length === 0 || !hasUnsavedTiers}
                aria-busy={submitting || undefined}
                className="min-h-[38px] inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold disabled:opacity-50 transition shadow-xs"
              >
                {submitting ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Save className="w-3.5 h-3.5" />
                )}
                <span>{submitting ? 'Menyimpan...' : 'Simpan Pengaturan'}</span>
              </button>
            </div>
          </div>

          {hasUnsavedTiers && (
            <div
              role="status"
              className="p-3.5 rounded-2xl bg-amber-50 border border-amber-200 text-amber-950 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
            >
              <p className="leading-relaxed">
                Terdapat perubahan aturan fee yang belum disimpan ke server. Klik{' '}
                <strong>Simpan Pengaturan</strong> untuk menerapkan secara permanen.
              </p>
              <button
                type="button"
                disabled={submitting}
                onClick={handleDiscardUnsaved}
                className="min-h-[34px] inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-xl bg-white hover:bg-amber-100/60 border border-amber-300 text-amber-900 font-semibold shrink-0 transition"
              >
                <Undo2 className="w-3.5 h-3.5" />
                Batalkan Perubahan
              </button>
            </div>
          )}

          {editingTiers.length === 0 ? (
            <EmptyState
              compact
              icon={<Percent className="w-5 h-5" />}
              title="Belum Ada Tingkatan Aturan Fee"
              description="Tambahkan minimal satu tingkatan fee penarikan atau kembalikan ke 6 ketentuan standar."
              action={
                <button
                  type="button"
                  onClick={openAddTierModal}
                  disabled={submitting}
                  className="min-h-[38px] inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold transition"
                >
                  <Plus className="w-3.5 h-3.5" /> Tambah Aturan Fee
                </button>
              }
            />
          ) : (
            <>
              {/* Mobile Tier Cards */}
              <div className="md:hidden space-y-2.5">
                {editingTiers.map((tier, idx) => (
                  <div
                    key={tier.id ?? `tier-${idx}`}
                    className="modular-card rounded-2xl p-3.5 space-y-2.5 text-xs min-w-0"
                  >
                    <div className="flex items-start justify-between gap-2 min-w-0">
                      <div className="min-w-0 flex-1">
                        <p className="font-bold text-slate-900 break-words">
                          #{idx + 1} •{' '}
                          {tier.label || generateTierLabel(tier.min_amount, tier.max_amount)}
                        </p>
                        <p className="text-[11px] text-slate-500 mt-0.5 tabular-nums break-words">
                          {formatRupiah(Number(tier.min_amount))} –{' '}
                          {tier.max_amount != null
                            ? formatRupiah(Number(tier.max_amount))
                            : 'Tanpa Batas Atas'}
                        </p>
                      </div>
                      <span className="shrink-0 font-bold text-emerald-800 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-lg tabular-nums">
                        {tier.fee_percentage}%
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100">
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                          tier.is_active
                            ? 'bg-emerald-100 text-emerald-800'
                            : 'bg-slate-100 text-slate-500'
                        }`}
                      >
                        {tier.is_active ? 'Aktif' : 'Nonaktif'}
                      </span>

                      <div className="flex items-center gap-1.5">
                        {confirmDeleteTierIdx === idx ? (
                          <>
                            <button
                              type="button"
                              disabled={submitting}
                              onClick={() => handleDeleteTier(idx)}
                              className="min-h-[36px] px-3 py-1 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-[11px] font-semibold transition"
                            >
                              Hapus
                            </button>
                            <button
                              type="button"
                              disabled={submitting}
                              onClick={() => setConfirmDeleteTierIdx(null)}
                              className="min-h-[36px] px-2.5 py-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-600 text-[11px] transition"
                            >
                              Batal
                            </button>
                          </>
                        ) : (
                          <>
                            <button
                              type="button"
                              disabled={submitting}
                              onClick={() => openEditTierModal(idx)}
                              className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-lg text-slate-600 bg-slate-100 hover:bg-slate-200 disabled:opacity-50 transition"
                              aria-label={`Edit aturan ${idx + 1}`}
                            >
                              <Edit2 className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              disabled={submitting}
                              onClick={() => setConfirmDeleteTierIdx(idx)}
                              className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-lg text-rose-600 bg-rose-50 hover:bg-rose-100 disabled:opacity-50 transition"
                              aria-label={`Hapus aturan ${idx + 1}`}
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                  </div>
                ))}
              </div>

              {/* Desktop Tier Table */}
              <div className="hidden md:block overflow-x-auto rounded-2xl border border-slate-100">
                <table className="w-full text-left text-xs border-collapse min-w-[680px]">
                  <thead>
                    <tr className="border-b border-slate-200 text-slate-500 font-semibold bg-slate-50/70 whitespace-nowrap">
                      <th className="py-2.5 px-3 text-center w-12">#</th>
                      <th className="py-2.5 px-3">Keterangan Tingkatan</th>
                      <th className="py-2.5 px-3 text-right">Batas Bawah (Min)</th>
                      <th className="py-2.5 px-3 text-right">Batas Atas (Maks)</th>
                      <th className="py-2.5 px-3 text-center">Persentase Fee</th>
                      <th className="py-2.5 px-3 text-center">Status</th>
                      <th className="py-2.5 px-3 text-center w-32">Aksi</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 bg-white">
                    {editingTiers.map((tier, idx) => (
                      <tr key={tier.id ?? `tier-${idx}`} className="hover:bg-slate-50/70 transition">
                        <td className="py-3 px-3 text-center font-bold text-slate-400 tabular-nums">
                          {idx + 1}
                        </td>
                        <td className="py-3 px-3 max-w-[240px]">
                          <p className="font-bold text-slate-900 break-words">
                            {tier.label || generateTierLabel(tier.min_amount, tier.max_amount)}
                          </p>
                        </td>
                        <td className="py-3 px-3 text-right font-mono text-slate-700 tabular-nums whitespace-nowrap">
                          {formatRupiah(Number(tier.min_amount))}
                        </td>
                        <td className="py-3 px-3 text-right font-mono text-slate-700 tabular-nums whitespace-nowrap">
                          {tier.max_amount != null ? (
                            formatRupiah(Number(tier.max_amount))
                          ) : (
                            <span className="text-amber-700 font-sans italic text-[11px]">
                              Tanpa Batas Atas
                            </span>
                          )}
                        </td>
                        <td className="py-3 px-3 text-center whitespace-nowrap">
                          <span className="font-bold text-emerald-800 bg-emerald-50 border border-emerald-200 px-2.5 py-1 rounded-lg tabular-nums">
                            {tier.fee_percentage}%
                          </span>
                        </td>
                        <td className="py-3 px-3 text-center whitespace-nowrap">
                          <span
                            className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                              tier.is_active
                                ? 'bg-emerald-100 text-emerald-800'
                                : 'bg-slate-100 text-slate-500'
                            }`}
                          >
                            {tier.is_active ? 'Aktif' : 'Nonaktif'}
                          </span>
                        </td>
                        <td className="py-3 px-3 text-center whitespace-nowrap">
                          {confirmDeleteTierIdx === idx ? (
                            <div className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                disabled={submitting}
                                onClick={() => handleDeleteTier(idx)}
                                className="min-h-[32px] px-2.5 py-1 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-[11px] font-semibold transition"
                              >
                                Hapus
                              </button>
                              <button
                                type="button"
                                disabled={submitting}
                                onClick={() => setConfirmDeleteTierIdx(null)}
                                className="min-h-[32px] px-2 py-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-600 text-[11px] transition"
                              >
                                Batal
                              </button>
                            </div>
                          ) : (
                            <div className="flex items-center justify-center gap-1">
                              <button
                                type="button"
                                disabled={submitting}
                                onClick={() => openEditTierModal(idx)}
                                className="min-h-[34px] min-w-[34px] inline-flex items-center justify-center rounded-lg text-slate-600 hover:bg-slate-200 disabled:opacity-50 transition"
                                title="Edit Aturan"
                                aria-label={`Edit aturan ${idx + 1}`}
                              >
                                <Edit2 className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                disabled={submitting}
                                onClick={() => setConfirmDeleteTierIdx(idx)}
                                className="min-h-[34px] min-w-[34px] inline-flex items-center justify-center rounded-lg text-rose-600 hover:bg-rose-100 disabled:opacity-50 transition"
                                title="Hapus Aturan"
                                aria-label={`Hapus aturan ${idx + 1}`}
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>

        {/* Simulator Kalkulasi Fee */}
        <div className="glass-card rounded-3xl p-5 sm:p-6 space-y-4 border border-emerald-200/60 bg-emerald-50/20 min-w-0">
          <div className="flex items-center gap-2 text-slate-900">
            <Calculator className="w-4 h-4 text-emerald-700 shrink-0" />
            <h3 className="text-sm font-bold">Simulator &amp; Uji Coba Aturan Fee Penarikan</h3>
          </div>
          <p className="text-xs text-slate-500 leading-relaxed">
            Uji coba nominal penarikan untuk memvalidasi apakah tingkatan fee yang Anda atur
            berjalan sesuai harapan sebelum diterapkan.
          </p>

          <div className="flex flex-wrap gap-1.5">
            {SIM_PRESETS.map((preset) => {
              const active = simAmountNumeric === preset;
              return (
                <button
                  key={preset}
                  type="button"
                  onClick={() => setSimAmountInput(String(preset))}
                  className={`min-h-[32px] px-2.5 py-1 rounded-xl text-[11px] font-semibold tabular-nums border transition ${
                    active
                      ? 'bg-emerald-700 border-emerald-700 text-white shadow-xs'
                      : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  {formatRupiah(preset)}
                </button>
              );
            })}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4 items-stretch pt-1">
            <div className="min-w-0 flex flex-col justify-between">
              <label
                htmlFor="sim-amount"
                className="block text-xs font-semibold text-slate-700 mb-1"
              >
                Nominal Penarikan (Rp):
              </label>
              <div>
                <input
                  id="sim-amount"
                  type="number"
                  inputMode="numeric"
                  min={1000}
                  max={MAX_TIER_AMOUNT}
                  step={50000}
                  value={simAmountInput}
                  onChange={(e) => setSimAmountInput(e.target.value)}
                  className="w-full min-w-0 rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-xs font-bold text-slate-900 tabular-nums focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-500"
                />
                <p className="text-[11px] text-slate-500 mt-1 tabular-nums">
                  {formatRupiah(simAmountNumeric)}
                </p>
              </div>
            </div>

            <div className="p-3.5 bg-white rounded-2xl border border-slate-200 min-w-0">
              <p className="text-[10px] text-slate-500 uppercase font-semibold">Tingkatan Cocok:</p>
              <p className="font-bold text-slate-900 text-xs mt-0.5 break-words">
                {simFeeCalc.matchedTier?.label || 'Tidak ada aturan aktif'}
              </p>
              <p className="text-[11px] text-emerald-700 font-bold tabular-nums mt-0.5">
                Tarif: {simFeeCalc.feePercentage}%
              </p>
            </div>

            <div className="p-3.5 bg-white rounded-2xl border border-slate-200 min-w-0">
              <p className="text-[10px] text-slate-500 uppercase font-semibold">
                Potongan Fee (Setelah Pembulatan):
              </p>
              <p className="font-bold text-rose-600 text-sm mt-0.5 tabular-nums break-words">
                - {formatRupiah(simFeeCalc.feeAmount)}
              </p>
              {simFeeCalc.rawFeeAmount !== simFeeCalc.feeAmount ? (
                <p className="text-[10px] text-amber-700 font-medium tabular-nums mt-0.5">
                  Fee murni: {formatRupiah(simFeeCalc.rawFeeAmount)}
                </p>
              ) : (
                <p className="text-[10px] text-slate-400 mt-0.5">Masuk ke kas madrasah</p>
              )}
            </div>

            <div className="p-3.5 rounded-2xl border border-emerald-200 bg-emerald-50/60 min-w-0">
              <p className="text-[10px] text-slate-600 uppercase font-semibold">
                Uang Diterima Pemilik:
              </p>
              <p className="font-black text-emerald-800 text-base mt-0.5 tabular-nums break-words">
                {formatRupiah(simFeeCalc.netAmount)}
              </p>
              <p className="text-[10px] text-emerald-700 mt-0.5">Diterima bersih tunai</p>
            </div>
          </div>

          <div className="rounded-2xl bg-white/90 border border-emerald-200 p-4 text-xs text-slate-700 space-y-1.5">
            <p className="font-bold text-emerald-900">Aturan Pembulatan Nominal Fee:</p>
            <ul className="list-disc pl-5 space-y-0.5 text-[11px] text-slate-600 leading-relaxed">
              <li>
                Jika nominal ratusannya <strong>kurang dari 330</strong>, dibulatkan menjadi{' '}
                <strong>000</strong> (contoh: Rp 2.300 → Rp 2.000).
              </li>
              <li>
                Jika nominal ratusannya <strong>antara 330 hingga 660</strong>, dibulatkan menjadi{' '}
                <strong>500</strong> (contoh: Rp 2.560 → Rp 2.500).
              </li>
              <li>
                Jika nominal ratusannya <strong>lebih dari 660</strong>, dibulatkan menjadi{' '}
                <strong>1.000</strong> (contoh: Rp 2.870 → Rp 3.000).
              </li>
            </ul>
          </div>
        </div>
      </div>

      {/* Modal Tambah / Edit Tingkatan Aturan Fee */}
      {canManage && tierModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="tier-modal-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              closeTierModal();
            }
          }}
          className="fixed inset-0 z-50 bg-slate-900/55 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 overflow-y-auto overscroll-contain"
        >
          <div
            ref={tierModalRef}
            className="bg-white rounded-3xl max-w-md w-full max-h-[90dvh] flex flex-col overflow-hidden shadow-2xl border border-slate-200 my-auto"
          >
            <div className="flex items-center justify-between gap-3 px-5 py-4 sm:px-6 border-b border-slate-100 shrink-0">
              <h3 id="tier-modal-title" className="text-base font-bold text-slate-900">
                {editingTierIdx === null
                  ? 'Tambah Tingkatan Aturan Fee'
                  : 'Edit Tingkatan Aturan Fee'}
              </h3>
              <button
                type="button"
                disabled={submitting}
                onClick={closeTierModal}
                aria-label="Tutup modal aturan fee"
                className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-xl text-slate-400 hover:text-slate-700 hover:bg-slate-100 disabled:opacity-50 transition shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form
              onSubmit={handleSaveTierModal}
              noValidate
              className="flex flex-col flex-1 min-h-0"
            >
              <div className="p-5 sm:p-6 space-y-3.5 text-xs overflow-y-auto flex-1 min-h-0">
                {tierModalError && (
                  <div
                    role="alert"
                    className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs flex items-start gap-2"
                  >
                    <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                    <span className="break-words">{tierModalError}</span>
                  </div>
                )}

                <div>
                  <div className="flex items-center justify-between gap-2 mb-1">
                    <label htmlFor="tier-label" className="block font-semibold text-slate-700">
                      Keterangan / Label (Opsional)
                    </label>
                    <span className="text-[10px] text-slate-400 tabular-nums">
                      {tierForm.label.length}/120
                    </span>
                  </div>
                  <input
                    id="tier-label"
                    type="text"
                    maxLength={120}
                    placeholder="Contoh: Penarikan Rp 500.000 s/d Rp 1.000.000"
                    value={tierForm.label}
                    onChange={(e) => {
                      setTierForm({ ...tierForm, label: e.target.value });
                      if (tierModalError) setTierModalError(null);
                    }}
                    className="w-full min-w-0 rounded-xl border border-slate-300 px-3 py-2.5 text-xs focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-500"
                  />
                  <p className="text-[10px] text-slate-400 mt-1">
                    Jika dikosongkan, label otomatis terbuat dari batas bawah dan atas.
                  </p>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="min-w-0">
                    <label
                      htmlFor="tier-min"
                      className="block font-semibold text-slate-700 mb-1"
                    >
                      Batas Bawah (Min Rp)
                    </label>
                    <input
                      id="tier-min"
                      type="number"
                      inputMode="numeric"
                      min={0}
                      max={MAX_TIER_AMOUNT}
                      step={10000}
                      value={minAmountInput}
                      onChange={(e) => {
                        setMinAmountInput(e.target.value);
                        const parsed = parseWholeRupiah(e.target.value);
                        if (parsed !== null) {
                          setTierForm((prev) => ({ ...prev, min_amount: parsed }));
                        }
                        if (tierModalError) setTierModalError(null);
                      }}
                      className="w-full min-w-0 rounded-xl border border-slate-300 px-3 py-2.5 text-xs font-semibold tabular-nums focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-500"
                    />
                    <p className="text-[10px] text-slate-500 mt-1 tabular-nums">
                      {formatRupiah(parseWholeRupiah(minAmountInput) ?? 0)}
                    </p>
                  </div>

                  <div className="min-w-0">
                    <label
                      htmlFor="tier-max"
                      className="block font-semibold text-slate-700 mb-1"
                    >
                      Batas Atas (Maks Rp)
                    </label>
                    <input
                      id="tier-max"
                      type="number"
                      inputMode="numeric"
                      disabled={tierForm.is_unbounded}
                      min={0}
                      max={MAX_TIER_AMOUNT}
                      step={10000}
                      value={tierForm.is_unbounded ? '' : maxAmountInput}
                      placeholder={tierForm.is_unbounded ? 'Tanpa batas' : ''}
                      onChange={(e) => {
                        setMaxAmountInput(e.target.value);
                        const parsed = parseWholeRupiah(e.target.value);
                        if (parsed !== null) {
                          setTierForm((prev) => ({ ...prev, max_amount: parsed }));
                        }
                        if (tierModalError) setTierModalError(null);
                      }}
                      className="w-full min-w-0 rounded-xl border border-slate-300 px-3 py-2.5 text-xs font-semibold tabular-nums disabled:bg-slate-100 disabled:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-500"
                    />
                    {!tierForm.is_unbounded && (
                      <p className="text-[10px] text-slate-500 mt-1 tabular-nums">
                        {formatRupiah(parseWholeRupiah(maxAmountInput) ?? 0)}
                      </p>
                    )}
                  </div>
                </div>

                <label
                  htmlFor="unbounded_check"
                  className="flex items-center gap-2.5 pt-1 cursor-pointer select-none min-h-[32px]"
                >
                  <input
                    type="checkbox"
                    id="unbounded_check"
                    checked={tierForm.is_unbounded}
                    onChange={(e) => {
                      const checked = e.target.checked;
                      const currentMin = parseWholeRupiah(minAmountInput) ?? tierForm.min_amount;
                      const fallbackMax = Math.max(1_000_000, currentMin + 1_000_000);
                      setTierForm({
                        ...tierForm,
                        is_unbounded: checked,
                        max_amount: checked ? null : fallbackMax,
                      });
                      if (!checked) {
                        setMaxAmountInput(String(fallbackMax));
                      }
                      if (tierModalError) setTierModalError(null);
                    }}
                    className="h-4 w-4 rounded border-slate-300 text-emerald-600 focus:ring-emerald-500 shrink-0"
                  />
                  <span className="text-xs text-slate-700 font-medium">
                    Tanpa Batas Atas (Untuk penarikan di atas batas bawah)
                  </span>
                </label>

                <div>
                  <label
                    htmlFor="tier-pct"
                    className="block font-semibold text-slate-700 mb-1"
                  >
                    Persentase Fee (%)
                  </label>
                  <div className="relative">
                    <DecimalInput
                      id="tier-pct"
                      maxDecimals={2}
                      value={feePctInput}
                      onValueChange={(normalized) => {
                        setFeePctInput(normalized);
                        const parsed = parseDecimalInput(normalized);
                        if (parsed !== null) {
                          setTierForm((prev) => ({ ...prev, fee_percentage: parsed }));
                        }
                        if (tierModalError) setTierModalError(null);
                      }}
                      className="w-full min-w-0 rounded-xl border border-slate-300 px-3 pr-8 py-2.5 text-xs font-bold text-slate-900 tabular-nums focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-500"
                    />
                    <span className="absolute right-3 top-1/2 -translate-y-1/2 font-bold text-slate-400 text-xs pointer-events-none">
                      %
                    </span>
                  </div>
                  <p className="text-[10px] text-slate-400 mt-1">
                    Contoh: 2.0, 2.25, 2.5, 3.5 (maksimal 2 angka di belakang koma)
                  </p>
                </div>

                <label
                  htmlFor="active_check"
                  className="flex items-center gap-2.5 pt-1 cursor-pointer select-none min-h-[32px]"
                >
                  <input
                    type="checkbox"
                    id="active_check"
                    checked={tierForm.is_active}
                    onChange={(e) => setTierForm({ ...tierForm, is_active: e.target.checked })}
                    className="h-4 w-4 rounded border-slate-300 text-emerald-600 focus:ring-emerald-500 shrink-0"
                  />
                  <span className="text-xs text-slate-700 font-medium">Status Aturan Aktif</span>
                </label>
              </div>

              <div className="flex flex-col-reverse sm:flex-row sm:items-center sm:justify-end gap-2 px-5 py-4 sm:px-6 border-t border-slate-100 bg-slate-50/70 shrink-0">
                <button
                  type="button"
                  onClick={closeTierModal}
                  className="w-full sm:w-auto min-h-[44px] sm:min-h-[38px] px-4 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold transition"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  className="w-full sm:w-auto min-h-[44px] sm:min-h-[38px] px-4 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold transition shadow-xs"
                >
                  Terapkan Aturan
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </>
  );
}
