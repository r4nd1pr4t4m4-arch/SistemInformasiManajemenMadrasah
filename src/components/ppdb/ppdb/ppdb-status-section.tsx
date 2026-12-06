'use client';

import { useId, useState, type FormEvent } from 'react';
import { AlertCircle, CheckCircle2, Loader2, RotateCcw, Search, Upload } from 'lucide-react';
import {
  PpdbRegistrationCard,
  type RegistrationCardData,
} from '@/components/ppdb/registration-card';
import { INPUT_CLASS } from './types';

interface PpdbRevisionFormProps {
  registrationNumber: string;
  onSuccess: (message: string, newDocLabel: string) => void;
}

function PpdbRevisionForm({ registrationNumber, onSuccess }: PpdbRevisionFormProps) {
  const idPrefix = useId();
  const [revNik, setRevNik] = useState('');
  const [revDocType, setRevDocType] = useState<
    'KK' | 'AKTA_KELAHIRAN' | 'IJAZAH_SKL' | 'PAS_FOTO' | 'SERTIFIKAT_PRESTASI' | 'LAINNYA'
  >('KK');
  const [revFileUrl, setRevFileUrl] = useState('');
  const [revFileName, setRevFileName] = useState('');
  const [revSubmitting, setRevSubmitting] = useState(false);
  const [revError, setRevError] = useState<string | null>(null);

  async function handleSubmitRevision(e: FormEvent) {
    e.preventDefault();
    if (revSubmitting) return;
    if (!/^\d{16}$/.test(revNik.trim())) {
      setRevError('NIK calon siswa harus terdiri dari tepat 16 digit angka.');
      return;
    }
    const trimmedUrl = revFileUrl.trim();
    if (!trimmedUrl.startsWith('https://')) {
      setRevError('URL berkas revisi harus menggunakan tautan HTTPS yang valid.');
      return;
    }
    const finalFileName = revFileName.trim() || `${revDocType}_Revisi.pdf`;
    setRevSubmitting(true);
    setRevError(null);
    try {
      const res = await fetch('/api/ppdb', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          registrationNumber,
          nik: revNik.trim(),
          documentType: revDocType,
          fileUrl: trimmedUrl,
          fileName: finalFileName,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setRevError(
          data.error ||
            (res.status === 429
              ? 'Terlalu banyak percobaan pengiriman revisi. Silakan tunggu beberapa menit.'
              : 'Gagal mengirim berkas perbaikan.')
        );
      } else {
        setRevNik('');
        setRevFileUrl('');
        setRevFileName('');
        onSuccess(data.message || 'Berkas perbaikan berhasil dikirim.', finalFileName);
      }
    } catch {
      setRevError('Gagal terhubung ke server.');
    } finally {
      setRevSubmitting(false);
    }
  }

  return (
    <form
      onSubmit={handleSubmitRevision}
      className="rounded-2xl bg-amber-50/80 border border-amber-200 p-4 sm:p-5 space-y-3 text-xs print:hidden"
    >
      <div>
        <p className="font-bold text-amber-950 flex items-center gap-1.5 text-sm">
          <Upload className="w-4 h-4 text-amber-700" />
          Kirim Berkas Perbaikan PPDB
        </p>
        <p className="text-amber-900/80 mt-0.5">
          Status pendaftaran Anda memerlukan perbaikan berkas. Masukkan 16 digit NIK siswa dan
          tautan HTTPS berkas revisi di bawah ini.
        </p>
      </div>
      {revError && (
        <div
          role="alert"
          className="p-3 rounded-xl border flex items-center gap-2 bg-rose-50 border-rose-200 text-rose-900"
        >
          <AlertCircle className="w-4 h-4 shrink-0 text-rose-600" />
          <span>{revError}</span>
        </div>
      )}
      <div className="grid sm:grid-cols-2 gap-3">
        <div>
          <label htmlFor={`${idPrefix}-rev-nik`} className="block font-semibold text-slate-700 mb-1">
            NIK Calon Siswa (16 Digit) *
          </label>
          <input
            id={`${idPrefix}-rev-nik`}
            required
            type="text"
            inputMode="numeric"
            minLength={16}
            maxLength={16}
            value={revNik}
            onChange={(e) => setRevNik(e.target.value.replace(/\D/g, '').slice(0, 16))}
            placeholder="16 digit NIK"
            className={`${INPUT_CLASS} font-mono`}
          />
        </div>
        <div>
          <label htmlFor={`${idPrefix}-rev-doc`} className="block font-semibold text-slate-700 mb-1">
            Jenis Berkas *
          </label>
          <select
            id={`${idPrefix}-rev-doc`}
            value={revDocType}
            onChange={(e) => setRevDocType(e.target.value as typeof revDocType)}
            className={INPUT_CLASS}
          >
            <option value="KK">Kartu Keluarga (KK)</option>
            <option value="AKTA_KELAHIRAN">Akta Kelahiran</option>
            <option value="IJAZAH_SKL">Ijazah / SKL</option>
            <option value="PAS_FOTO">Pas Foto</option>
            <option value="SERTIFIKAT_PRESTASI">Sertifikat Prestasi</option>
            <option value="LAINNYA">Lainnya</option>
          </select>
        </div>
        <div>
          <label htmlFor={`${idPrefix}-rev-url`} className="block font-semibold text-slate-700 mb-1">
            URL Berkas Revisi (HTTPS) *
          </label>
          <input
            id={`${idPrefix}-rev-url`}
            required
            type="url"
            value={revFileUrl}
            onChange={(e) => setRevFileUrl(e.target.value)}
            placeholder="https://drive.google.com/... atau tautan file"
            className={INPUT_CLASS}
          />
        </div>
        <div>
          <label htmlFor={`${idPrefix}-rev-name`} className="block font-semibold text-slate-700 mb-1">
            Nama File
          </label>
          <input
            id={`${idPrefix}-rev-name`}
            value={revFileName}
            onChange={(e) => setRevFileName(e.target.value)}
            placeholder="mis. KK_Revisi.pdf"
            className={INPUT_CLASS}
          />
        </div>
      </div>
      <div className="flex justify-end">
        <button
          type="submit"
          disabled={revSubmitting}
          className="min-h-[42px] inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 disabled:opacity-50 text-white font-semibold transition"
        >
          {revSubmitting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
          Kirim Berkas Perbaikan
        </button>
      </div>
    </form>
  );
}

interface PpdbStatusSectionProps {
  checkCode: string;
  checking: boolean;
  checkError: string | null;
  checkCard: RegistrationCardData | null;
  onCheckCodeChange: (value: string) => void;
  onSubmit: (e: FormEvent<HTMLFormElement>) => void;
  onRevisionSuccess?: (newDocLabel: string) => void;
  onReset: () => void;
}

export function PpdbStatusSection({
  checkCode,
  checking,
  checkError,
  checkCard,
  onCheckCodeChange,
  onSubmit,
  onRevisionSuccess,
  onReset,
}: PpdbStatusSectionProps) {
  const [revSuccess, setRevSuccess] = useState<{ regNumber: string; text: string } | null>(null);

  return (
    <div className="space-y-5">
      <form onSubmit={onSubmit} className="flex flex-col sm:flex-row gap-2.5 print:hidden">
        <input
          type="text"
          aria-label="Nomor Pendaftaran PPDB"
          value={checkCode}
          onChange={(e) => onCheckCodeChange(e.target.value)}
          placeholder="Masukkan Nomor Pendaftaran (PPDB-2026-... atau MUTASI-2026-...)"
          className={`${INPUT_CLASS} flex-1 min-w-0 font-mono uppercase placeholder:normal-case placeholder:font-sans`}
        />
        <button
          type="submit"
          disabled={checking}
          className="min-h-[42px] bg-emerald-600 hover:bg-emerald-700 disabled:bg-emerald-400 text-white px-5 py-2.5 rounded-xl text-sm font-semibold inline-flex items-center justify-center gap-2 transition shrink-0"
        >
          {checking ? (
            <Loader2 className="w-4 h-4 animate-spin" />
          ) : (
            <Search className="w-4 h-4" />
          )}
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
            Cek Status Seleksi &amp; Cetak Ulang Kartu Bukti
          </p>
          <p className="text-xs text-slate-500">
            Masukkan nomor pendaftaran yang Anda peroleh setelah mengisi formulir PPDB atau Mutasi
            Masuk.
          </p>
        </div>
      )}

      {checkCard && (
        <div className="space-y-4">
          <div className="flex justify-end print:hidden">
            <button
              type="button"
              onClick={() => {
                setRevSuccess(null);
                onReset();
              }}
              className="min-h-[40px] px-3.5 py-2 rounded-xl inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 hover:text-emerald-700 hover:bg-emerald-50/70 transition"
            >
              <RotateCcw className="w-3.5 h-3.5" /> Cari Nomor Lain
            </button>
          </div>
          <PpdbRegistrationCard data={checkCard} />

          {revSuccess && revSuccess.regNumber === checkCard.registrationNumber && (
            <div
              role="status"
              className="p-3.5 rounded-2xl border bg-emerald-50 border-emerald-200 text-emerald-900 text-xs flex items-center gap-2 print:hidden"
            >
              <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600" />
              <span>{revSuccess.text}</span>
            </div>
          )}

          {checkCard.status === 'PERLU_PERBAIKAN' && (
            <PpdbRevisionForm
              key={checkCard.registrationNumber}
              registrationNumber={checkCard.registrationNumber}
              onSuccess={(message, newDocLabel) => {
                setRevSuccess({ regNumber: checkCard.registrationNumber, text: message });
                onRevisionSuccess?.(newDocLabel);
              }}
            />
          )}
        </div>
      )}
    </div>
  );
}
