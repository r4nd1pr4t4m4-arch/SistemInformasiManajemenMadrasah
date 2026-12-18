'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Award,
  CheckCircle2,
  Clock,
  Download,
  GraduationCap,
  Info,
  Loader2,
  QrCode,
  RefreshCw,
  Search,
  Share2,
  ShieldCheck,
} from 'lucide-react';
import QRCode from 'qrcode';
import {
  encodeCaptchaHeader,
  SmartCaptchaBadge,
  SmartCaptchaMount,
  useSmartCaptcha,
} from '@/components/security/smart-captcha';
import { generateKelulusanCardPngBlob } from '@/lib/layanan/kelulusan-export';
import type { KelulusanPublicPhase, KelulusanStatus } from '@/lib/layanan/types';

interface PublicInfoResponse {
  configured: boolean;
  phase: KelulusanPublicPhase;
  serverNowIso: string;
  institution: { name: string; address: string | null };
  period: {
    id: string;
    title: string;
    academic_year_label: string;
    open_at: string;
    close_at: string | null;
    welcome_message: string;
    announcement_notice: string;
  } | null;
  error?: string;
}

interface CheckResultData {
  id: string;
  full_name: string;
  nisn: string;
  nis: string | null;
  exam_number: string | null;
  class_name: string;
  photoProxyUrl: string;
  status: KelulusanStatus;
  average_score: number | null;
  predicate: string | null;
  pending_reason: string | null;
  student_note: string | null;
  statusMessage: string;
  canShareCard: boolean;
  verificationCode: string | null;
  verificationUrl: string | null;
}

function formatWibLong(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return (
    new Intl.DateTimeFormat('id-ID', {
      timeZone: 'Asia/Jakarta',
      weekday: 'long',
      day: 'numeric',
      month: 'long',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(d) + ' WIB'
  );
}

export function KelulusanPublicClient() {
  const [info, setInfo] = useState<PublicInfoResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [clockOffsetMs, setClockOffsetMs] = useState(0);
  const [remainingMs, setRemainingMs] = useState(0);

  const [nisn, setNisn] = useState('');
  const [checking, setChecking] = useState(false);
  const [checkError, setCheckError] = useState<string | null>(null);
  const [result, setResult] = useState<CheckResultData | null>(null);
  const [qrPreviewUrl, setQrPreviewUrl] = useState<string | null>(null);
  const [photoFallbackUsed, setPhotoFallbackUsed] = useState(false);
  const [sharingPng, setSharingPng] = useState(false);
  const [shareFeedback, setShareFeedback] = useState<string | null>(null);
  const infoAbortRef = useRef<AbortController | null>(null);
  const countdownReloadedForRef = useRef<string | null>(null);

  const captcha = useSmartCaptcha(true, { action: 'kelulusan' });

  const loadInfo = useCallback(async (options?: { silent?: boolean }) => {
    const silent = Boolean(options?.silent);
    infoAbortRef.current?.abort();
    const controller = new AbortController();
    infoAbortRef.current = controller;

    if (!silent) setLoading(true);
    try {
      const res = await fetch('/api/public/kelulusan/info', {
        cache: 'no-store',
        signal: controller.signal,
      });
      const data = (await res.json().catch(() => ({}))) as PublicInfoResponse;
      if (controller.signal.aborted) return;
      if (!res.ok) {
        setInfo({
          configured: false,
          phase: 'NO_PERIOD',
          serverNowIso: new Date().toISOString(),
          institution: { name: 'Madrasah', address: null },
          period: null,
          error: data.error || 'Gagal memuat jadwal pengumuman kelulusan.',
        });
      } else {
        setInfo(data);
        if (data.serverNowIso) {
          const serverMs = new Date(data.serverNowIso).getTime();
          if (!Number.isNaN(serverMs)) {
            setClockOffsetMs(serverMs - Date.now());
          }
        }
      }
    } catch {
      if (!controller.signal.aborted && !silent) {
        setInfo({
          configured: false,
          phase: 'NO_PERIOD',
          serverNowIso: new Date().toISOString(),
          institution: { name: 'Madrasah', address: null },
          period: null,
          error: 'Gagal memuat jadwal pengumuman kelulusan. Periksa koneksi internet Anda.',
        });
      }
    } finally {
      if (!controller.signal.aborted && !silent) {
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    const t = window.setTimeout(() => {
      void loadInfo();
    }, 0);
    return () => {
      window.clearTimeout(t);
      infoAbortRef.current?.abort();
    };
  }, [loadInfo]);

  // Countdown tick (anti infinite reload loop)
  useEffect(() => {
    if (info?.phase !== 'COUNTDOWN' || !info.period?.open_at) return;
    const openAtKey = info.period.open_at;
    const targetMs = new Date(openAtKey).getTime();
    if (Number.isNaN(targetMs)) return;

    let timer: number | null = null;
    const tick = () => {
      const syncedNow = Date.now() + clockOffsetMs;
      const diff = targetMs - syncedNow;
      if (diff <= 0) {
        setRemainingMs(0);
        if (timer !== null) {
          window.clearInterval(timer);
          timer = null;
        }
        if (countdownReloadedForRef.current !== openAtKey) {
          countdownReloadedForRef.current = openAtKey;
          void loadInfo({ silent: true });
        }
      } else {
        setRemainingMs(diff);
      }
    };
    tick();
    timer = window.setInterval(tick, 1000);
    return () => {
      if (timer !== null) window.clearInterval(timer);
    };
  }, [info?.phase, info?.period?.open_at, clockOffsetMs, loadInfo]);

  // Generate QR preview when result has verificationUrl
  useEffect(() => {
    let cancelled = false;
    const urlToEncode = result?.verificationUrl;
    if (!urlToEncode) {
      Promise.resolve().then(() => {
        if (!cancelled) setQrPreviewUrl(null);
      });
      return () => {
        cancelled = true;
      };
    }
    QRCode.toDataURL(urlToEncode, { width: 180, margin: 1 })
      .then((url) => {
        if (!cancelled) setQrPreviewUrl(url);
      })
      .catch(() => {
        if (!cancelled) setQrPreviewUrl(null);
      });
    return () => {
      cancelled = true;
    };
  }, [result?.verificationUrl]);

  const handleCheck = async (e: React.FormEvent) => {
    e.preventDefault();
    if (checking) return;
    setCheckError(null);
    setShareFeedback(null);
    setPhotoFallbackUsed(false);

    const cleaned = nisn.replace(/\s+/g, '').trim();
    if (!/^\d{6,15}$/.test(cleaned)) {
      setCheckError('Masukkan NISN yang valid (angka, minimal 6 digit).');
      return;
    }

    setChecking(true);
    try {
      const captchaPayload = await captcha.executeCaptcha();
      if (!captchaPayload) {
        setCheckError('Verifikasi keamanan (CAPTCHA) belum selesai. Silakan coba lagi.');
        return;
      }

      const res = await fetch('/api/public/kelulusan/check', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-captcha-payload': encodeCaptchaHeader(captchaPayload),
        },
        body: JSON.stringify({ nisn: cleaned }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setCheckError(data.error || 'Data kelulusan tidak ditemukan.');
        setResult(null);
      } else {
        setResult(data.result);
      }
    } catch {
      setCheckError('Terjadi kesalahan jaringan. Silakan coba lagi.');
    } finally {
      setChecking(false);
    }
  };

  const buildPngBlob = async (): Promise<Blob | null> => {
    if (
      !result ||
      !info?.period ||
      !result.canShareCard ||
      !result.verificationCode ||
      !result.verificationUrl ||
      (result.status !== 'LULUS' && result.status !== 'TIDAK_LULUS')
    ) {
      return null;
    }
    return generateKelulusanCardPngBlob({
      institutionName: info.institution.name || 'Madrasah',
      periodTitle: info.period.title,
      academicYearLabel: info.period.academic_year_label,
      fullName: result.full_name,
      nisn: result.nisn,
      nis: result.nis,
      examNumber: result.exam_number,
      className: result.class_name,
      photoProxyUrl: result.photoProxyUrl,
      status: result.status,
      averageScore: result.average_score,
      predicate: result.predicate,
      statusMessage: result.statusMessage,
      announcementNotice: info.period.announcement_notice,
      verificationCode: result.verificationCode,
      verificationUrl: result.verificationUrl,
    });
  };

  const triggerDownload = (blob: Blob, filename: string) => {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1500);
  };

  const handleShareOrDownloadPng = async (preferNativeShare: boolean) => {
    if (!result || sharingPng) return;
    setSharingPng(true);
    setShareFeedback(null);
    try {
      const blob = await buildPngBlob();
      if (!blob) return;
      const fileName = `kartu-kelulusan-${result.nisn}.png`;
      const file = new File([blob], fileName, { type: 'image/png' });

      if (
        preferNativeShare &&
        typeof navigator !== 'undefined' &&
        typeof navigator.share === 'function' &&
        typeof navigator.canShare === 'function' &&
        navigator.canShare({ files: [file] })
      ) {
        await navigator.share({
          title: `Pengumuman Kelulusan — ${result.full_name}`,
          text: `Kartu Pengumuman Kelulusan ${result.full_name} (${info?.institution.name || 'Madrasah'}).`,
          files: [file],
        });
        setShareFeedback('Kartu pengumuman berhasil dibagikan.');
      } else {
        triggerDownload(blob, fileName);
        setShareFeedback('Kartu pengumuman (PNG) berhasil disimpan ke perangkat Anda.');
      }
    } catch (err) {
      if ((err as { name?: string })?.name !== 'AbortError') {
        setShareFeedback('Gagal membuat gambar kartu pengumuman. Silakan coba lagi.');
      }
    } finally {
      setSharingPng(false);
    }
  };

  if (loading) {
    return (
      <div className="max-w-4xl mx-auto px-4 sm:px-6 py-12 space-y-6 animate-pulse">
        <div className="h-44 rounded-3xl bg-slate-200/70" />
        <div className="h-64 rounded-3xl bg-slate-200/60" />
      </div>
    );
  }

  const phase = info?.phase || 'NO_PERIOD';

  const days = Math.floor(remainingMs / (1000 * 60 * 60 * 24));
  const hours = Math.floor((remainingMs / (1000 * 60 * 60)) % 24);
  const minutes = Math.floor((remainingMs / (1000 * 60)) % 60);
  const seconds = Math.floor((remainingMs / 1000) % 60);

  return (
    <div className="max-w-4xl w-full mx-auto px-4 sm:px-6 py-6 sm:py-10 space-y-6 overflow-x-hidden min-w-0">
      <SmartCaptchaMount captcha={captcha} />

      {/* Header */}
      <section className="rounded-3xl border border-slate-200/80 bg-white/95 p-6 sm:p-8 shadow-sm text-center space-y-3">
        <span className="inline-flex items-center gap-1.5 text-xs font-bold px-3.5 py-1 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200">
          <GraduationCap className="w-4 h-4" />
          Layanan Pengumuman Kelulusan Resmi
        </span>
        <h1 className="text-2xl sm:text-3xl font-extrabold text-slate-900 tracking-tight">
          {info?.period?.title || 'Pengumuman Kelulusan'}
        </h1>
        {info?.period && (
          <p className="text-sm font-semibold text-emerald-700">
            {info.institution.name} • Tahun Pelajaran {info.period.academic_year_label}
          </p>
        )}
      </section>

      {/* NO_PERIOD / CLOSED / ERROR */}
      {(phase === 'NO_PERIOD' || phase === 'CLOSED') && (
        <section className="rounded-3xl border border-slate-200 bg-white p-6 sm:p-12 text-center space-y-4 shadow-sm">
          <div
            className={`w-16 h-16 rounded-2xl flex items-center justify-center mx-auto ${
              info?.error ? 'bg-amber-100 text-amber-600' : 'bg-slate-100 text-slate-500'
            }`}
          >
            {info?.error ? <AlertCircle className="w-8 h-8" /> : <Clock className="w-8 h-8" />}
          </div>
          <h2 className="text-lg sm:text-xl font-bold text-slate-900">
            {info?.error
              ? 'Layanan Pengumuman Kelulusan Sedang Tidak Tersedia'
              : 'Saat ini belum ada jadwal pengumuman kelulusan yang aktif'}
          </h2>
          <p className="text-sm text-slate-600 max-w-lg mx-auto">
            {info?.error ||
              'Pengumuman kelulusan akan ditampilkan secara otomatis pada laman ini sesuai jadwal resmi yang ditetapkan madrasah.'}
          </p>
          {info?.error && (
            <button
              type="button"
              onClick={() => void loadInfo()}
              className="inline-flex items-center justify-center gap-2 min-h-[40px] px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold transition"
            >
              <RefreshCw className="w-4 h-4" />
              Coba Muat Ulang
            </button>
          )}
        </section>
      )}

      {/* COUNTDOWN */}
      {phase === 'COUNTDOWN' && info?.period && (
        <section className="rounded-3xl border border-emerald-200 bg-gradient-to-br from-emerald-50 via-white to-teal-50 p-6 sm:p-10 text-center space-y-6 shadow-sm">
          <div className="space-y-2">
            <p className="text-xs font-bold uppercase tracking-wider text-emerald-700">
              Menuju Waktu Pembukaan Resmi
            </p>
            <p className="text-sm sm:text-base font-bold text-slate-900">
              {formatWibLong(info.period.open_at)}
            </p>
          </div>

          <div className="grid grid-cols-4 gap-2 sm:gap-4 max-w-md mx-auto">
            {[
              { label: 'Hari', value: days },
              { label: 'Jam', value: hours },
              { label: 'Menit', value: minutes },
              { label: 'Detik', value: seconds },
            ].map((item) => (
              <div
                key={item.label}
                className="rounded-2xl bg-white border border-emerald-200/80 p-2 sm:p-4 shadow-xs min-w-0"
              >
                <div className="text-xl sm:text-4xl font-extrabold font-mono text-emerald-700">
                  {String(item.value).padStart(2, '0')}
                </div>
                <div className="text-[10px] sm:text-[11px] font-semibold text-slate-500 mt-1">
                  {item.label}
                </div>
              </div>
            ))}
          </div>

          <div className="max-w-2xl mx-auto space-y-3 text-left">
            <div className="rounded-2xl bg-white border border-slate-200 p-4 text-xs sm:text-sm text-slate-700 whitespace-pre-line">
              {info.period.welcome_message}
            </div>
            <div className="rounded-2xl bg-amber-50 border border-amber-200 p-4 text-xs sm:text-sm text-amber-900 flex items-start gap-2.5">
              <Info className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
              <div className="whitespace-pre-line">{info.period.announcement_notice}</div>
            </div>
          </div>
        </section>
      )}

      {/* OPEN */}
      {phase === 'OPEN' && info?.period && (
        <>
          <section className="rounded-3xl border border-slate-200/80 bg-white p-5 sm:p-8 shadow-sm space-y-5">
            <p className="text-sm text-slate-600 whitespace-pre-line">
              {info.period.welcome_message}
            </p>

            <form onSubmit={handleCheck} className="space-y-4">
              <div className="flex flex-col sm:flex-row gap-2.5">
                <input
                  type="text"
                  inputMode="numeric"
                  maxLength={15}
                  required
                  aria-label="NISN Peserta Didik"
                  value={nisn}
                  onChange={(e) => setNisn(e.target.value)}
                  placeholder="Masukkan NISN Anda (contoh: 0091234567)"
                  className="flex-1 min-w-0 min-h-[44px] rounded-xl border border-slate-300 px-4 py-3 text-sm font-mono text-slate-900 focus:border-emerald-500 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/30"
                />
                <button
                  type="submit"
                  disabled={checking}
                  className="inline-flex items-center justify-center gap-2 min-h-[44px] bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white text-sm font-bold px-6 py-3 rounded-xl shadow-sm transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40"
                >
                  {checking ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      Memeriksa...
                    </>
                  ) : (
                    <>
                      <Search className="w-4 h-4" />
                      Cek Kelulusan
                    </>
                  )}
                </button>
              </div>
              <SmartCaptchaBadge captcha={captcha} />
            </form>

            {checkError && (
              <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700 flex items-start gap-2">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{checkError}</span>
              </div>
            )}
          </section>

          {/* KARTU HASIL PENGUMUMAN */}
          {result && (
            <section
              className={`rounded-3xl border-2 overflow-hidden shadow-md bg-white ${
                result.status === 'LULUS'
                  ? 'border-emerald-300'
                  : result.status === 'DITUNDA'
                    ? 'border-amber-300'
                    : 'border-slate-300'
              }`}
            >
              {/* Banner Status */}
              <div
                className={`px-6 py-5 text-white text-center space-y-1 ${
                  result.status === 'LULUS'
                    ? 'bg-gradient-to-r from-emerald-600 to-teal-600'
                    : result.status === 'DITUNDA'
                      ? 'bg-gradient-to-r from-amber-600 to-orange-600'
                      : 'bg-gradient-to-r from-slate-700 to-slate-800'
                }`}
              >
                <div className="text-xs font-semibold uppercase tracking-widest opacity-90">
                  {info.institution.name}
                </div>
                <div className="text-2xl sm:text-3xl font-extrabold tracking-tight flex items-center justify-center gap-2">
                  {result.status === 'LULUS' && <CheckCircle2 className="w-7 h-7" />}
                  {result.status === 'LULUS'
                    ? 'DINYATAKAN LULUS'
                    : result.status === 'DITUNDA'
                      ? 'KELULUSAN DITUNDA'
                      : 'TIDAK LULUS'}
                </div>
              </div>

              <div className="p-6 sm:p-8 space-y-6">
                {/* Pas Foto Non-Interaktif (3:4) + Identitas Siswa */}
                <div className="flex flex-col sm:flex-row items-center sm:items-start gap-6">
                  <div className="w-28 h-36 sm:w-36 sm:h-48 shrink-0 rounded-2xl overflow-hidden border-2 border-slate-200 bg-slate-100 shadow-xs pointer-events-none select-none">
                    {!photoFallbackUsed ? (
                      /* eslint-disable-next-line @next/next/no-img-element */
                      <img
                        src={result.photoProxyUrl}
                        alt={`Pas foto ${result.full_name}`}
                        draggable={false}
                        onError={() => setPhotoFallbackUsed(true)}
                        className="w-full h-full object-cover pointer-events-none select-none"
                      />
                    ) : (
                      <div className="w-full h-full flex items-center justify-center bg-emerald-50 text-emerald-800 text-3xl font-extrabold">
                        {result.full_name
                          .trim()
                          .split(/\s+/)
                          .slice(0, 2)
                          .map((s) => s[0]?.toUpperCase() || '')
                          .join('') || 'S'}
                      </div>
                    )}
                  </div>

                  <div className="flex-1 w-full space-y-3">
                    <div>
                      <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                        Nama Lengkap
                      </div>
                      <div className="text-xl font-extrabold text-slate-900">
                        {result.full_name}
                      </div>
                    </div>
                    <div className="grid grid-cols-2 gap-3 text-sm pt-1">
                      <div className="min-w-0">
                        <div className="text-[11px] text-slate-500">NISN</div>
                        <div className="font-mono font-bold text-slate-900 break-all">{result.nisn}</div>
                      </div>
                      <div className="min-w-0">
                        <div className="text-[11px] text-slate-500">NIS</div>
                        <div className="font-mono font-bold text-slate-900 break-all">
                          {result.nis || '-'}
                        </div>
                      </div>
                      <div className="min-w-0">
                        <div className="text-[11px] text-slate-500">Nomor Peserta</div>
                        <div className="font-mono font-bold text-slate-900 break-all">
                          {result.exam_number || '-'}
                        </div>
                      </div>
                      <div className="min-w-0">
                        <div className="text-[11px] text-slate-500">Kelas</div>
                        <div className="font-bold text-slate-900 break-words">{result.class_name}</div>
                      </div>
                    </div>
                  </div>
                </div>

                {/* Bagian Khusus DITUNDA: Alasan Penundaan */}
                {result.status === 'DITUNDA' ? (
                  <div className="rounded-2xl border border-amber-300 bg-amber-50 p-5 space-y-2">
                    <h3 className="text-sm font-bold text-amber-900 flex items-center gap-2">
                      <AlertCircle className="w-4 h-4 text-amber-700" />
                      Penjelasan Alasan Penundaan
                    </h3>
                    <p className="text-xs text-amber-900/90 whitespace-pre-line">
                      {result.statusMessage}
                    </p>
                    <div className="rounded-xl bg-white border border-amber-200 p-3.5 text-sm font-semibold text-slate-900 whitespace-pre-line">
                      {result.pending_reason || 'Silakan menghubungi Tata Usaha / Wali Kelas.'}
                    </div>
                  </div>
                ) : (
                  <>
                    {/* Nilai Rata-Rata & Predikat (LULUS & TIDAK_LULUS) */}
                    {(result.average_score !== null || result.predicate) && (
                      <div className="grid grid-cols-2 gap-3">
                        <div className="rounded-2xl bg-slate-50 border border-slate-200 p-4 text-center">
                          <div className="text-[11px] font-semibold text-slate-500 uppercase">
                            Nilai Rata-Rata Ujian
                          </div>
                          <div className="text-2xl font-extrabold text-slate-900 mt-1">
                            {result.average_score ?? '-'}
                          </div>
                        </div>
                        <div className="rounded-2xl bg-slate-50 border border-slate-200 p-4 text-center">
                          <div className="text-[11px] font-semibold text-slate-500 uppercase">
                            Predikat
                          </div>
                          <div className="text-2xl font-extrabold text-emerald-700 mt-1 flex items-center justify-center gap-1.5">
                            <Award className="w-5 h-5" />
                            {result.predicate || '-'}
                          </div>
                        </div>
                      </div>
                    )}

                    {/* Ucapan / Pesan Status */}
                    <div
                      className={`rounded-2xl p-4 text-sm whitespace-pre-line border ${
                        result.status === 'LULUS'
                          ? 'bg-emerald-50/70 border-emerald-200 text-emerald-950'
                          : 'bg-slate-50 border-slate-200 text-slate-800'
                      }`}
                    >
                      {result.statusMessage}
                      {result.student_note && (
                        <div className="mt-2 pt-2 border-t border-slate-200/70 text-xs text-slate-700">
                          <strong>Catatan Khusus:</strong> {result.student_note}
                        </div>
                      )}
                    </div>

                    {/* QR Validasi & Tombol Bagikan PNG */}
                    {result.canShareCard && result.verificationCode && (
                      <div className="rounded-2xl border border-slate-200 bg-slate-50/70 p-4 flex flex-col sm:flex-row items-center justify-between gap-4 min-w-0">
                        <div className="flex flex-col sm:flex-row items-center sm:items-start text-center sm:text-left gap-3.5 min-w-0">
                          {qrPreviewUrl ? (
                            /* eslint-disable-next-line @next/next/no-img-element */
                            <img
                              src={qrPreviewUrl}
                              alt="QR Verifikasi Kartu Pengumuman"
                              className="w-20 h-20 rounded-xl border border-slate-200 bg-white p-1 shrink-0"
                            />
                          ) : (
                            <div className="w-20 h-20 rounded-xl border border-slate-200 bg-white flex items-center justify-center shrink-0">
                              <QrCode className="w-8 h-8 text-slate-400" />
                            </div>
                          )}
                          <div className="text-xs space-y-1 min-w-0 break-words">
                            <div className="font-bold text-slate-900 flex items-center justify-center sm:justify-start gap-1">
                              <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0" />
                              QR Code Validasi Resmi
                            </div>
                            <p className="text-slate-600">
                              Keabsahan kartu pengumuman dapat diverifikasi di halaman{' '}
                              <code className="font-semibold text-emerald-700">/verifikasi</code>.
                            </p>
                            <div className="font-mono text-[11px] font-bold text-slate-700 break-all">
                              {result.verificationCode}
                            </div>
                          </div>
                        </div>

                        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 w-full sm:w-auto shrink-0">
                          <button
                            type="button"
                            onClick={() => handleShareOrDownloadPng(true)}
                            disabled={sharingPng}
                            className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white text-xs font-bold px-4 py-2.5 rounded-xl shadow-xs"
                          >
                            {sharingPng ? (
                              <Loader2 className="w-4 h-4 animate-spin" />
                            ) : (
                              <Share2 className="w-4 h-4" />
                            )}
                            Bagikan Kartu (PNG)
                          </button>
                          <button
                            type="button"
                            onClick={() => handleShareOrDownloadPng(false)}
                            disabled={sharingPng}
                            className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 bg-white hover:bg-slate-100 border border-slate-300 text-slate-800 text-xs font-bold px-3.5 py-2.5 rounded-xl"
                          >
                            <Download className="w-4 h-4" />
                            Simpan PNG
                          </button>
                        </div>
                      </div>
                    )}

                    {shareFeedback && (
                      <p className="text-xs font-semibold text-emerald-700 text-center">
                        {shareFeedback}
                      </p>
                    )}
                  </>
                )}

                {/* Himbauan Madrasah */}
                <div className="rounded-2xl bg-amber-50/70 border border-amber-200 px-4 py-3 text-xs text-amber-900 flex items-start gap-2">
                  <Info className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                  <div className="whitespace-pre-line">{info.period.announcement_notice}</div>
                </div>
              </div>
            </section>
          )}

          {/* Himbauan umum saat belum cek */}
          {!result && (
            <section className="rounded-3xl border border-amber-200 bg-amber-50/70 p-5 text-xs sm:text-sm text-amber-900 flex items-start gap-3">
              <Info className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
              <div className="space-y-1">
                <div className="font-bold">Himbauan Madrasah</div>
                <p className="whitespace-pre-line">{info.period.announcement_notice}</p>
              </div>
            </section>
          )}
        </>
      )}
    </div>
  );
}
