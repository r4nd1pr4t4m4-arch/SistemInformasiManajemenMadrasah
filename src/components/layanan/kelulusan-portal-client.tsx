'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as XLSX from 'xlsx';
import {
  Archive,
  CheckCircle2,
  Download,
  Edit3,
  FileSpreadsheet,
  FileText,
  GraduationCap,
  Loader2,
  Plus,
  RefreshCw,
  Settings,
  Trash2,
  Upload,
  Users,
  X,
} from 'lucide-react';
import {
  downloadKelulusanTemplateExcel,
  exportKelulusanExcel,
  exportKelulusanPdf,
} from '@/lib/layanan/kelulusan-export';
import { computeGraduationPredicate } from '@/lib/layanan/wib';
import {
  DEFAULT_PREDICATE_RULES,
  type KelulusanPeriod,
  type KelulusanStatus,
  type KelulusanStudent,
  type PredicateRule,
} from '@/lib/layanan/types';

interface PermissionsState {
  canManage: boolean;
  canViewAll: boolean;
  canDeletePermanent: boolean;
  isHomeroomOnly: boolean;
  homeroomClassIds: string[];
}

interface ClassroomOption {
  id: string;
  name: string;
  grade_level: number;
}

function toWibDatetimeLocalInput(iso?: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const wib = new Date(d.getTime() + 7 * 60 * 60 * 1000);
  return wib.toISOString().slice(0, 16);
}

function fromWibDatetimeLocalInput(localVal: string): string {
  if (!localVal) return '';
  return `${localVal}:00+07:00`;
}

function formatWib(iso?: string | null): string {
  if (!iso) return '-';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '-';
  return (
    new Intl.DateTimeFormat('id-ID', {
      timeZone: 'Asia/Jakarta',
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(d) + ' WIB'
  );
}

export function KelulusanPortalClient() {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const [periods, setPeriods] = useState<KelulusanPeriod[]>([]);
  const [institutionName, setInstitutionName] = useState<string>('Madrasah');
  const [selectedPeriodId, setSelectedPeriodId] = useState<string>('');
  const [students, setStudents] = useState<KelulusanStudent[]>([]);
  const [loadingStudents, setLoadingStudents] = useState(false);
  const [permissions, setPermissions] = useState<PermissionsState>({
    canManage: false,
    canViewAll: false,
    canDeletePermanent: false,
    isHomeroomOnly: false,
    homeroomClassIds: [],
  });

  // Filters
  const [searchQ, setSearchQ] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [classFilter, setClassFilter] = useState('');
  const [checkedFilter, setCheckedFilter] = useState('ALL');

  // Period Modal
  const [showPeriodModal, setShowPeriodModal] = useState(false);
  const [editingPeriod, setEditingPeriod] = useState<KelulusanPeriod | null>(null);
  const [pTitle, setPTitle] = useState('');
  const [pYear, setPYear] = useState('');
  const [pOpenAt, setPOpenAt] = useState('');
  const [pCloseAt, setPCloseAt] = useState('');
  const [pIsActive, setPIsActive] = useState(true);
  const [pWelcome, setPWelcome] = useState('');
  const [pNotice, setPNotice] = useState('');
  const [pPassMsg, setPPassMsg] = useState('');
  const [pFailMsg, setPFailMsg] = useState('');
  const [pPendingIntro, setPPendingIntro] = useState('');
  const [pRules, setPRules] = useState<PredicateRule[]>(DEFAULT_PREDICATE_RULES);
  const [savingPeriod, setSavingPeriod] = useState(false);

  // Student Modal
  const [showStudentModal, setShowStudentModal] = useState(false);
  const [editingStudent, setEditingStudent] = useState<KelulusanStudent | null>(null);
  const [sNisn, setSNisn] = useState('');
  const [sNis, setSNis] = useState('');
  const [sExamNumber, setSExamNumber] = useState('');
  const [sFullName, setSFullName] = useState('');
  const [sClassName, setSClassName] = useState('');
  const [sStatus, setSStatus] = useState<KelulusanStatus>('LULUS');
  const [sPendingReason, setSPendingReason] = useState('');
  const [sAverageScore, setSAverageScore] = useState('');
  const [sPredicate, setSPredicate] = useState('');
  const [sNote, setSNote] = useState('');
  const [savingStudent, setSavingStudent] = useState(false);

  // Sync Modal
  const [showSyncModal, setShowSyncModal] = useState(false);
  const [classrooms, setClassrooms] = useState<ClassroomOption[]>([]);
  const [selectedClassroomIds, setSelectedClassroomIds] = useState<string[]>([]);
  const [syncing, setSyncing] = useState(false);

  // Import Excel
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [importing, setImporting] = useState(false);

  const showToast = (msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast(null), 4000);
  };

  const fetchPeriods = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/layanan/kelulusan/periods', { cache: 'no-store' });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'Gagal memuat periode kelulusan.');
        setPeriods([]);
      } else {
        const list: KelulusanPeriod[] = data.periods || [];
        setPeriods(list);
        if (data.institution?.name) setInstitutionName(data.institution.name);
        setPermissions(data.permissions);
        setSelectedPeriodId((prev) =>
          prev && list.some((p) => p.id === prev) ? prev : list[0]?.id || ''
        );
      }
    } catch {
      setError('Terjadi kesalahan jaringan saat memuat periode.');
    } finally {
      setLoading(false);
    }
  }, []);

  const fetchStudents = useCallback(async (periodId: string) => {
    if (!periodId) {
      setStudents([]);
      return;
    }
    setLoadingStudents(true);
    try {
      const res = await fetch(
        `/api/layanan/kelulusan/students?periodId=${encodeURIComponent(periodId)}`,
        { cache: 'no-store' }
      );
      const data = await res.json();
      if (res.ok) {
        setStudents(data.students || []);
      }
    } finally {
      setLoadingStudents(false);
    }
  }, []);

  useEffect(() => {
    const t = window.setTimeout(() => {
      void fetchPeriods();
    }, 0);
    return () => window.clearTimeout(t);
  }, [fetchPeriods]);

  useEffect(() => {
    const t = window.setTimeout(() => {
      void fetchStudents(selectedPeriodId);
    }, 0);
    return () => window.clearTimeout(t);
  }, [selectedPeriodId, fetchStudents]);

  const selectedPeriod = useMemo(
    () => periods.find((p) => p.id === selectedPeriodId) || null,
    [periods, selectedPeriodId]
  );

  const distinctClasses = useMemo(
    () => Array.from(new Set(students.map((s) => s.class_name))).sort(),
    [students]
  );

  const filteredStudents = useMemo(() => {
    const q = searchQ.trim().toLowerCase();
    return students.filter((s) => {
      if (statusFilter !== 'ALL' && s.status !== statusFilter) return false;
      if (classFilter && s.class_name !== classFilter) return false;
      if (checkedFilter === 'CHECKED' && s.check_count === 0) return false;
      if (checkedFilter === 'UNCHECKED' && s.check_count > 0) return false;
      if (q) {
        const hay = `${s.full_name} ${s.nisn} ${s.nis || ''} ${s.exam_number || ''} ${s.class_name}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [students, searchQ, statusFilter, classFilter, checkedFilter]);

  const summary = useMemo(() => {
    const total = students.length;
    const lulus = students.filter((s) => s.status === 'LULUS').length;
    const tidakLulus = students.filter((s) => s.status === 'TIDAK_LULUS').length;
    const ditunda = students.filter((s) => s.status === 'DITUNDA').length;
    const checked = students.filter((s) => s.check_count > 0).length;
    const pct = total > 0 ? Math.round((checked / total) * 100) : 0;
    return { total, lulus, tidakLulus, ditunda, checked, pct };
  }, [students]);

  const openCreatePeriodModal = () => {
    setEditingPeriod(null);
    const nowYear = new Date().getFullYear();
    setPTitle(`Pengumuman Kelulusan Tahun Pelajaran ${nowYear - 1}/${nowYear}`);
    setPYear(`${nowYear - 1}/${nowYear}`);
    setPOpenAt(toWibDatetimeLocalInput(new Date().toISOString()));
    setPCloseAt('');
    setPIsActive(true);
    setPWelcome(
      'Selamat datang di laman resmi Pengumuman Kelulusan. Masukkan NISN Anda untuk melihat hasil kelulusan.'
    );
    setPNotice(
      'Dihimbau kepada seluruh peserta didik untuk merayakan kelulusan dengan penuh rasa syukur, tertib, serta tidak melakukan aksi konvoi maupun corat-coret seragam.'
    );
    setPPassMsg(
      'Selamat atas kelulusan Anda! Semoga ilmu yang diperoleh menjadi berkah dan pembuka jalan menuju masa depan yang gemilang.'
    );
    setPFailMsg(
      'Tetap semangat dan jangan berkecil hati. Silakan menghubungi Wali Kelas atau bagian Kurikulum madrasah untuk informasi pendampingan lebih lanjut.'
    );
    setPPendingIntro(
      'Pengumuman kelulusan Anda saat ini masih berstatus DITUNDA. Mohon segera menindaklanjuti keterangan berikut ini.'
    );
    setPRules(DEFAULT_PREDICATE_RULES.map((r) => ({ ...r })));
    setShowPeriodModal(true);
  };

  const openEditPeriodModal = (p: KelulusanPeriod) => {
    setEditingPeriod(p);
    setPTitle(p.title);
    setPYear(p.academic_year_label);
    setPOpenAt(toWibDatetimeLocalInput(p.open_at));
    setPCloseAt(toWibDatetimeLocalInput(p.close_at));
    setPIsActive(p.is_active);
    setPWelcome(p.welcome_message);
    setPNotice(p.announcement_notice);
    setPPassMsg(p.pass_message);
    setPFailMsg(p.fail_message);
    setPPendingIntro(p.pending_intro_message);
    setPRules(
      Array.isArray(p.predicate_rules_json) && p.predicate_rules_json.length > 0
        ? p.predicate_rules_json.map((r) => ({ ...r }))
        : DEFAULT_PREDICATE_RULES.map((r) => ({ ...r }))
    );
    setShowPeriodModal(true);
  };

  const handleSavePeriod = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingPeriod(true);
    try {
      const payload = {
        id: editingPeriod?.id,
        action: editingPeriod ? 'update' : undefined,
        title: pTitle,
        academicYearLabel: pYear,
        openAt: fromWibDatetimeLocalInput(pOpenAt),
        closeAt: pCloseAt ? fromWibDatetimeLocalInput(pCloseAt) : null,
        isActive: pIsActive,
        welcomeMessage: pWelcome,
        announcementNotice: pNotice,
        passMessage: pPassMsg,
        failMessage: pFailMsg,
        pendingIntroMessage: pPendingIntro,
        predicateRules: pRules,
      };
      const res = await fetch('/api/layanan/kelulusan/periods', {
        method: editingPeriod ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) alert(data.error || 'Gagal menyimpan periode.');
      else {
        setShowPeriodModal(false);
        showToast(editingPeriod ? 'Pengaturan periode diperbarui.' : 'Periode baru berhasil dibuat.');
        await fetchPeriods();
        if (data.period?.id) setSelectedPeriodId(data.period.id);
      }
    } finally {
      setSavingPeriod(false);
    }
  };

  const handlePeriodStatusAction = async (id: string, action: 'activate' | 'archive') => {
    const res = await fetch('/api/layanan/kelulusan/periods', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id, action }),
    });
    const data = await res.json();
    if (!res.ok) alert(data.error || 'Gagal mengubah status periode.');
    else {
      showToast(action === 'activate' ? 'Periode diaktifkan di halaman publik.' : 'Periode ditutup & diarsipkan.');
      fetchPeriods();
    }
  };

  const handleDeletePeriod = async (p: KelulusanPeriod) => {
    if (
      !window.confirm(
        `Hapus permanen periode "${p.title}" beserta seluruh data pesertanya? Aksi ini tidak dapat dibatalkan.`
      )
    ) {
      return;
    }
    const res = await fetch(`/api/layanan/kelulusan/periods?id=${encodeURIComponent(p.id)}`, {
      method: 'DELETE',
    });
    const data = await res.json();
    if (!res.ok) alert(data.error || 'Gagal menghapus periode.');
    else {
      showToast('Periode berhasil dihapus permanen.');
      fetchPeriods();
    }
  };

  const openSyncModal = async () => {
    setSelectedClassroomIds([]);
    setShowSyncModal(true);
    const res = await fetch('/api/layanan/kelulusan/sync', { cache: 'no-store' });
    if (res.ok) {
      const data = await res.json();
      setClassrooms(data.classrooms || []);
    }
  };

  const handleRunSync = async () => {
    if (!selectedPeriodId || selectedClassroomIds.length === 0) return;
    setSyncing(true);
    try {
      const res = await fetch('/api/layanan/kelulusan/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          periodId: selectedPeriodId,
          classroomIds: selectedClassroomIds,
        }),
      });
      const data = await res.json();
      if (!res.ok) alert(data.error || 'Gagal sinkronisasi data siswa.');
      else {
        setShowSyncModal(false);
        showToast(
          `Sync selesai: ${data.insertedCount} siswa baru ditambahkan, ${data.updatedPhotoCount} foto/kelas diperbarui${
            data.skippedNoNisn ? `, ${data.skippedNoNisn} dilewati tanpa NISN` : ''
          }.`
        );
        fetchStudents(selectedPeriodId);
      }
    } finally {
      setSyncing(false);
    }
  };

  const handleImportExcelFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !selectedPeriodId) return;

    setImporting(true);
    try {
      const buf = await file.arrayBuffer();
      const wb = XLSX.read(buf, { type: 'array' });
      const sheet = wb.Sheets[wb.SheetNames[0]];
      const rawRows = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, { defval: '' });

      const mapped = rawRows.map((r) => ({
        nisn: r['NISN'] ?? r['nisn'] ?? '',
        nis: r['NIS'] ?? r['nis'] ?? '',
        examNumber: r['Nomor Peserta'] ?? r['No Peserta'] ?? r['exam_number'] ?? '',
        fullName: r['Nama Lengkap'] ?? r['Nama'] ?? r['full_name'] ?? '',
        className: r['Kelas'] ?? r['class_name'] ?? '',
        status: r['Status'] ?? r['status'] ?? 'LULUS',
        pendingReason: r['Alasan Ditunda'] ?? r['pending_reason'] ?? '',
        averageScore: r['Nilai Rata-Rata'] ?? r['Nilai'] ?? r['average_score'] ?? '',
        predicate: r['Predikat'] ?? r['predicate'] ?? '',
        studentNote: r['Catatan'] ?? r['student_note'] ?? '',
      }));

      const res = await fetch('/api/layanan/kelulusan/import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ periodId: selectedPeriodId, rows: mapped }),
      });
      const data = await res.json();
      if (!res.ok) alert(data.error || 'Gagal mengimpor file Excel.');
      else {
        showToast(
          `Impor Excel selesai: ${data.inserted} baru, ${data.updated} diperbarui, ${data.skipped} dilewati.`
        );
        fetchStudents(selectedPeriodId);
      }
    } catch {
      alert('File Excel tidak dapat dibaca. Pastikan memakai template yang disediakan.');
    } finally {
      setImporting(false);
    }
  };

  const openAddStudentModal = () => {
    setEditingStudent(null);
    setSNisn('');
    setSNis('');
    setSExamNumber('');
    setSFullName('');
    setSClassName('');
    setSStatus('LULUS');
    setSPendingReason('');
    setSAverageScore('');
    setSPredicate('');
    setSNote('');
    setShowStudentModal(true);
  };

  const openEditStudentModal = (s: KelulusanStudent) => {
    setEditingStudent(s);
    setSNisn(s.nisn);
    setSNis(s.nis || '');
    setSExamNumber(s.exam_number || '');
    setSFullName(s.full_name);
    setSClassName(s.class_name);
    setSStatus(s.status);
    setSPendingReason(s.pending_reason || '');
    setSAverageScore(s.average_score !== null && s.average_score !== undefined ? String(s.average_score) : '');
    setSPredicate(s.predicate || '');
    setSNote(s.student_note || '');
    setShowStudentModal(true);
  };

  const handleSaveStudent = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedPeriodId) return;
    setSavingStudent(true);
    try {
      const payload = {
        id: editingStudent?.id,
        periodId: selectedPeriodId,
        nisn: sNisn,
        nis: sNis,
        examNumber: sExamNumber,
        fullName: sFullName,
        className: sClassName,
        status: sStatus,
        pendingReason: sPendingReason,
        averageScore: sAverageScore,
        predicate: sPredicate,
        studentNote: sNote,
      };
      const res = await fetch('/api/layanan/kelulusan/students', {
        method: editingStudent ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) alert(data.error || 'Gagal menyimpan data peserta.');
      else {
        setShowStudentModal(false);
        showToast(editingStudent ? 'Data peserta diperbarui.' : 'Peserta baru ditambahkan.');
        fetchStudents(selectedPeriodId);
      }
    } finally {
      setSavingStudent(false);
    }
  };

  const handleDeleteStudent = async (s: KelulusanStudent) => {
    if (!window.confirm(`Hapus permanen peserta ${s.full_name} (${s.nisn})?`)) return;
    const res = await fetch(`/api/layanan/kelulusan/students?id=${encodeURIComponent(s.id)}`, {
      method: 'DELETE',
    });
    const data = await res.json();
    if (!res.ok) alert(data.error || 'Gagal menghapus peserta.');
    else {
      showToast('Peserta berhasil dihapus permanen.');
      fetchStudents(selectedPeriodId);
    }
  };

  const autoPredicatePreview = useMemo(() => {
    if (!sAverageScore.trim()) return null;
    const num = Number(sAverageScore);
    if (!Number.isFinite(num)) return null;
    return computeGraduationPredicate(num, selectedPeriod?.predicate_rules_json);
  }, [sAverageScore, selectedPeriod?.predicate_rules_json]);

  return (
    <div className="space-y-5 min-w-0 max-w-full overflow-x-hidden">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="text-xl sm:text-2xl font-extrabold text-slate-900 flex items-center gap-2">
            <GraduationCap className="w-6 h-6 text-emerald-600" />
            Pengumuman Kelulusan
          </h1>
          <p className="text-xs sm:text-sm text-slate-500 mt-0.5">
            {permissions.isHomeroomOnly
              ? 'Monitoring status kelulusan & progres pengecekan siswa kelas binaan Anda.'
              : 'Kelola periode kelulusan, tarik siswa dari DB utama, impor Excel, dan pantau progres pengecekan.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {permissions.canManage && (
            <button
              type="button"
              onClick={openCreatePeriodModal}
              className="inline-flex items-center gap-1.5 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold px-3.5 py-2 rounded-xl"
            >
              <Plus className="w-4 h-4" />
              Buat Periode Baru
            </button>
          )}
          <button
            type="button"
            onClick={fetchPeriods}
            className="inline-flex items-center gap-1.5 bg-white hover:bg-slate-50 border border-slate-200 text-slate-700 text-xs font-semibold px-3 py-2 rounded-xl"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Muat Ulang
          </button>
        </div>
      </div>

      {toast && (
        <div className="rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 px-4 py-2.5 text-xs font-semibold">
          {toast}
        </div>
      )}

      {error && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
          {error}
        </div>
      )}

      {loading ? (
        <div className="p-10 text-center text-sm text-slate-500 flex items-center justify-center gap-2">
          <Loader2 className="w-4 h-4 animate-spin" />
          Memuat data periode kelulusan...
        </div>
      ) : periods.length === 0 ? (
        <div className="rounded-2xl border border-slate-200 bg-white p-10 text-center space-y-3">
          <p className="text-sm text-slate-600">Belum ada periode Pengumuman Kelulusan.</p>
          {permissions.canManage && (
            <button
              type="button"
              onClick={openCreatePeriodModal}
              className="inline-flex items-center gap-1.5 bg-emerald-600 text-white text-xs font-bold px-4 py-2 rounded-xl"
            >
              <Plus className="w-4 h-4" />
              Buat Periode Pertama
            </button>
          )}
        </div>
      ) : (
        <>
          {/* Period Selector Bar */}
          <div className="rounded-2xl border border-slate-200 bg-white p-4 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3 min-w-0">
            <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center gap-2.5 min-w-0 flex-1">
              <select
                value={selectedPeriodId}
                onChange={(e) => setSelectedPeriodId(e.target.value)}
                className="w-full sm:w-auto max-w-full min-w-0 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-bold text-slate-900"
              >
                {periods.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.title} ({p.academic_year_label}){' '}
                    {p.is_active ? '— AKTIF' : p.is_archived ? '— ARSIP' : '— NONAKTIF'}
                  </option>
                ))}
              </select>

              {selectedPeriod && (
                <div className="text-xs text-slate-600">
                  Buka: <strong>{formatWib(selectedPeriod.open_at)}</strong>
                  {selectedPeriod.close_at && (
                    <>
                      {' '}
                      • Tutup: <strong>{formatWib(selectedPeriod.close_at)}</strong>
                    </>
                  )}
                </div>
              )}
            </div>

            {selectedPeriod && permissions.canManage && (
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => openEditPeriodModal(selectedPeriod)}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700"
                >
                  <Settings className="w-3.5 h-3.5" />
                  Atur Periode
                </button>
                {!selectedPeriod.is_active && (
                  <button
                    type="button"
                    onClick={() => handlePeriodStatusAction(selectedPeriod.id, 'activate')}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    Aktifkan
                  </button>
                )}
                {!selectedPeriod.is_archived && (
                  <button
                    type="button"
                    onClick={() => handlePeriodStatusAction(selectedPeriod.id, 'archive')}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-amber-50 hover:bg-amber-100 border border-amber-200 text-amber-800 text-xs font-semibold"
                  >
                    <Archive className="w-3.5 h-3.5" />
                    Tutup / Arsipkan
                  </button>
                )}
                {permissions.canDeletePermanent && (
                  <button
                    type="button"
                    onClick={() => handleDeletePeriod(selectedPeriod)}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold"
                    title="Hapus Permanen Periode (Admin)"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            )}
          </div>

          {/* KPI Summary */}
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
            <div className="rounded-2xl border border-slate-200 bg-white p-3.5">
              <div className="text-[11px] font-semibold text-slate-500">Total Peserta</div>
              <div className="text-2xl font-extrabold text-slate-900 mt-0.5">{summary.total}</div>
            </div>
            <div className="rounded-2xl border border-emerald-200 bg-emerald-50/60 p-3.5">
              <div className="text-[11px] font-semibold text-emerald-700">Lulus</div>
              <div className="text-2xl font-extrabold text-slate-900 mt-0.5">{summary.lulus}</div>
            </div>
            <div className="rounded-2xl border border-rose-200 bg-rose-50/60 p-3.5">
              <div className="text-[11px] font-semibold text-rose-700">Tidak Lulus</div>
              <div className="text-2xl font-extrabold text-slate-900 mt-0.5">
                {summary.tidakLulus}
              </div>
            </div>
            <div className="rounded-2xl border border-amber-200 bg-amber-50/60 p-3.5">
              <div className="text-[11px] font-semibold text-amber-700">Ditunda</div>
              <div className="text-2xl font-extrabold text-slate-900 mt-0.5">{summary.ditunda}</div>
            </div>
            <div className="rounded-2xl border border-sky-200 bg-sky-50/60 p-3.5 col-span-2 sm:col-span-1">
              <div className="text-[11px] font-semibold text-sky-700">Sudah Mengecek</div>
              <div className="text-2xl font-extrabold text-slate-900 mt-0.5">
                {summary.checked}{' '}
                <span className="text-xs font-bold text-sky-700">({summary.pct}%)</span>
              </div>
            </div>
          </div>

          {/* Action Toolbar */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              {permissions.canManage && (
                <>
                  <button
                    type="button"
                    onClick={openSyncModal}
                    className="inline-flex items-center gap-1.5 bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold px-3.5 py-2 rounded-xl"
                  >
                    <Users className="w-3.5 h-3.5" />
                    Tarik dari DB Utama (Sync)
                  </button>
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    disabled={importing}
                    className="inline-flex items-center gap-1.5 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold px-3.5 py-2 rounded-xl"
                  >
                    {importing ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Upload className="w-3.5 h-3.5" />
                    )}
                    Impor Excel
                  </button>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".xlsx,.xls"
                    onChange={handleImportExcelFile}
                    className="hidden"
                  />
                  <button
                    type="button"
                    onClick={downloadKelulusanTemplateExcel}
                    className="inline-flex items-center gap-1.5 bg-white hover:bg-slate-50 border border-slate-200 text-slate-700 text-xs font-semibold px-3 py-2 rounded-xl"
                  >
                    <Download className="w-3.5 h-3.5" />
                    Template Excel
                  </button>
                  <button
                    type="button"
                    onClick={openAddStudentModal}
                    className="inline-flex items-center gap-1.5 bg-white hover:bg-slate-50 border border-slate-200 text-slate-800 text-xs font-bold px-3 py-2 rounded-xl"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Tambah Manual
                  </button>
                </>
              )}
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() =>
                  selectedPeriod &&
                  exportKelulusanPdf({
                    students: filteredStudents,
                    periodTitle: selectedPeriod.title,
                    academicYearLabel: selectedPeriod.academic_year_label,
                    institutionName,
                  })
                }
                className="inline-flex items-center gap-1.5 bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold px-3 py-2 rounded-xl"
              >
                <FileText className="w-3.5 h-3.5" />
                Ekspor PDF
              </button>
              <button
                type="button"
                onClick={() =>
                  selectedPeriod && exportKelulusanExcel(filteredStudents, selectedPeriod.title)
                }
                className="inline-flex items-center gap-1.5 bg-sky-600 hover:bg-sky-700 text-white text-xs font-bold px-3 py-2 rounded-xl"
              >
                <FileSpreadsheet className="w-3.5 h-3.5" />
                Ekspor Excel
              </button>
            </div>
          </div>

          {/* Filter Bar */}
          <div className="rounded-2xl border border-slate-200 bg-white p-3 grid grid-cols-1 sm:grid-cols-4 gap-2.5">
            <input
              type="text"
              value={searchQ}
              onChange={(e) => setSearchQ(e.target.value)}
              placeholder="Cari nama, NISN, NIS, no. peserta..."
              className="rounded-xl border border-slate-300 px-3 py-2 text-xs"
            />
            <select
              value={classFilter}
              onChange={(e) => setClassFilter(e.target.value)}
              className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs"
            >
              <option value="">Semua Kelas</option>
              {distinctClasses.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs"
            >
              <option value="ALL">Semua Status</option>
              <option value="LULUS">Lulus</option>
              <option value="TIDAK_LULUS">Tidak Lulus</option>
              <option value="DITUNDA">Ditunda</option>
            </select>
            <select
              value={checkedFilter}
              onChange={(e) => setCheckedFilter(e.target.value)}
              className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs"
            >
              <option value="ALL">Semua Progres Cek</option>
              <option value="CHECKED">Sudah Mengecek</option>
              <option value="UNCHECKED">Belum Mengecek</option>
            </select>
          </div>

          {/* Table */}
          <div className="rounded-2xl border border-slate-200 bg-white overflow-hidden">
            {loadingStudents ? (
              <div className="p-10 text-center text-sm text-slate-500 flex items-center justify-center gap-2">
                <Loader2 className="w-4 h-4 animate-spin" />
                Memuat peserta kelulusan...
              </div>
            ) : filteredStudents.length === 0 ? (
              <div className="p-10 text-center text-sm text-slate-500">
                Belum ada data peserta kelulusan pada periode/filter ini.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-left">
                  <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                    <tr>
                      <th className="px-3.5 py-3 font-semibold">Siswa & Identitas</th>
                      <th className="px-3.5 py-3 font-semibold">Kelas</th>
                      <th className="px-3.5 py-3 font-semibold">Status</th>
                      <th className="px-3.5 py-3 font-semibold">Nilai & Predikat</th>
                      <th className="px-3.5 py-3 font-semibold">Progres Cek</th>
                      {permissions.canManage && (
                        <th className="px-3.5 py-3 font-semibold text-right">Aksi</th>
                      )}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredStudents.map((s) => (
                      <tr key={s.id} className="hover:bg-slate-50/70 align-top">
                        <td className="px-3.5 py-3">
                          <div className="font-bold text-slate-900">{s.full_name}</div>
                          <div className="text-[11px] font-mono text-slate-600">
                            NISN: {s.nisn} {s.nis ? `• NIS: ${s.nis}` : ''}
                          </div>
                          {s.exam_number && (
                            <div className="text-[10px] text-slate-500">
                              No. Peserta: {s.exam_number}
                            </div>
                          )}
                          <div className="text-[10px] font-mono text-emerald-700">
                            QR: {s.verification_code}
                          </div>
                        </td>
                        <td className="px-3.5 py-3 font-semibold text-slate-800 whitespace-nowrap">
                          {s.class_name}
                        </td>
                        <td className="px-3.5 py-3">
                          <span
                            className={`inline-flex px-2.5 py-0.5 rounded-full text-[10px] font-bold ${
                              s.status === 'LULUS'
                                ? 'bg-emerald-100 text-emerald-800'
                                : s.status === 'DITUNDA'
                                  ? 'bg-amber-100 text-amber-800'
                                  : 'bg-rose-100 text-rose-800'
                            }`}
                          >
                            {s.status}
                          </span>
                          {s.status === 'DITUNDA' && s.pending_reason && (
                            <p className="text-[11px] text-amber-800 mt-1 max-w-xs">
                              {s.pending_reason}
                            </p>
                          )}
                        </td>
                        <td className="px-3.5 py-3 whitespace-nowrap">
                          <div className="font-bold text-slate-900">
                            {s.average_score ?? '-'}
                          </div>
                          <div className="text-[11px] text-slate-500">{s.predicate || '-'}</div>
                        </td>
                        <td className="px-3.5 py-3 whitespace-nowrap">
                          {s.check_count > 0 ? (
                            <div>
                              <span className="inline-flex px-2 py-0.5 rounded-full bg-sky-100 text-sky-800 text-[10px] font-bold">
                                Sudah ({s.check_count}x)
                              </span>
                              <div className="text-[10px] text-slate-500 mt-0.5">
                                {formatWib(s.last_checked_at)}
                              </div>
                            </div>
                          ) : (
                            <span className="text-slate-400">Belum Cek</span>
                          )}
                        </td>
                        {permissions.canManage && (
                          <td className="px-3.5 py-3 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => openEditStudentModal(s)}
                                className="p-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700"
                                title="Edit Peserta"
                              >
                                <Edit3 className="w-3.5 h-3.5" />
                              </button>
                              {permissions.canDeletePermanent && (
                                <button
                                  type="button"
                                  onClick={() => handleDeleteStudent(s)}
                                  className="p-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white"
                                  title="Hapus Permanen (Admin)"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </div>
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </>
      )}

      {/* MODAL BUAT / ATUR PERIODE */}
      {showPeriodModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-3 sm:p-4 overflow-y-auto overscroll-contain">
          <div className="bg-white rounded-3xl max-w-2xl w-full max-h-[90dvh] overflow-y-auto p-4 sm:p-6 space-y-4 shadow-xl">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <h2 className="text-base font-bold text-slate-900">
                {editingPeriod ? 'Atur Periode Pengumuman Kelulusan' : 'Buat Periode Kelulusan Baru'}
              </h2>
              <button
                type="button"
                onClick={() => setShowPeriodModal(false)}
                className="p-1.5 rounded-lg hover:bg-slate-100"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleSavePeriod} className="space-y-4 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="sm:col-span-2">
                  <label className="font-semibold text-slate-700">Judul Pengumuman *</label>
                  <input
                    required
                    value={pTitle}
                    onChange={(e) => setPTitle(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2"
                  />
                </div>
                <div>
                  <label className="font-semibold text-slate-700">Tahun Pelajaran *</label>
                  <input
                    required
                    value={pYear}
                    onChange={(e) => setPYear(e.target.value)}
                    placeholder="2026/2027"
                    className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2"
                  />
                </div>
                <div className="flex items-end">
                  {!editingPeriod && (
                    <label className="flex items-center gap-2 font-semibold text-slate-700 pb-2">
                      <input
                        type="checkbox"
                        checked={pIsActive}
                        onChange={(e) => setPIsActive(e.target.checked)}
                      />
                      Jadikan periode aktif di halaman publik
                    </label>
                  )}
                </div>
                <div>
                  <label className="font-semibold text-slate-700">Waktu Buka Resmi (WIB) *</label>
                  <input
                    type="datetime-local"
                    required
                    value={pOpenAt}
                    onChange={(e) => setPOpenAt(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2"
                  />
                </div>
                <div>
                  <label className="font-semibold text-slate-700">
                    Waktu Tutup Otomatis (WIB, Opsional)
                  </label>
                  <input
                    type="datetime-local"
                    value={pCloseAt}
                    onChange={(e) => setPCloseAt(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2"
                  />
                </div>
              </div>

              <div className="space-y-2.5">
                <div>
                  <label className="font-semibold text-slate-700">Sambutan Pembuka</label>
                  <textarea
                    rows={2}
                    value={pWelcome}
                    onChange={(e) => setPWelcome(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2"
                  />
                </div>
                <div>
                  <label className="font-semibold text-slate-700">Himbauan Madrasah</label>
                  <textarea
                    rows={2}
                    value={pNotice}
                    onChange={(e) => setPNotice(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2"
                  />
                </div>
                <div>
                  <label className="font-semibold text-slate-700">Ucapan untuk Status LULUS</label>
                  <textarea
                    rows={2}
                    value={pPassMsg}
                    onChange={(e) => setPPassMsg(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2"
                  />
                </div>
                <div>
                  <label className="font-semibold text-slate-700">
                    Pesan untuk Status TIDAK LULUS
                  </label>
                  <textarea
                    rows={2}
                    value={pFailMsg}
                    onChange={(e) => setPFailMsg(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2"
                  />
                </div>
                <div>
                  <label className="font-semibold text-slate-700">
                    Pesan Pengantar Status DITUNDA
                  </label>
                  <textarea
                    rows={2}
                    value={pPendingIntro}
                    onChange={(e) => setPPendingIntro(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2"
                  />
                </div>
              </div>

              {/* Rentang Predikat Otomatis */}
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-slate-800">
                    Aturan Rentang Nilai → Predikat Otomatis
                  </span>
                  <button
                    type="button"
                    onClick={() => setPRules((prev) => [...prev, { label: '', min: 0, max: 100 }])}
                    className="text-emerald-700 font-bold"
                  >
                    + Tambah Baris
                  </button>
                </div>
                {pRules.map((r, idx) => (
                  <div key={idx} className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-center">
                    <input
                      placeholder="Predikat (mis. Sangat Baik)"
                      value={r.label}
                      onChange={(e) =>
                        setPRules((prev) =>
                          prev.map((x, i) => (i === idx ? { ...x, label: e.target.value } : x))
                        )
                      }
                      className="sm:col-span-5 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5"
                    />
                    <div className="grid grid-cols-2 sm:contents gap-2">
                      <input
                        type="number"
                        step="0.01"
                        placeholder="Min"
                        value={r.min}
                        onChange={(e) =>
                          setPRules((prev) =>
                            prev.map((x, i) => (i === idx ? { ...x, min: Number(e.target.value) } : x))
                          )
                        }
                        className="sm:col-span-3 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5"
                      />
                      <input
                        type="number"
                        step="0.01"
                        placeholder="Max"
                        value={r.max}
                        onChange={(e) =>
                          setPRules((prev) =>
                            prev.map((x, i) => (i === idx ? { ...x, max: Number(e.target.value) } : x))
                          )
                        }
                        className="sm:col-span-3 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5"
                      />
                    </div>
                    <button
                      type="button"
                      onClick={() => setPRules((prev) => prev.filter((_, i) => i !== idx))}
                      className="sm:col-span-1 text-rose-600 flex justify-end sm:justify-center"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>

              <div className="flex justify-end gap-2 pt-2 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setShowPeriodModal(false)}
                  className="px-4 py-2 rounded-xl border border-slate-200 font-semibold"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={savingPeriod}
                  className="inline-flex items-center gap-1.5 bg-emerald-600 hover:bg-emerald-700 text-white font-bold px-5 py-2 rounded-xl"
                >
                  {savingPeriod && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  Simpan Periode
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL SYNC DARI DB UTAMA */}
      {showSyncModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl max-w-md w-full p-6 space-y-4 shadow-xl">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900">
                Tarik Siswa dari DB Utama (Sync)
              </h3>
              <button
                type="button"
                onClick={() => setShowSyncModal(false)}
                className="p-1.5 rounded-lg hover:bg-slate-100"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-slate-600">
              Pilih kelas tingkat akhir yang akan ditarik ke periode ini. Data pas foto profil siswa
              akan ikut disinkronkan secara otomatis tanpa menimpa nilai/status yang sudah Anda edit.
            </p>
            <div className="max-h-60 overflow-y-auto border border-slate-200 rounded-xl divide-y divide-slate-100">
              {classrooms.length === 0 ? (
                <div className="p-4 text-xs text-slate-500 text-center">
                  Tidak ada daftar kelas ditemukan.
                </div>
              ) : (
                classrooms.map((c) => (
                  <label
                    key={c.id}
                    className="flex items-center gap-2.5 px-3.5 py-2.5 text-xs cursor-pointer hover:bg-slate-50"
                  >
                    <input
                      type="checkbox"
                      checked={selectedClassroomIds.includes(c.id)}
                      onChange={(e) =>
                        setSelectedClassroomIds((prev) =>
                          e.target.checked ? [...prev, c.id] : prev.filter((x) => x !== c.id)
                        )
                      }
                    />
                    <span className="font-semibold text-slate-800">{c.name}</span>
                    <span className="text-slate-400">Tingkat {c.grade_level}</span>
                  </label>
                ))
              )}
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowSyncModal(false)}
                className="px-4 py-2 rounded-xl border border-slate-200 text-xs font-semibold"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={handleRunSync}
                disabled={syncing || selectedClassroomIds.length === 0}
                className="inline-flex items-center gap-1.5 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white text-xs font-bold px-4 py-2 rounded-xl"
              >
                {syncing && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                Tarik Sekarang ({selectedClassroomIds.length} Kelas)
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL TAMBAH / EDIT PESERTA */}
      {showStudentModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-3 sm:p-4 overflow-y-auto overscroll-contain">
          <div className="bg-white rounded-3xl max-w-lg w-full max-h-[90dvh] overflow-y-auto p-4 sm:p-6 space-y-4 shadow-xl">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <h3 className="text-base font-bold text-slate-900">
                {editingStudent ? 'Edit Peserta Kelulusan' : 'Tambah Peserta Manual'}
              </h3>
              <button
                type="button"
                onClick={() => setShowStudentModal(false)}
                className="p-1.5 rounded-lg hover:bg-slate-100"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleSaveStudent} className="space-y-3 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="font-semibold text-slate-700">NISN *</label>
                  <input
                    required
                    value={sNisn}
                    onChange={(e) => setSNisn(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 font-mono"
                  />
                </div>
                <div>
                  <label className="font-semibold text-slate-700">NIS (Opsional)</label>
                  <input
                    value={sNis}
                    onChange={(e) => setSNis(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 font-mono"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="font-semibold text-slate-700">Nama Lengkap *</label>
                  <input
                    required
                    value={sFullName}
                    onChange={(e) => setSFullName(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2"
                  />
                </div>
                <div>
                  <label className="font-semibold text-slate-700">Kelas *</label>
                  <input
                    required
                    value={sClassName}
                    onChange={(e) => setSClassName(e.target.value)}
                    placeholder="IX-A"
                    className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2"
                  />
                </div>
                <div>
                  <label className="font-semibold text-slate-700">Nomor Peserta (Opsional)</label>
                  <input
                    value={sExamNumber}
                    onChange={(e) => setSExamNumber(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 font-mono"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="font-semibold text-slate-700">Status Kelulusan *</label>
                  <select
                    value={sStatus}
                    onChange={(e) => setSStatus(e.target.value as KelulusanStatus)}
                    className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 font-bold"
                  >
                    <option value="LULUS">LULUS</option>
                    <option value="TIDAK_LULUS">TIDAK LULUS</option>
                    <option value="DITUNDA">DITUNDA</option>
                  </select>
                </div>
                {sStatus === 'DITUNDA' && (
                  <div className="sm:col-span-2">
                    <label className="font-semibold text-amber-800">
                      Penjelasan Alasan Penundaan *
                    </label>
                    <textarea
                      required
                      rows={2}
                      value={sPendingReason}
                      onChange={(e) => setSPendingReason(e.target.value)}
                      placeholder="Jelaskan alasan kelulusan ditunda dan langkah yang harus dilakukan siswa..."
                      className="mt-1 w-full rounded-xl border border-amber-300 bg-amber-50/40 px-3 py-2"
                    />
                  </div>
                )}
                <div>
                  <label className="font-semibold text-slate-700">
                    Nilai Rata-Rata Ujian (Opsional)
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    value={sAverageScore}
                    onChange={(e) => setSAverageScore(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2"
                  />
                </div>
                <div>
                  <label className="font-semibold text-slate-700">
                    Predikat (Kosongkan = Otomatis)
                  </label>
                  <input
                    value={sPredicate}
                    onChange={(e) => setSPredicate(e.target.value)}
                    placeholder={autoPredicatePreview ? `Otomatis: ${autoPredicatePreview}` : 'Sangat Baik / Baik'}
                    className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="font-semibold text-slate-700">Catatan Khusus Siswa (Opsional)</label>
                  <textarea
                    rows={2}
                    value={sNote}
                    onChange={(e) => setSNote(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2"
                  />
                </div>
              </div>
              <div className="flex justify-end gap-2 pt-2 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setShowStudentModal(false)}
                  className="px-4 py-2 rounded-xl border border-slate-200 font-semibold"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={savingStudent}
                  className="inline-flex items-center gap-1.5 bg-emerald-600 hover:bg-emerald-700 text-white font-bold px-5 py-2 rounded-xl"
                >
                  {savingStudent && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  Simpan
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
