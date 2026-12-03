'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  AlertTriangle,
  Award,
  Clock,
  KeyRound,
  Laptop,
  Loader2,
  LogOut,
  PlayCircle,
  RefreshCw,
  ShieldAlert,
  Smartphone,
  X,
} from 'lucide-react';
import { CBT_EXAM_CATEGORY_LABELS, type CbtExamCategory } from '@/lib/cbt/types';
import { CbtDialogModal } from '@/components/cbt/cbt-dialog-modal';

interface StudentProfile {
  fullName: string;
  username: string;
  classroomName: string | null;
  participantNumber: string | null;
}

interface StudentExamItem {
  id: string;
  title: string;
  category: CbtExamCategory;
  subject_name: string;
  start_at: string;
  end_at: string;
  duration_minutes: number;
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

  // PIN Modal & Mobile Landscape Gate
  const [pinExam, setPinExam] = useState<StudentExamItem | null>(null);
  const [pinInput, setPinInput] = useState('');
  const [pinError, setPinError] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const [pendingLandscapeStart, setPendingLandscapeStart] = useState<{
    exam: StudentExamItem;
    pin?: string;
  } | null>(null);
  const landscapeTriggeredRef = useRef(false);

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
          setPinExam(exam);
          setPinInput(pin || '');
          setPinError(json.error || 'Gagal memulai ujian.');
          return;
        }
        setPinExam(null);
        setPendingLandscapeStart(null);
        router.push(`/cbt/ujian/${exam.id}`);
      } catch {
        setPinExam(exam);
        setPinInput(pin || '');
        setPinError('Gagal terhubung ke server.');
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
    } else {
      void startExam(exam);
    }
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
            <div className="w-9 h-9 rounded-xl bg-emerald-600 text-white flex items-center justify-center shrink-0">
              <Laptop className="w-5 h-5" />
            </div>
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
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {filtered.map((ex) => {
              const badge = STATUS_BADGE[ex.student_status];
              return (
                <div
                  key={ex.id}
                  className="bg-white rounded-2xl border border-slate-200/90 p-5 flex flex-col justify-between gap-4 hover:shadow-sm transition"
                >
                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-bold text-emerald-700 uppercase tracking-wide">
                        {CBT_EXAM_CATEGORY_LABELS[ex.category]}
                      </span>
                      <span
                        className={`px-2.5 py-0.5 rounded-full border text-[10px] font-bold ${badge.cls}`}
                      >
                        {badge.label}
                      </span>
                    </div>
                    <h2 className="text-base font-extrabold text-slate-900 leading-snug">
                      {ex.title}
                    </h2>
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
                      {ex.require_pin && (
                        <span className="inline-flex items-center gap-1 text-amber-700 font-semibold">
                          <KeyRound className="w-3 h-3" /> Butuh PIN
                        </span>
                      )}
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
            {pinError && (
              <div className="rounded-xl bg-rose-50 border border-rose-200 p-2.5 text-xs text-rose-800 flex items-center gap-1.5">
                <AlertTriangle className="w-4 h-4 shrink-0" /> {pinError}
              </div>
            )}
            <form onSubmit={handleSubmitPin} className="space-y-3.5">
              <input
                type="text"
                required
                autoFocus
                value={pinInput}
                onChange={(e) => setPinInput(e.target.value.toUpperCase())}
                placeholder="Contoh: 482910"
                className="w-full min-h-[46px] text-center tracking-[0.25em] text-lg font-mono font-extrabold rounded-xl border border-slate-300 px-3 py-2"
              />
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
                Sebelum memverifikasi PIN untuk <strong>{pendingLandscapeStart.exam.title}</strong>, silakan miringkan HP Anda ke posisi mendatar (<em>landscape</em>).
              </p>
              <p className="text-[11px] font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-xl px-3 py-2">
                Verifikasi PIN akan berjalan otomatis begitu layar berubah ke posisi landscape.
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                const prev = pendingLandscapeStart;
                setPendingLandscapeStart(null);
                setPinExam(prev.exam);
                setPinInput(prev.pin || '');
              }}
              className="w-full min-h-[40px] rounded-xl border border-slate-200 hover:bg-slate-50 text-xs font-bold text-slate-600"
            >
              Batal &amp; Kembali ke PIN
            </button>
          </div>
        </div>
      )}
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
