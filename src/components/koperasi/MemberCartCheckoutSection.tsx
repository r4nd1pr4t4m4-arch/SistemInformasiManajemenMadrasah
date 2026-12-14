'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  AlertCircle,
  ArrowLeft,
  Building2,
  CheckCircle2,
  CreditCard,
  Loader2,
  Minus,
  Package,
  PiggyBank,
  Plus,
  QrCode,
  RefreshCw,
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
import {
  KoperasiLightboxImage,
  KoperasiPaymentProofLink,
} from '@/components/koperasi/KoperasiLightboxImage';
import { buildProductLightboxSlides } from '@/lib/koperasi/media-utils';
import { useFocusTrap } from '@/lib/hooks/use-focus-trap';

interface CheckoutConfigPayload {
  paymentConfig: PaymentFeeConfig & {
    qris_image_url: string;
    bank_accounts: KoperasiBankAccount[];
  };
  feeTiers: SavingsFeeTier[];
  saldoSukarela: number;
}

const ALLOWED_PROOF_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'application/pdf']);
const MAX_PROOF_BYTES = 5 * 1024 * 1024;

function fmtRp(n: number): string {
  return `Rp ${Number(Number.isFinite(n) ? n : 0).toLocaleString('id-ID')}`;
}

async function parseJsonSafe<T = Record<string, unknown>>(res: Response): Promise<T | null> {
  try {
    return (await res.json()) as T;
  } catch {
    return null;
  }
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
  const router = useRouter();
  const [step, setStep] = useState<'cart' | 'checkout'>('cart');
  const [items, setItems] = useState<KoperasiCartItem[]>(() => loadKoperasiCart(userId));
  const [cfgPayload, setCfgPayload] = useState<CheckoutConfigPayload | null>(null);
  const [cfgLoading, setCfgLoading] = useState(true);
  const [cfgError, setCfgError] = useState<string | null>(null);

  // Checkout state
  const [selectedMethod, setSelectedMethod] = useState<KoperasiPaymentMethod>('TUNAI');
  const [voucherCode, setVoucherCode] = useState('');
  const [notes, setNotes] = useState('');
  const [proofKey, setProofKey] = useState<string | null>(null);
  const [proofUrl, setProofUrl] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  // Modal konfirmasi kosongkan keranjang (pengganti window.confirm)
  const [clearModalOpen, setClearModalOpen] = useState(false);
  const [brokenImages, setBrokenImages] = useState<Record<string, true>>({});
  const [brokenQris, setBrokenQris] = useState(false);

  const clearModalRef = useRef<HTMLDivElement | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const uploadingRef = useRef(false);
  const submittingRef = useRef(false);

  useFocusTrap(clearModalRef, clearModalOpen);

  // Body scroll lock & Escape untuk Modal Konfirmasi Kosongkan Keranjang
  useEffect(() => {
    if (!clearModalOpen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setClearModalOpen(false);
      }
    };
    document.addEventListener('keydown', onKeyDown);

    return () => {
      document.body.style.overflow = prevOverflow;
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [clearModalOpen]);

  const handleAuthExpired = useCallback(
    (status: number): boolean => {
      if (status === 401 || status === 403) {
        onToast('Sesi Koperasi Anda telah berakhir. Silakan masuk kembali.', 'error');
        router.replace('/koperasi/login?expired=1');
        return true;
      }
      return false;
    },
    [onToast, router]
  );

  const fetchCheckoutConfig = useCallback(async () => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const res = await fetch('/api/koperasi/cart-checkout', {
        cache: 'no-store',
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      if (handleAuthExpired(res.status)) return;

      const data = await parseJsonSafe<CheckoutConfigPayload & { error?: string }>(res);
      if (controller.signal.aborted) return;

      if (!res.ok || !data?.paymentConfig) {
        setCfgError(data?.error || 'Gagal memuat konfigurasi metode pembayaran.');
        return;
      }

      setCfgPayload(data);
      setCfgError(null);
      setBrokenQris(false);
    } catch (err) {
      if ((err as { name?: string })?.name === 'AbortError') return;
      setCfgError('Gagal terhubung ke server saat memuat konfigurasi pembayaran.');
    } finally {
      if (!controller.signal.aborted) {
        setCfgLoading(false);
      }
    }
  }, [handleAuthExpired]);

  const handleRetryConfig = useCallback(() => {
    setCfgLoading(true);
    setCfgError(null);
    void fetchCheckoutConfig();
  }, [fetchCheckoutConfig]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setItems(loadKoperasiCart(userId));
      void fetchCheckoutConfig();
    }, 0);
    return () => {
      window.clearTimeout(timer);
      abortRef.current?.abort();
    };
  }, [userId, fetchCheckoutConfig]);

  const updateItems = useCallback(
    (next: KoperasiCartItem[]) => {
      setItems(next);
      saveKoperasiCart(userId, next);
      onCartChanged();
    },
    [userId, onCartChanged]
  );

  const selectedItems = useMemo(
    () => items.filter((i) => i.selected && i.stock > 0 && i.qty > 0),
    [items]
  );

  const subtotal = useMemo(
    () => selectedItems.reduce((sum, i) => sum + i.price * i.qty, 0),
    [selectedItems]
  );

  const qrisDisabledByLimit = Boolean(
    cfgPayload && subtotal > cfgPayload.paymentConfig.qris_max_amount
  );

  const paymentOptions = useMemo(
    () => [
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
    ],
    [cfgPayload, qrisDisabledByLimit]
  );

  // Otomatis jatuh ke metode pertama yang aktif jika metode pilihan dinonaktifkan / melebihi batas QRIS
  const paymentMethod: KoperasiPaymentMethod = useMemo(() => {
    const currentOpt = paymentOptions.find((m) => m.id === selectedMethod);
    if (currentOpt?.enabled) return selectedMethod;
    const firstEnabled = paymentOptions.find((m) => m.enabled);
    return firstEnabled ? firstEnabled.id : selectedMethod;
  }, [paymentOptions, selectedMethod]);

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

  const saldoInsufficient = Boolean(
    paymentMethod === 'SALDO_SUKARELA' &&
      cfgPayload &&
      paymentCalc?.ok &&
      (paymentCalc.breakdown.withdrawalGrossAmount || paymentCalc.breakdown.grandTotal) >
        cfgPayload.saldoSukarela
  );

  const uploadProof = async (file: File) => {
    if (uploadingRef.current) return;
    if (file.size <= 0) {
      onToast('File bukti pembayaran tidak boleh kosong.', 'error');
      return;
    }
    if (!ALLOWED_PROOF_TYPES.has(file.type)) {
      onToast('Bukti bayar harus berformat JPG, PNG, WebP, atau PDF.', 'error');
      return;
    }
    if (file.size > MAX_PROOF_BYTES) {
      onToast('Ukuran file bukti bayar maksimal 5 MB.', 'error');
      return;
    }

    uploadingRef.current = true;
    setUploading(true);
    try {
      const fd = new FormData();
      fd.append('file', file);
      const res = await fetch('/api/koperasi/cart-checkout', { method: 'POST', body: fd });
      if (handleAuthExpired(res.status)) return;

      const data = await parseJsonSafe<{
        ok?: boolean;
        proofKey?: string;
        proofUrl?: string;
        error?: string;
      }>(res);
      if (!res.ok || !data?.proofKey) {
        onToast(data?.error || 'Gagal mengunggah bukti bayar.', 'error');
        return;
      }
      setProofKey(data.proofKey);
      setProofUrl(data.proofUrl || null);
      onToast('Bukti pembayaran berhasil diunggah.', 'success');
    } catch {
      onToast('Gagal terhubung ke server saat mengunggah bukti pembayaran.', 'error');
    } finally {
      uploadingRef.current = false;
      setUploading(false);
    }
  };

  const submitCheckout = async () => {
    if (submittingRef.current || uploadingRef.current) return;
    if (!userId || selectedItems.length === 0) return;
    if (!paymentCalc?.ok) {
      onToast(paymentCalc?.error || 'Konfigurasi pembayaran belum siap.', 'error');
      return;
    }
    if (paymentCalc.breakdown.requiresProofUpload && !proofKey) {
      onToast('Bukti pembayaran wajib diunggah terlebih dahulu.', 'error');
      return;
    }
    if (saldoInsufficient) {
      onToast('Saldo simpanan sukarela tidak mencukupi untuk transaksi ini.', 'error');
      return;
    }

    submittingRef.current = true;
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
          notes: notes.trim(),
        }),
      });
      if (handleAuthExpired(res.status)) return;

      const data = await parseJsonSafe<{ ok?: boolean; message?: string; error?: string }>(res);
      if (!res.ok || !data) {
        onToast(data?.error || 'Checkout gagal. Silakan periksa kembali pesanan Anda.', 'error');
        return;
      }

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
    } catch {
      onToast('Gagal terhubung ke server saat memproses checkout.', 'error');
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  };

  if (items.length === 0) {
    return (
      <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-10 sm:p-12 text-center">
        <ShoppingCart className="mx-auto h-10 w-10 text-slate-300" aria-hidden="true" />
        <p className="mt-3 font-bold text-slate-800">Keranjang Belanja Kosong</p>
        <p className="text-xs text-slate-500 mt-1">
          Tambahkan produk dari katalog untuk mulai berbelanja.
        </p>
        <Link
          href="/koperasi#produk"
          className="mt-4 inline-flex min-h-[44px] items-center justify-center rounded-xl bg-emerald-600 px-5 py-2.5 text-xs font-bold text-white hover:bg-emerald-700 transition"
        >
          Lihat Katalog Produk
        </Link>
      </div>
    );
  }

  if (step === 'cart') {
    const allSelected = items.every((i) => i.selected);
    return (
      <>
        <div className="min-w-0 grid gap-6 lg:grid-cols-3">
          <div className="lg:col-span-2 min-w-0 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white px-4 py-3 text-xs text-slate-900">
              <label className="flex min-h-[36px] items-center gap-2.5 font-semibold cursor-pointer">
                <input
                  type="checkbox"
                  checked={allSelected}
                  onChange={(e) =>
                    updateItems(items.map((i) => ({ ...i, selected: e.target.checked })))
                  }
                  className="h-4 w-4 rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
                />
                <span>Pilih Semua ({items.length})</span>
              </label>
              <button
                type="button"
                onClick={() => setClearModalOpen(true)}
                className="min-h-[36px] rounded-lg px-2.5 py-1 font-semibold text-rose-600 hover:bg-rose-50 transition"
              >
                Kosongkan Keranjang
              </button>
            </div>

            {items.map((item) => {
              const imgBroken = Boolean(brokenImages[item.productId]);
              return (
                <div
                  key={item.productId}
                  className="flex flex-col sm:flex-row sm:items-center gap-3 rounded-2xl border border-slate-200 bg-white p-4 text-slate-900 shadow-2xs"
                >
                  <div className="flex items-center gap-3 flex-1 min-w-0">
                    <input
                      type="checkbox"
                      aria-label={`Pilih ${item.name}`}
                      checked={item.selected}
                      onChange={(e) =>
                        updateItems(
                          items.map((x) =>
                            x.productId === item.productId
                              ? { ...x, selected: e.target.checked }
                              : x
                          )
                        )
                      }
                      className="h-4 w-4 shrink-0 rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
                    />
                    <div className="h-14 w-14 sm:h-16 sm:w-16 rounded-xl bg-slate-100 flex items-center justify-center overflow-hidden shrink-0">
                      {(() => {
                        const urls =
                          Array.isArray(item.imageUrls) && item.imageUrls.length > 0
                            ? item.imageUrls
                            : item.imageUrl
                              ? [item.imageUrl]
                              : [];
                        const slides = buildProductLightboxSlides({
                          name: item.name,
                          priceLabel: fmtRp(item.price),
                          imageUrls: urls,
                        });
                        return urls.length > 0 && !imgBroken ? (
                          <KoperasiLightboxImage
                            src={urls[0]}
                            slides={slides}
                            alt={item.name}
                            title={item.name}
                            compact
                            photoCount={0}
                            onError={() =>
                              setBrokenImages((prev) =>
                                prev[item.productId] ? prev : { ...prev, [item.productId]: true }
                              )
                            }
                            className="h-full w-full overflow-hidden"
                            imgClassName="h-full w-full object-cover"
                            fallback={<Package className="h-6 w-6 text-slate-300" aria-hidden="true" />}
                          />
                        ) : (
                          <Package className="h-6 w-6 text-slate-300" aria-hidden="true" />
                        );
                      })()}
                    </div>
                    <div className="flex-1 min-w-0">
                      <p className="font-bold text-sm text-slate-900 truncate">{item.name}</p>
                      <p className="text-xs font-extrabold text-emerald-700 mt-0.5">
                        {fmtRp(item.price)}
                      </p>
                      <p className="text-[11px] text-slate-500">
                        {item.stock <= 0 ? (
                          <span className="font-semibold text-rose-600">Stok habis</span>
                        ) : (
                          `Stok tersedia: ${item.stock}`
                        )}
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center justify-between sm:justify-end gap-2 pt-2 sm:pt-0 border-t sm:border-t-0 border-slate-100">
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={item.qty <= 1}
                        aria-label={`Kurangi jumlah ${item.name}`}
                        onClick={() =>
                          updateItems(
                            items.map((x) =>
                              x.productId === item.productId
                                ? { ...x, qty: Math.max(1, x.qty - 1) }
                                : x
                            )
                          )
                        }
                        className="inline-flex h-10 w-10 items-center justify-center rounded-xl border border-slate-300 hover:bg-slate-100 disabled:opacity-40 transition"
                      >
                        <Minus className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                      <span className="w-8 text-center text-xs font-bold">{item.qty}</span>
                      <button
                        type="button"
                        disabled={item.qty >= item.stock}
                        aria-label={`Tambah jumlah ${item.name}`}
                        onClick={() =>
                          updateItems(
                            items.map((x) =>
                              x.productId === item.productId
                                ? { ...x, qty: Math.min(x.stock, x.qty + 1) }
                                : x
                            )
                          )
                        }
                        className="inline-flex h-10 w-10 items-center justify-center rounded-xl border border-slate-300 hover:bg-slate-100 disabled:opacity-40 transition"
                      >
                        <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    </div>
                    <button
                      type="button"
                      aria-label={`Hapus ${item.name} dari keranjang`}
                      onClick={() => updateItems(items.filter((x) => x.productId !== item.productId))}
                      className="inline-flex h-10 w-10 items-center justify-center text-rose-500 hover:bg-rose-50 rounded-xl transition"
                    >
                      <Trash2 className="h-4 w-4" aria-hidden="true" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>

          <div className="rounded-2xl border border-slate-200 bg-white p-5 h-fit space-y-4 text-slate-900 shadow-2xs">
            <h3 className="font-bold text-slate-900">Ringkasan Keranjang</h3>
            <div className="space-y-2 text-sm">
              <div className="flex justify-between text-slate-600">
                <span>Item terpilih</span>
                <b>{selectedItems.reduce((s, i) => s + i.qty, 0)} pcs</b>
              </div>
              <div className="flex justify-between text-slate-900 font-bold text-base pt-2 border-t border-slate-100">
                <span>Subtotal</span>
                <span className="text-emerald-700">{fmtRp(subtotal)}</span>
              </div>
            </div>
            <button
              type="button"
              disabled={selectedItems.length === 0}
              onClick={() => setStep('checkout')}
              className="w-full min-h-[46px] rounded-xl bg-emerald-600 py-3 text-sm font-bold text-white hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 transition"
            >
              Lanjut ke Checkout
            </button>
          </div>
        </div>

        {/* Modal Konfirmasi Kosongkan Keranjang */}
        {clearModalOpen && (
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="koperasi-clear-cart-title"
            onClick={(e) => {
              if (e.target === e.currentTarget) setClearModalOpen(false);
            }}
            className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-900/60 backdrop-blur-[1px] p-4"
          >
            <div
              ref={clearModalRef}
              className="w-full max-w-sm max-h-[90dvh] overflow-y-auto rounded-2xl border border-slate-200 bg-white p-6 text-slate-900 shadow-2xl space-y-4"
            >
              <div className="flex items-start gap-3">
                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-rose-100 text-rose-600 shrink-0">
                  <Trash2 className="h-5 w-5" aria-hidden="true" />
                </div>
                <div className="min-w-0">
                  <h2 id="koperasi-clear-cart-title" className="text-sm font-bold text-slate-900">
                    Kosongkan Seluruh Keranjang?
                  </h2>
                  <p className="mt-1 text-xs text-slate-600 leading-relaxed">
                    Semua {items.length} produk di keranjang Anda akan dihapus. Aksi ini tidak dapat dibatalkan.
                  </p>
                </div>
              </div>
              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  data-autofocus="true"
                  onClick={() => setClearModalOpen(false)}
                  className="min-h-[42px] rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 transition"
                >
                  Batal
                </button>
                <button
                  type="button"
                  onClick={() => {
                    updateItems([]);
                    setClearModalOpen(false);
                    onToast('Keranjang belanja telah dikosongkan.', 'success');
                  }}
                  className="min-h-[42px] rounded-xl bg-rose-600 px-4 py-2 text-xs font-bold text-white hover:bg-rose-700 transition"
                >
                  Ya, Kosongkan
                </button>
              </div>
            </div>
          </div>
        )}
      </>
    );
  }

  // STEP CHECKOUT (4 Metode Pembayaran)
  return (
    <div className="min-w-0 space-y-5">
      <button
        type="button"
        disabled={submitting}
        onClick={() => setStep('cart')}
        className="inline-flex min-h-[38px] items-center gap-1.5 text-xs font-bold text-slate-600 hover:text-emerald-700 disabled:opacity-50"
      >
        <ArrowLeft className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        <span>Kembali ke Keranjang</span>
      </button>

      {cfgError && (
        <div
          role="alert"
          className="rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-medium text-rose-800 flex flex-wrap items-center justify-between gap-2"
        >
          <span className="flex items-center gap-2 min-w-0">
            <AlertCircle className="h-4 w-4 text-rose-600 shrink-0" aria-hidden="true" />
            <span className="break-words">{cfgError}</span>
          </span>
          <button
            type="button"
            disabled={cfgLoading}
            onClick={handleRetryConfig}
            className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl bg-rose-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-rose-700 disabled:opacity-60 shrink-0"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${cfgLoading ? 'animate-spin' : ''}`} />
            Coba Lagi
          </button>
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="lg:col-span-2 min-w-0 space-y-5">
          {/* Pilihan 4 Metode Pembayaran */}
          <div className="rounded-2xl border border-slate-200 bg-white p-5 space-y-3 text-slate-900 shadow-2xs">
            <h3 className="font-bold text-slate-900 text-sm">Pilih Metode Pembayaran</h3>
            {cfgLoading && !cfgPayload ? (
              <div className="grid gap-3 sm:grid-cols-2">
                {[1, 2, 3, 4].map((i) => (
                  <div key={i} className="h-20 animate-pulse rounded-xl bg-slate-100" />
                ))}
              </div>
            ) : (
              <div className="grid gap-3 sm:grid-cols-2">
                {paymentOptions.map((m) => {
                  const Icon = m.icon;
                  const active = paymentMethod === m.id;
                  return (
                    <button
                      key={m.id}
                      type="button"
                      disabled={!m.enabled || submitting}
                      aria-pressed={active}
                      onClick={() => setSelectedMethod(m.id)}
                      className={`min-h-[68px] rounded-xl border p-3.5 text-left transition flex items-start gap-3 disabled:opacity-45 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 ${
                        active
                          ? 'border-emerald-600 bg-emerald-50 ring-1 ring-emerald-600'
                          : 'border-slate-200 hover:bg-slate-50'
                      }`}
                    >
                      <Icon
                        className={`h-5 w-5 shrink-0 mt-0.5 ${
                          active ? 'text-emerald-700' : 'text-slate-500'
                        }`}
                        aria-hidden="true"
                      />
                      <div className="min-w-0">
                        <p className="text-xs font-bold text-slate-900">{m.label}</p>
                        <p className="text-[11px] text-slate-500 mt-0.5 break-words">{m.desc}</p>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}

            {/* Info QRIS / Rekening Bank + Upload Bukti */}
            {(paymentMethod === 'QRIS' || paymentMethod === 'TRANSFER_BANK') && (
              <div className="mt-3 rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-3 text-xs">
                {paymentMethod === 'QRIS' &&
                  cfgPayload?.paymentConfig.qris_image_url &&
                  !brokenQris && (
                    <div className="text-center">
                      <p className="font-bold text-slate-800 mb-2">Scan QRIS Koperasi</p>
                      <div className="mx-auto inline-block overflow-hidden rounded-xl border bg-white p-2">
                        <KoperasiLightboxImage
                          src={cfgPayload.paymentConfig.qris_image_url}
                          alt="QRIS Koperasi"
                          title="QRIS Koperasi"
                          subtitle="Klik untuk memperbesar atau mengunduh kode QRIS"
                          downloadFileName="qris-koperasi"
                          onError={() => setBrokenQris(true)}
                          className="inline-block overflow-hidden rounded-lg"
                          imgClassName="max-h-56 w-auto object-contain"
                        />
                      </div>
                    </div>
                  )}
                {paymentMethod === 'TRANSFER_BANK' && (
                  <div className="space-y-1.5">
                    <p className="font-bold text-slate-800">Rekening Tujuan Transfer:</p>
                    {(cfgPayload?.paymentConfig.bank_accounts || []).length === 0 ? (
                      <p className="text-amber-700">
                        Rekening bank belum diatur di Pengaturan Koperasi.
                      </p>
                    ) : (
                      cfgPayload!.paymentConfig.bank_accounts.map((b) => (
                        <div
                          key={b.id}
                          className="rounded-lg bg-white border border-slate-200 px-3 py-2 break-words"
                        >
                          <b>{b.bank_name}</b> — <span className="font-mono">{b.account_number}</span>{' '}
                          a.n. {b.account_holder}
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
                  <label
                    className={`inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl bg-slate-900 px-4 py-2 text-xs font-bold text-white hover:bg-slate-800 transition ${
                      uploading || submitting ? 'opacity-60 pointer-events-none' : 'cursor-pointer'
                    }`}
                  >
                    {uploading ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                    ) : (
                      <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                    )}
                    <span>
                      {uploading ? 'Mengunggah...' : proofKey ? 'Ganti Bukti' : 'Upload Bukti'}
                    </span>
                    <input
                      type="file"
                      disabled={uploading || submitting}
                      accept="image/jpeg,image/png,image/webp,application/pdf"
                      className="hidden"
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        e.target.value = '';
                        if (f) void uploadProof(f);
                      }}
                    />
                  </label>
                </div>
                {proofUrl && (
                  <p className="text-emerald-700 font-semibold flex flex-wrap items-center gap-1.5">
                    <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
                    <span>Bukti terunggah aman ke R2 Koperasi.</span>
                    <KoperasiPaymentProofLink
                      url={proofUrl}
                      title="Bukti Pembayaran Checkout"
                      subtitle={`Metode: ${paymentMethod.replace(/_/g, ' ')}`}
                      label="Lihat bukti"
                      className="inline-flex items-center gap-1 underline text-emerald-800 ml-1"
                    />
                  </p>
                )}
              </div>
            )}
          </div>

          {/* Voucher & Catatan */}
          <div className="rounded-2xl border border-slate-200 bg-white p-5 space-y-3 text-sm text-slate-900 shadow-2xs">
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label
                  htmlFor="koperasi-checkout-voucher"
                  className="block text-xs font-semibold text-slate-600 mb-1.5"
                >
                  Kode Voucher (Opsional)
                </label>
                <input
                  id="koperasi-checkout-voucher"
                  disabled={submitting}
                  maxLength={60}
                  value={voucherCode}
                  onChange={(e) => setVoucherCode(e.target.value.toUpperCase())}
                  placeholder="Contoh: KOPDISC10"
                  className="w-full min-h-[44px] rounded-xl border border-slate-300 px-3 py-2 text-xs font-mono focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20 disabled:opacity-60"
                />
              </div>
              <div>
                <label
                  htmlFor="koperasi-checkout-notes"
                  className="block text-xs font-semibold text-slate-600 mb-1.5"
                >
                  Catatan untuk Kasir (Opsional)
                </label>
                <input
                  id="koperasi-checkout-notes"
                  disabled={submitting}
                  maxLength={500}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Misal: diambil jam istirahat"
                  className="w-full min-h-[44px] rounded-xl border border-slate-300 px-3 py-2 text-xs focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20 disabled:opacity-60"
                />
              </div>
            </div>
          </div>
        </div>

        {/* Ringkasan Checkout */}
        <div className="rounded-2xl border border-slate-200 bg-white p-5 h-fit space-y-4 text-slate-900 shadow-2xs">
          <h3 className="font-bold text-slate-900 flex items-center gap-2">
            <CreditCard className="h-4 w-4 text-emerald-600 shrink-0" aria-hidden="true" />
            <span>Rincian Pembayaran</span>
          </h3>

          {paymentCalc && !paymentCalc.ok && (
            <div
              role="alert"
              className="rounded-xl bg-rose-50 border border-rose-200 p-3 text-xs text-rose-700"
            >
              {paymentCalc.error}
            </div>
          )}

          {saldoInsufficient && (
            <div
              role="alert"
              className="rounded-xl bg-amber-50 border border-amber-200 p-3 text-xs text-amber-900"
            >
              Saldo simpanan sukarela Anda ({fmtRp(cfgPayload?.saldoSukarela ?? 0)}) belum mencukupi untuk total penarikan ini. Pilih metode pembayaran lain.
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
                  <div className="flex justify-between gap-2">
                    <span>Penarikan Saldo (kelipatan Rp 1.000)</span>
                    <b className="shrink-0">
                      {fmtRp(paymentCalc.breakdown.withdrawalGrossAmount || 0)}
                    </b>
                  </div>
                  <div className="flex justify-between gap-2">
                    <span>Biaya Tarik ({paymentCalc.breakdown.withdrawalFeePercentage}%)</span>
                    <b className="shrink-0">
                      {fmtRp(paymentCalc.breakdown.withdrawalFeeAmount || 0)}
                    </b>
                  </div>
                  {(paymentCalc.breakdown.withdrawalChangeAmount || 0) > 0 && (
                    <div className="flex justify-between gap-2 text-emerald-700 font-bold">
                      <span>Kembalian Otomatis ke Saldo</span>
                      <span className="shrink-0">
                        +{fmtRp(paymentCalc.breakdown.withdrawalChangeAmount || 0)}
                      </span>
                    </div>
                  )}
                </div>
              )}
              <div className="flex justify-between text-base font-extrabold text-slate-900 pt-2 border-t border-slate-100">
                <span>Grand Total</span>
                <span className="text-emerald-700">{fmtRp(paymentCalc.breakdown.grandTotal)}</span>
              </div>
            </div>
          )}

          <button
            type="button"
            disabled={
              submitting ||
              uploading ||
              !paymentCalc?.ok ||
              saldoInsufficient ||
              (paymentCalc.breakdown.requiresProofUpload && !proofKey)
            }
            onClick={() => void submitCheckout()}
            className="inline-flex min-h-[46px] w-full items-center justify-center gap-2 rounded-xl bg-emerald-600 px-4 py-3 text-sm font-bold text-white hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 transition"
          >
            {submitting && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
            <span>
              {submitting
                ? 'Memproses Pesanan...'
                : paymentMethod === 'SALDO_SUKARELA'
                  ? 'Bayar Sekarang & Selesaikan'
                  : 'Konfirmasi & Buat Pesanan'}
            </span>
          </button>
        </div>
      </div>
    </div>
  );
}
