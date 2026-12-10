'use client';

import { useEffect, useRef, useState } from 'react';
import {
  Check,
  Copy,
  Download,
  Eye,
  EyeOff,
  IdCard,
  Loader2,
  Lock,
  MapPin,
  School,
} from 'lucide-react';
import type {
  CbtStudentExamCardPayload,
  ResolveStudentExamCardResult,
} from '@/lib/cbt/exam-card-access';
import { generateCbtExamCardsPdf } from '@/lib/cbt/exam-card-pdf';
import { CbtStudentAvatar } from '@/components/cbt/cbt-student-avatar';

interface CbtStudentExamCardProps {
  result: ResolveStudentExamCardResult;
  compact?: boolean;
}

export function CbtStudentExamCard({
  result,
  compact = false,
}: CbtStudentExamCardProps) {
  const [showPassword, setShowPassword] = useState(false);
  const [copiedField, setCopiedField] = useState<'username' | 'password' | null>(
    null
  );
  const [downloadingPdf, setDownloadingPdf] = useState(false);
  const [pdfError, setPdfError] = useState<string | null>(null);
  const [copyError, setCopyError] = useState<string | null>(null);
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  if (!result.allowed || !result.card) {
    return (
      <div className="rounded-2xl border border-amber-200 bg-amber-50/70 p-4 sm:p-5">
        <div className="flex items-start gap-3">
          <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-amber-100 text-amber-700">
            <Lock className="h-4 w-4" />
          </div>
          <div className="min-w-0 flex-1">
            <p className="text-sm font-bold text-amber-950">
              Kartu Ujian CBT Belum Tersedia
            </p>
            <p className="mt-1 text-xs leading-relaxed text-amber-900">
              {result.reason ||
                'Akses lihat kartu ujian belum dibuka oleh admin atau akun CBT semester aktif belum diterbitkan.'}
            </p>
          </div>
        </div>
      </div>
    );
  }

  const card: CbtStudentExamCardPayload = result.card;

  async function handleCopy(field: 'username' | 'password', value: string) {
    setCopyError(null);
    try {
      if (typeof navigator === 'undefined' || !navigator.clipboard?.writeText) {
        throw new Error('Clipboard unavailable');
      }
      await navigator.clipboard.writeText(value);
      setCopiedField(field);
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = window.setTimeout(() => {
        copyTimerRef.current = null;
        setCopiedField((prev) => (prev === field ? null : prev));
      }, 1800);
    } catch {
      setCopyError('Gagal menyalin otomatis. Silakan blok dan salin teks secara manual.');
    }
  }

  async function handleDownloadPdf() {
    if (downloadingPdf) return;
    setDownloadingPdf(true);
    setPdfError(null);
    try {
      const origin =
        typeof window !== 'undefined' ? window.location.origin : '';
      const semesterLabel = card.semester === 'GANJIL' ? 'Ganjil' : 'Genap';
      await generateCbtExamCardsPdf(
        [
          {
            student_id: card.student_id,
            full_name: card.full_name,
            avatar_url: card.avatar_url,
            nis: card.nis || card.nisn || '-',
            classroom_name: card.classroom_name,
            participant_number: card.participant_number || '-',
            username: card.username,
            plain_password: card.plain_password,
            qr_login_token: card.qr_login_token ?? null,
            exam_room_name: card.exam_room_name,
            seat_number: card.seat_number,
          },
        ],
        {
          institutionName: card.institution.name,
          institutionAddress: card.institution.address || undefined,
          examTitle: card.exam_period_name || 'KARTU PESERTA UJIAN CBT',
          academicYear: `${card.academic_year_name} (${semesterLabel})`,
          headTitleLabel: card.institution.head_title_label || undefined,
          principalName: card.institution.headmaster_name || undefined,
          loginBaseUrl: origin,
          includeQrCode: Boolean(card.allow_qr_login),
        }
      );
    } catch (err) {
      setPdfError(
        err instanceof Error
          ? err.message
          : 'Gagal membuat file PDF kartu ujian.'
      );
    } finally {
      setDownloadingPdf(false);
    }
  }

  const semesterText =
    card.semester === 'GANJIL' ? 'Semester Ganjil' : 'Semester Genap';

  return (
    <div className="overflow-hidden rounded-2xl border border-indigo-200/80 bg-white shadow-sm">
      <div className="bg-gradient-to-r from-indigo-900 via-indigo-800 to-slate-900 px-4 py-3.5 text-white sm:px-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-white/15">
              <IdCard className="h-5 w-5 text-amber-300" />
            </div>
            <div className="min-w-0">
              <p className="truncate text-xs font-semibold uppercase tracking-wider text-indigo-200">
                {card.exam_period_name || 'Kartu Peserta Ujian CBT'}
              </p>
              <h3 className="truncate text-sm font-bold text-white sm:text-base">
                {card.institution.name}
              </h3>
            </div>
          </div>
          <span className="inline-flex max-w-full min-w-0 items-center gap-1 rounded-full bg-amber-400/20 px-2.5 py-1 text-[11px] font-bold text-amber-200 border border-amber-300/30">
            <School className="h-3 w-3 shrink-0" />
            <span className="truncate">
              {card.academic_year_name} · {semesterText}
            </span>
          </span>
        </div>
      </div>

      <div className={compact ? 'space-y-3 p-4' : 'space-y-4 p-4 sm:p-5'}>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="rounded-xl bg-slate-50 p-3 border border-slate-100">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
              Identitas Peserta
            </p>
            <div className="mt-2 flex items-start gap-3">
              <CbtStudentAvatar
                fullName={card.full_name}
                seed={card.student_id || card.full_name}
                avatarUrl={card.avatar_url}
                size="lg"
              />
              <div className="min-w-0 flex-1">
                <p className="text-sm font-bold text-slate-900 truncate">
                  {card.full_name}
                </p>
                <div className="mt-1 space-y-0.5 text-xs text-slate-600">
                  <p>
                    Kelas: <span className="font-semibold text-slate-800">{card.classroom_name}</span>
                  </p>
                  <p>
                    NIS / NISN:{' '}
                    <span className="font-mono font-semibold text-slate-800">
                      {card.nis || '-'} / {card.nisn || '-'}
                    </span>
                  </p>
                  <p>
                    No. Peserta:{' '}
                    <span className="font-mono font-bold text-indigo-700">
                      {card.participant_number || '-'}
                    </span>
                  </p>
                </div>
              </div>
            </div>
          </div>

          <div className="rounded-xl bg-slate-50 p-3 border border-slate-100">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
              Ruang & Tempat Duduk
            </p>
            <div className="mt-1.5 flex items-start gap-2 text-xs text-slate-700">
              <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-indigo-600" />
              <div className="min-w-0 space-y-0.5 break-words">
                <p>
                  Ruang Ujian:{' '}
                  <span className="font-bold text-slate-900">
                    {card.exam_room_name || 'Menunggu penempatan ruang'}
                  </span>
                </p>
                <p>
                  Nomor Kursi:{' '}
                  <span className="font-bold text-slate-900">
                    {card.seat_number || '-'}
                  </span>
                </p>
              </div>
            </div>
          </div>
        </div>

        <div className="rounded-xl border border-indigo-100 bg-indigo-50/60 p-3 sm:p-3.5">
          <p className="text-[11px] font-bold uppercase tracking-wider text-indigo-800">
            Kredensial Login CBT (Berlaku Hanya Semester Aktif)
          </p>
          <div className="mt-2 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            <div className="flex items-center justify-between gap-2 rounded-lg border border-indigo-200/70 bg-white px-3 py-2">
              <div className="min-w-0">
                <p className="text-[10px] font-semibold uppercase text-slate-500">
                  Username
                </p>
                <p className="truncate font-mono text-sm font-bold text-slate-900">
                  {card.username}
                </p>
              </div>
              <button
                type="button"
                onClick={() => handleCopy('username', card.username)}
                aria-label="Salin username CBT"
                className="inline-flex min-h-[40px] min-w-[40px] sm:h-9 sm:w-9 shrink-0 items-center justify-center rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-100 transition"
                title="Salin username"
              >
                {copiedField === 'username' ? (
                  <Check className="h-4 w-4 text-emerald-600" />
                ) : (
                  <Copy className="h-4 w-4" />
                )}
              </button>
            </div>

            <div className="flex items-center justify-between gap-2 rounded-lg border border-indigo-200/70 bg-white px-3 py-2">
              <div className="min-w-0">
                <p className="text-[10px] font-semibold uppercase text-slate-500">
                  Password
                </p>
                <p className="truncate font-mono text-sm font-bold text-slate-900">
                  {showPassword ? card.plain_password : '••••••••••'}
                </p>
              </div>
              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  aria-pressed={showPassword}
                  aria-label={showPassword ? 'Sembunyikan password CBT' : 'Lihat password CBT'}
                  onClick={() => setShowPassword((prev) => !prev)}
                  className="inline-flex min-h-[40px] min-w-[40px] sm:h-9 sm:w-9 items-center justify-center rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-100 transition"
                  title={showPassword ? 'Sembunyikan password' : 'Lihat password'}
                >
                  {showPassword ? (
                    <EyeOff className="h-4 w-4" />
                  ) : (
                    <Eye className="h-4 w-4" />
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => handleCopy('password', card.plain_password)}
                  aria-label="Salin password CBT"
                  className="inline-flex min-h-[40px] min-w-[40px] sm:h-9 sm:w-9 items-center justify-center rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-100 transition"
                  title="Salin password"
                >
                  {copiedField === 'password' ? (
                    <Check className="h-4 w-4 text-emerald-600" />
                  ) : (
                    <Copy className="h-4 w-4" />
                  )}
                </button>
              </div>
            </div>
          </div>
          {copyError && (
            <p role="alert" className="mt-2 text-[11px] font-medium text-amber-800">
              {copyError}
            </p>
          )}
        </div>

        {pdfError && (
          <p
            role="alert"
            className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700"
          >
            {pdfError}
          </p>
        )}

        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 pt-0.5">
          <p className="text-[11px] text-slate-500">
            Simpan kartu ini dan jangan bagikan kredensial ke pihak lain.
          </p>
          <button
            type="button"
            onClick={handleDownloadPdf}
            disabled={downloadingPdf}
            aria-busy={downloadingPdf || undefined}
            className="w-full sm:w-auto min-h-[42px] sm:min-h-[38px] inline-flex items-center justify-center gap-2 rounded-xl bg-indigo-900 px-4 py-2 text-xs font-semibold text-white transition hover:bg-indigo-800 disabled:opacity-60 shrink-0"
          >
            {downloadingPdf ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Download className="h-3.5 w-3.5" />
            )}
            <span>{downloadingPdf ? 'Menyiapkan PDF...' : 'Unduh Kartu Ujian PDF'}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
