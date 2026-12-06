'use client';

import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  Ban,
  CheckCircle2,
  Eye,
  EyeOff,
  IdCard,
  KeyRound,
  Loader2,
  LogOut,
  Pencil,
  Printer,
  Search,
  Sparkles,
  Unlock,
  Users,
  X,
} from 'lucide-react';
import { generateCbtExamCardsPdf, type CbtCardStudent } from '@/lib/cbt/exam-card-pdf';
import { buildCbtParticipantAvatarUrl } from '@/lib/cbt/student-avatar';
import { generateCbtRoomAttendancePdf } from '@/lib/cbt/exam-attendance-pdf';

interface ParticipantRow {
  student_id: string;
  full_name: string;
  nis: string | null;
  nisn: string | null;
  classroom_id: string | null;
  classroom_name: string;
  grade_level: number | null;
  exam_room_name: string | null;
  seat_number: string | null;
  has_account: boolean;
  account_id: string | null;
  username: string | null;
  expected_username?: string | null;
  participant_number: string | null;
  plain_password: string | null;
  is_active: boolean;
  is_expired?: boolean;
  can_view_exam_card?: boolean;
  is_blocked: boolean;
  block_reason: string | null;
  is_logged_in: boolean;
  last_login_at: string | null;
}

interface ClassroomOpt {
  id: string;
  name: string;
  grade_level: number;
}

interface ExamPeriodOpt {
  id: string;
  name: string;
  start_date: string;
  end_date: string;
}

interface InstitutionMeta {
  name?: string | null;
  address?: string | null;
  headmaster_name?: string | null;
  head_title_label?: string | null;
}

export default function CbtParticipantsPage() {
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [configured, setConfigured] = useState(true);
  const [toast, setToast] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const [participants, setParticipants] = useState<ParticipantRow[]>([]);
  const [classrooms, setClassrooms] = useState<ClassroomOpt[]>([]);
  const [examPeriods, setExamPeriods] = useState<ExamPeriodOpt[]>([]);
  const [institution, setInstitution] = useState<InstitutionMeta | null>(null);
  const [activeYearName, setActiveYearName] = useState<string | null>(null);
  const [allowStudentExamCard, setAllowStudentExamCard] = useState(false);
  const [skippedNoNisn, setSkippedNoNisn] = useState<
    Array<{ student_id: string; full_name: string; classroom_name: string }>
  >([]);

  // Filters
  const [classroomId, setClassroomId] = useState('');
  const [examPeriodId, setExamPeriodId] = useState('');
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'HAS_ACCOUNT' | 'NO_ACCOUNT' | 'EXPIRED' | 'BLOCKED' | 'LOGGED_IN'>('ALL');
  const [search, setSearch] = useState('');
  const [showPasswords, setShowPasswords] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());

  // Edit modal
  const [editTarget, setEditTarget] = useState<ParticipantRow | null>(null);
  const [editUsername, setEditUsername] = useState('');
  const [editParticipantNo, setEditParticipantNo] = useState('');
  const [editPassword, setEditPassword] = useState('');

  // Attendance PDF modal
  const [attModalOpen, setAttModalOpen] = useState(false);
  const [attSelectedRoom, setAttSelectedRoom] = useState('');
  const [attSubjectLabel, setAttSubjectLabel] = useState('');
  const [attDateLabel, setAttDateLabel] = useState('');

  const loadData = useCallback(async (withPasswords = showPasswords) => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (classroomId) params.set('classroom_id', classroomId);
      if (examPeriodId) params.set('exam_period_id', examPeriodId);
      if (withPasswords) params.set('include_passwords', 'true');

      const res = await fetch(`/api/cbt/participants?${params.toString()}`, { cache: 'no-store' });
      const json = (await res.json()) as {
        ok?: boolean;
        configured?: boolean;
        message?: string;
        error?: string;
        activeYear?: { name?: string; semester?: string } | null;
        allowStudentExamCard?: boolean;
        institution?: InstitutionMeta | null;
        classrooms?: ClassroomOpt[];
        examPeriods?: ExamPeriodOpt[];
        participants?: ParticipantRow[];
      };

      if (json.configured === false) {
        setConfigured(false);
        setToast({ type: 'err', text: json.message || 'DB-3 CBT belum dikonfigurasi.' });
      } else if (!res.ok) {
        setToast({ type: 'err', text: json.error || 'Gagal memuat peserta CBT.' });
      } else {
        setConfigured(true);
        setParticipants(json.participants || []);
        setClassrooms(json.classrooms || []);
        setExamPeriods(json.examPeriods || []);
        setInstitution(json.institution || null);
        setAllowStudentExamCard(Boolean(json.allowStudentExamCard));
        setActiveYearName(
          json.activeYear?.name
            ? `${json.activeYear.name}${json.activeYear.semester ? ` (${json.activeYear.semester})` : ''}`
            : null
        );
      }
    } catch {
      setToast({ type: 'err', text: 'Gagal terhubung ke server.' });
    } finally {
      setLoading(false);
    }
  }, [classroomId, examPeriodId, showPasswords]);

  useEffect(() => {
    const id = window.setTimeout(() => {
      void loadData(showPasswords);
    }, 0);
    return () => window.clearTimeout(id);
  }, [loadData, showPasswords]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return participants.filter((p) => {
      if (statusFilter === 'HAS_ACCOUNT' && !p.has_account) return false;
      if (statusFilter === 'NO_ACCOUNT' && (p.has_account || p.is_expired)) return false;
      if (statusFilter === 'EXPIRED' && !p.is_expired) return false;
      if (statusFilter === 'BLOCKED' && !p.is_blocked) return false;
      if (statusFilter === 'LOGGED_IN' && !p.is_logged_in) return false;
      if (!q) return true;
      return (
        p.full_name.toLowerCase().includes(q) ||
        (p.nis || '').toLowerCase().includes(q) ||
        (p.nisn || '').toLowerCase().includes(q) ||
        (p.username || '').toLowerCase().includes(q) ||
        (p.participant_number || '').toLowerCase().includes(q) ||
        p.classroom_name.toLowerCase().includes(q)
      );
    });
  }, [participants, statusFilter, search]);

  const stats = useMemo(() => {
    const total = participants.length;
    const withAcc = participants.filter((p) => p.has_account).length;
    const blocked = participants.filter((p) => p.is_blocked).length;
    const loggedIn = participants.filter((p) => p.is_logged_in).length;
    return { total, withAcc, withoutAcc: total - withAcc, blocked, loggedIn };
  }, [participants]);

  const availableRooms = useMemo(() => {
    const set = new Set<string>();
    for (const p of participants) {
      set.add((p.exam_room_name || '').trim() || 'Belum Ditempatkan ke Ruang');
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'id', { numeric: true }));
  }, [participants]);

  function handlePrintAttendancePdf(e: FormEvent) {
    e.preventDefault();
    const selectedPeriod = examPeriods.find((p) => p.id === examPeriodId);
    const roomCount = generateCbtRoomAttendancePdf(participants, {
      mode: 'SIGNATURE_FORM',
      institutionName: institution?.name || 'SiM-M Madrasah / Sekolah',
      institutionAddress: institution?.address,
      headTitleLabel: institution?.head_title_label,
      headmasterName: institution?.headmaster_name,
      examPeriodName: selectedPeriod?.name || 'Ujian Berbasis Komputer (CBT)',
      subjectName: attSubjectLabel.trim() || null,
      examDateLabel: attDateLabel.trim() || null,
      academicYear: activeYearName,
      selectedRoomName: attSelectedRoom || null,
    });
    if (roomCount === 0) {
      setToast({ type: 'err', text: 'Tidak ada peserta pada ruang yang dipilih.' });
      return;
    }
    setAttModalOpen(false);
    setToast({
      type: 'ok',
      text: `PDF Daftar Hadir TTD Fisik berhasil diunduh (${roomCount} ruang ujian).`,
    });
  }

  function toggleSelectAll() {
    if (selectedIds.size === filtered.length && filtered.length > 0) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(filtered.map((p) => p.student_id)));
    }
  }

  function toggleSelectOne(studentId: string) {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(studentId)) next.delete(studentId);
      else next.add(studentId);
      return next;
    });
  }

  async function runAction(body: Record<string, unknown>) {
    setBusy(true);
    setToast(null);
    try {
      const res = await fetch('/api/cbt/participants', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const json = (await res.json()) as {
        ok?: boolean;
        message?: string;
        error?: string;
        skippedNoNisn?: Array<{ student_id: string; full_name: string; classroom_name: string }>;
      };
      if (!res.ok) {
        setToast({ type: 'err', text: json.error || 'Aksi gagal diproses.' });
      } else {
        setToast({ type: 'ok', text: json.message || 'Berhasil diperbarui.' });
        if (Array.isArray(json.skippedNoNisn)) {
          setSkippedNoNisn(json.skippedNoNisn);
        }
        setSelectedIds(new Set());
        await loadData(showPasswords);
      }
    } catch {
      setToast({ type: 'err', text: 'Terjadi kesalahan jaringan.' });
    } finally {
      setBusy(false);
    }
  }

  async function handleGenerateBulk() {
    const ids = Array.from(selectedIds);
    const label =
      ids.length > 0
        ? `${ids.length} siswa terpilih`
        : classroomId
        ? `seluruh siswa di kelas terpilih`
        : `seluruh siswa aktif`;
    const confirmMsg = `Generate akun CBT baru untuk ${label} yang belum memiliki akun (atau kedaluwarsa)?`;
    if (!window.confirm(confirmMsg)) return;

    await runAction({
      action: 'GENERATE_BULK',
      classroom_id: classroomId || null,
      student_ids: ids.length > 0 ? ids : undefined,
      overwrite_existing: false,
    });
  }

  async function handlePrintCards(targetRows?: ParticipantRow[]) {
    setBusy(true);
    setToast(null);
    try {
      const params = new URLSearchParams({ include_passwords: 'true' });
      if (classroomId) params.set('classroom_id', classroomId);
      if (examPeriodId) params.set('exam_period_id', examPeriodId);
      const res = await fetch(`/api/cbt/participants?${params.toString()}`, { cache: 'no-store' });
      const json = (await res.json()) as { participants?: ParticipantRow[]; error?: string };
      if (!res.ok) {
        setToast({ type: 'err', text: json.error || 'Gagal memuat kredensial untuk cetak kartu.' });
        return;
      }

      const freshMap = new Map((json.participants || []).map((p) => [p.student_id, p]));
      const baseList =
        targetRows && targetRows.length > 0
          ? targetRows
          : selectedIds.size > 0
          ? filtered.filter((p) => selectedIds.has(p.student_id))
          : filtered;

      const printable: CbtCardStudent[] = [];
      for (const row of baseList) {
        const fresh = freshMap.get(row.student_id);
        if (!fresh?.has_account || !fresh.username || !fresh.plain_password) continue;
        printable.push({
          student_id: fresh.student_id,
          full_name: fresh.full_name,
          avatar_url: buildCbtParticipantAvatarUrl(fresh.student_id),
          nis: fresh.nis,
          classroom_name: fresh.classroom_name,
          participant_number: fresh.participant_number,
          username: fresh.username,
          plain_password: fresh.plain_password,
          exam_room_name: fresh.exam_room_name,
          seat_number: fresh.seat_number,
        });
      }

      if (printable.length === 0) {
        setToast({
          type: 'err',
          text: 'Tidak ada peserta berakun CBT pada pilihan ini. Generate akun terlebih dahulu.',
        });
        return;
      }

      const selectedPeriod = examPeriods.find((p) => p.id === examPeriodId);
      const selectedCls = classrooms.find((c) => c.id === classroomId);

      await generateCbtExamCardsPdf(printable, {
        institutionName: institution?.name || 'SiM-M Madrasah',
        institutionAddress: institution?.address,
        examTitle: selectedPeriod?.name || 'UJIAN BERBASIS KOMPUTER (CBT)',
        academicYear: activeYearName,
        headTitleLabel: institution?.head_title_label,
        principalName: institution?.headmaster_name,
        principalNip: null,
        loginBaseUrl: window.location.origin,
      });

      await fetch('/api/cbt/participants', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'LOG_PRINT_CARDS',
          count: printable.length,
          classroom_name: selectedCls?.name || null,
          exam_period_name: selectedPeriod?.name || null,
        }),
      });

      setToast({
        type: 'ok',
        text: `Berhasil mengunduh PDF Kartu Peserta CBT untuk ${printable.length} siswa.`,
      });
    } catch {
      setToast({ type: 'err', text: 'Gagal membuat PDF Kartu Peserta CBT.' });
    } finally {
      setBusy(false);
    }
  }

  function openEditModal(row: ParticipantRow) {
    setEditTarget(row);
    setEditUsername(row.expected_username || row.username || '');
    setEditParticipantNo(row.participant_number || row.nis || '');
    setEditPassword('');
  }

  async function handleSaveEdit(e: FormEvent) {
    e.preventDefault();
    if (!editTarget) return;
    await runAction({
      action: 'UPSERT_ONE',
      student_id: editTarget.student_id,
      username: editUsername.trim(),
      participant_number: editParticipantNo.trim() || null,
      password: editPassword.trim() || undefined,
    });
    setEditTarget(null);
  }

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="bg-white rounded-2xl border border-slate-200/80 p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-2xl bg-emerald-50 border border-emerald-100 text-emerald-700 flex items-center justify-center shrink-0">
            <IdCard className="w-5 h-5" />
          </div>
          <div>
            <h1 className="text-base sm:text-lg font-extrabold text-slate-900">
              Peserta CBT &amp; Cetak Kartu Ujian
            </h1>
            <p className="text-xs text-slate-500 mt-0.5">
              Kelola username &amp; password khusus login CBT siswa, blokir/reset sesi, dan cetak Kartu Peserta PDF ber-QR Code.
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={busy || !configured}
            onClick={() => void handleGenerateBulk()}
            className="min-h-[38px] inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold transition disabled:opacity-50"
          >
            <Sparkles className="w-3.5 h-3.5" />
            Generate Akun Massal
          </button>
          <button
            type="button"
            disabled={busy || !configured}
            onClick={() => void handlePrintCards()}
            className="min-h-[38px] inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold transition disabled:opacity-50"
          >
            <Printer className="w-3.5 h-3.5" />
            Cetak Kartu PDF {selectedIds.size > 0 ? `(${selectedIds.size})` : ''}
          </button>
          <button
            type="button"
            disabled={busy || !configured || participants.length === 0}
            onClick={() => {
              setAttSelectedRoom('');
              setAttModalOpen(true);
            }}
            className="min-h-[38px] inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-emerald-300 bg-emerald-50 hover:bg-emerald-100 text-emerald-900 text-xs font-semibold transition disabled:opacity-50"
          >
            <Printer className="w-3.5 h-3.5" />
            Absensi Ruang PDF
          </button>
        </div>
      </div>

      {toast && (
        <div
          className={`rounded-2xl border p-3.5 text-xs flex items-center gap-2 ${
            toast.type === 'ok'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
              : 'border-rose-200 bg-rose-50 text-rose-800'
          }`}
        >
          {toast.type === 'ok' ? (
            <CheckCircle2 className="w-4 h-4 shrink-0" />
          ) : (
            <AlertTriangle className="w-4 h-4 shrink-0" />
          )}
          <span>{toast.text}</span>
        </div>
      )}

      {skippedNoNisn.length > 0 && (
        <div className="rounded-2xl border border-amber-300 bg-amber-50 p-3.5 text-xs text-amber-950 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="font-bold flex items-center gap-1.5">
              <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
              {skippedNoNisn.length} siswa dilewati saat generate akun karena NISN belum diisi di data induk:
            </span>
            <button
              type="button"
              onClick={() => setSkippedNoNisn([])}
              className="p-1 rounded hover:bg-amber-100 text-amber-800"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {skippedNoNisn.map((s) => (
              <span
                key={s.student_id}
                className="px-2 py-0.5 rounded bg-white border border-amber-200 text-[11px] font-medium"
              >
                {s.full_name} ({s.classroom_name})
              </span>
            ))}
          </div>
        </div>
      )}

      {/* Sakelar Global Akses Lihat Kartu Ujian Peserta */}
      <div className="bg-white rounded-2xl border border-slate-200/80 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <p className="text-xs font-extrabold text-slate-900">
            Akses Lihat Kartu Ujian Peserta {activeYearName ? `(${activeYearName})` : ''}
          </p>
          <p className="text-[11px] text-slate-500 mt-0.5">
            Izin utama untuk membuka tampilan kartu ujian di portal siswa (/portal/siswa/ujian) dan /cbt. Kartu per siswa tetap bisa dibuka/kunci secara individu. Otomatis tertutup saat berganti semester.
          </p>
        </div>
        <button
          type="button"
          disabled={busy || !configured}
          onClick={() =>
            void runAction({
              action: 'TOGGLE_CARD_ACCESS',
              scope: 'GLOBAL',
              allow: !allowStudentExamCard,
            })
          }
          className={`min-h-[38px] shrink-0 px-4 py-2 rounded-xl text-xs font-bold border transition ${
            allowStudentExamCard
              ? 'bg-emerald-600 hover:bg-emerald-700 border-emerald-600 text-white'
              : 'bg-slate-100 hover:bg-slate-200 border-slate-300 text-slate-800'
          }`}
        >
          {allowStudentExamCard ? 'Akses Global: TERBUKA (Klik Tutup)' : 'Akses Global: TERTUTUP (Klik Buka)'}
        </button>
      </div>

      {/* Ringkasan Statistik */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
        {[
          { label: 'Total Siswa Aktif', val: stats.total, color: 'text-slate-900' },
          { label: 'Punya Akun CBT', val: stats.withAcc, color: 'text-emerald-700' },
          { label: 'Belum Ada Akun', val: stats.withoutAcc, color: 'text-amber-700' },
          { label: 'Sedang Login', val: stats.loggedIn, color: 'text-sky-700' },
          { label: 'Akun Diblokir', val: stats.blocked, color: 'text-rose-700' },
        ].map((item) => (
          <div key={item.label} className="bg-white rounded-2xl border border-slate-200/80 p-3.5">
            <p className="text-[11px] text-slate-500 font-medium">{item.label}</p>
            <p className={`text-xl font-extrabold mt-1 tabular-nums ${item.color}`}>{item.val}</p>
          </div>
        ))}
      </div>

      {/* Filter & Bulk Action Bar */}
      <div className="bg-white rounded-2xl border border-slate-200/80 p-4 space-y-3">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-2.5">
          <div className="relative lg:col-span-4">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Cari nama, NIS, username, atau kelas..."
              className="w-full min-h-[38px] rounded-xl border border-slate-300 pl-9 pr-3 py-1.5 text-xs"
            />
          </div>
          <select
            value={classroomId}
            onChange={(e) => setClassroomId(e.target.value)}
            className="lg:col-span-2 min-h-[38px] rounded-xl border border-slate-300 px-3 py-1.5 text-xs bg-white"
          >
            <option value="">Semua Rombel</option>
            {classrooms.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
          <select
            value={examPeriodId}
            onChange={(e) => setExamPeriodId(e.target.value)}
            className="lg:col-span-3 min-h-[38px] rounded-xl border border-slate-300 px-3 py-1.5 text-xs bg-white"
          >
            <option value="">Periode Ujian (Info Ruang/Kursi)</option>
            {examPeriods.map((ep) => (
              <option key={ep.id} value={ep.id}>
                {ep.name}
              </option>
            ))}
          </select>
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as typeof statusFilter)}
            className="lg:col-span-2 min-h-[38px] rounded-xl border border-slate-300 px-3 py-1.5 text-xs bg-white"
          >
            <option value="ALL">Semua Status</option>
            <option value="HAS_ACCOUNT">Sudah Ada Akun</option>
            <option value="NO_ACCOUNT">Belum Ada Akun</option>
            <option value="EXPIRED">Perlu Generate Ulang</option>
            <option value="LOGGED_IN">Sedang Login</option>
            <option value="BLOCKED">Diblokir</option>
          </select>
          <button
            type="button"
            onClick={() => setShowPasswords((v) => !v)}
            className={`lg:col-span-1 min-h-[38px] inline-flex items-center justify-center gap-1 rounded-xl border text-xs font-semibold transition ${
              showPasswords
                ? 'border-amber-300 bg-amber-50 text-amber-800'
                : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
            }`}
            title={showPasswords ? 'Sembunyikan password' : 'Tampilkan password'}
          >
            {showPasswords ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
          </button>
        </div>

        {/* Bulk actions when selected */}
        {selectedIds.size > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100 text-xs">
            <span className="font-semibold text-slate-700">
              {selectedIds.size} siswa dipilih
            </span>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  if (!window.confirm(`Reset password untuk ${selectedIds.size} peserta terpilih?`)) return;
                  void runAction({ action: 'RESET_PASSWORD', student_ids: Array.from(selectedIds) });
                }}
                className="px-2.5 py-1.5 rounded-lg border border-slate-200 hover:bg-slate-50 text-slate-700 font-semibold inline-flex items-center gap-1"
              >
                <KeyRound className="w-3.5 h-3.5" /> Reset Password
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  void runAction({ action: 'RESET_LOGIN', student_ids: Array.from(selectedIds) })
                }
                className="px-2.5 py-1.5 rounded-lg border border-sky-200 bg-sky-50 hover:bg-sky-100 text-sky-800 font-semibold inline-flex items-center gap-1"
              >
                <LogOut className="w-3.5 h-3.5" /> Reset Login
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  void runAction({
                    action: 'TOGGLE_CARD_ACCESS',
                    scope: 'STUDENTS',
                    student_ids: Array.from(selectedIds),
                    allow: true,
                  })
                }
                className="px-2.5 py-1.5 rounded-lg border border-emerald-200 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 font-semibold inline-flex items-center gap-1"
              >
                <IdCard className="w-3.5 h-3.5" /> Buka Kartu
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  void runAction({
                    action: 'TOGGLE_CARD_ACCESS',
                    scope: 'STUDENTS',
                    student_ids: Array.from(selectedIds),
                    allow: false,
                  })
                }
                className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 font-semibold inline-flex items-center gap-1"
              >
                <IdCard className="w-3.5 h-3.5" /> Tutup Kartu
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  void runAction({
                    action: 'TOGGLE_BLOCK',
                    student_ids: Array.from(selectedIds),
                    is_blocked: true,
                  })
                }
                className="px-2.5 py-1.5 rounded-lg border border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-800 font-semibold inline-flex items-center gap-1"
              >
                <Ban className="w-3.5 h-3.5" /> Blokir
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  void runAction({
                    action: 'TOGGLE_BLOCK',
                    student_ids: Array.from(selectedIds),
                    is_blocked: false,
                  })
                }
                className="px-2.5 py-1.5 rounded-lg border border-emerald-200 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 font-semibold inline-flex items-center gap-1"
              >
                <Unlock className="w-3.5 h-3.5" /> Buka Blokir
              </button>
            </div>
          </div>
        )}

        {/* Table */}
        <div className="overflow-x-auto rounded-xl border border-slate-200">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 text-slate-600 font-semibold border-b border-slate-200">
              <tr>
                <th className="px-3 py-2.5 w-9">
                  <input
                    type="checkbox"
                    checked={filtered.length > 0 && selectedIds.size === filtered.length}
                    onChange={toggleSelectAll}
                  />
                </th>
                <th className="px-3 py-2.5">Siswa &amp; Kelas</th>
                <th className="px-3 py-2.5">Username &amp; No. Peserta</th>
                <th className="px-3 py-2.5">Password CBT</th>
                <th className="px-3 py-2.5">Ruang / Kursi</th>
                <th className="px-3 py-2.5">Status</th>
                <th className="px-3 py-2.5 text-right">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <tr>
                  <td colSpan={7} className="px-3 py-12 text-center text-slate-400">
                    <Loader2 className="w-5 h-5 animate-spin mx-auto" />
                  </td>
                </tr>
              ) : filtered.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-3 py-12 text-center text-slate-400">
                    <Users className="w-6 h-6 mx-auto mb-1 opacity-40" />
                    Tidak ada data siswa yang cocok dengan filter.
                  </td>
                </tr>
              ) : (
                filtered.map((p) => (
                  <tr key={p.student_id} className="hover:bg-slate-50/70">
                    <td className="px-3 py-2.5">
                      <input
                        type="checkbox"
                        checked={selectedIds.has(p.student_id)}
                        onChange={() => toggleSelectOne(p.student_id)}
                      />
                    </td>
                    <td className="px-3 py-2.5">
                      <div className="font-bold text-slate-900">{p.full_name}</div>
                      <div className="text-[11px] text-slate-500">
                        {p.classroom_name} {p.nis ? `· NIS ${p.nis}` : ''} {p.nisn ? `· NISN ${p.nisn}` : '· NISN kosong'}
                      </div>
                    </td>
                    <td className="px-3 py-2.5">
                      {p.has_account ? (
                        <div>
                          <div className="font-mono font-bold text-slate-800">{p.username}</div>
                          <div className="text-[10px] text-slate-400">
                            {p.participant_number || '—'}
                          </div>
                        </div>
                      ) : p.is_expired ? (
                        <span className="text-amber-700 font-semibold text-[11px]">
                          Kedaluwarsa (Semester Lama)
                        </span>
                      ) : (
                        <span className="text-slate-400 italic">Belum dibuat</span>
                      )}
                    </td>
                    <td className="px-3 py-2.5 font-mono">
                      {!p.has_account ? (
                        <span className="text-slate-300">—</span>
                      ) : showPasswords && p.plain_password ? (
                        <span className="px-2 py-0.5 rounded bg-amber-50 border border-amber-200 text-amber-900 font-bold">
                          {p.plain_password}
                        </span>
                      ) : (
                        <span className="text-slate-400 tracking-widest">••••••</span>
                      )}
                    </td>
                    <td className="px-3 py-2.5 text-slate-600">
                      {p.exam_room_name ? (
                        <span>
                          {p.exam_room_name}
                          {p.seat_number ? ` · Kursi ${p.seat_number}` : ''}
                        </span>
                      ) : (
                        <span className="text-slate-400">—</span>
                      )}
                    </td>
                    <td className="px-3 py-2.5">
                      {p.is_expired ? (
                        <span className="px-2 py-0.5 rounded-full bg-amber-50 text-amber-800 border border-amber-200 text-[10px] font-semibold">
                          Perlu Generate Ulang
                        </span>
                      ) : !p.has_account ? (
                        <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 text-[10px] font-semibold">
                          Belum Akun
                        </span>
                      ) : p.is_blocked ? (
                        <span className="px-2 py-0.5 rounded-full bg-rose-50 text-rose-700 border border-rose-200 text-[10px] font-semibold">
                          Diblokir
                        </span>
                      ) : (
                        <div className="flex flex-wrap items-center gap-1">
                          {p.is_logged_in ? (
                            <span className="px-2 py-0.5 rounded-full bg-sky-50 text-sky-700 border border-sky-200 text-[10px] font-semibold">
                              Aktif Login
                            </span>
                          ) : (
                            <span className="px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 text-[10px] font-semibold">
                              Siap Ujian
                            </span>
                          )}
                          <span
                            className={`px-2 py-0.5 rounded-full text-[10px] font-semibold border ${
                              p.can_view_exam_card
                                ? 'bg-indigo-50 text-indigo-700 border-indigo-200'
                                : 'bg-slate-50 text-slate-500 border-slate-200'
                            }`}
                          >
                            {p.can_view_exam_card ? 'Kartu Terbuka' : 'Kartu Tertutup'}
                          </span>
                        </div>
                      )}
                    </td>
                    <td className="px-3 py-2.5 text-right whitespace-nowrap space-x-1">
                      <button
                        type="button"
                        onClick={() => openEditModal(p)}
                        className="p-1.5 rounded-lg border border-slate-200 hover:bg-slate-100 text-slate-700"
                        title="Edit / Buat Akun CBT"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                      {p.has_account && (
                        <>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() =>
                              void runAction({
                                action: 'TOGGLE_CARD_ACCESS',
                                scope: 'STUDENTS',
                                student_ids: [p.student_id],
                                allow: !p.can_view_exam_card,
                              })
                            }
                            className={`p-1.5 rounded-lg border ${
                              p.can_view_exam_card
                                ? 'border-indigo-200 bg-indigo-50 text-indigo-700 hover:bg-indigo-100'
                                : 'border-slate-200 text-slate-500 hover:bg-slate-100'
                            }`}
                            title={
                              p.can_view_exam_card
                                ? 'Tutup Akses Lihat Kartu Siswa'
                                : 'Buka Akses Lihat Kartu Siswa'
                            }
                          >
                            <IdCard className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handlePrintCards([p])}
                            className="p-1.5 rounded-lg border border-slate-200 hover:bg-slate-100 text-slate-700"
                            title="Cetak Kartu Ujian PDF"
                          >
                            <Printer className="w-3.5 h-3.5" />
                          </button>
                          {p.is_logged_in && (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() =>
                                void runAction({
                                  action: 'RESET_LOGIN',
                                  student_ids: [p.student_id],
                                })
                              }
                              className="p-1.5 rounded-lg border border-sky-200 hover:bg-sky-50 text-sky-700"
                              title="Reset Sesi Login"
                            >
                              <LogOut className="w-3.5 h-3.5" />
                            </button>
                          )}
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() =>
                              void runAction({
                                action: 'TOGGLE_BLOCK',
                                student_ids: [p.student_id],
                                is_blocked: !p.is_blocked,
                              })
                            }
                            className={`p-1.5 rounded-lg border ${
                              p.is_blocked
                                ? 'border-emerald-200 hover:bg-emerald-50 text-emerald-700'
                                : 'border-rose-200 hover:bg-rose-50 text-rose-700'
                            }`}
                            title={p.is_blocked ? 'Buka Blokir' : 'Blokir Akun'}
                          >
                            {p.is_blocked ? (
                              <Unlock className="w-3.5 h-3.5" />
                            ) : (
                              <Ban className="w-3.5 h-3.5" />
                            )}
                          </button>
                        </>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Modal Cetak PDF Absensi Peserta per Ruang */}
      {attModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-[1px] flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-xl w-full max-w-md overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between">
              <div>
                <h3 className="text-sm font-bold text-slate-900">Cetak PDF Absensi per Ruang Ujian</h3>
                <p className="text-[11px] text-slate-500">
                  Format Daftar Hadir TTD Fisik (1 ruang mulai di halaman baru).
                </p>
              </div>
              <button
                type="button"
                onClick={() => setAttModalOpen(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handlePrintAttendancePdf} className="p-5 space-y-3.5 text-xs">
              {!examPeriodId && (
                <div className="p-2.5 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-[11px]">
                  Tip: Pilih <strong>Periode Ujian</strong> pada filter halaman terlebih dahulu agar nama Ruang &amp; Nomor Kursi terisi otomatis dari DB-1.
                </div>
              )}
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                  Pilih Ruang Ujian
                </label>
                <select
                  value={attSelectedRoom}
                  onChange={(e) => setAttSelectedRoom(e.target.value)}
                  className="w-full min-h-[38px] rounded-xl border border-slate-300 px-3 py-1.5 text-xs bg-white"
                >
                  <option value="">Semua Ruang ({availableRooms.length} grup ruang — Multi-Halaman)</option>
                  {availableRooms.map((r) => (
                    <option key={r} value={r}>
                      {r}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                  Mata Pelajaran (Opsional)
                </label>
                <input
                  type="text"
                  value={attSubjectLabel}
                  onChange={(e) => setAttSubjectLabel(e.target.value)}
                  placeholder="Kosongkan untuk diisi tulis tangan"
                  className="w-full min-h-[38px] rounded-xl border border-slate-300 px-3 py-1.5 text-xs"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                  Hari / Tanggal Ujian (Opsional)
                </label>
                <input
                  type="text"
                  value={attDateLabel}
                  onChange={(e) => setAttDateLabel(e.target.value)}
                  placeholder="Contoh: Senin, 08 Desember 2026"
                  className="w-full min-h-[38px] rounded-xl border border-slate-300 px-3 py-1.5 text-xs"
                />
              </div>
              <div className="pt-2 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setAttModalOpen(false)}
                  className="px-4 py-2 rounded-xl border border-slate-200 font-semibold text-slate-600"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold inline-flex items-center gap-1.5"
                >
                  <Printer className="w-3.5 h-3.5" /> Unduh PDF Absensi
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal Edit / Buat Akun CBT */}
      {editTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-[1px] flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-xl w-full max-w-md overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between">
              <div>
                <h3 className="text-sm font-bold text-slate-900">Kelola Akun CBT Siswa</h3>
                <p className="text-xs text-slate-500">{editTarget.full_name}</p>
              </div>
              <button
                type="button"
                onClick={() => setEditTarget(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleSaveEdit} className="p-5 space-y-3.5">
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                  Username CBT (Terkunci Format S-[NISN])
                </label>
                <input
                  type="text"
                  readOnly
                  value={editUsername || 'NISN siswa belum diisi'}
                  className="w-full min-h-[38px] rounded-xl border border-slate-300 bg-slate-100 text-slate-700 px-3 py-1.5 text-xs font-mono cursor-not-allowed"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                  Nomor Peserta Ujian
                </label>
                <input
                  type="text"
                  value={editParticipantNo}
                  onChange={(e) => setEditParticipantNo(e.target.value)}
                  className="w-full min-h-[38px] rounded-xl border border-slate-300 px-3 py-1.5 text-xs font-mono"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                  Password Baru {editTarget.has_account ? '(Kosongkan jika tidak diubah)' : '(Otomatis 10 karakter jika kosong)'}
                </label>
                <input
                  type="text"
                  value={editPassword}
                  onChange={(e) => setEditPassword(e.target.value)}
                  placeholder="Contoh otomatis: A7K9M2P4R*"
                  className="w-full min-h-[38px] rounded-xl border border-slate-300 px-3 py-1.5 text-xs font-mono"
                />
              </div>
              <div className="pt-2 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setEditTarget(null)}
                  className="px-4 py-2 rounded-xl border border-slate-200 text-xs font-semibold text-slate-600"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-50"
                >
                  {busy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  Simpan Akun
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
