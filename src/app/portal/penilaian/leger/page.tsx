'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Award,
  Download,
  FileSpreadsheet,
  FileText,
  LayoutGrid,
  Loader2,
  Pencil,
  RefreshCw,
  Search,
  Table2,
  Users,
  X,
} from 'lucide-react';
import {
  AkademikErrorBanner,
  AkademikLoading,
  AkademikToast,
  useAkademikToast,
} from '@/components/portal/akademik/akademik-ui';
import { PermissionDeniedState, SessionExpiredModal } from '@/components/ui/state-views';
import { PERMISSIONS } from '@/lib/auth/rbac';
import {
  exportLegerToXlsx,
  generateConsolidatedERaportPdf,
  type ERaportExtracurricularItem,
} from '@/lib/domain/eraport-consolidated-pdf';
import { useFocusTrap } from '@/lib/hooks/use-focus-trap';
import {
  clearPortalSessionCache,
  usePortalSession,
} from '@/lib/hooks/use-portal-session';
import { formatScoreDecimal } from '@/lib/validation/decimal';
import type { AppRole } from '@/types/database';

interface LegerSubject {
  id: string;
  code: string;
  name: string;
  kkm: number;
}

interface ReportCardMeta {
  attitude_spiritual?: string | null;
  attitude_social?: string | null;
  p5_summary?: string | null;
  extracurricular_notes?: ERaportExtracurricularItem[] | null;
  achievements_notes?: string | null;
  homeroom_notes?: string | null;
  promotion_status?: string | null;
  next_grade_label?: string | null;
  is_published?: boolean;
}

interface LegerRow {
  student_id: string;
  nis: string | null;
  nisn: string | null;
  full_name: string;
  subjectScores: Record<string, number | null>;
  average: number | null;
  rank: number;
  attendance: { sakit: number; izin: number; alpa: number };
  reportCard: ReportCardMeta | null;
}

interface LegerPayload {
  academicYear: { id: string; name: string; semester: string };
  classrooms: Array<{
    id: string;
    name: string;
    grade_level: string;
    homeroom_teacher_name: string | null;
  }>;
  selectedClassroom: {
    id: string;
    name: string;
    grade_level: string;
    homeroom_teacher_name: string | null;
  } | null;
  subjects: LegerSubject[];
  rows: LegerRow[];
  canEdit: boolean;
}

interface ReportCardFormState {
  attitude_spiritual: string;
  attitude_social: string;
  p5_summary: string;
  ekskul_name: string;
  ekskul_grade: string;
  ekskul_notes: string;
  extra_ekskuls: ERaportExtracurricularItem[];
  achievements_notes: string;
  homeroom_notes: string;
  promotion_status: string;
  next_grade_label: string;
  is_published: boolean;
}

type PublishFilter = 'ALL' | 'PUBLISHED' | 'DRAFT';

const LEGER_ALLOWED_ROLES: readonly AppRole[] = [
  ...PERMISSIONS.PENILAIAN_ADMIN_READ,
  'WALI_KELAS',
];

const DEFAULT_RC_FORM: ReportCardFormState = {
  attitude_spiritual: '',
  attitude_social: '',
  p5_summary: '',
  ekskul_name: '',
  ekskul_grade: 'Baik',
  ekskul_notes: '',
  extra_ekskuls: [],
  achievements_notes: '',
  homeroom_notes: '',
  promotion_status: 'MENUNGGU',
  next_grade_label: '',
  is_published: false,
};

export default function LegerERaportPage() {
  const { user, roles, loading: sessionLoading, hasPermission } = usePortalSession();
  const canAccessLeger = hasPermission(LEGER_ALLOWED_ROLES);
  const { toast, showToast, dismissToast } = useAkademikToast(4500);

  const [classroomId, setClassroomId] = useState('');
  const [viewMode, setViewMode] = useState<'TABLE' | 'CARD'>('TABLE');
  const [studentSearch, setStudentSearch] = useState('');
  const [publishFilter, setPublishFilter] = useState<PublishFilter>('ALL');

  const [data, setData] = useState<LegerPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sessionExpired, setSessionExpired] = useState(false);
  const [accessDenied, setAccessDenied] = useState(false);
  const [accessDeniedMessage, setAccessDeniedMessage] = useState<string | undefined>(undefined);

  const [editingRow, setEditingRow] = useState<LegerRow | null>(null);
  const [rcForm, setRcForm] = useState<ReportCardFormState>(DEFAULT_RC_FORM);
  const [saving, setSaving] = useState(false);
  const [downloadingStudentId, setDownloadingStudentId] = useState<string | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const lastFetchedClassRef = useRef<string | null>(null);
  const savingRef = useRef(false);
  const downloadingRef = useRef(false);
  const editDialogRef = useRef<HTMLDivElement>(null);
  const backdropMouseDownRef = useRef(false);

  useFocusTrap(editDialogRef, Boolean(editingRow));

  const closeEditModal = useCallback(() => {
    if (savingRef.current) return;
    setEditingRow(null);
    setRcForm(DEFAULT_RC_FORM);
    backdropMouseDownRef.current = false;
  }, []);

  useEffect(() => {
    if (!editingRow) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !savingRef.current) {
        e.preventDefault();
        e.stopPropagation();
        closeEditModal();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [editingRow, closeEditModal]);

  const runLegerFetch = useCallback(
    async (controller: AbortController, targetClassId?: string) => {
      try {
        const qs = targetClassId ? `?classroomId=${encodeURIComponent(targetClassId)}` : '';
        const res = await fetch(`/api/penilaian/leger${qs}`, {
          cache: 'no-store',
          signal: controller.signal,
        });
        const json = await res.json().catch(() => ({}));
        if (controller.signal.aborted) return;

        if (res.status === 401) {
          clearPortalSessionCache();
          setSessionExpired(true);
          return;
        }
        if (res.status === 403) {
          setAccessDenied(true);
          setAccessDeniedMessage(
            typeof json.error === 'string' ? json.error : undefined
          );
          return;
        }
        if (!res.ok) {
          setError(
            typeof json.error === 'string'
              ? json.error
              : 'Gagal memuat data Leger & E-Raport.'
          );
          return;
        }

        setError(null);
        setAccessDenied(false);
        const payload = json as LegerPayload;
        setData(payload);
        const resolvedId = payload.selectedClassroom?.id || targetClassId || '';
        lastFetchedClassRef.current = resolvedId;
        if (!targetClassId && payload.selectedClassroom?.id) {
          setClassroomId(payload.selectedClassroom.id);
        }
      } catch (err) {
        if (err instanceof Error && err.name === 'AbortError') return;
        if (!controller.signal.aborted) {
          setError('Gagal terhubung ke server.');
        }
      } finally {
        if (!controller.signal.aborted) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    []
  );

  const loadLeger = useCallback(
    async (targetClassId?: string, options?: { background?: boolean }) => {
      if (!user || !canAccessLeger) return;
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;

      if (options?.background) {
        setRefreshing(true);
      } else {
        setLoading(true);
      }
      setError(null);
      await runLegerFetch(controller, targetClassId);
    },
    [user, canAccessLeger, runLegerFetch]
  );

  useEffect(() => {
    if (sessionLoading || !user || !canAccessLeger) return;
    if (classroomId && lastFetchedClassRef.current === classroomId) {
      return;
    }
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    void Promise.resolve().then(() => {
      if (!controller.signal.aborted) {
        return runLegerFetch(controller, classroomId || undefined);
      }
    });
    return () => {
      controller.abort();
    };
  }, [sessionLoading, user, canAccessLeger, classroomId, runLegerFetch]);

  const filteredRows = useMemo(() => {
    const rows = data?.rows || [];
    const q = studentSearch.trim().toLowerCase();
    return rows.filter((row) => {
      const published = Boolean(row.reportCard?.is_published);
      if (publishFilter === 'PUBLISHED' && !published) return false;
      if (publishFilter === 'DRAFT' && published) return false;
      if (!q) return true;
      return (
        row.full_name.toLowerCase().includes(q) ||
        (row.nis || '').toLowerCase().includes(q) ||
        (row.nisn || '').toLowerCase().includes(q)
      );
    });
  }, [data?.rows, studentSearch, publishFilter]);

  const summaryStats = useMemo(() => {
    const rows = data?.rows || [];
    const total = rows.length;
    const publishedCount = rows.filter((r) => Boolean(r.reportCard?.is_published)).length;
    const draftCount = total - publishedCount;
    const withAvg = rows.filter((r) => r.average !== null);
    const classAvg =
      withAvg.length > 0
        ? Math.round(
            (withAvg.reduce((acc, r) => acc + (r.average ?? 0), 0) / withAvg.length) * 100
          ) / 100
        : null;
    return { total, publishedCount, draftCount, classAvg };
  }, [data?.rows]);

  function openEditModal(row: LegerRow) {
    if (!data?.canEdit) return;
    setEditingRow(row);
    const rc = row.reportCard;
    const ekskulList = Array.isArray(rc?.extracurricular_notes)
      ? rc.extracurricular_notes
      : [];
    const firstEkskul = ekskulList[0] || null;
    setRcForm({
      attitude_spiritual: rc?.attitude_spiritual || '',
      attitude_social: rc?.attitude_social || '',
      p5_summary: rc?.p5_summary || '',
      ekskul_name: firstEkskul?.name || '',
      ekskul_grade: firstEkskul?.grade || 'Baik',
      ekskul_notes: firstEkskul?.notes || '',
      extra_ekskuls: ekskulList.slice(1),
      achievements_notes: rc?.achievements_notes || '',
      homeroom_notes: rc?.homeroom_notes || '',
      promotion_status: rc?.promotion_status || 'MENUNGGU',
      next_grade_label: rc?.next_grade_label || '',
      is_published: Boolean(rc?.is_published),
    });
  }

  async function handleSaveReportCard() {
    if (!data?.canEdit || !editingRow || !data?.selectedClassroom || savingRef.current) return;
    savingRef.current = true;
    setSaving(true);
    try {
      const primaryEkskul = rcForm.ekskul_name.trim()
        ? [
            {
              name: rcForm.ekskul_name.trim(),
              grade: rcForm.ekskul_grade,
              notes: rcForm.ekskul_notes.trim(),
            },
          ]
        : [];

      const res = await fetch('/api/penilaian/leger', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          student_id: editingRow.student_id,
          classroom_id: data.selectedClassroom.id,
          attitude_spiritual: rcForm.attitude_spiritual.trim() || null,
          attitude_social: rcForm.attitude_social.trim() || null,
          p5_summary: rcForm.p5_summary.trim() || null,
          extracurricular_notes: [...primaryEkskul, ...rcForm.extra_ekskuls],
          achievements_notes: rcForm.achievements_notes.trim() || null,
          homeroom_notes: rcForm.homeroom_notes.trim() || null,
          promotion_status: rcForm.promotion_status,
          next_grade_label:
            rcForm.promotion_status === 'NAIK_KELAS'
              ? rcForm.next_grade_label.trim() || null
              : null,
          is_published: rcForm.is_published,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (res.status === 401) {
        clearPortalSessionCache();
        setSessionExpired(true);
        return;
      }
      if (res.status === 403) {
        showToast(
          'error',
          typeof json.error === 'string'
            ? json.error
            : 'Anda tidak memiliki izin mengubah catatan E-Raport kelas ini.'
        );
        return;
      }
      if (!res.ok) {
        showToast(
          'error',
          typeof json.error === 'string' ? json.error : 'Gagal menyimpan catatan E-Raport.'
        );
        return;
      }
      const savedStudentName = editingRow.full_name;
      const targetClassId = data.selectedClassroom.id;
      setEditingRow(null);
      setRcForm(DEFAULT_RC_FORM);
      showToast('success', `Catatan E-Raport ${savedStudentName} berhasil disimpan.`);
      await loadLeger(targetClassId, { background: true });
    } catch {
      showToast('error', 'Terjadi kesalahan jaringan saat menyimpan E-Raport.');
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }

  async function handleDownloadStudentPdf(row: LegerRow) {
    if (!data?.selectedClassroom || downloadingRef.current) return;
    downloadingRef.current = true;
    setDownloadingStudentId(row.student_id);
    try {
      await generateConsolidatedERaportPdf({
        studentId: row.student_id,
        fullName: row.full_name,
        nis: row.nis,
        nisn: row.nisn,
        classroomName: data.selectedClassroom.name,
        gradeLevel: data.selectedClassroom.grade_level,
        homeroomTeacherName: data.selectedClassroom.homeroom_teacher_name,
        academicYearName: data.academicYear.name,
        semester: data.academicYear.semester,
        subjects: data.subjects.map((sub) => ({
          subjectId: sub.id,
          subjectCode: sub.code,
          subjectName: sub.name,
          kkm: sub.kkm,
          score: row.subjectScores[sub.id] ?? null,
        })),
        attendance: row.attendance,
        attitudeSpiritual: row.reportCard?.attitude_spiritual,
        attitudeSocial: row.reportCard?.attitude_social,
        p5Summary: row.reportCard?.p5_summary,
        extracurriculars: Array.isArray(row.reportCard?.extracurricular_notes)
          ? row.reportCard?.extracurricular_notes
          : [],
        achievementsNotes: row.reportCard?.achievements_notes,
        homeroomNotes: row.reportCard?.homeroom_notes,
        promotionStatus: row.reportCard?.promotion_status,
        nextGradeLabel: row.reportCard?.next_grade_label,
      });
    } catch {
      showToast('error', 'Gagal membuat dokumen PDF E-Raport.');
    } finally {
      downloadingRef.current = false;
      setDownloadingStudentId(null);
    }
  }

  function handleExportLegerExcel() {
    if (!data?.selectedClassroom || data.rows.length === 0) return;
    try {
      exportLegerToXlsx({
        classroomName: data.selectedClassroom.name,
        academicYearName: data.academicYear.name,
        semester: data.academicYear.semester,
        subjects: data.subjects.map((s) => ({ code: s.code, name: s.name })),
        rows: data.rows.map((r) => ({
          rank: r.rank,
          nis: r.nis,
          fullName: r.full_name,
          scoresBySubject: data.subjects.map((s) => r.subjectScores[s.id] ?? null),
          average: r.average,
          attendance: r.attendance,
          promotionStatus: r.reportCard?.promotion_status || 'MENUNGGU',
        })),
      });
    } catch {
      showToast('error', 'Gagal mengekspor file XLSX leger.');
    }
  }

  if (sessionLoading) {
    return <AkademikLoading label="Memverifikasi sesi dan hak akses..." />;
  }

  if (!user || sessionExpired) {
    return (
      <div className="max-w-7xl mx-auto py-8">
        <SessionExpiredModal open loginHref="/login?next=/portal/penilaian/leger" />
      </div>
    );
  }

  if (!canAccessLeger || accessDenied) {
    return (
      <div className="max-w-7xl mx-auto py-4">
        <PermissionDeniedState
          title="Akses Leger & E-Raport Dibatasi"
          description={
            accessDeniedMessage ||
            'Halaman Leger & E-Raport hanya dapat diakses oleh Admin Akademik/TU dan Wali Kelas untuk kelas perwaliannya.'
          }
          currentRoles={roles}
          backHref="/portal"
          backLabel="Kembali ke Dashboard Portal"
        />
      </div>
    );
  }

  return (
    <div className="max-w-7xl mx-auto space-y-5 pb-6">
      <AkademikToast toast={toast} onDismiss={dismissToast} />

      <div className="glass-card rounded-3xl p-4 sm:p-6 space-y-4">
        {/* Header & Toolbar */}
        <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4">
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              {data?.academicYear && (
                <span className="px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-slate-100 text-slate-700">
                  TA {data.academicYear.name} ({data.academicYear.semester})
                </span>
              )}
              {data && (
                <span
                  className={`px-2.5 py-0.5 rounded-full text-[11px] font-semibold ${
                    data.canEdit
                      ? 'bg-emerald-50 text-emerald-700 border border-emerald-200/80'
                      : 'bg-sky-50 text-sky-700 border border-sky-200/80'
                  }`}
                >
                  {data.canEdit ? 'Mode Kelola E-Raport' : 'Mode Lihat (Read-Only)'}
                </span>
              )}
            </div>
            <h1 className="text-base sm:text-xl font-extrabold text-slate-900 flex items-center gap-2">
              <Award className="w-5 h-5 text-emerald-700 shrink-0" />
              <span>Leger Nilai Kelas &amp; E-Raport Konsolidasi</span>
            </h1>
            <p className="text-xs text-slate-500 leading-relaxed">
              Konsolidasi nilai raport seluruh mata pelajaran, peringkat kelas, catatan wali kelas,
              dan cetak Buku E-Raport PDF ber-QR resmi.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {data && data.classrooms.length > 0 && (
              <select
                value={classroomId || data.selectedClassroom?.id || ''}
                onChange={(e) => {
                  const nextId = e.target.value;
                  setLoading(true);
                  setStudentSearch('');
                  setPublishFilter('ALL');
                  setClassroomId(nextId);
                }}
                aria-label="Pilih rombel kelas"
                className="w-full sm:w-auto min-h-[38px] rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-800 focus:outline-none focus:ring-2 focus:ring-emerald-500"
              >
                {data.classrooms.map((c) => (
                  <option key={c.id} value={c.id}>
                    Kelas {c.name} ({c.grade_level})
                  </option>
                ))}
              </select>
            )}
            <div
              role="group"
              aria-label="Pilih tampilan data leger"
              className="inline-flex items-center rounded-xl border border-slate-200 bg-slate-100/80 p-0.5"
            >
              <button
                type="button"
                aria-pressed={viewMode === 'TABLE'}
                onClick={() => setViewMode('TABLE')}
                className={`min-h-[34px] inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-semibold transition ${
                  viewMode === 'TABLE'
                    ? 'bg-white text-emerald-700 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Table2 className="w-3.5 h-3.5" />
                <span>Tabel</span>
              </button>
              <button
                type="button"
                aria-pressed={viewMode === 'CARD'}
                onClick={() => setViewMode('CARD')}
                className={`min-h-[34px] inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-semibold transition ${
                  viewMode === 'CARD'
                    ? 'bg-white text-emerald-700 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <LayoutGrid className="w-3.5 h-3.5" />
                <span>Kartu</span>
              </button>
            </div>
            <button
              type="button"
              disabled={!data || data.rows.length === 0 || loading}
              onClick={handleExportLegerExcel}
              className="flex-1 sm:flex-initial min-h-[38px] inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-semibold transition"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              <span>Ekspor XLSX</span>
            </button>
            <button
              type="button"
              aria-busy={refreshing || undefined}
              disabled={loading || refreshing}
              onClick={() => void loadLeger(classroomId || undefined, { background: true })}
              aria-label="Segarkan data leger"
              className="min-w-[38px] min-h-[38px] inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 transition disabled:opacity-50"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${loading || refreshing ? 'animate-spin' : ''}`}
              />
            </button>
          </div>
        </div>

        {/* Summary Strip & Homeroom Info */}
        {!loading && !error && data?.selectedClassroom && (
          <div className="pt-3 border-t border-slate-100 space-y-3">
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5">
              <div className="rounded-2xl bg-slate-50/90 border border-slate-200/70 px-3.5 py-2.5">
                <p className="text-[11px] font-semibold text-slate-500">Wali Kelas</p>
                <p className="text-xs sm:text-sm font-bold text-slate-900 truncate mt-0.5 flex items-center gap-1.5">
                  <Users className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                  <span className="truncate">
                    {data.selectedClassroom.homeroom_teacher_name || 'Belum diatur'}
                  </span>
                </p>
              </div>
              <div className="rounded-2xl bg-slate-50/90 border border-slate-200/70 px-3.5 py-2.5">
                <p className="text-[11px] font-semibold text-slate-500">Jumlah Siswa</p>
                <p className="text-sm sm:text-base font-extrabold text-slate-900 mt-0.5 tabular-nums">
                  {summaryStats.total}{' '}
                  <span className="text-[11px] font-normal text-slate-400">
                    • {data.subjects.length} Mapel
                  </span>
                </p>
              </div>
              <div className="rounded-2xl bg-slate-50/90 border border-slate-200/70 px-3.5 py-2.5">
                <p className="text-[11px] font-semibold text-slate-500">Rata-rata Kelas</p>
                <p className="text-sm sm:text-base font-extrabold text-emerald-700 mt-0.5 font-mono tabular-nums">
                  {formatScoreDecimal(summaryStats.classAvg)}
                </p>
              </div>
              <div className="rounded-2xl bg-slate-50/90 border border-slate-200/70 px-3.5 py-2.5">
                <p className="text-[11px] font-semibold text-slate-500">Status E-Raport</p>
                <p className="text-sm sm:text-base font-extrabold text-slate-900 mt-0.5 tabular-nums">
                  <span className="text-emerald-700">{summaryStats.publishedCount}</span>
                  <span className="text-xs font-normal text-slate-400">
                    {' '}
                    / {summaryStats.total} Terbit
                  </span>
                </p>
              </div>
            </div>

            {data.rows.length > 0 && (
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                <div className="relative flex-1 min-w-0">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={studentSearch}
                    onChange={(e) => setStudentSearch(e.target.value)}
                    placeholder="Cari nama, NIS, atau NISN siswa..."
                    aria-label="Cari siswa di leger"
                    className="w-full pl-8 pr-9 py-2 rounded-xl border border-slate-200 bg-white text-xs text-slate-800 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                  />
                  {studentSearch && (
                    <button
                      type="button"
                      onClick={() => setStudentSearch('')}
                      aria-label="Hapus pencarian siswa"
                      className="min-w-[32px] min-h-[32px] inline-flex items-center justify-center rounded-lg absolute right-1 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 hover:bg-slate-100"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                  {(
                    [
                      { key: 'ALL', label: `Semua (${summaryStats.total})` },
                      { key: 'PUBLISHED', label: `Terbit (${summaryStats.publishedCount})` },
                      { key: 'DRAFT', label: `Draft (${summaryStats.draftCount})` },
                    ] as const
                  ).map((tab) => {
                    const active = publishFilter === tab.key;
                    return (
                      <button
                        key={tab.key}
                        type="button"
                        onClick={() => setPublishFilter(tab.key)}
                        className={`min-h-[34px] px-3 py-1.5 rounded-xl text-[11px] font-semibold transition ${
                          active
                            ? 'bg-emerald-600 text-white shadow-xs'
                            : 'bg-white border border-slate-200 text-slate-600 hover:bg-slate-50'
                        }`}
                      >
                        {tab.label}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        )}

        {/* Main Content */}
        {loading ? (
          <AkademikLoading label="Memuat konsolidasi leger kelas..." />
        ) : error ? (
          <AkademikErrorBanner
            error={error}
            onRetry={() => void loadLeger(classroomId || undefined)}
          />
        ) : !data || data.classrooms.length === 0 ? (
          <div className="rounded-2xl bg-slate-50 border border-dashed border-slate-200 p-8 text-center text-xs text-slate-500">
            Belum ada rombongan belajar yang tersedia untuk peran Anda pada Tahun Ajaran aktif.
          </div>
        ) : data.rows.length === 0 ? (
          <div className="rounded-2xl bg-slate-50 border border-dashed border-slate-200 p-8 text-center text-xs text-slate-500">
            Belum ada siswa terdaftar di rombel ini untuk Tahun Ajaran aktif.
          </div>
        ) : filteredRows.length === 0 ? (
          <div className="rounded-2xl bg-slate-50 border border-dashed border-slate-200 p-8 text-center space-y-2.5">
            <p className="text-xs text-slate-500">
              Tidak ada siswa yang cocok dengan filter atau pencarian saat ini.
            </p>
            <button
              type="button"
              onClick={() => {
                setStudentSearch('');
                setPublishFilter('ALL');
              }}
              className="inline-flex items-center justify-center px-3.5 py-2 rounded-xl bg-white border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-100 transition"
            >
              Reset Pencarian &amp; Filter
            </button>
          </div>
        ) : viewMode === 'TABLE' ? (
          <div className="overflow-x-auto rounded-2xl border border-slate-200">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 text-slate-700 font-bold border-b border-slate-200">
                <tr>
                  <th className="px-3 py-2.5 text-center w-14">Rank</th>
                  <th className="sticky left-0 z-10 bg-slate-50 border-r border-slate-200/80 px-3 py-2.5 min-w-[180px]">
                    Siswa
                  </th>
                  {data.subjects.map((sub) => (
                    <th
                      key={sub.id}
                      className="px-2.5 py-2.5 text-center whitespace-nowrap"
                      title={`${sub.name} (KKM ${sub.kkm})`}
                    >
                      {sub.code || sub.name.slice(0, 6)}
                    </th>
                  ))}
                  <th className="px-3 py-2.5 text-center">Rata2</th>
                  <th className="px-3 py-2.5 text-center">S/I/A</th>
                  <th className="px-3 py-2.5 text-center">Status</th>
                  <th className="px-3 py-2.5 text-right">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 bg-white">
                {filteredRows.map((row) => (
                  <tr key={row.student_id} className="group hover:bg-slate-50/70">
                    <td className="px-3 py-2.5 text-center font-black text-emerald-700 tabular-nums">
                      #{row.rank}
                    </td>
                    <td className="sticky left-0 z-10 bg-white group-hover:bg-slate-50 border-r border-slate-100 px-3 py-2.5 min-w-[180px]">
                      <p className="font-bold text-slate-900">{row.full_name}</p>
                      <p className="text-[10px] text-slate-400 font-mono">
                        NIS: {row.nis || '-'}
                      </p>
                    </td>
                    {data.subjects.map((sub) => {
                      const val = row.subjectScores[sub.id];
                      const belowKkm = val !== null && val < sub.kkm;
                      return (
                        <td
                          key={sub.id}
                          className={`px-2.5 py-2.5 text-center font-mono tabular-nums ${
                            belowKkm
                              ? 'text-rose-600 font-bold bg-rose-50/40'
                              : 'text-slate-700'
                          }`}
                        >
                          {formatScoreDecimal(val)}
                        </td>
                      );
                    })}
                    <td className="px-3 py-2.5 text-center font-mono font-bold text-slate-900 tabular-nums">
                      {formatScoreDecimal(row.average)}
                    </td>
                    <td className="px-3 py-2.5 text-center font-mono text-[11px] text-slate-600 tabular-nums">
                      {row.attendance.sakit}/{row.attendance.izin}/{row.attendance.alpa}
                    </td>
                    <td className="px-3 py-2.5 text-center">
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                          row.reportCard?.is_published
                            ? 'bg-emerald-50 text-emerald-700'
                            : 'bg-slate-100 text-slate-500'
                        }`}
                      >
                        {row.reportCard?.is_published ? 'Terbit' : 'Draft'}
                      </span>
                    </td>
                    <td className="px-3 py-2.5 text-right whitespace-nowrap space-x-1.5">
                      {data.canEdit && (
                        <button
                          type="button"
                          onClick={() => openEditModal(row)}
                          className="min-h-[32px] inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white hover:border-emerald-300 text-slate-700 font-semibold transition"
                          title="Edit Catatan & Non-Akademik"
                        >
                          <Pencil className="w-3 h-3" /> Catatan
                        </button>
                      )}
                      <button
                        type="button"
                        aria-busy={downloadingStudentId === row.student_id || undefined}
                        disabled={Boolean(downloadingStudentId)}
                        onClick={() => void handleDownloadStudentPdf(row)}
                        className="min-h-[32px] inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-900 hover:bg-emerald-700 disabled:opacity-50 text-white font-semibold transition"
                        title="Cetak Buku E-Raport PDF"
                      >
                        {downloadingStudentId === row.student_id ? (
                          <Loader2 className="w-3 h-3 animate-spin" />
                        ) : (
                          <Download className="w-3 h-3" />
                        )}
                        PDF
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
            {filteredRows.map((row) => {
              const belowKkmCount = data.subjects.reduce((acc, sub) => {
                const val = row.subjectScores[sub.id];
                return val !== null && val < sub.kkm ? acc + 1 : acc;
              }, 0);

              return (
                <article
                  key={row.student_id}
                  className="rounded-2xl border border-slate-200 bg-white p-4 space-y-3.5 shadow-2xs min-w-0"
                >
                  {/* Header Kartu: Peringkat, Nama, NIS, Status */}
                  <div className="flex items-start justify-between gap-2.5">
                    <div className="flex items-start gap-2.5 min-w-0">
                      <span className="inline-flex items-center justify-center min-w-[36px] h-9 px-2 rounded-xl bg-emerald-50 border border-emerald-200/70 text-emerald-700 text-xs font-black tabular-nums shrink-0">
                        #{row.rank}
                      </span>
                      <div className="min-w-0">
                        <h2 className="text-sm font-bold text-slate-900 leading-snug [overflow-wrap:anywhere]">
                          {row.full_name}
                        </h2>
                        <p className="text-[11px] text-slate-500 font-mono mt-0.5 break-all">
                          NIS: {row.nis || '-'}
                          {row.nisn ? ` • NISN: ${row.nisn}` : ''}
                        </p>
                      </div>
                    </div>
                    <span
                      className={`px-2.5 py-1 rounded-full text-[10px] font-bold shrink-0 ${
                        row.reportCard?.is_published
                          ? 'bg-emerald-50 text-emerald-700 border border-emerald-200/60'
                          : 'bg-slate-100 text-slate-500 border border-slate-200/70'
                      }`}
                    >
                      {row.reportCard?.is_published ? 'Terbit' : 'Draft'}
                    </span>
                  </div>

                  {/* Ringkasan Rata-rata, Kehadiran, & Status KKM */}
                  <div className="grid grid-cols-3 gap-2">
                    <div className="rounded-xl bg-slate-50 border border-slate-200/70 px-2.5 py-2 text-center">
                      <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">
                        Rata-Rata
                      </p>
                      <p className="text-sm font-extrabold font-mono text-slate-900 mt-0.5 tabular-nums">
                        {formatScoreDecimal(row.average)}
                      </p>
                    </div>
                    <div className="rounded-xl bg-slate-50 border border-slate-200/70 px-2.5 py-2 text-center">
                      <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">
                        S / I / A
                      </p>
                      <p className="text-sm font-bold font-mono text-slate-800 mt-0.5 tabular-nums">
                        {row.attendance.sakit}/{row.attendance.izin}/{row.attendance.alpa}
                      </p>
                    </div>
                    <div
                      className={`rounded-xl border px-2.5 py-2 text-center ${
                        belowKkmCount > 0
                          ? 'bg-rose-50/70 border-rose-200/80'
                          : 'bg-emerald-50/60 border-emerald-200/70'
                      }`}
                    >
                      <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">
                        &lt; KKM
                      </p>
                      <p
                        className={`text-sm font-extrabold font-mono mt-0.5 tabular-nums ${
                          belowKkmCount > 0 ? 'text-rose-700' : 'text-emerald-700'
                        }`}
                      >
                        {belowKkmCount}
                      </p>
                    </div>
                  </div>

                  {/* Daftar Nilai per Mata Pelajaran */}
                  {data.subjects.length > 0 && (
                    <div className="space-y-1.5">
                      <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                        Nilai Mata Pelajaran ({data.subjects.length})
                      </p>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                        {data.subjects.map((sub) => {
                          const val = row.subjectScores[sub.id];
                          const belowKkm = val !== null && val < sub.kkm;
                          return (
                            <div
                              key={sub.id}
                              className={`flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-xl border text-xs min-w-0 ${
                                belowKkm
                                  ? 'bg-rose-50/60 border-rose-200/80'
                                  : 'bg-slate-50/70 border-slate-200/70'
                              }`}
                            >
                              <div className="min-w-0">
                                <p
                                  className="font-semibold text-slate-800 truncate"
                                  title={sub.name}
                                >
                                  {sub.name}
                                </p>
                                <p className="text-[10px] text-slate-400 font-mono">
                                  {sub.code ? `${sub.code} • ` : ''}KKM {sub.kkm}
                                </p>
                              </div>
                              <span
                                className={`font-mono text-xs font-extrabold tabular-nums shrink-0 ${
                                  belowKkm ? 'text-rose-700' : 'text-slate-900'
                                }`}
                              >
                                {formatScoreDecimal(val)}
                              </span>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {/* Aksi Kartu */}
                  <div className="flex flex-wrap items-center justify-end gap-2 pt-2.5 border-t border-slate-100">
                    {data.canEdit && (
                      <button
                        type="button"
                        onClick={() => openEditModal(row)}
                        className="flex-1 sm:flex-none min-h-[38px] inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-200 bg-white hover:border-emerald-300 text-slate-700 text-xs font-semibold transition"
                        title="Edit Catatan & Non-Akademik"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                        <span>Catatan</span>
                      </button>
                    )}
                    <button
                      type="button"
                      aria-busy={downloadingStudentId === row.student_id || undefined}
                      disabled={Boolean(downloadingStudentId)}
                      onClick={() => void handleDownloadStudentPdf(row)}
                      className="flex-1 sm:flex-none min-h-[38px] inline-flex items-center justify-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-slate-900 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-semibold transition"
                      title="Cetak Buku E-Raport PDF"
                    >
                      {downloadingStudentId === row.student_id ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Download className="w-3.5 h-3.5" />
                      )}
                      <span>Cetak PDF</span>
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </div>

      {/* Modal Catatan Non-Akademik E-Raport */}
      {editingRow && data?.canEdit && (
        <div
          onMouseDown={(e) => {
            backdropMouseDownRef.current = e.target === e.currentTarget;
          }}
          onClick={(e) => {
            if (backdropMouseDownRef.current && e.target === e.currentTarget && !saving) {
              closeEditModal();
            }
            backdropMouseDownRef.current = false;
          }}
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/55 backdrop-blur-xs p-3 sm:p-4 overscroll-contain"
        >
          <div
            ref={editDialogRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby="leger-edit-modal-title"
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-xl max-h-[90dvh] flex flex-col overflow-hidden rounded-3xl bg-white shadow-2xl border border-slate-200 text-xs"
          >
            {/* Header Modal (Sticky) */}
            <div className="flex items-start justify-between gap-3 px-5 pt-5 pb-3.5 sm:px-6 sm:pt-6 border-b border-slate-100 shrink-0">
              <div className="min-w-0">
                <h2
                  id="leger-edit-modal-title"
                  className="text-sm sm:text-base font-bold text-slate-900 flex items-center gap-1.5"
                >
                  <FileText className="w-4 h-4 text-emerald-700 shrink-0" />
                  <span className="truncate">Catatan E-Raport — {editingRow.full_name}</span>
                </h2>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  Lengkapi sikap, P5-PPRA, ekskul, catatan wali kelas, dan keputusan akhir.
                </p>
              </div>
              <button
                type="button"
                disabled={saving}
                onClick={closeEditModal}
                aria-label="Tutup dialog"
                className="min-w-[44px] min-h-[44px] sm:min-w-[36px] sm:min-h-[36px] inline-flex items-center justify-center rounded-xl text-slate-400 hover:text-slate-700 hover:bg-slate-100 shrink-0 -mr-1.5 -mt-1.5 transition disabled:opacity-50"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Body Modal (Scrollable) */}
            <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 py-4 sm:px-6 space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label
                    htmlFor="rc-spiritual"
                    className="block font-semibold text-slate-700 mb-1"
                  >
                    Sikap Spiritual
                  </label>
                  <input
                    id="rc-spiritual"
                    value={rcForm.attitude_spiritual}
                    onChange={(e) =>
                      setRcForm((prev) => ({ ...prev, attitude_spiritual: e.target.value }))
                    }
                    placeholder="Baik, taat beribadah..."
                    className="w-full rounded-xl border border-slate-300 px-3 py-2 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                  />
                </div>
                <div>
                  <label
                    htmlFor="rc-social"
                    className="block font-semibold text-slate-700 mb-1"
                  >
                    Sikap Sosial
                  </label>
                  <input
                    id="rc-social"
                    value={rcForm.attitude_social}
                    onChange={(e) =>
                      setRcForm((prev) => ({ ...prev, attitude_social: e.target.value }))
                    }
                    placeholder="Disiplin, santun, peduli..."
                    className="w-full rounded-xl border border-slate-300 px-3 py-2 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                  />
                </div>
                <div>
                  <label
                    htmlFor="rc-ekskul-name"
                    className="block font-semibold text-slate-700 mb-1"
                  >
                    Ekstrakurikuler
                  </label>
                  <input
                    id="rc-ekskul-name"
                    value={rcForm.ekskul_name}
                    onChange={(e) =>
                      setRcForm((prev) => ({ ...prev, ekskul_name: e.target.value }))
                    }
                    placeholder="mis. Pramuka / Tahfidz"
                    className="w-full rounded-xl border border-slate-300 px-3 py-2 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                  />
                </div>
                <div>
                  <label
                    htmlFor="rc-ekskul-grade"
                    className="block font-semibold text-slate-700 mb-1"
                  >
                    Predikat Ekskul
                  </label>
                  <select
                    id="rc-ekskul-grade"
                    value={rcForm.ekskul_grade}
                    onChange={(e) =>
                      setRcForm((prev) => ({ ...prev, ekskul_grade: e.target.value }))
                    }
                    className="w-full rounded-xl border border-slate-300 px-3 py-2 bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500"
                  >
                    <option value="Sangat Baik">Sangat Baik</option>
                    <option value="Baik">Baik</option>
                    <option value="Cukup">Cukup</option>
                  </select>
                </div>
                {rcForm.extra_ekskuls.length > 0 && (
                  <p className="sm:col-span-2 text-[11px] text-slate-500 bg-slate-50 border border-slate-200/80 rounded-xl px-3 py-2">
                    +{rcForm.extra_ekskuls.length} ekstrakurikuler tambahan milik siswa ini akan
                    tetap dipertahankan saat menyimpan.
                  </p>
                )}
                <div className="sm:col-span-2">
                  <label
                    htmlFor="rc-p5"
                    className="block font-semibold text-slate-700 mb-1"
                  >
                    Ringkasan Projek P5 / PPRA
                  </label>
                  <textarea
                    id="rc-p5"
                    rows={2}
                    value={rcForm.p5_summary}
                    onChange={(e) =>
                      setRcForm((prev) => ({ ...prev, p5_summary: e.target.value }))
                    }
                    placeholder="Catatan capaian Projek Penguatan Profil Pelajar..."
                    className="w-full rounded-xl border border-slate-300 px-3 py-2 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label
                    htmlFor="rc-achievements"
                    className="block font-semibold text-slate-700 mb-1"
                  >
                    Prestasi Siswa
                  </label>
                  <input
                    id="rc-achievements"
                    value={rcForm.achievements_notes}
                    onChange={(e) =>
                      setRcForm((prev) => ({ ...prev, achievements_notes: e.target.value }))
                    }
                    placeholder="mis. Juara 1 KSM Matematika Tingkat Kabupaten"
                    className="w-full rounded-xl border border-slate-300 px-3 py-2 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label
                    htmlFor="rc-homeroom-notes"
                    className="block font-semibold text-slate-700 mb-1"
                  >
                    Catatan Wali Kelas
                  </label>
                  <textarea
                    id="rc-homeroom-notes"
                    rows={2}
                    value={rcForm.homeroom_notes}
                    onChange={(e) =>
                      setRcForm((prev) => ({ ...prev, homeroom_notes: e.target.value }))
                    }
                    placeholder="Motivasi & saran perkembangan siswa..."
                    className="w-full rounded-xl border border-slate-300 px-3 py-2 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                  />
                </div>
                <div>
                  <label
                    htmlFor="rc-promotion-status"
                    className="block font-semibold text-slate-700 mb-1"
                  >
                    Keputusan Akhir
                  </label>
                  <select
                    id="rc-promotion-status"
                    value={rcForm.promotion_status}
                    onChange={(e) =>
                      setRcForm((prev) => ({ ...prev, promotion_status: e.target.value }))
                    }
                    className="w-full rounded-xl border border-slate-300 px-3 py-2 bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500"
                  >
                    <option value="MENUNGGU">Menunggu (Semester Ganjil)</option>
                    <option value="NAIK_KELAS">Naik Kelas</option>
                    <option value="TINGGAL_KELAS">Tinggal Kelas</option>
                    <option value="LULUS">Lulus</option>
                    <option value="TIDAK_LULUS">Tidak Lulus</option>
                  </select>
                </div>
                <div>
                  <label
                    htmlFor="rc-next-grade"
                    className="block font-semibold text-slate-700 mb-1"
                  >
                    Tingkat Tujuan (jika Naik)
                  </label>
                  <input
                    id="rc-next-grade"
                    disabled={rcForm.promotion_status !== 'NAIK_KELAS'}
                    value={rcForm.next_grade_label}
                    onChange={(e) =>
                      setRcForm((prev) => ({ ...prev, next_grade_label: e.target.value }))
                    }
                    placeholder="mis. VIII / IX / XI"
                    className="w-full rounded-xl border border-slate-300 px-3 py-2 focus:outline-none focus:ring-2 focus:ring-emerald-500 disabled:bg-slate-100 disabled:text-slate-400"
                  />
                </div>
                <label className="sm:col-span-2 min-h-[38px] inline-flex items-center gap-2 font-semibold text-slate-700 cursor-pointer pt-1">
                  <input
                    type="checkbox"
                    checked={rcForm.is_published}
                    onChange={(e) =>
                      setRcForm((prev) => ({ ...prev, is_published: e.target.checked }))
                    }
                    className="w-4 h-4 rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
                  />
                  <span>
                    Terbitkan E-Raport (dapat diunduh langsung oleh Siswa &amp; Orang Tua)
                  </span>
                </label>
              </div>
            </div>

            {/* Footer Modal (Sticky) */}
            <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2 px-5 pt-3 pb-[max(1.25rem,env(safe-area-inset-bottom))] sm:px-6 sm:pb-5 border-t border-slate-100 bg-slate-50/60 shrink-0">
              <button
                type="button"
                disabled={saving}
                onClick={closeEditModal}
                className="w-full sm:w-auto min-h-[42px] sm:min-h-[38px] px-4 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-600 font-semibold transition disabled:opacity-50"
              >
                Batal
              </button>
              <button
                type="button"
                aria-busy={saving || undefined}
                disabled={saving}
                onClick={() => void handleSaveReportCard()}
                className="w-full sm:w-auto min-h-[42px] sm:min-h-[38px] inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white font-semibold shadow-xs transition"
              >
                {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>{saving ? 'Menyimpan...' : 'Simpan E-Raport'}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
