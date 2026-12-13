'use client';

import type { FormEvent } from 'react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AlertCircle, Loader2, RotateCcw, Search } from 'lucide-react';
import { PpdbRegistrationCard, RegistrationCardData } from '@/components/ppdb/registration-card';
import { mapRegistrationRecordToCard } from '../ppdb/types';
import { INPUT_CLASS } from './types';

interface MutasiStatusSectionProps {
  checkCode: string;
  autoLookupCode?: string | null;
  onAutoLookupHandled?: () => void;
  onCheckCodeChange: (code: string) => void;
}

export function MutasiStatusSection({
  checkCode,
  autoLookupCode,
  onAutoLookupHandled,
  onCheckCodeChange,
}: MutasiStatusSectionProps) {
  const [checking, setChecking] = useState(false);
  const [checkError, setCheckError] = useState<string | null>(null);
  const [checkCard, setCheckCard] = useState<RegistrationCardData | null>(null);
  const checkAbortRef = useRef<AbortController | null>(null);

  const runLookup = useCallback(async (rawCode: string) => {
    const normalizedCode = rawCode.trim().toUpperCase();
    if (!normalizedCode) {
      checkAbortRef.current?.abort();
      setCheckError('Masukkan nomor pendaftaran mutasi Anda terlebih dahulu.');
      setCheckCard(null);
      return;
    }

    checkAbortRef.current?.abort();
    const controller = new AbortController();
    checkAbortRef.current = controller;

    setChecking(true);
    setCheckError(null);
    setCheckCard(null);

    try {
      const res = await fetch(`/api/ppdb?code=${encodeURIComponent(normalizedCode)}`, {
        signal: controller.signal,
        cache: 'no-store',
      });
      const data = await res.json().catch(() => ({}));
      if (controller.signal.aborted) return;
      if (!res.ok || !data.registration) {
        setCheckError(
          data.error ||
            (res.status === 429
              ? 'Terlalu banyak permintaan cek status. Silakan tunggu sebentar lalu coba lagi.'
              : 'Nomor pendaftaran tidak ditemukan.')
        );
      } else {
        setCheckCard(mapRegistrationRecordToCard(data.registration));
      }
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') return;
      if (!controller.signal.aborted) {
        setCheckError('Gagal terhubung ke server. Periksa koneksi internet Anda.');
      }
    } finally {
      if (!controller.signal.aborted) {
        setChecking(false);
      }
    }
  }, []);

  useEffect(() => {
    return () => {
      checkAbortRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    if (!autoLookupCode) return;
    let cancelled = false;
    queueMicrotask(() => {
      if (cancelled) return;
      onAutoLookupHandled?.();
      void runLookup(autoLookupCode);
    });
    return () => {
      cancelled = true;
    };
  }, [autoLookupCode, onAutoLookupHandled, runLookup]);

  async function handleCheckStatus(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    await runLookup(checkCode);
  }

  return (
    <div className="space-y-5">
      <form
        onSubmit={handleCheckStatus}
        className="flex flex-col sm:flex-row gap-2.5 print:hidden"
      >
        <input
          type="text"
          aria-label="Nomor Pendaftaran Mutasi Masuk"
          value={checkCode}
          onChange={(e) => onCheckCodeChange(e.target.value)}
          placeholder="Masukkan Nomor Pendaftaran (contoh: MUTASI-2026-12345)"
          className={`${INPUT_CLASS} flex-1 min-w-0 font-mono uppercase placeholder:normal-case placeholder:font-sans`}
        />
        <button
          type="submit"
          disabled={checking}
          className="min-h-[42px] bg-emerald-600 hover:bg-emerald-700 disabled:bg-emerald-400 text-white px-5 py-2.5 rounded-xl text-sm font-semibold inline-flex items-center justify-center gap-2 transition shrink-0"
        >
          {checking ? <Loader2 className="w-4 h-4 animate-spin" /> : <Search className="w-4 h-4" />}
          <span>Cek Status</span>
        </button>
      </form>

      {checkError && (
        <div
          role="alert"
          className="p-4 rounded-2xl bg-rose-50 border border-rose-200 text-rose-700 text-xs sm:text-sm flex items-start gap-2.5"
        >
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{checkError}</span>
        </div>
      )}

      {!checkCard && !checkError && !checking && (
        <div className="p-6 rounded-2xl bg-slate-50 border border-dashed border-slate-300 text-center space-y-1.5">
          <p className="text-xs sm:text-sm font-semibold text-slate-700">
            Cek Status Pengajuan Mutasi &amp; Cetak Ulang Kartu Bukti
          </p>
          <p className="text-xs text-slate-500">
            Masukkan nomor pendaftaran mutasi (contoh: MUTASI-2026-xxxxx) untuk memantau verifikasi
            berkas.
          </p>
        </div>
      )}

      {checkCard && (
        <div className="space-y-4">
          <div className="flex justify-end print:hidden">
            <button
              type="button"
              onClick={() => {
                checkAbortRef.current?.abort();
                setChecking(false);
                setCheckCard(null);
                onCheckCodeChange('');
                setCheckError(null);
              }}
              className="min-h-[40px] px-3.5 py-2 rounded-xl inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 hover:text-emerald-700 hover:bg-emerald-50/70 transition"
            >
              <RotateCcw className="w-3.5 h-3.5" /> Cari Nomor Lain
            </button>
          </div>
          <PpdbRegistrationCard data={checkCard} />
        </div>
      )}
    </div>
  );
}
