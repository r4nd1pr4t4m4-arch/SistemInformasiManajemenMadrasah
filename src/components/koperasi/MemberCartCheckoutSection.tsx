'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  ArrowLeft,
  Building2,
  CheckCircle2,
  CreditCard,
  Minus,
  Package,
  PiggyBank,
  Plus,
  QrCode,
  ShoppingCart,
  Trash2,
  Upload,
  Wallet,
} from 'lucide-react';
import {
  loadKoperasiCart,
  saveKoperasiCart,
  type KoperasiCartItem,
} from '@/lib/koperasi/cart-storage';
import {
  computeKoperasiPayment,
  type KoperasiPaymentMethod,
  type PaymentFeeConfig,
} from '@/lib/koperasi/payment-calc';
import type { SavingsFeeTier } from '@/lib/domain/tabungan-fee';
import type { KoperasiBankAccount } from '@/lib/koperasi/types';

interface CheckoutConfigPayload {
  paymentConfig: PaymentFeeConfig & {
    qris_image_url: string;
    bank_accounts: KoperasiBankAccount[];
  };
  feeTiers: SavingsFeeTier[];
  saldoSukarela: number;
}

function fmtRp(n: number): string {
  return `Rp ${Number(n || 0).toLocaleString('id-ID')}`;
}

export function MemberCartCheckoutSection({
  userId,
  onCartChanged,
  onCheckoutDone,
  onToast,
}: {
  userId: string;
  onCartChanged: () => void;
  onCheckoutDone: () => void;
  onToast: (msg: string, type?: 'success' | 'error') => void;
}) {
  const [step, setStep] = useState<'cart' | 'checkout'>('cart');
  const [items, setItems] = useState<KoperasiCartItem[]>([]);
  const [cfgPayload, setCfgPayload] = useState<CheckoutConfigPayload | null>(null);

  // Checkout state
  const [paymentMethod, setPaymentMethod] = useState<KoperasiPaymentMethod>('TUNAI');
  const [voucherCode, setVoucherCode] = useState('');
  const [notes, setNotes] = useState('');
  const [proofKey, setProofKey] = useState<string | null>(null);
  const [proofUrl, setProofUrl] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    setItems(loadKoperasiCart(userId));
    fetch('/api/koperasi/cart-checkout', { cache: 'no-store' })
      .then((r) => r.json())
      .then((d) => {
        if (d.paymentConfig) setCfgPayload(d);
      })
      .catch(() => {});
  }, [userId]);

  const updateItems = (next: KoperasiCartItem[]) => {
    setItems(next);
    saveKoperasiCart(userId, next);
    onCartChanged();
  };

  const selectedItems = useMemo(
    () => items.filter((i) => i.selected && i.stock > 0 && i.qty > 0),
    [items]
  );

  const subtotal = useMemo(
    () => selectedItems.reduce((sum, i) => sum + i.price * i.qty, 0),
    [selectedItems]
  );

  const paymentCalc = useMemo(() => {
    if (!cfgPayload) return null;
    return computeKoperasiPayment({
      method: paymentMethod,
      subtotal,
      discountAmount: 0,
      config: cfgPayload.paymentConfig,
      feeTiers: cfgPayload.feeTiers,
    });
  }, [cfgPayload, paymentMethod, subtotal]);

  const uploadProof = async (file: File) => {
    setUploading(true);
    try {
      const fd = new FormData();
      fd.append('file', file);
      const res = await fetch('/api/koperasi/cart-checkout', { method: 'POST', body: fd });
      const data = await res.json();
      if (!res.ok) return onToast(data.error || 'Gagal mengunggah bukti bayar.', 'error');
      setProofKey(data.proofKey);
      setProofUrl(data.proofUrl);
      onToast('Bukti pembayaran berhasil diunggah.', 'success');
    } finally {
      setUploading(false);
    }
  };

  const submitCheckout = async () => {
    if (selectedItems.length === 0) return;
    setSubmitting(true);
    try {
      const res = await fetch('/api/koperasi/cart-checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          items: selectedItems.map((i) => ({ productId: i.productId, qty: i.qty })),
          paymentMethod,
          paymentProofKey: proofKey,
          voucherCode: voucherCode.trim() || null,
          notes,
        }),
      });
      const data = await res.json();
      if (!res.ok) return onToast(data.error || 'Checkout gagal.', 'error');

      // Hapus hanya item yang berhasil di-checkout
      const checkedIds = new Set(selectedItems.map((i) => i.productId));
      const remaining = items.filter((i) => !checkedIds.has(i.productId));
      updateItems(remaining);
      setStep('cart');
      setProofKey(null);
      setProofUrl(null);
      setVoucherCode('');
      setNotes('');
      onToast(data.message || 'Pesanan berhasil dibuat!', 'success');
      onCheckoutDone();
    } finally {
      setSubmitting(false);
    }
  };

  if (items.length === 0) {
    return (
      <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-12 text-center">
        <ShoppingCart className="mx-auto h-10 w-10 text-slate-300" />
        <p className="mt-3 font-bold text-slate-700">Keranjang Belanja Kosong</p>
        <p className="text-xs text-slate-500 mt-1">Tambahkan produk dari katalog untuk mulai berbelanja.</p>
        <Link
          href="/koperasi#produk"
          className="mt-4 inline-flex rounded-xl bg-emerald-600 px-5 py-2 text-xs font-bold text-white hover:bg-emerald-700"
        >
          Lihat Katalog Produk
        </Link>
      </div>
    );
  }

  if (step === 'cart') {
    const allSelected = items.every((i) => i.selected);
    return (
      <div className="grid gap-6 lg:grid-cols-3">
        <div className="lg:col-span-2 space-y-3">
          <div className="flex items-center justify-between rounded-xl border border-slate-200 bg-white px-4 py-3 text-xs">
            <label className="flex items-center gap-2 font-semibold cursor-pointer">
              <input
                type="checkbox"
                checked={allSelected}
                onChange={(e) =>
                  updateItems(items.map((i) => ({ ...i, selected: e.target.checked })))
                }
              />
              Pilih Semua ({items.length})
            </label>
            <button
              type="button"
              onClick={() => {
                if (confirm('Kosongkan seluruh keranjang belanja?')) updateItems([]);
              }}
              className="font-semibold text-rose-600 hover:underline"
            >
              Kosongkan
            </button>
          </div>

          {items.map((item) => (
            <div
              key={item.productId}
              className="flex flex-col sm:flex-row sm:items-center gap-3 rounded-2xl border border-slate-200 bg-white p-4"
            >
              <div className="flex items-center gap-3 flex-1 min-w-0">
                <input
                  type="checkbox"
                  checked={item.selected}
                  onChange={(e) =>
                    updateItems(
                      items.map((x) =>
                        x.productId === item.productId ? { ...x, selected: e.target.checked } : x
                      )
                    )
                  }
                  className="shrink-0"
                />
                <div className="h-14 w-14 sm:h-16 sm:w-16 rounded-xl bg-slate-100 flex items-center justify-center overflow-hidden shrink-0">
                  {item.imageUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={item.imageUrl} alt={item.name} className="h-full w-full object-cover" />
                  ) : (
                    <Package className="h-6 w-6 text-slate-300" />
                  )}
                </div>
                <div className="flex-1 min-w-0">
                  <p className="font-bold text-sm text-slate-900 truncate">{item.name}</p>
                  <p className="text-xs font-extrabold text-emerald-700 mt-0.5">{fmtRp(item.price)}</p>
                  <p className="text-[11px] text-slate-500">Stok tersedia: {item.stock}</p>
                </div>
              </div>
              <div className="flex items-center justify-between sm:justify-end gap-2 pt-2 sm:pt-0 border-t sm:border-t-0 border-slate-100">
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() =>
                      updateItems(
                        items.map((x) =>
                          x.productId === item.productId
                            ? { ...x, qty: Math.max(1, x.qty - 1) }
                            : x
                        )
                      )
                    }
                    className="rounded-lg border border-slate-300 p-1.5 hover:bg-slate-100"
                  >
                    <Minus className="h-3.5 w-3.5" />
                  </button>
                  <span className="w-7 text-center text-xs font-bold">{item.qty}</span>
                  <button
                    type="button"
                    onClick={() =>
                      updateItems(
                        items.map((x) =>
                          x.productId === item.productId
                            ? { ...x, qty: Math.min(x.stock, x.qty + 1) }
                            : x
                        )
                      )
                    }
                    className="rounded-lg border border-slate-300 p-1.5 hover:bg-slate-100"
                  >
                    <Plus className="h-3.5 w-3.5" />
                  </button>
                </div>
                <button
                  type="button"
                  onClick={() => updateItems(items.filter((x) => x.productId !== item.productId))}
                  className="p-1.5 text-rose-500 hover:bg-rose-50 rounded-lg"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>
            </div>
          ))}
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-5 h-fit space-y-4">
          <h3 className="font-bold text-slate-900">Ringkasan Keranjang</h3>
          <div className="space-y-2 text-sm">
            <div className="flex justify-between text-slate-600">
              <span>Item terpilih</span>
              <b>{selectedItems.reduce((s, i) => s + i.qty, 0)} pcs</b>
            </div>
            <div className="flex justify-between text-slate-900 font-bold text-base pt-2 border-t">
              <span>Subtotal</span>
              <span className="text-emerald-700">{fmtRp(subtotal)}</span>
            </div>
          </div>
          <button
            type="button"
            disabled={selectedItems.length === 0}
            onClick={() => setStep('checkout')}
            className="w-full rounded-xl bg-emerald-600 py-3 text-sm font-bold text-white hover:bg-emerald-700 disabled:opacity-50"
          >
            Lanjut ke Checkout
          </button>
        </div>
      </div>
    );
  }

  // STEP CHECKOUT (4 Metode Pembayaran)
  const qrisDisabledByLimit = Boolean(
    cfgPayload && subtotal > cfgPayload.paymentConfig.qris_max_amount
  );

  return (
    <div className="space-y-5">
      <button
        type="button"
        onClick={() => setStep('cart')}
        className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-600 hover:text-emerald-700"
      >
        <ArrowLeft className="h-3.5 w-3.5" />
        Kembali ke Keranjang
      </button>

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="lg:col-span-2 space-y-5">
          {/* Pilihan 4 Metode Pembayaran */}
          <div className="rounded-2xl border border-slate-200 bg-white p-5 space-y-3">
            <h3 className="font-bold text-slate-900 text-sm">Pilih Metode Pembayaran</h3>
            <div className="grid gap-3 sm:grid-cols-2">
              {[
                {
                  id: 'TUNAI' as const,
                  label: 'Tunai ke Kasir',
                  desc: `Biaya layanan ${fmtRp(cfgPayload?.paymentConfig.fee_cash ?? 0)}`,
                  icon: Wallet,
                  enabled: cfgPayload?.paymentConfig.pay_enable_tunai ?? true,
                },
                {
                  id: 'QRIS' as const,
                  label: 'QRIS Koperasi',
                  desc: qrisDisabledByLimit
                    ? `Hanya untuk tagihan ≤ ${fmtRp(cfgPayload?.paymentConfig.qris_max_amount ?? 500000)}`
                    : `Biaya layanan ${cfgPayload?.paymentConfig.fee_qris_percent ?? 1}% • Upload bukti`,
                  icon: QrCode,
                  enabled: (cfgPayload?.paymentConfig.pay_enable_qris ?? true) && !qrisDisabledByLimit,
                },
                {
                  id: 'TRANSFER_BANK' as const,
                  label: 'Transfer Bank',
                  desc: `Biaya layanan ${fmtRp(cfgPayload?.paymentConfig.fee_transfer_flat ?? 2500)} • Upload bukti`,
                  icon: Building2,
                  enabled: cfgPayload?.paymentConfig.pay_enable_transfer ?? true,
                },
                {
                  id: 'SALDO_SUKARELA' as const,
                  label: 'Potong Saldo Simpanan Sukarela',
                  desc: `Saldo: ${fmtRp(cfgPayload?.saldoSukarela ?? 0)} • Langsung Selesai`,
                  icon: PiggyBank,
                  enabled: cfgPayload?.paymentConfig.pay_enable_saldo ?? true,
                },
              ].map((m) => {
                const Icon = m.icon;
                const active = paymentMethod === m.id;
                return (
                  <button
                    key={m.id}
                    type="button"
                    disabled={!m.enabled}
                    onClick={() => setPaymentMethod(m.id)}
                    className={`rounded-xl border p-3.5 text-left transition flex items-start gap-3 disabled:opacity-45 disabled:cursor-not-allowed ${
                      active
                        ? 'border-emerald-600 bg-emerald-50 ring-1 ring-emerald-600'
                        : 'border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    <Icon className={`h-5 w-5 shrink-0 mt-0.5 ${active ? 'text-emerald-700' : 'text-slate-500'}`} />
                    <div>
                      <p className="text-xs font-bold text-slate-900">{m.label}</p>
                      <p className="text-[11px] text-slate-500 mt-0.5">{m.desc}</p>
                    </div>
                  </button>
                );
              })}
            </div>

            {/* Info QRIS / Rekening Bank + Upload Bukti */}
            {(paymentMethod === 'QRIS' || paymentMethod === 'TRANSFER_BANK') && (
              <div className="mt-3 rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-3 text-xs">
                {paymentMethod === 'QRIS' && cfgPayload?.paymentConfig.qris_image_url && (
                  <div className="text-center">
                    <p className="font-bold text-slate-800 mb-2">Scan QRIS Koperasi</p>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={cfgPayload.paymentConfig.qris_image_url}
                      alt="QRIS Koperasi"
                      className="mx-auto max-h-56 rounded-xl border bg-white p-2"
                    />
                  </div>
                )}
                {paymentMethod === 'TRANSFER_BANK' && (
                  <div className="space-y-1.5">
                    <p className="font-bold text-slate-800">Rekening Tujuan Transfer:</p>
                    {(cfgPayload?.paymentConfig.bank_accounts || []).length === 0 ? (
                      <p className="text-amber-700">Rekening bank belum diatur di Pengaturan Koperasi.</p>
                    ) : (
                      cfgPayload!.paymentConfig.bank_accounts.map((b) => (
                        <div key={b.id} className="rounded-lg bg-white border border-slate-200 px-3 py-2">
                          <b>{b.bank_name}</b> — <span className="font-mono">{b.account_number}</span> a.n.{' '}
                          {b.account_holder}
                        </div>
                      ))
                    )}
                  </div>
                )}

                <div className="pt-2 border-t border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <p className="font-bold text-slate-800">Upload Bukti Pembayaran (Wajib)</p>
                    <p className="text-[11px] text-slate-500">JPG / PNG / WebP / PDF maks. 5 MB</p>
                  </div>
                  <label className="cursor-pointer inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-2 text-xs font-bold text-white hover:bg-slate-800">
                    <Upload className="h-3.5 w-3.5" />
                    {uploading ? 'Mengunggah...' : proofKey ? 'Ganti Bukti' : 'Upload Bukti'}
                    <input
                      type="file"
                      accept="image/jpeg,image/png,image/webp,application/pdf"
                      className="hidden"
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (f) uploadProof(f);
                      }}
                    />
                  </label>
                </div>
                {proofUrl && (
                  <p className="text-emerald-700 font-semibold flex items-center gap-1">
                    <CheckCircle2 className="h-4 w-4" /> Bukti terunggah aman ke R2 Koperasi.
                  </p>
                )}
              </div>
            )}
          </div>

          {/* Voucher & Catatan */}
          <div className="rounded-2xl border border-slate-200 bg-white p-5 space-y-3 text-sm">
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">
                  Kode Voucher (Opsional)
                </label>
                <input
                  value={voucherCode}
                  onChange={(e) => setVoucherCode(e.target.value.toUpperCase())}
                  placeholder="Contoh: KOPDISC10"
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">
                  Catatan untuk Kasir (Opsional)
                </label>
                <input
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Misal: diambil jam istirahat"
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs"
                />
              </div>
            </div>
          </div>
        </div>

        {/* Ringkasan Checkout */}
        <div className="rounded-2xl border border-slate-200 bg-white p-5 h-fit space-y-4">
          <h3 className="font-bold text-slate-900 flex items-center gap-2">
            <CreditCard className="h-4 w-4 text-emerald-600" />
            Rincian Pembayaran
          </h3>

          {paymentCalc && !paymentCalc.ok && (
            <div className="rounded-xl bg-rose-50 border border-rose-200 p-3 text-xs text-rose-700">
              {paymentCalc.error}
            </div>
          )}

          {paymentCalc && paymentCalc.ok && (
            <div className="space-y-2 text-xs">
              <div className="flex justify-between text-slate-600">
                <span>Tagihan Belanja</span>
                <b>{fmtRp(paymentCalc.breakdown.netBillAmount)}</b>
              </div>
              {paymentCalc.breakdown.serviceFee > 0 && (
                <div className="flex justify-between text-slate-600">
                  <span>Biaya Layanan ({paymentMethod})</span>
                  <b>{fmtRp(paymentCalc.breakdown.serviceFee)}</b>
                </div>
              )}
              {paymentMethod === 'SALDO_SUKARELA' && (
                <div className="rounded-xl bg-emerald-50 border border-emerald-200 p-3 space-y-1 text-[11px] text-emerald-900">
                  <div className="flex justify-between">
                    <span>Penarikan Saldo (kelipatan Rp 1.000)</span>
                    <b>{fmtRp(paymentCalc.breakdown.withdrawalGrossAmount || 0)}</b>
                  </div>
                  <div className="flex justify-between">
                    <span>Biaya Tarik ({paymentCalc.breakdown.withdrawalFeePercentage}%)</span>
                    <b>{fmtRp(paymentCalc.breakdown.withdrawalFeeAmount || 0)}</b>
                  </div>
                  {(paymentCalc.breakdown.withdrawalChangeAmount || 0) > 0 && (
                    <div className="flex justify-between text-emerald-700 font-bold">
                      <span>Kembalian Otomatis ke Saldo</span>
                      <span>+{fmtRp(paymentCalc.breakdown.withdrawalChangeAmount || 0)}</span>
                    </div>
                  )}
                </div>
              )}
              <div className="flex justify-between text-base font-extrabold text-slate-900 pt-2 border-t">
                <span>Grand Total</span>
                <span className="text-emerald-700">{fmtRp(paymentCalc.breakdown.grandTotal)}</span>
              </div>
            </div>
          )}

          <button
            type="button"
            disabled={
              submitting ||
              !paymentCalc?.ok ||
              (paymentCalc.breakdown.requiresProofUpload && !proofKey)
            }
            onClick={submitCheckout}
            className="w-full rounded-xl bg-emerald-600 py-3 text-sm font-bold text-white hover:bg-emerald-700 disabled:opacity-50"
          >
            {submitting
              ? 'Memproses Pesanan...'
              : paymentMethod === 'SALDO_SUKARELA'
                ? 'Bayar Sekarang & Selesaikan'
                : 'Konfirmasi & Buat Pesanan'}
          </button>
        </div>
      </div>
    </div>
  );
}
