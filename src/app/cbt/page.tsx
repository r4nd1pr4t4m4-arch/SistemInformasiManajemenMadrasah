'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  AlertTriangle,
  Award,
  Clock,
  IdCard,
  KeyRound,
  Layers,
  Loader2,
  Lock,
  LogOut,
  PlayCircle,
  RefreshCw,
  ShieldAlert,
  Smartphone,
  X,
} from 'lucide-react';
import {
  CBT_EXAM_CATEGORY_LABELS,
  type CbtExamCategory,
  type CbtQuestionType,
  type CbtTimingMode,
} from '@/lib/cbt/types';
import { groupExamsBySchedule } from '@/lib/cbt/exam-grouping';
import { CbtDialogModal } from '@/components/cbt/cbt-dialog-modal';
import { CbtStudentExamCard } from '@/components/cbt/cbt-student-exam-card';
import { CbtStudentAvatar } from '@/components/cbt/cbt-student-avatar';
import type { ResolveStudentExamCardResult } from '@/lib/cbt/exam-card-access';

interface StudentProfile {
  studentId?: string;
  fullName: string;
  username: string;
  classroomName: string | null;
  participantNumber: string | null;
  avatarUrl?: string | null;
}

interface StudentExamSectionDuration {
  type: CbtQuestionType;
  label: string;
  duration_minutes: number;
  question_count: number;
}

interface StudentExamItem {
  id: string;
  title: string;
  category: CbtExamCategory;
  subject_name: string;
  start_at: string;
  end_at: string;
  duration_minutes: number;
  timing_mode?: CbtTimingMode;
  grade_level?: string | null;
  schedule?: {
    id: string;
    name: string;
    category: CbtExamCategory;
    is_remedial: boolean;
    remedial_mode: string | null;
  } | null;
  section_durations?: StudentExamSectionDuration[];
  passing_grade: number;
  require_pin: boolean;
  student_status: 'BELUM_DIMULAI' | 'AKTIF' | 'SEDANG' | 'SELESAI' | 'DISKUALIFIKASI' | 'BERAKHIR';
  can_view_result: boolean;
  attempt: {
    id: string;
    status: string;
    final_score: number | null;
  } | null;
}

const STATUS_BADGE: Record<StudentExamItem['student_status'], { label: string; cls: string }> = {
  AKTIF: { label: 'Siap Dikerjakan', cls: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
  SEDANG: { label: 'Sedang Dikerjakan', cls: 'bg-amber-50 text-amber-800 border-amber-200' },
  BELUM_DIMULAI: { label: 'Belum Dimulai', cls: 'bg-sky-50 text-sky-700 border-sky-200' },
  SELESAI: { label: 'Selesai', cls: 'bg-indigo-50 text-indigo-700 border-indigo-200' },
  DISKUALIFIKASI: { label: 'Terkunci / Diskualifikasi', cls: 'bg-rose-50 text-rose-700 border-rose-200' },
  BERAKHIR: { label: 'Waktu Berakhir', cls: 'bg-slate-100 text-slate-600 border-slate-200' },
};

function isMobilePortraitNow(): boolean {
  if (typeof window === 'undefined') return false;
  const shortSide = Math.min(window.innerWidth, window.innerHeight);
  return shortSide < 768 && window.innerHeight > window.innerWidth;
}

export default function CbtStudentDashboardPage() {
  const router = useRouter();
  const [loading, setLoading] = useState(true);
  const [student, setStudent] = useState<StudentProfile | null>(null);
  const [exams, setExams] = useState<StudentExamItem[]>([]);
  const [filterStatus, setFilterStatus] = useState<'ALL' | StudentExamItem['student_status']>('ALL');

  // PIN Modal, Pre-Start PER_TYPE Modal, Kartu Ujian Modal & Mobile Landscape Gate
  const [pinExam, setPinExam] = useState<StudentExamItem | null>(null);
  const [pinInput, setPinInput] = useState('');
  const [pinError, setPinError] = useState<string | null>(null);
  const [preStartExam, setPreStartExam] = useState<StudentExamItem | null>(null);
  const [preStartError, setPreStartError] = useState<string | null>(null);
  const [startErrorMessage, setStartErrorMessage] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const [pendingLandscapeStart, setPendingLandscapeStart] = useState<{
    exam: StudentExamItem;
    pin?: string;
  } | null>(null);
  const landscapeTriggeredRef = useRef(false);

  // Modal Kartu Ujian Siswa
  const [cardModalOpen, setCardModalOpen] = useState(false);
  const [cardLoading, setCardLoading] = useState(false);
  const [cardResult, setCardResult] = useState<ResolveStudentExamCardResult | null>(null);
  const [cardFetchError, setCardFetchError] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/cbt/student/exams', { cache: 'no-store' });
      if (res.status === 401) {
        router.replace('/cbt/login');
        return;
      }
      const json = (await res.json()) as {
        student?: StudentProfile;
        exams?: StudentExamItem[];
      };
      setStudent(json.student || null);
      setExams(json.exams || []);
    } finally {
      setLoading(false);
    }
  }, [router]);

  useEffect(() => {
    const id = window.setTimeout(() => {
      void loadData();
    }, 0);
    return () => window.clearTimeout(id);
  }, [loadData]);

  const filtered = useMemo(() => {
    if (filterStatus === 'ALL') return exams;
    return exams.filter((e) => e.student_status === filterStatus);
  }, [exams, filterStatus]);

  const groupedFiltered = useMemo(() => {
    const withScheduleName = filtered.map((ex) => ({
      ...ex,
      schedule_name: ex.schedule?.name || null,
    }));
    return groupExamsBySchedule(withScheduleName);
  }, [filtered]);

  async function openExamCardModal() {
    setCardModalOpen(true);
    setCardLoading(true);
    setCardFetchError(null);
    try {
      const res = await fetch('/api/cbt/student/exam-card', { cache: 'no-store' });
      if (res.status === 401) {
        router.replace('/cbt/login');
        return;
      }
      const json = (await res.json()) as ResolveStudentExamCardResult & { error?: string };
      if (!res.ok) {
        setCardFetchError(json.error || 'Gagal memuat kartu ujian.');
        return;
      }
      setCardResult({
        allowed: Boolean(json.allowed),
        reason: json.reason ?? null,
        card: json.card ?? null,
      });
    } catch {
      setCardFetchError('Gagal terhubung ke server untuk memuat kartu ujian.');
    } finally {
      setCardLoading(false);
    }
  }

  const [logoutModalOpen, setLogoutModalOpen] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);

  function handleLogout() {
    setLogoutModalOpen(true);
  }

  async function confirmLogout() {
    setLoggingOut(true);
    try {
      await fetch('/api/cbt/student/auth', { method: 'DELETE' });
      router.replace('/cbt/login');
    } finally {
      setLoggingOut(false);
      setLogoutModalOpen(false);
    }
  }

  const startExam = useCallback(
    async (exam: StudentExamItem, pin?: string) => {
      setStarting(true);
      setPinError(null);
      try {
        const res = await fetch('/api/cbt/student/attempt', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ exam_id: exam.id, pin }),
        });
        const json = (await res.json()) as { ok?: boolean; error?: string };
        if (!res.ok) {
          const errMsg = json.error || 'Gagal memulai ujian.';
          if (exam.require_pin) {
            setPinExam(exam);
            setPinInput(pin || '');
            setPinError(errMsg);
          } else if (exam.timing_mode === 'PER_TYPE') {
            setPreStartExam(exam);
            setPreStartError(errMsg);
          } else {
            setStartErrorMessage(errMsg);
          }
          return;
        }
        setPinExam(null);
        setPreStartExam(null);
        setPendingLandscapeStart(null);
        router.push(`/cbt/ujian/${exam.id}`);
      } catch {
        const errMsg = 'Gagal terhubung ke server.';
        if (exam.require_pin) {
          setPinExam(exam);
          setPinInput(pin || '');
          setPinError(errMsg);
        } else if (exam.timing_mode === 'PER_TYPE') {
          setPreStartExam(exam);
          setPreStartError(errMsg);
        } else {
          setStartErrorMessage(errMsg);
        }
      } finally {
        setStarting(false);
      }
    },
    [router]
  );

  // Otomatis tutup modal & lanjutkan verifikasi PIN begitu orientasi perangkat berubah ke Landscape
  useEffect(() => {
    if (!pendingLandscapeStart) return;
    landscapeTriggeredRef.current = false;
    const target = pendingLandscapeStart;

    const checkAndProceed = () => {
      if (landscapeTriggeredRef.current) return;
      if (window.innerWidth > window.innerHeight) {
        landscapeTriggeredRef.current = true;
        setPendingLandscapeStart(null);
        void startExam(target.exam, target.pin);
      }
    };

    const initialTimer = window.setTimeout(checkAndProceed, 120);
    window.addEventListener('resize', checkAndProceed);
    window.addEventListener('orientationchange', checkAndProceed);
    const screenOri = window.screen?.orientation;
    screenOri?.addEventListener?.('change', checkAndProceed);

    return () => {
      window.clearTimeout(initialTimer);
      window.removeEventListener('resize', checkAndProceed);
      window.removeEventListener('orientationchange', checkAndProceed);
      screenOri?.removeEventListener?.('change', checkAndProceed);
    };
  }, [pendingLandscapeStart, startExam]);

  function handleClickExam(exam: StudentExamItem) {
    if (exam.student_status === 'SEDANG') {
      router.push(`/cbt/ujian/${exam.id}`);
      return;
    }
    if (exam.student_status === 'SELESAI' && exam.attempt?.id) {
      router.push(`/cbt/hasil/${exam.attempt.id}`);
      return;
    }
    if (exam.require_pin) {
      setPinExam(exam);
      setPinInput('');
      setPinError(null);
    } else if (exam.timing_mode === 'PER_TYPE') {
      setPreStartExam(exam);
      setPreStartError(null);
    } else {
      void startExam(exam);
    }
  }

  async function handleConfirmPreStart() {
    if (!preStartExam) return;
    if (isMobilePortraitNow()) {
      const targetExam = preStartExam;
      setPreStartExam(null);
      setPreStartError(null);
      setPendingLandscapeStart({ exam: targetExam });
      return;
    }
    await startExam(preStartExam);
  }

  async function handleSubmitPin(e: FormEvent) {
    e.preventDefault();
    if (!pinExam) return;
    const trimmedPin = pinInput.trim();
    if (!trimmedPin) return;

    // Pada tampilan mobile portrait: minta peserta putar perangkat ke Landscape terlebih dahulu
    if (isMobilePortraitNow()) {
      const targetExam = pinExam;
      setPinExam(null);
      setPinError(null);
      setPendingLandscapeStart({ exam: targetExam, pin: trimmedPin });
      return;
    }

    await startExam(pinExam, trimmedPin);
  }

  return (
    <div className="min-h-screen bg-slate-50">
      {/* Top Navbar */}
      <header className="sticky top-0 z-30 bg-white border-b border-slate-200 px-4 sm:px-6 py-3">
        <div className="max-w-5xl mx-auto flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <CbtStudentAvatar
              fullName={student?.fullName || 'Peserta CBT'}
              seed={student?.studentId || student?.username}
              avatarUrl={student?.avatarUrl}
              size="sm"
            />
            <div className="min-w-0">
              <p className="text-sm font-extrabold text-slate-900 truncate">
                {student?.fullName || 'Peserta CBT'}
              </p>
              <p className="text-[11px] text-slate-500 truncate">
                {student?.classroomName || 'Kelas'} · {student?.username || ''}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => void openExamCardModal()}
              className="min-h-[36px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-indigo-200 bg-indigo-50/70 hover:bg-indigo-100 text-xs font-semibold text-indigo-800"
            >
              <IdCard className="w-3.5 h-3.5 text-indigo-700" />
              <span className="hidden sm:inline">Kartu Ujian</span>
            </button>
            <Link
              href="/cbt/nilai"
              className="min-h-[36px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700"
            >
              <Award className="w-3.5 h-3.5 text-emerald-600" />
              <span className="hidden sm:inline">Nilai Saya</span>
            </Link>
            <button
              type="button"
              onClick={() => void loadData()}
              className="min-h-[36px] px-2.5 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700"
              title="Muat Ulang"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            </button>
            <button
              type="button"
              onClick={() => void handleLogout()}
              className="min-h-[36px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 text-xs font-semibold"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Keluar</span>
            </button>
          </div>
        </div>
      </header>

      <main className="max-w-5xl mx-auto p-4 sm:p-6 space-y-5">
        {/* Filter Chips */}
        <div className="flex items-center gap-2 overflow-x-auto pb-1">
          {(
            [
              { id: 'ALL', label: 'Semua' },
              { id: 'AKTIF', label: 'Aktif' },
              { id: 'SEDANG', label: 'Sedang Dikerjakan' },
              { id: 'BELUM_DIMULAI', label: 'Belum Dimulai' },
              { id: 'SELESAI', label: 'Selesai' },
              { id: 'DISKUALIFIKASI', label: 'Terkunci' },
            ] as const
          ).map((chip) => (
            <button
              key={chip.id}
              type="button"
              onClick={() => setFilterStatus(chip.id)}
              className={`min-h-[36px] px-3.5 py-1.5 rounded-full text-xs font-semibold whitespace-nowrap transition ${
                filterStatus === chip.id
                  ? 'bg-emerald-700 text-white'
                  : 'bg-white border border-slate-200 text-slate-600 hover:border-emerald-300'
              }`}
            >
              {chip.label}
            </button>
          ))}
        </div>

        {/* Exam Cards */}
        {loading ? (
          <div className="py-16 flex justify-center">
            <Loader2 className="w-6 h-6 animate-spin text-emerald-600" />
          </div>
        ) : filtered.length === 0 ? (
          <div className="bg-white rounded-2xl border border-slate-200 py-16 text-center text-xs text-slate-400">
            Belum ada jadwal ujian/kuis CBT untuk kelas Anda pada filter ini.
          </div>
        ) : (
          <div className="space-y-6">
            {groupedFiltered.map((group) => (
              <section key={group.groupLabel} className="space-y-3">
                <div className="flex items-center justify-between gap-2 px-1">
                  <div className="flex items-center gap-2">
                    <Layers className="w-4 h-4 text-emerald-700 shrink-0" />
                    <h2 className="text-sm font-extrabold text-slate-800">
                      {group.groupLabel}
                    </h2>
                  </div>
                  <span className="text-[11px] font-semibold text-slate-500">
                    {group.items.length} ujian
                  </span>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {group.items.map((ex) => {
                    const badge = STATUS_BADGE[ex.student_status];
                    return (
                      <div
                        key={ex.id}
                        className="bg-white rounded-2xl border border-slate-200/90 p-5 flex flex-col justify-between gap-4 hover:shadow-sm transition"
                      >
                        <div className="space-y-2">
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span className="text-[11px] font-bold text-emerald-700 uppercase tracking-wide">
                                {CBT_EXAM_CATEGORY_LABELS[ex.category]}
                              </span>
                              {ex.timing_mode === 'PER_TYPE' && (
                                <span className="px-2 py-0.5 rounded-full bg-indigo-50 border border-indigo-200 text-[10px] font-bold text-indigo-700">
                                  Durasi Per Tipe
                                </span>
                              )}
                            </div>
                            <span
                              className={`px-2.5 py-0.5 rounded-full border text-[10px] font-bold ${badge.cls}`}
                            >
                              {badge.label}
                            </span>
                          </div>
                          <h3 className="text-base font-extrabold text-slate-900 leading-snug">
                            {ex.title}
                          </h3>
                          <p className="text-xs text-slate-500">{ex.subject_name}</p>
                          <div className="flex flex-wrap items-center gap-3 pt-1 text-[11px] text-slate-600">
                            <span className="inline-flex items-center gap-1">
                              <Clock className="w-3.5 h-3.5 text-slate-400" />
                              {ex.duration_minutes} menit
                            </span>
                            <span>
                              {new Date(ex.start_at).toLocaleString('id-ID', {
                                day: '2-digit',
                                month: 'short',
                                hour: '2-digit',
                                minute: '2-digit',
                              })}{' '}
                              –{' '}
                              {new Date(ex.end_at).toLocaleTimeString('id-ID', {
                                hour: '2-digit',
                                minute: '2-digit',
                              })}
                            </span>
                          </div>
                        </div>

                        <div className="pt-3 border-t border-slate-100 flex items-center justify-between gap-2">
                          {ex.student_status === 'SELESAI' && ex.can_view_result && ex.attempt?.final_score !== null ? (
                            <span className="text-xs font-bold text-slate-700">
                              Nilai: <strong className="text-emerald-700 text-sm">{ex.attempt?.final_score}</strong>
                            </span>
                          ) : (
                            <span className="text-[11px] text-slate-400">KKM {ex.passing_grade}</span>
                          )}

                          {ex.student_status === 'AKTIF' && (
                            <button
                              type="button"
                              onClick={() => handleClickExam(ex)}
                              className="min-h-[38px] inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold transition"
                            >
                              <PlayCircle className="w-4 h-4" /> Mulai Ujian
                            </button>
                          )}
                          {ex.student_status === 'SEDANG' && (
                            <button
                              type="button"
                              onClick={() => handleClickExam(ex)}
                              className="min-h-[38px] inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold transition"
                            >
                              <PlayCircle className="w-4 h-4" /> Lanjutkan
                            </button>
                          )}
                          {ex.student_status === 'SELESAI' && ex.attempt?.id && (
                            <button
                              type="button"
                              onClick={() => handleClickExam(ex)}
                              className="min-h-[38px] inline-flex items-center gap-1.5 px-4 py-2 rounded-xl border border-indigo-200 bg-indigo-50 hover:bg-indigo-100 text-indigo-800 text-xs font-bold transition"
                            >
                              <Award className="w-4 h-4" /> Lihat Hasil
                            </button>
                          )}
                          {ex.student_status === 'DISKUALIFIKASI' && (
                            <span className="inline-flex items-center gap-1 text-xs font-bold text-rose-700">
                              <ShieldAlert className="w-4 h-4" /> Hubungi Pengawas
                            </span>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section>
            ))}
          </div>
        )}
      </main>

      {/* Modal Input PIN Ujian */}
      {pinExam && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-xl w-full max-w-sm p-5 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div>
                <h3 className="text-sm font-bold text-slate-900">Masukkan PIN Sesi Ujian</h3>
                <p className="text-[11px] text-slate-500 truncate">{pinExam.title}</p>
              </div>
              <button type="button" onClick={() => setPinExam(null)}>
                <X className="w-4 h-4 text-slate-400" />
              </button>
            </div>
            {pinExam.timing_mode === 'PER_TYPE' && (pinExam.section_durations?.length ?? 0) > 0 && (
              <div className="rounded-xl border border-indigo-200 bg-indigo-50/70 p-3 space-y-2">
                <div className="flex items-center gap-1.5 text-[11px] font-bold text-indigo-900">
                  <Lock className="w-3.5 h-3.5 text-indigo-700 shrink-0" />
                  Rincian Waktu Per Tipe Soal (Berurutan &amp; Terkunci)
                </div>
                <ul className="space-y-1 text-[11px] text-indigo-950">
                  {pinExam.section_durations!.map((sec, idx) => (
                    <li key={sec.type} className="flex items-center justify-between gap-2">
                      <span>
                        {idx + 1}. {sec.label} ({sec.question_count} soal)
                      </span>
                      <span className="font-bold whitespace-nowrap">{sec.duration_minutes} menit</span>
                    </li>
                  ))}
                </ul>
                <p className="text-[11px] leading-relaxed text-indigo-800 border-t border-indigo-200/70 pt-1.5">
                  Setiap tipe soal memiliki waktu terpisah. Setelah waktu habis atau Anda berpindah ke tipe berikutnya, tipe soal sebelumnya terkunci dan tidak dapat dibuka kembali.
                </p>
              </div>
            )}
            {pinError && (
              <div className="rounded-xl bg-rose-50 border border-rose-200 p-2.5 text-xs text-rose-800 flex items-center gap-1.5">
                <AlertTriangle className="w-4 h-4 shrink-0" /> {pinError}
              </div>
            )}
            <form onSubmit={handleSubmitPin} className="space-y-3.5">
              <div className="relative">
                <KeyRound className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  required
                  autoFocus
                  value={pinInput}
                  onChange={(e) => setPinInput(e.target.value.toUpperCase())}
                  placeholder="Contoh: 482910"
                  className="w-full min-h-[46px] text-center tracking-[0.25em] text-lg font-mono font-extrabold rounded-xl border border-slate-300 pl-9 pr-3 py-2"
                />
              </div>
              <button
                type="submit"
                disabled={starting}
                className="w-full min-h-[42px] rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold inline-flex items-center justify-center gap-2 disabled:opacity-50"
              >
                {starting && <Loader2 className="w-4 h-4 animate-spin" />}
                Verifikasi PIN &amp; Mulai
              </button>
            </form>
          </div>
        </div>
      )}
      {/* Modal Konfirmasi Pra-Mulai Mode PER_TYPE (tanpa PIN) */}
      {preStartExam && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-xl w-full max-w-md p-5 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div className="min-w-0">
                <h3 className="text-sm font-bold text-slate-900">
                  Konfirmasi Mulai Ujian (Durasi Per Tipe)
                </h3>
                <p className="text-[11px] text-slate-500 truncate">{preStartExam.title}</p>
              </div>
              <button type="button" onClick={() => setPreStartExam(null)}>
                <X className="w-4 h-4 text-slate-400" />
              </button>
            </div>
            {(preStartExam.section_durations?.length ?? 0) > 0 && (
              <div className="rounded-xl border border-indigo-200 bg-indigo-50/70 p-3 space-y-2">
                <div className="flex items-center gap-1.5 text-[11px] font-bold text-indigo-900">
                  <Lock className="w-3.5 h-3.5 text-indigo-700 shrink-0" />
                  Urutan &amp; Alokasi Waktu Per Tipe Soal
                </div>
                <ul className="space-y-1.5 text-xs text-indigo-950">
                  {preStartExam.section_durations!.map((sec, idx) => (
                    <li key={sec.type} className="flex items-center justify-between gap-2">
                      <span>
                        {idx + 1}. {sec.label} ({sec.question_count} soal)
                      </span>
                      <span className="font-bold whitespace-nowrap">{sec.duration_minutes} menit</span>
                    </li>
                  ))}
                </ul>
                <p className="text-[11px] leading-relaxed text-indigo-800 border-t border-indigo-200/70 pt-2">
                  Perhatian: Ujian dikerjakan secara berurutan per tipe soal. Setelah waktu suatu tipe habis atau Anda memilih lanjut ke tipe berikutnya, bagian tersebut terkunci dan tidak bisa diakses kembali.
                </p>
              </div>
            )}
            {preStartError && (
              <div className="rounded-xl bg-rose-50 border border-rose-200 p-2.5 text-xs text-rose-800 flex items-center gap-1.5">
                <AlertTriangle className="w-4 h-4 shrink-0" /> {preStartError}
              </div>
            )}
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setPreStartExam(null)}
                className="min-h-[40px] px-4 rounded-xl border border-slate-200 text-xs font-bold text-slate-600 hover:bg-slate-50"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={starting}
                onClick={() => void handleConfirmPreStart()}
                className="min-h-[40px] px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold inline-flex items-center gap-2 disabled:opacity-50"
              >
                {starting && <Loader2 className="w-4 h-4 animate-spin" />}
                Saya Mengerti &amp; Mulai Ujian
              </button>
            </div>
          </div>
        </div>
      )}
      {/* Modal Kartu Ujian Siswa */}
      {cardModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-2xl p-4 sm:p-5 space-y-4 my-auto">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2">
                <IdCard className="w-5 h-5 text-indigo-700" />
                <h3 className="text-sm font-bold text-slate-900">
                  Kartu Peserta Ujian CBT
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setCardModalOpen(false)}
                className="p-1 rounded-lg hover:bg-slate-100"
              >
                <X className="w-4 h-4 text-slate-500" />
              </button>
            </div>
            {cardLoading ? (
              <div className="py-12 flex flex-col items-center justify-center gap-2 text-xs text-slate-500">
                <Loader2 className="w-6 h-6 animate-spin text-indigo-600" />
                Memuat kartu ujian...
              </div>
            ) : cardFetchError ? (
              <div className="rounded-xl bg-rose-50 border border-rose-200 p-3 text-xs text-rose-800 flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                {cardFetchError}
              </div>
            ) : cardResult ? (
              <CbtStudentExamCard result={cardResult} compact />
            ) : null}
          </div>
        </div>
      )}
      {/* Modal Peringatan Wajib Landscape (Mobile) sebelum verifikasi PIN */}
      {pendingLandscapeStart && (
        <div className="fixed inset-0 z-50 bg-slate-950/90 flex items-center justify-center p-5">
          <div className="bg-white rounded-3xl border border-slate-200 shadow-2xl w-full max-w-sm p-6 text-center space-y-4">
            <div className="w-14 h-14 rounded-2xl bg-amber-50 border border-amber-200 text-amber-600 flex items-center justify-center mx-auto">
              <Smartphone className="w-8 h-8 rotate-90 animate-pulse" />
            </div>
            <div className="space-y-1.5">
              <h3 className="text-base font-extrabold text-slate-900">
                Putar Perangkat ke Mode Landscape
              </h3>
              <p className="text-xs text-slate-600 leading-relaxed">
                {pendingLandscapeStart.exam.require_pin ? (
                  <>
                    Sebelum memverifikasi PIN untuk{' '}
                    <strong>{pendingLandscapeStart.exam.title}</strong>, silakan miringkan HP Anda
                    ke posisi mendatar (<em>landscape</em>).
                  </>
                ) : (
                  <>
                    Sebelum memulai ujian <strong>{pendingLandscapeStart.exam.title}</strong>,
                    silakan miringkan HP Anda ke posisi mendatar (<em>landscape</em>).
                  </>
                )}
              </p>
              <p className="text-[11px] font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-xl px-3 py-2">
                {pendingLandscapeStart.exam.require_pin
                  ? 'Verifikasi PIN akan berjalan otomatis begitu layar berubah ke posisi landscape.'
                  : 'Ujian akan dimulai otomatis begitu layar berubah ke posisi landscape.'}
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                const prev = pendingLandscapeStart;
                setPendingLandscapeStart(null);
                if (prev.exam.require_pin) {
                  setPinExam(prev.exam);
                  setPinInput(prev.pin || '');
                } else if (prev.exam.timing_mode === 'PER_TYPE') {
                  setPreStartExam(prev.exam);
                }
              }}
              className="w-full min-h-[40px] rounded-xl border border-slate-200 hover:bg-slate-50 text-xs font-bold text-slate-600"
            >
              {pendingLandscapeStart.exam.require_pin
                ? 'Batal & Kembali ke PIN'
                : 'Batal'}
            </button>
          </div>
        </div>
      )}
      <CbtDialogModal
        open={Boolean(startErrorMessage)}
        variant="danger"
        title="Tidak Dapat Memulai Ujian"
        description={startErrorMessage || ''}
        confirmLabel="Tutup"
        onConfirm={() => setStartErrorMessage(null)}
        onClose={() => setStartErrorMessage(null)}
      />
      <CbtDialogModal
        open={logoutModalOpen}
        variant="logout"
        title="Keluar dari Sesi CBT?"
        description="Anda akan keluar dari akun peserta CBT pada perangkat ini. Anda perlu login kembali menggunakan Kartu Peserta untuk mengikuti ujian berikutnya."
        cancelLabel="Batal"
        confirmLabel="Ya, Keluar"
        loading={loggingOut}
        onConfirm={() => void confirmLogout()}
        onClose={() => setLogoutModalOpen(false)}
      />
    </div>
  );
}
