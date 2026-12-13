'use client';

import { useEffect, useId, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Download,
  Eye,
  FileCheck2,
  FileText,
  Loader2,
  Lock,
  LogOut,
  ShieldCheck,
} from 'lucide-react';
import {
  SmartCaptchaBadge,
  SmartCaptchaMount,
  useSmartCaptcha,
} from '@/components/security/smart-captcha';
import {
  ALUMNI_GRADUATION_DOC_LABELS,
  ALUMNI_GRADUATION_DOC_TYPES,
  type AlumniGraduationDocType,
} from '@/lib/alumni/graduation-documents';

interface PublicVerifiedDoc {
  id: string;
  document_type: AlumniGraduationDocType;
  document_number: string | null;
  file_name: string;
  file_size: number | null;
}

interface VerifiedSessionState {
  accessAllowed: boolean;
  message?: string;
  token?: string;
  expiresAt?: string;
  student: {
    full_name: string;
    graduation_year: number | null;
  };
  documents: PublicVerifiedDoc[];
}

const INPUT_CLASS =
  'w-full min-h-[42px] rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 placeholder:text-slate-400 transition focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-600 disabled:bg-slate-100';

function formatFileSize(bytes: number | null | undefined): string {
  if (!bytes || bytes <= 0) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function PublicAlumniDocsSection() {
  const idPrefix = useId();
  const captcha = useSmartCaptcha(true, { action: 'alumni_doc_verify' });
  const [fullName, setFullName] = useState('');
  const [birthDate, setBirthDate] = useState('');
  const [motherName, setMotherName] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [verified, setVerified] = useState<VerifiedSessionState | null>(null);
  const todayIso = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Jakarta' });

  // Otomatis akhiri sesi dokumen ketika token HMAC 15 menit kedaluwarsa
  useEffect(() => {
    if (!verified?.accessAllowed || !verified.expiresAt) return;
    const expiryMs = Date.parse(verified.expiresAt);
    if (Number.isNaN(expiryMs)) return;
    const remainingMs = expiryMs - Date.now();
    if (remainingMs <= 0) {
      const t = window.setTimeout(() => {
        setVerified(null);
        setError('Sesi akses dokumen 15 menit telah berakhir. Silakan verifikasi ulang.');
      }, 0);
      return () => window.clearTimeout(t);
    }
    const timer = window.setTimeout(() => {
      setVerified(null);
      setError('Sesi akses dokumen 15 menit telah berakhir. Silakan verifikasi ulang.');
    }, remainingMs);
    return () => window.clearTimeout(timer);
  }, [verified]);

  async function handleVerify(e: FormEvent) {
    e.preventDefault();
    if (submitting) return;
    setError(null);
    setSubmitting(true);
    try {
      const captchaPayload = await captcha.executeCaptcha();
      const res = await fetch('/api/public/alumni/documents/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          full_name: fullName.trim(),
          birth_date: birthDate,
          mother_name: motherName.trim(),
          captcha: captchaPayload,
        }),
      });
      const json = await res.json().catch(() => null);

      if (!res.ok || !json) {
        if (json?.turnstileUnavailable) {
          captcha.forceLocalFallback();
        }
        setError(
          (json && typeof json.error === 'string' && json.error) ||
            (res.status === 429
              ? 'Terlalu banyak percobaan verifikasi. Silakan tunggu beberapa menit lalu coba lagi.'
              : 'Verifikasi gagal. Silakan periksa kembali data Anda.')
        );
        return;
      }

      setVerified({
        accessAllowed: Boolean(json.accessAllowed),
        message: json.message,
        token: json.token,
        expiresAt: json.expiresAt,
        student: json.student,
        documents: Array.isArray(json.documents) ? json.documents : [],
      });
    } catch {
      setError('Gagal terhubung ke server. Silakan coba lagi.');
    } finally {
      setSubmitting(false);
    }
  }

  function handleResetSession() {
    setVerified(null);
    setError(null);
    setFullName('');
    setBirthDate('');
    setMotherName('');
  }

  return (
    <section
      id="dokumen-kelulusan"
      className="glass-card rounded-3xl p-5 sm:p-7 space-y-5 border border-emerald-200/70"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <div className="w-11 h-11 rounded-2xl bg-emerald-600 text-white flex items-center justify-center shrink-0 shadow-xs">
            <FileCheck2 className="w-5 h-5" />
          </div>
          <div className="space-y-1">
            <h2 className="text-lg sm:text-xl font-extrabold text-slate-900">
              Akses &amp; Unduh Dokumen Kelulusan (SKL, Ijazah, Transkrip Nilai)
            </h2>
            <p className="text-xs sm:text-sm text-slate-600 leading-relaxed max-w-2xl">
              Alumni dapat melihat dan mengunduh dokumen kelulusan tanpa login dengan memverifikasi{' '}
              <strong>Nama Lengkap</strong>, <strong>Tanggal Lahir</strong>, dan{' '}
              <strong>Nama Ibu Kandung</strong> sesuai catatan data induk madrasah.
            </p>
          </div>
        </div>
        {verified && (
          <button
            type="button"
            onClick={handleResetSession}
            className="min-h-[40px] inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-bold text-slate-700 transition"
          >
            <LogOut className="w-3.5 h-3.5" />
            Tutup Sesi
          </button>
        )}
      </div>

      {!verified ? (
        <form onSubmit={handleVerify} className="space-y-4">
          {error && (
            <div
              role="alert"
              className="rounded-2xl border border-rose-200 bg-rose-50 p-3.5 text-xs text-rose-800 flex items-start gap-2"
            >
              <AlertCircle className="w-4 h-4 shrink-0 text-rose-600 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5">
            <div className="space-y-1.5">
              <label htmlFor={`${idPrefix}-name`} className="block text-xs font-bold text-slate-700">
                Nama Lengkap Alumni <span className="text-rose-500">*</span>
              </label>
              <input
                id={`${idPrefix}-name`}
                type="text"
                required
                disabled={submitting}
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                placeholder="Sesuai nama di ijazah"
                className={INPUT_CLASS}
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor={`${idPrefix}-dob`} className="block text-xs font-bold text-slate-700">
                Tanggal Lahir <span className="text-rose-500">*</span>
              </label>
              <input
                id={`${idPrefix}-dob`}
                type="date"
                required
                max={todayIso}
                disabled={submitting}
                value={birthDate}
                onChange={(e) => setBirthDate(e.target.value)}
                className={INPUT_CLASS}
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor={`${idPrefix}-mother`} className="block text-xs font-bold text-slate-700">
                Nama Ibu Kandung <span className="text-rose-500">*</span>
              </label>
              <input
                id={`${idPrefix}-mother`}
                type="text"
                required
                disabled={submitting}
                value={motherName}
                onChange={(e) => setMotherName(e.target.value)}
                placeholder="Sesuai akta / data induk"
                className={INPUT_CLASS}
              />
            </div>
          </div>

          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pt-1">
            <SmartCaptchaBadge captcha={captcha} className="justify-start" />
            <SmartCaptchaMount captcha={captcha} />
            <button
              type="submit"
              disabled={submitting}
              className="min-h-[44px] inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs sm:text-sm font-bold shadow-xs transition disabled:opacity-50 shrink-0"
            >
              {submitting ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  Memverifikasi...
                </>
              ) : (
                <>
                  <ShieldCheck className="w-4 h-4" />
                  Verifikasi &amp; Lihat Dokumen
                </>
              )}
            </button>
          </div>
        </form>
      ) : !verified.accessAllowed ? (
        <div className="rounded-2xl border border-amber-200 bg-amber-50/80 p-4 sm:p-5 flex items-start gap-3">
          <div className="w-10 h-10 rounded-xl bg-amber-100 text-amber-700 flex items-center justify-center shrink-0 mt-0.5">
            <Lock className="w-5 h-5" />
          </div>
          <div className="space-y-1">
            <p className="text-sm font-bold text-amber-950">
              Identitas Terverifikasi — Akses Dokumen Belum Dibuka
            </p>
            <p className="text-xs text-amber-900">
              <strong>{verified.student.full_name}</strong>
              {verified.student.graduation_year
                ? ` (Angkatan ${verified.student.graduation_year})`
                : ''}
            </p>
            <p className="text-xs text-amber-900 leading-relaxed pt-1">
              {verified.message ||
                'Akses lihat & unduh dokumen kelulusan Anda belum dibuka oleh Tata Usaha/Admin. Silakan hubungi Tata Usaha madrasah.'}
            </p>
          </div>
        </div>
      ) : (
        <div className="space-y-4">
          <div className="rounded-2xl border border-emerald-200 bg-emerald-50/70 px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-2 text-emerald-950">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
              <span>
                Terverifikasi sebagai <strong>{verified.student.full_name}</strong>
                {verified.student.graduation_year
                  ? ` · Angkatan ${verified.student.graduation_year}`
                  : ''}
              </span>
            </div>
            <span className="text-[11px] font-semibold text-emerald-700">
              Sesi aman berlaku sementara (15 menit)
            </span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5">
            {ALUMNI_GRADUATION_DOC_TYPES.map((docType) => {
              const doc = verified.documents.find((d) => d.document_type === docType) || null;
              const baseFileUrl =
                doc && verified.token
                  ? `/api/public/alumni/documents/file?id=${encodeURIComponent(doc.id)}&token=${encodeURIComponent(verified.token)}`
                  : null;

              return (
                <div
                  key={docType}
                  className="rounded-2xl border border-slate-200 bg-white p-4 flex flex-col justify-between gap-3"
                >
                  <div className="space-y-1.5">
                    <span className="inline-flex items-center gap-1.5 text-xs font-extrabold text-slate-900">
                      <FileText className="w-4 h-4 text-emerald-600 shrink-0" />
                      {ALUMNI_GRADUATION_DOC_LABELS[docType]}
                    </span>
                    {doc ? (
                      <div className="space-y-0.5 text-[11px] text-slate-500">
                        <p className="truncate font-medium text-slate-700">{doc.file_name}</p>
                        {doc.document_number && <p>No: {doc.document_number}</p>}
                        {doc.file_size && <p>Ukuran: {formatFileSize(doc.file_size)}</p>}
                      </div>
                    ) : (
                      <p className="text-[11px] text-slate-400">
                        Dokumen belum diunggah oleh Tata Usaha.
                      </p>
                    )}
                  </div>

                  {baseFileUrl ? (
                    <div className="flex items-center gap-2 pt-2 border-t border-slate-100">
                      <a
                        href={baseFileUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="min-h-[40px] flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 transition"
                      >
                        <Eye className="w-3.5 h-3.5" />
                        Lihat
                      </a>
                      <a
                        href={`${baseFileUrl}&download=1`}
                        className="min-h-[40px] flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-xs font-semibold text-white transition"
                      >
                        <Download className="w-3.5 h-3.5" />
                        Unduh
                      </a>
                    </div>
                  ) : (
                    <div className="pt-2 border-t border-slate-100">
                      <span className="inline-flex items-center px-2.5 py-1 rounded-lg bg-slate-100 text-[11px] font-semibold text-slate-500">
                        Belum Tersedia
                      </span>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </section>
  );
}
