'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import Link from 'next/link';
import {
  AlertTriangle,
  ArrowRightLeft,
  CalendarRange,
  CheckCircle2,
  GraduationCap,
  Loader2,
  Lock,
  LogIn,
  Plus,
  RefreshCw,
  ShieldAlert,
  UserMinus,
  Users,
} from 'lucide-react';
import { getWibTodayDateString } from '@/lib/domain/jtm-late-penalty';
import { clearPortalSessionCache } from '@/lib/hooks/use-portal-session';
import {
  AkademikEmptyState,
  AkademikErrorBanner,
  AkademikLoading,
  AkademikModal,
  AkademikToast,
  useAkademikToast,
} from '@/components/portal/akademik/akademik-ui';

interface AcademicYearRow {
  id: string;
  name: string;
  semester: 'GANJIL' | 'GENAP';
  is_active: boolean;
}

interface ClassroomRow {
  id: string;
  name: string;
  grade_level: string;
  academic_year_id: string;
}

interface EnrollmentRow {
  id: string;
  student_id: string;
  classroom_id: string;
  academic_year_id: string;
  student?: { id: string; full_name: string; nis: string | null; status: string } | null;
}

interface ActiveStudentOpt {
  id: string;
  full_name: string;
  nis: string | null;
  nisn: string | null;
}

async function parseJsonSafe(res: Response): Promise<Record<string, unknown>> {
  try {
    const parsed = await res.json();
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

export default function TahunAjaranPage() {
  const [tab, setTab] = useState<'TAHUN' | 'KENAIKAN' | 'MUTASI'>('TAHUN');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [authStatus, setAuthStatus] = useState<'ok' | 'unauthenticated' | 'forbidden'>('ok');
  const [canManage, setCanManage] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const { toast, showToast, dismissToast } = useAkademikToast();

  // Modal states
  const [activateTarget, setActivateTarget] = useState<AcademicYearRow | null>(null);
  const [confirmGraduateOpen, setConfirmGraduateOpen] = useState(false);
  const [confirmMutasiOpen, setConfirmMutasiOpen] = useState(false);

  const [years, setYears] = useState<AcademicYearRow[]>([]);
  const [classrooms, setClassrooms] = useState<ClassroomRow[]>([]);
  const [enrollments, setEnrollments] = useState<EnrollmentRow[]>([]);
  const [activeStudents, setActiveStudents] = useState<ActiveStudentOpt[]>([]);

  // Form Tahun Ajaran
  const [newYearForm, setNewYearForm] = useState({
    name: '',
    semester: 'GANJIL' as 'GANJIL' | 'GENAP',
    is_active: false,
  });

  // Form Kenaikan Kelas / Kelulusan
  const [sourceClassId, setSourceClassId] = useState('');
  const [targetYearId, setTargetYearId] = useState('');
  const [targetClassId, setTargetClassId] = useState('');
  const [selectedStudentIds, setSelectedStudentIds] = useState<string[]>([]);
  const [graduationYearInput, setGraduationYearInput] = useState(() =>
    getWibTodayDateString().slice(0, 4)
  );

  // Form Mutasi Keluar
  const [mutasiForm, setMutasiForm] = useState(() => ({
    student_id: '',
    destination_school: '',
    reason: '',
    mutation_date: getWibTodayDateString(),
    create_letter: true,
  }));

  const abortRef = useRef<AbortController | null>(null);
  const requestIdRef = useRef(0);
  const hasLoadedOnceRef = useRef(false);
  const submittingRef = useRef(false);

  const loadData = useCallback(async (isManualRefresh = false) => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const reqId = ++requestIdRef.current;

    if (isManualRefresh || hasLoadedOnceRef.current) {
      setRefreshing(true);
    } else {
      setLoading(true);
    }

    try {
      const res = await fetch('/api/akademik/tahun-ajaran', {
        cache: 'no-store',
        signal: controller.signal,
      });
      const data = await parseJsonSafe(res);
      if (reqId !== requestIdRef.current) return;

      if (res.status === 401) {
        clearPortalSessionCache();
        setAuthStatus('unauthenticated');
        setLoadError(
          typeof data.error === 'string'
            ? data.error
            : 'Sesi login Anda telah berakhir. Silakan masuk kembali.'
        );
        return;
      }

      if (res.status === 403) {
        setAuthStatus('forbidden');
        setLoadError(
          typeof data.error === 'string'
            ? data.error
            : 'Akses ditolak. Peran akun Anda tidak memiliki izin untuk halaman ini.'
        );
        return;
      }

      if (!res.ok) {
        throw new Error(
          typeof data.error === 'string'
            ? data.error
            : 'Gagal memuat data tahun ajaran & rombel.'
        );
      }

      hasLoadedOnceRef.current = true;
      setAuthStatus('ok');
      setLoadError(null);
      setCanManage(Boolean(data.canManage));
      setYears(Array.isArray(data.academicYears) ? (data.academicYears as AcademicYearRow[]) : []);
      setClassrooms(
        Array.isArray(data.classrooms) ? (data.classrooms as ClassroomRow[]) : []
      );
      setEnrollments(
        Array.isArray(data.enrollments) ? (data.enrollments as EnrollmentRow[]) : []
      );
      setActiveStudents(
        Array.isArray(data.activeStudents) ? (data.activeStudents as ActiveStudentOpt[]) : []
      );
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      if (reqId !== requestIdRef.current) return;
      setLoadError(
        err instanceof Error
          ? err.message
          : 'Tidak dapat terhubung ke server untuk memuat data tahun ajaran.'
      );
    } finally {
      if (reqId === requestIdRef.current) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadData(false);
    }, 0);
    return () => {
      window.clearTimeout(timer);
      abortRef.current?.abort();
    };
  }, [loadData]);

  const sourceStudents = useMemo(() => {
    if (!sourceClassId) return [];
    return enrollments
      .filter((e) => e.classroom_id === sourceClassId)
      .map((e) => (Array.isArray(e.student) ? e.student[0] : e.student))
      .filter(
        (s): s is { id: string; full_name: string; nis: string | null; status: string } =>
          Boolean(s?.id) && s?.status === 'AKTIF'
      )
      .sort((a, b) => a.full_name.localeCompare(b.full_name, 'id'));
  }, [enrollments, sourceClassId]);

  const targetClassrooms = useMemo(() => {
    if (!targetYearId) return [];
    return classrooms.filter((c) => c.academic_year_id === targetYearId);
  }, [classrooms, targetYearId]);

  const selectedMutasiStudent = useMemo(
    () => activeStudents.find((s) => s.id === mutasiForm.student_id) || null,
    [activeStudents, mutasiForm.student_id]
  );

  const parsedGraduationYear = Number.parseInt(graduationYearInput, 10);
  const isGraduationYearValid =
    Number.isInteger(parsedGraduationYear) &&
    parsedGraduationYear >= 2000 &&
    parsedGraduationYear <= 2100;

  async function postAction(payload: Record<string, unknown>, successMsg: string) {
    if (submittingRef.current) return null;
    if (!canManage) {
      showToast('error', 'Peran akun Anda hanya memiliki akses lihat saja pada halaman ini.');
      return null;
    }

    submittingRef.current = true;
    setSubmitting(true);
    try {
      const res = await fetch('/api/akademik/tahun-ajaran', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await parseJsonSafe(res);

      if (res.status === 401) {
        clearPortalSessionCache();
        setAuthStatus('unauthenticated');
        showToast(
          'error',
          typeof data.error === 'string'
            ? data.error
            : 'Sesi Anda telah berakhir. Silakan login kembali.'
        );
        return null;
      }

      if (!res.ok) {
        showToast(
          'error',
          typeof data.error === 'string' ? data.error : 'Permintaan gagal diproses.'
        );
        return null;
      }
      showToast('success', successMsg);
      await loadData(true);
      return data;
    } catch {
      showToast('error', 'Terjadi kesalahan jaringan saat memproses permintaan.');
      return null;
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  }

  async function handleCreateYear(e: FormEvent) {
    e.preventDefault();
    const trimmedName = newYearForm.name.trim();
    if (trimmedName.length < 4) {
      showToast('error', 'Nama tahun ajaran minimal 4 karakter (mis. 2027/2028).');
      return;
    }
    const res = await postAction(
      { action: 'CREATE_YEAR', ...newYearForm, name: trimmedName },
      `Tahun Ajaran ${trimmedName} (${newYearForm.semester}) berhasil ditambahkan.`
    );
    if (res) setNewYearForm({ name: '', semester: 'GANJIL', is_active: false });
  }

  async function handleConfirmActivateYear() {
    if (!activateTarget) return;
    const target = activateTarget;
    const res = await postAction(
      { action: 'SET_ACTIVE_YEAR', id: target.id },
      `Tahun Ajaran ${target.name} (${target.semester}) berhasil diaktifkan.`
    );
    if (res) setActivateTarget(null);
  }

  async function handlePromoteBatch() {
    if (selectedStudentIds.length === 0 || !targetClassId || !targetYearId) {
      showToast('error', 'Pilih siswa, tahun ajaran tujuan, dan rombel tujuan.');
      return;
    }
    const res = await postAction(
      {
        action: 'PROMOTE_CLASS_BATCH',
        student_ids: selectedStudentIds,
        target_classroom_id: targetClassId,
        target_academic_year_id: targetYearId,
      },
      `${selectedStudentIds.length} siswa berhasil dinaikkan/ditempatkan ke rombel tujuan.`
    );
    if (res) setSelectedStudentIds([]);
  }

  function handleRequestGraduateBatch() {
    if (!canManage) {
      showToast('error', 'Peran akun Anda tidak memiliki izin untuk meluluskan siswa.');
      return;
    }
    if (selectedStudentIds.length === 0) {
      showToast('error', 'Pilih minimal 1 siswa untuk diluluskan.');
      return;
    }
    if (!isGraduationYearValid) {
      showToast('error', 'Tahun kelulusan harus antara 2000 sampai 2100.');
      return;
    }
    setConfirmGraduateOpen(true);
  }

  async function handleConfirmGraduateBatch() {
    if (selectedStudentIds.length === 0 || !isGraduationYearValid) return;
    const res = await postAction(
      {
        action: 'GRADUATE_CLASS_BATCH',
        student_ids: selectedStudentIds,
        graduation_year: parsedGraduationYear,
      },
      `${selectedStudentIds.length} siswa berhasil diluluskan (Angkatan ${parsedGraduationYear}).`
    );
    if (res) {
      setSelectedStudentIds([]);
      setConfirmGraduateOpen(false);
    }
  }

  function handleRequestMutasiKeluar(e: FormEvent) {
    e.preventDefault();
    if (!canManage) {
      showToast('error', 'Peran akun Anda tidak memiliki izin untuk memproses mutasi keluar.');
      return;
    }
    if (!mutasiForm.student_id) {
      showToast('error', 'Pilih siswa aktif terlebih dahulu.');
      return;
    }
    if (mutasiForm.destination_school.trim().length < 2) {
      showToast('error', 'Sekolah/madrasah tujuan wajib diisi minimal 2 karakter.');
      return;
    }
    if (mutasiForm.reason.trim().length < 3) {
      showToast('error', 'Alasan mutasi wajib diisi minimal 3 karakter.');
      return;
    }
    if (!mutasiForm.mutation_date) {
      showToast('error', 'Tanggal mutasi wajib diisi.');
      return;
    }
    setConfirmMutasiOpen(true);
  }

  async function handleConfirmMutasiKeluar() {
    const res = await postAction(
      {
        action: 'MUTASI_KELUAR',
        ...mutasiForm,
        destination_school: mutasiForm.destination_school.trim(),
        reason: mutasiForm.reason.trim(),
      },
      'Mutasi keluar siswa berhasil dicatat.'
    );
    if (res) {
      setConfirmMutasiOpen(false);
      if (typeof res.createdLetterNumber === 'string' && res.createdLetterNumber) {
        showToast(
          'success',
          `Mutasi keluar ${typeof res.studentName === 'string' ? res.studentName : 'siswa'} berhasil. Draf Surat Mutasi (${res.createdLetterNumber}) otomatis dibuat di E-Office Persuratan.`
        );
      }
      setMutasiForm({
        student_id: '',
        destination_school: '',
        reason: '',
        mutation_date: getWibTodayDateString(),
        create_letter: true,
      });
    }
  }

  if (loading) {
    return <AkademikLoading label="Memuat data Tahun Ajaran & Kenaikan Kelas..." />;
  }

  if (authStatus === 'unauthenticated') {
    return (
      <div className="max-w-xl mx-auto py-10 px-2">
        <div className="glass-card rounded-3xl p-6 sm:p-8 text-center space-y-4">
          <div className="w-12 h-12 rounded-2xl bg-amber-50 border border-amber-200 text-amber-700 flex items-center justify-center mx-auto">
            <Lock className="w-6 h-6" />
          </div>
          <div className="space-y-1.5">
            <h1 className="text-base sm:text-lg font-bold text-slate-900">Sesi Login Berakhir</h1>
            <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
              {loadError || 'Silakan login kembali untuk mengakses Tahun Ajaran & Mutasi.'}
            </p>
          </div>
          <div className="flex justify-center pt-1">
            <Link
              href={`/login?next=${encodeURIComponent('/portal/akademik/tahun-ajaran')}`}
              className="inline-flex items-center justify-center gap-2 min-h-[40px] px-5 py-2.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold transition"
            >
              <LogIn className="w-4 h-4" /> Masuk Kembali
            </Link>
          </div>
        </div>
      </div>
    );
  }

  if (authStatus === 'forbidden') {
    return (
      <div className="max-w-xl mx-auto py-10 px-2">
        <div className="glass-card rounded-3xl p-6 sm:p-8 text-center space-y-4">
          <div className="w-12 h-12 rounded-2xl bg-rose-50 border border-rose-200 text-rose-700 flex items-center justify-center mx-auto">
            <ShieldAlert className="w-6 h-6" />
          </div>
          <div className="space-y-1.5">
            <h1 className="text-base sm:text-lg font-bold text-slate-900">Akses Ditolak</h1>
            <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
              {loadError || 'Peran akun Anda tidak memiliki izin untuk mengakses halaman ini.'}
            </p>
          </div>
          <div className="flex justify-center pt-1">
            <Link
              href="/portal"
              className="inline-flex items-center justify-center gap-2 min-h-[40px] px-5 py-2.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold transition"
            >
              Kembali ke Beranda Portal
            </Link>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="w-full max-w-6xl mx-auto space-y-5 sm:space-y-6 min-w-0">
      <AkademikToast toast={toast} onDismiss={dismissToast} />
      <AkademikErrorBanner error={loadError} onRetry={() => void loadData(true)} />

      <div
        className={`glass-card rounded-3xl p-4 sm:p-6 space-y-4 min-w-0 transition-opacity ${
          refreshing ? 'opacity-75' : 'opacity-100'
        }`}
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-base sm:text-xl font-extrabold text-slate-900 flex items-center gap-2">
                <CalendarRange className="w-5 h-5 text-emerald-700 shrink-0" />
                <span>Tahun Ajaran, Kenaikan Kelas &amp; Mutasi Keluar</span>
              </h1>
              {!canManage && (
                <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-[10px] font-semibold bg-slate-100 text-slate-600 border border-slate-200">
                  Mode Lihat Saja
                </span>
              )}
            </div>
            <p className="text-xs text-slate-500 leading-relaxed">
              Kelola periode tahun ajaran/semester, promosi &amp; kelulusan massal, serta alur
              mutasi keluar siswa.
            </p>
          </div>
          <button
            type="button"
            disabled={refreshing || submitting}
            onClick={() => void loadData(true)}
            className="min-h-[38px] inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 disabled:opacity-50 transition cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            {refreshing ? 'Memuat...' : 'Segarkan'}
          </button>
        </div>

        <div
          role="tablist"
          aria-label="Menu Tahun Ajaran, Kenaikan Kelas, dan Mutasi"
          className="flex flex-nowrap items-center gap-2 overflow-x-auto border-b border-slate-200/80 pb-3 -mx-1 px-1 no-scrollbar"
        >
          {(
            [
              { id: 'TAHUN', label: 'Manajemen Tahun Ajaran', icon: CalendarRange },
              { id: 'KENAIKAN', label: 'Kenaikan Kelas & Kelulusan Massal', icon: GraduationCap },
              { id: 'MUTASI', label: 'Workflow Mutasi Keluar', icon: UserMinus },
            ] as const
          ).map((item) => {
            const Icon = item.icon;
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setTab(item.id)}
                className={`min-h-[40px] inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold whitespace-nowrap shrink-0 transition cursor-pointer ${
                  active
                    ? 'bg-emerald-700 text-white shadow-xs'
                    : 'bg-white border border-slate-200 text-slate-600 hover:border-emerald-300 hover:text-emerald-700'
                }`}
              >
                <Icon className="w-3.5 h-3.5 shrink-0" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>

        {tab === 'TAHUN' && (
          <div className="space-y-5">
            {canManage && (
              <form
                onSubmit={handleCreateYear}
                noValidate
                className="grid grid-cols-1 sm:grid-cols-12 gap-3 p-4 rounded-2xl bg-slate-50 border border-slate-200/80 text-xs items-end"
              >
                <div className="sm:col-span-4 min-w-0">
                  <label
                    htmlFor="ta-name-input"
                    className="block font-semibold text-slate-700 mb-1"
                  >
                    Tahun Ajaran <span className="text-rose-500">*</span>
                  </label>
                  <input
                    id="ta-name-input"
                    required
                    minLength={4}
                    maxLength={32}
                    value={newYearForm.name}
                    onChange={(e) => setNewYearForm({ ...newYearForm, name: e.target.value })}
                    placeholder="mis. 2027/2028"
                    className="w-full min-w-0 max-w-full min-h-[38px] rounded-xl border border-slate-300 bg-white px-3 py-2 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-500 transition"
                  />
                </div>
                <div className="sm:col-span-3 min-w-0">
                  <label
                    htmlFor="ta-semester-select"
                    className="block font-semibold text-slate-700 mb-1"
                  >
                    Semester <span className="text-rose-500">*</span>
                  </label>
                  <select
                    id="ta-semester-select"
                    value={newYearForm.semester}
                    onChange={(e) =>
                      setNewYearForm({
                        ...newYearForm,
                        semester: e.target.value as 'GANJIL' | 'GENAP',
                      })
                    }
                    className="w-full min-w-0 max-w-full min-h-[38px] rounded-xl border border-slate-300 bg-white px-3 py-2 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-500 transition"
                  >
                    <option value="GANJIL">GANJIL</option>
                    <option value="GENAP">GENAP</option>
                  </select>
                </div>
                <div className="sm:col-span-3 flex items-center sm:pb-2">
                  <label className="inline-flex items-center gap-2 font-semibold text-slate-700 cursor-pointer min-h-[36px]">
                    <input
                      type="checkbox"
                      checked={newYearForm.is_active}
                      onChange={(e) =>
                        setNewYearForm({ ...newYearForm, is_active: e.target.checked })
                      }
                      className="rounded border-slate-300 text-emerald-600"
                    />
                    Langsung Aktifkan
                  </label>
                </div>
                <div className="sm:col-span-2">
                  <button
                    type="submit"
                    disabled={submitting}
                    className="w-full min-h-[38px] inline-flex items-center justify-center gap-1 px-3 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white font-semibold transition cursor-pointer"
                  >
                    {submitting ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Plus className="w-3.5 h-3.5" />
                    )}
                    Tambah
                  </button>
                </div>
              </form>
            )}

            {years.length === 0 ? (
              <AkademikEmptyState
                icon={<CalendarRange className="w-6 h-6" />}
                message="Belum ada data Tahun Ajaran terdaftar."
              />
            ) : (
              <div className="space-y-2.5">
                {years.map((y) => (
                  <div
                    key={y.id}
                    className="modular-card rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs border border-slate-200/80"
                  >
                    <div className="min-w-0">
                      <p className="font-bold text-slate-900 text-sm break-words">
                        Tahun Ajaran {y.name} — Semester {y.semester}
                      </p>
                      <p className="text-[11px] text-slate-500">
                        {y.is_active ? 'Sedang aktif digunakan sistem' : 'Arsip / Non-aktif'}
                      </p>
                    </div>
                    {y.is_active ? (
                      <span className="self-start sm:self-center inline-flex items-center gap-1 px-3 py-1 rounded-full bg-emerald-100 text-emerald-800 font-bold text-[11px] shrink-0">
                        <CheckCircle2 className="w-3.5 h-3.5" /> AKTIF
                      </span>
                    ) : canManage ? (
                      <button
                        type="button"
                        disabled={submitting}
                        onClick={() => setActivateTarget(y)}
                        className="self-start sm:self-center min-h-[36px] px-3.5 py-1.5 rounded-xl border border-emerald-300 bg-emerald-50 hover:bg-emerald-100 disabled:opacity-40 text-emerald-800 font-semibold transition cursor-pointer shrink-0"
                      >
                        Aktifkan
                      </button>
                    ) : (
                      <span className="self-start sm:self-center px-2.5 py-1 rounded-full bg-slate-100 text-slate-500 font-semibold text-[11px] shrink-0">
                        Arsip
                      </span>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {tab === 'KENAIKAN' && (
          <div className="space-y-4 text-xs">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 p-4 rounded-2xl bg-slate-50 border border-slate-200/80">
              <div className="min-w-0">
                <label
                  htmlFor="ta-source-class"
                  className="block font-semibold text-slate-700 mb-1"
                >
                  1. Rombel Asal
                </label>
                <select
                  id="ta-source-class"
                  value={sourceClassId}
                  onChange={(e) => {
                    setSourceClassId(e.target.value);
                    setSelectedStudentIds([]);
                  }}
                  className="w-full min-w-0 max-w-full min-h-[40px] rounded-xl border border-slate-300 bg-white px-3 py-2 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-500 transition"
                >
                  <option value="">-- Pilih Rombel Asal --</option>
                  {classrooms.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name} ({c.grade_level})
                    </option>
                  ))}
                </select>
              </div>
              <div className="min-w-0">
                <label
                  htmlFor="ta-target-year"
                  className="block font-semibold text-slate-700 mb-1"
                >
                  2. Tahun Ajaran Tujuan
                </label>
                <select
                  id="ta-target-year"
                  value={targetYearId}
                  onChange={(e) => {
                    setTargetYearId(e.target.value);
                    setTargetClassId('');
                  }}
                  className="w-full min-w-0 max-w-full min-h-[40px] rounded-xl border border-slate-300 bg-white px-3 py-2 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-500 transition"
                >
                  <option value="">-- Pilih Tahun Ajaran Tujuan --</option>
                  {years.map((y) => (
                    <option key={y.id} value={y.id}>
                      {y.name} ({y.semester})
                    </option>
                  ))}
                </select>
              </div>
              <div className="min-w-0">
                <label
                  htmlFor="ta-target-class"
                  className="block font-semibold text-slate-700 mb-1"
                >
                  3. Rombel Tujuan (Naik Kelas)
                </label>
                <select
                  id="ta-target-class"
                  disabled={!targetYearId}
                  value={targetClassId}
                  onChange={(e) => setTargetClassId(e.target.value)}
                  className="w-full min-w-0 max-w-full min-h-[40px] rounded-xl border border-slate-300 bg-white px-3 py-2 disabled:bg-slate-100 disabled:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-500 transition"
                >
                  <option value="">
                    {!targetYearId
                      ? '-- Pilih Tahun Ajaran Tujuan dulu --'
                      : targetClassrooms.length === 0
                        ? '-- Belum ada rombel pada TA ini --'
                        : '-- Pilih Rombel Tujuan --'}
                  </option>
                  {targetClassrooms.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name} ({c.grade_level})
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {!sourceClassId ? (
              <AkademikEmptyState
                compact
                icon={<Users className="w-6 h-6" />}
                message="Pilih Rombel Asal untuk menampilkan daftar siswa aktif yang akan dinaikkan kelas atau diluluskan."
              />
            ) : sourceStudents.length === 0 ? (
              <AkademikEmptyState
                compact
                icon={<Users className="w-6 h-6" />}
                message="Tidak ada siswa berstatus AKTIF pada rombel asal yang dipilih."
              />
            ) : (
              <div className="space-y-3">
                {canManage && (
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        setSelectedStudentIds(
                          selectedStudentIds.length === sourceStudents.length
                            ? []
                            : sourceStudents.map((s) => s.id)
                        )
                      }
                      className="min-h-[38px] px-3.5 py-1.5 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 font-semibold text-slate-700 transition cursor-pointer"
                    >
                      {selectedStudentIds.length === sourceStudents.length
                        ? 'Batal Pilih Semua'
                        : `Pilih Semua (${sourceStudents.length} siswa)`}
                    </button>
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        disabled={
                          submitting ||
                          selectedStudentIds.length === 0 ||
                          !targetYearId ||
                          !targetClassId
                        }
                        onClick={() => void handlePromoteBatch()}
                        className="min-h-[40px] inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white font-semibold transition cursor-pointer"
                      >
                        <ArrowRightLeft className="w-3.5 h-3.5" />
                        Naikkan Kelas ({selectedStudentIds.length})
                      </button>
                      <input
                        type="number"
                        inputMode="numeric"
                        min={2000}
                        max={2100}
                        value={graduationYearInput}
                        onChange={(e) => setGraduationYearInput(e.target.value)}
                        onBlur={() => {
                          if (!isGraduationYearValid) {
                            setGraduationYearInput(getWibTodayDateString().slice(0, 4));
                          }
                        }}
                        aria-label="Tahun kelulusan"
                        className={`w-24 min-h-[40px] rounded-xl border px-2.5 py-2 font-mono focus:outline-none focus:ring-2 transition ${
                          isGraduationYearValid
                            ? 'border-slate-300 focus:ring-emerald-500/30 focus:border-emerald-500'
                            : 'border-rose-400 focus:ring-rose-500/30 focus:border-rose-500'
                        }`}
                        title="Tahun Lulus (2000–2100)"
                      />
                      <button
                        type="button"
                        disabled={
                          submitting ||
                          selectedStudentIds.length === 0 ||
                          !isGraduationYearValid
                        }
                        onClick={handleRequestGraduateBatch}
                        className="min-h-[40px] inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-slate-900 hover:bg-indigo-700 disabled:opacity-50 text-white font-semibold transition cursor-pointer"
                      >
                        <GraduationCap className="w-3.5 h-3.5" />
                        Luluskan ke Alumni ({selectedStudentIds.length})
                      </button>
                    </div>
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                  {sourceStudents.map((st) => {
                    const checked = selectedStudentIds.includes(st.id);
                    return (
                      <label
                        key={st.id}
                        className={`flex items-center gap-2.5 p-3 rounded-xl border transition ${
                          canManage ? 'cursor-pointer' : 'cursor-default'
                        } ${
                          checked
                            ? 'bg-emerald-50 border-emerald-300'
                            : 'bg-white border-slate-200 hover:bg-slate-50'
                        }`}
                      >
                        {canManage && (
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() =>
                              setSelectedStudentIds((prev) =>
                                prev.includes(st.id)
                                  ? prev.filter((id) => id !== st.id)
                                  : [...prev, st.id]
                              )
                            }
                            className="rounded border-slate-300 text-emerald-600"
                          />
                        )}
                        <div className="min-w-0">
                          <p className="font-bold text-slate-900 truncate">{st.full_name}</p>
                          <p className="text-[10px] text-slate-500 font-mono">
                            NIS: {st.nis || '-'}
                          </p>
                        </div>
                      </label>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        )}

        {tab === 'MUTASI' &&
          (!canManage ? (
            <AkademikEmptyState
              compact
              icon={<UserMinus className="w-6 h-6" />}
              message="Peran akun Anda hanya memiliki akses lihat saja. Workflow mutasi keluar hanya dapat diproses oleh Admin / Kurikulum / Kepala TU."
            />
          ) : (
            <form
              onSubmit={handleRequestMutasiKeluar}
              noValidate
              className="space-y-4 max-w-2xl text-xs"
            >
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="sm:col-span-2 min-w-0">
                  <label
                    htmlFor="ta-mutasi-student"
                    className="block font-semibold text-slate-700 mb-1"
                  >
                    Pilih Siswa Aktif <span className="text-rose-500">*</span>
                  </label>
                  <select
                    id="ta-mutasi-student"
                    required
                    value={mutasiForm.student_id}
                    onChange={(e) => setMutasiForm({ ...mutasiForm, student_id: e.target.value })}
                    className="w-full min-w-0 max-w-full min-h-[40px] rounded-xl border border-slate-300 bg-white px-3 py-2 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-500 transition"
                  >
                    <option value="">
                      -- Pilih Siswa ({activeStudents.length} siswa aktif) --
                    </option>
                    {activeStudents.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.full_name} {s.nis ? `(NIS: ${s.nis})` : ''}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="min-w-0">
                  <label
                    htmlFor="ta-mutasi-dest"
                    className="block font-semibold text-slate-700 mb-1"
                  >
                    Sekolah / Madrasah Tujuan <span className="text-rose-500">*</span>
                  </label>
                  <input
                    id="ta-mutasi-dest"
                    required
                    minLength={2}
                    maxLength={160}
                    value={mutasiForm.destination_school}
                    onChange={(e) =>
                      setMutasiForm({ ...mutasiForm, destination_school: e.target.value })
                    }
                    placeholder="mis. MTsN 2 Kota ..."
                    className="w-full min-w-0 max-w-full min-h-[40px] rounded-xl border border-slate-300 bg-white px-3 py-2 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-500 transition"
                  />
                </div>
                <div className="min-w-0">
                  <label
                    htmlFor="ta-mutasi-date"
                    className="block font-semibold text-slate-700 mb-1"
                  >
                    Tanggal Mutasi <span className="text-rose-500">*</span>
                  </label>
                  <input
                    id="ta-mutasi-date"
                    type="date"
                    required
                    value={mutasiForm.mutation_date}
                    onChange={(e) =>
                      setMutasiForm({ ...mutasiForm, mutation_date: e.target.value })
                    }
                    className="w-full min-w-0 max-w-full min-h-[40px] rounded-xl border border-slate-300 bg-white px-3 py-2 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-500 transition"
                  />
                </div>
                <div className="sm:col-span-2 min-w-0">
                  <label
                    htmlFor="ta-mutasi-reason"
                    className="block font-semibold text-slate-700 mb-1"
                  >
                    Alasan Mutasi <span className="text-rose-500">*</span>
                  </label>
                  <textarea
                    id="ta-mutasi-reason"
                    required
                    minLength={3}
                    maxLength={500}
                    rows={2}
                    value={mutasiForm.reason}
                    onChange={(e) => setMutasiForm({ ...mutasiForm, reason: e.target.value })}
                    placeholder="mis. Mengikuti kepindahan domisili orang tua..."
                    className="w-full min-w-0 max-w-full rounded-xl border border-slate-300 bg-white px-3 py-2 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-500 transition resize-y"
                  />
                </div>
                <label className="sm:col-span-2 inline-flex items-center gap-2 font-semibold text-slate-700 cursor-pointer min-h-[36px]">
                  <input
                    type="checkbox"
                    checked={mutasiForm.create_letter}
                    onChange={(e) =>
                      setMutasiForm({ ...mutasiForm, create_letter: e.target.checked })
                    }
                    className="rounded border-slate-300 text-emerald-600"
                  />
                  Otomatis buat draf Surat Keterangan Pindah / Mutasi di E-Office Persuratan
                </label>
              </div>
              <button
                type="submit"
                disabled={submitting}
                className="min-h-[42px] inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-700 disabled:opacity-50 text-white font-semibold transition cursor-pointer"
              >
                {submitting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                Proses Mutasi Keluar Siswa
              </button>
            </form>
          ))}
      </div>

      {/* Modal Konfirmasi Aktifkan Tahun Ajaran */}
      <AkademikModal
        open={Boolean(activateTarget)}
        onClose={() => {
          if (!submitting) setActivateTarget(null);
        }}
        disableClose={submitting}
        title="Aktifkan Tahun Ajaran?"
      >
        {activateTarget && (
          <div className="space-y-4 text-xs">
            <div className="flex items-start gap-3 rounded-2xl bg-amber-50/85 border border-amber-200/80 p-3.5 text-amber-950">
              <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
              <div className="space-y-1 min-w-0">
                <p className="font-bold break-words">
                  Tahun Ajaran {activateTarget.name} — Semester {activateTarget.semester}
                </p>
                <p className="leading-relaxed text-amber-900">
                  Mengaktifkan tahun ajaran ini akan menonaktifkan tahun ajaran aktif saat ini dan
                  mengubah konteks aktif seluruh modul akademik, KKM, penilaian, dan keuangan.
                </p>
              </div>
            </div>
            <div className="flex flex-col-reverse sm:flex-row justify-end gap-2 pt-1">
              <button
                type="button"
                disabled={submitting}
                onClick={() => setActivateTarget(null)}
                className="min-h-[40px] px-4 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 font-semibold disabled:opacity-40 transition cursor-pointer"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={submitting}
                onClick={() => void handleConfirmActivateYear()}
                className="min-h-[40px] inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 disabled:opacity-60 text-white font-semibold transition cursor-pointer"
              >
                {submitting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                Ya, Aktifkan Tahun Ajaran
              </button>
            </div>
          </div>
        )}
      </AkademikModal>

      {/* Modal Konfirmasi Kelulusan Massal */}
      <AkademikModal
        open={confirmGraduateOpen}
        onClose={() => {
          if (!submitting) setConfirmGraduateOpen(false);
        }}
        disableClose={submitting}
        title="Konfirmasi Kelulusan Massal"
      >
        <div className="space-y-4 text-xs">
          <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
            Anda akan meluluskan <strong>{selectedStudentIds.length} siswa terpilih</strong> ke
            status <strong>LULUS / Alumni (Angkatan {parsedGraduationYear})</strong>. Pastikan
            daftar siswa sudah sesuai sebelum melanjutkan.
          </p>
          <div className="flex flex-col-reverse sm:flex-row justify-end gap-2 pt-1">
            <button
              type="button"
              disabled={submitting}
              onClick={() => setConfirmGraduateOpen(false)}
              className="min-h-[40px] px-4 py-2 rounded-xl border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-40 transition cursor-pointer"
            >
              Batal
            </button>
            <button
              type="button"
              disabled={submitting}
              onClick={() => void handleConfirmGraduateBatch()}
              className="min-h-[40px] inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-indigo-700 hover:bg-indigo-800 disabled:opacity-60 text-white text-xs font-semibold transition cursor-pointer"
            >
              {submitting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              <span>Ya, Luluskan Siswa</span>
            </button>
          </div>
        </div>
      </AkademikModal>

      {/* Modal Konfirmasi Mutasi Keluar Siswa */}
      <AkademikModal
        open={confirmMutasiOpen}
        onClose={() => {
          if (!submitting) setConfirmMutasiOpen(false);
        }}
        disableClose={submitting}
        title="Konfirmasi Mutasi Keluar Siswa"
      >
        <div className="space-y-4 text-xs">
          <div className="flex items-start gap-3 rounded-2xl bg-rose-50/85 border border-rose-200/80 p-3.5 text-rose-950">
            <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
            <div className="space-y-1 min-w-0">
              <p className="font-bold break-words">
                {selectedMutasiStudent?.full_name || 'Siswa Terpilih'}
                {selectedMutasiStudent?.nis ? ` (NIS: ${selectedMutasiStudent.nis})` : ''}
              </p>
              <p className="leading-relaxed text-rose-900">
                Status siswa akan diubah menjadi <strong>MUTASI</strong> per tanggal{' '}
                <strong>{mutasiForm.mutation_date}</strong> menuju{' '}
                <strong>{mutasiForm.destination_school.trim()}</strong>.
                {mutasiForm.create_letter
                  ? ' Draf Surat Keterangan Pindah/Mutasi akan dibuat otomatis di E-Office Persuratan.'
                  : ''}
              </p>
            </div>
          </div>
          <div className="flex flex-col-reverse sm:flex-row justify-end gap-2 pt-1">
            <button
              type="button"
              disabled={submitting}
              onClick={() => setConfirmMutasiOpen(false)}
              className="min-h-[40px] px-4 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 font-semibold disabled:opacity-40 transition cursor-pointer"
            >
              Batal
            </button>
            <button
              type="button"
              disabled={submitting}
              onClick={() => void handleConfirmMutasiKeluar()}
              className="min-h-[40px] inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 disabled:opacity-60 text-white font-semibold transition cursor-pointer"
            >
              {submitting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              Ya, Proses Mutasi Keluar
            </button>
          </div>
        </div>
      </AkademikModal>
    </div>
  );
}
