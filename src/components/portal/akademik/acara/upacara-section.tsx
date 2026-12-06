'use client';

import { useMemo, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Award,
  CalendarDays,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Eye,
  Flag,
  Info,
  Loader2,
  RotateCcw,
  Search,
  UserCog,
  X,
} from 'lucide-react';
import { getWibTodayDateString } from '@/lib/domain/jtm-late-penalty';
import { AkademikEmptyState, AkademikModal } from '../akademik-ui';
import type {
  CeremonyRow,
  PicketAttOpt,
  PostAcaraFn,
  ShowToastFn,
  TeacherOpt,
} from './types';

interface UpacaraSectionProps {
  teachers: TeacherOpt[];
  ceremonies: CeremonyRow[];
  confirmedPickets: PicketAttOpt[];
  canManageEvents: boolean;
  isPicketTeacher?: boolean;
  submitting: boolean;
  refreshing?: boolean;
  postAcara: PostAcaraFn;
  showToast: ShowToastFn;
}

const UPACARA_PAGE_SIZE = 8;

interface CeremonyFormState {
  ceremony_date: string;
  teacher_id: string;
  jtm_input: string;
  notes: string;
}

interface SubCeremonyFormState {
  ceremony_id: string;
  substitute_teacher_id: string;
  picket_attendance_id: string;
  reason: string;
}

function getNextMondayWibDateString(): string {
  const todayStr = getWibTodayDateString();
  const d = new Date(`${todayStr}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return todayStr;
  const day = d.getUTCDay(); // 0=Sun, 1=Mon .. 6=Sat
  const daysUntilMonday = day === 1 ? 0 : (8 - day) % 7;
  d.setUTCDate(d.getUTCDate() + daysUntilMonday);
  return d.toISOString().slice(0, 10);
}

function formatTimestampWib(iso: string | null | undefined): string {
  if (!iso) return '-';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '-';
  return new Intl.DateTimeFormat('id-ID', {
    timeZone: 'Asia/Jakarta',
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(d);
}

function getStatusBadgeClasses(status: CeremonyRow['status']): string {
  if (status === 'TERLAKSANA') {
    return 'bg-emerald-50 text-emerald-700 border-emerald-200';
  }
  if (status === 'DIBATALKAN') {
    return 'bg-rose-50 text-rose-700 border-rose-200';
  }
  return 'bg-amber-50 text-amber-800 border-amber-200';
}

export function UpacaraSection({
  teachers,
  ceremonies,
  confirmedPickets,
  canManageEvents,
  isPicketTeacher = false,
  submitting,
  refreshing = false,
  postAcara,
  showToast,
}: UpacaraSectionProps) {
  const defaultMonday = useMemo(() => getNextMondayWibDateString(), []);

  const [ceremonyForm, setCeremonyForm] = useState<CeremonyFormState>(() => ({
    ceremony_date: defaultMonday,
    teacher_id: '',
    jtm_input: '2',
    notes: '',
  }));
  const [subCeremonyForm, setSubCeremonyForm] = useState<SubCeremonyFormState>({
    ceremony_id: '',
    substitute_teacher_id: '',
    picket_attendance_id: '',
    reason: '',
  });
  const [upacaraSearch, setUpacaraSearch] = useState('');
  const [upacaraFilter, setUpacaraFilter] = useState<
    'ALL' | 'TERJADWAL' | 'TERLAKSANA' | 'DIBATALKAN'
  >('ALL');
  const [upacaraPage, setUpacaraPage] = useState(1);

  // Modal states
  const [detailCeremony, setDetailCeremony] = useState<CeremonyRow | null>(null);
  const [confirmTarget, setConfirmTarget] = useState<CeremonyRow | null>(null);

  const canOperateUpacara = canManageEvents || confirmedPickets.length > 0;

  const { scheduledCeremonies, completedCeremonies, cancelledCeremonies, totalJtmUpacara } =
    useMemo(() => {
      const scheduled: CeremonyRow[] = [];
      const completed: CeremonyRow[] = [];
      const cancelled: CeremonyRow[] = [];
      let totalJtm = 0;

      for (const c of ceremonies) {
        if (c.status === 'TERJADWAL') scheduled.push(c);
        else if (c.status === 'TERLAKSANA') {
          completed.push(c);
          totalJtm += Number(c.jtm_allocated) || 0;
        } else {
          cancelled.push(c);
        }
      }
      return {
        scheduledCeremonies: scheduled,
        completedCeremonies: completed,
        cancelledCeremonies: cancelled,
        totalJtmUpacara: totalJtm,
      };
    }, [ceremonies]);

  const isCeremonyDateValidMonday = useMemo(() => {
    if (!ceremonyForm.ceremony_date) return true;
    const d = new Date(`${ceremonyForm.ceremony_date}T00:00:00Z`);
    if (Number.isNaN(d.getTime())) return false;
    return d.getUTCDay() === 1;
  }, [ceremonyForm.ceremony_date]);

  const isDuplicateCeremonyDate = useMemo(
    () =>
      Boolean(ceremonyForm.ceremony_date) &&
      ceremonies.some((c) => c.ceremony_date === ceremonyForm.ceremony_date),
    [ceremonies, ceremonyForm.ceremony_date]
  );

  const parsedJtm = Number.parseInt(ceremonyForm.jtm_input, 10);
  const hasJtmError =
    ceremonyForm.jtm_input.trim() !== '' &&
    (!Number.isInteger(parsedJtm) || parsedJtm < 1 || parsedJtm > 12);

  const selectedCeremony = useMemo(
    () => scheduledCeremonies.find((c) => c.id === subCeremonyForm.ceremony_id),
    [scheduledCeremonies, subCeremonyForm.ceremony_id]
  );

  const effectiveSubPicketId = useMemo(() => {
    if (
      subCeremonyForm.picket_attendance_id &&
      confirmedPickets.some((p) => p.id === subCeremonyForm.picket_attendance_id)
    ) {
      return subCeremonyForm.picket_attendance_id;
    }
    if (!canManageEvents && selectedCeremony) {
      const matched = confirmedPickets.find(
        (p) => p.attendance_date === selectedCeremony.ceremony_date
      );
      if (matched) return matched.id;
    }
    return '';
  }, [subCeremonyForm.picket_attendance_id, confirmedPickets, canManageEvents, selectedCeremony]);

  const selectedSubPicket = useMemo(
    () => confirmedPickets.find((p) => p.id === effectiveSubPicketId),
    [confirmedPickets, effectiveSubPicketId]
  );

  const isSameCeremonyTeacher =
    Boolean(selectedCeremony) &&
    selectedCeremony!.teacher_id === subCeremonyForm.substitute_teacher_id;
  const isSubPicketDateMismatch =
    Boolean(selectedCeremony) &&
    Boolean(selectedSubPicket) &&
    selectedSubPicket!.attendance_date !== selectedCeremony!.ceremony_date;

  const filteredCeremonies = useMemo(() => {
    const filteredByStatus =
      upacaraFilter === 'ALL'
        ? ceremonies
        : ceremonies.filter((c) => c.status === upacaraFilter);

    const query = upacaraSearch.trim().toLowerCase();
    if (!query) return filteredByStatus;

    return filteredByStatus.filter((c) => {
      const haystack = [
        c.ceremony_date,
        c.teacher?.full_name,
        c.original_teacher?.full_name,
        c.substitution_reason,
        c.notes,
        c.status,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return haystack.includes(query);
    });
  }, [ceremonies, upacaraFilter, upacaraSearch]);

  const totalUpacaraPages = Math.max(1, Math.ceil(filteredCeremonies.length / UPACARA_PAGE_SIZE));
  const safeUpacaraPage = Math.min(upacaraPage, totalUpacaraPages);
  const paginatedCeremonies = useMemo(
    () =>
      filteredCeremonies.slice(
        (safeUpacaraPage - 1) * UPACARA_PAGE_SIZE,
        safeUpacaraPage * UPACARA_PAGE_SIZE
      ),
    [filteredCeremonies, safeUpacaraPage]
  );

  const hasActiveFilter = upacaraFilter !== 'ALL' || upacaraSearch.trim() !== '';

  const isCreateDirty =
    ceremonyForm.teacher_id !== '' || ceremonyForm.notes.trim() !== '';

  const isSubDirty =
    subCeremonyForm.ceremony_id !== '' ||
    subCeremonyForm.substitute_teacher_id !== '' ||
    subCeremonyForm.reason.trim() !== '';

  async function handleCreateCeremony(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!canManageEvents) {
      showToast('error', 'Anda tidak memiliki izin menjadwalkan Pembina Upacara.');
      return;
    }
    if (!ceremonyForm.ceremony_date || !ceremonyForm.teacher_id) {
      showToast('error', 'Pilih tanggal Senin dan guru pembina upacara.');
      return;
    }
    if (!isCeremonyDateValidMonday) {
      showToast('error', 'Jadwal Upacara Bendera harus pada hari Senin.');
      return;
    }
    if (isDuplicateCeremonyDate) {
      showToast('error', 'Jadwal upacara untuk tanggal Senin tersebut sudah terdaftar.');
      return;
    }
    const jtmVal = Number.parseInt(ceremonyForm.jtm_input, 10);
    if (!Number.isInteger(jtmVal) || jtmVal < 1 || jtmVal > 12) {
      showToast('error', 'Alokasi JTM harus berupa bilangan bulat antara 1 sampai 12.');
      return;
    }

    const ok = await postAcara(
      {
        action: 'CREATE_CEREMONY',
        ceremony_date: ceremonyForm.ceremony_date,
        teacher_id: ceremonyForm.teacher_id,
        jtm_allocated: jtmVal,
        notes: ceremonyForm.notes.trim() || null,
      },
      'Jadwal Pembina Upacara Hari Senin berhasil disimpan.'
    );
    if (ok) {
      setCeremonyForm((prev) => ({
        ...prev,
        teacher_id: '',
        jtm_input: '2',
        notes: '',
      }));
      setUpacaraPage(1);
    }
  }

  async function handleSubstituteLeader(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!canOperateUpacara) {
      showToast('error', 'Anda tidak memiliki izin untuk menunjuk Pembina Pengganti.');
      return;
    }
    if (!subCeremonyForm.ceremony_id || !subCeremonyForm.substitute_teacher_id) {
      showToast('error', 'Pilih jadwal upacara dan guru pembina pengganti.');
      return;
    }
    if (!canManageEvents && !effectiveSubPicketId) {
      showToast('error', 'Pilih presensi Guru Piket terkonfirmasi Admin terlebih dahulu.');
      return;
    }
    if (isSameCeremonyTeacher) {
      showToast('error', 'Pembina pengganti tidak boleh sama dengan pembina saat ini.');
      return;
    }
    if (isSubPicketDateMismatch) {
      showToast(
        'error',
        `Guru Piket hanya dapat menunjuk pembina pengganti pada tanggal piketnya (${selectedCeremony?.ceremony_date}).`
      );
      return;
    }

    const ok = await postAcara(
      {
        action: 'SUBSTITUTE_CEREMONY_LEADER',
        ceremony_id: subCeremonyForm.ceremony_id,
        substitute_teacher_id: subCeremonyForm.substitute_teacher_id,
        picket_attendance_id: effectiveSubPicketId || null,
        reason: subCeremonyForm.reason.trim() || null,
      },
      'Pembina Upacara Pengganti berhasil ditunjuk.'
    );
    if (ok) {
      setSubCeremonyForm({
        ceremony_id: '',
        substitute_teacher_id: '',
        picket_attendance_id: '',
        reason: '',
      });
    }
  }

  async function handleConfirmCeremonyExecution() {
    if (!confirmTarget) return;
    const matchingPicket = confirmedPickets.find(
      (p) => p.attendance_date === confirmTarget.ceremony_date
    );
    if (!canManageEvents && !matchingPicket) {
      showToast(
        'error',
        'Presensi Guru Piket terkonfirmasi Admin pada tanggal upacara diperlukan untuk aksi ini.'
      );
      setConfirmTarget(null);
      return;
    }

    const targetId = confirmTarget.id;
    const ok = await postAcara(
      {
        action: 'CONFIRM_CEREMONY',
        ceremony_id: targetId,
        picket_attendance_id: !canManageEvents ? matchingPicket?.id || null : null,
      },
      `Upacara ${confirmTarget.ceremony_date} dikonfirmasi terlaksana (+${confirmTarget.jtm_allocated} JTM).`
    );
    if (ok) {
      setConfirmTarget(null);
      setDetailCeremony((prev) =>
        prev && prev.id === targetId ? { ...prev, status: 'TERLAKSANA' } : prev
      );
    }
  }

  return (
    <div className="space-y-5 sm:space-y-6">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="rounded-2xl bg-white/80 border border-slate-200/80 p-3.5 sm:p-4 shadow-2xs">
          <div className="flex items-center justify-between gap-2">
            <p className="text-[11px] font-medium text-slate-500">Total Jadwal</p>
            <Flag className="w-4 h-4 text-slate-400 shrink-0" />
          </div>
          <p className="text-xl sm:text-2xl font-bold text-slate-900 mt-1 tabular-nums">
            {ceremonies.length}
          </p>
        </div>
        <div className="rounded-2xl bg-white/80 border border-slate-200/80 p-3.5 sm:p-4 shadow-2xs">
          <div className="flex items-center justify-between gap-2">
            <p className="text-[11px] font-medium text-slate-500">Terjadwal</p>
            <Clock className="w-4 h-4 text-amber-500 shrink-0" />
          </div>
          <p className="text-xl sm:text-2xl font-bold text-amber-700 mt-1 tabular-nums">
            {scheduledCeremonies.length}
          </p>
        </div>
        <div className="rounded-2xl bg-white/80 border border-slate-200/80 p-3.5 sm:p-4 shadow-2xs">
          <div className="flex items-center justify-between gap-2">
            <p className="text-[11px] font-medium text-slate-500">Terlaksana</p>
            <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0" />
          </div>
          <p className="text-xl sm:text-2xl font-bold text-emerald-700 mt-1 tabular-nums">
            {completedCeremonies.length}
          </p>
        </div>
        <div className="rounded-2xl bg-white/80 border border-slate-200/80 p-3.5 sm:p-4 shadow-2xs">
          <div className="flex items-center justify-between gap-2">
            <p className="text-[11px] font-medium text-slate-500">Total JTM Terlaksana</p>
            <Award className="w-4 h-4 text-sky-500 shrink-0" />
          </div>
          <p className="text-xl sm:text-2xl font-bold text-sky-700 mt-1 tabular-nums">
            {totalJtmUpacara} <span className="text-xs font-semibold">JTM</span>
          </p>
        </div>
      </div>

      {!canOperateUpacara && isPicketTeacher && (
        <div className="rounded-2xl bg-amber-50/90 border border-amber-200 p-4 flex items-start gap-3 text-xs text-amber-950">
          <Info className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
          <div className="space-y-0.5 min-w-0">
            <p className="font-bold">Presensi Guru Piket Belum Terkonfirmasi</p>
            <p className="leading-relaxed text-amber-900">
              Untuk menunjuk Pembina Pengganti atau mengonfirmasi pelaksanaan upacara sebagai Guru
              Piket, pastikan presensi piket Anda pada hari Senin terkait sudah dikonfirmasi Admin.
            </p>
          </div>
        </div>
      )}

      <div
        className={`glass-card rounded-3xl p-4 sm:p-6 space-y-5 transition-opacity ${
          refreshing ? 'opacity-70' : 'opacity-100'
        }`}
      >
        <div className="space-y-1">
          <h2 className="text-sm sm:text-base font-bold text-slate-900">
            Upacara Bendera Hari Senin — Pembina Upacara &amp; Pengganti ({ceremonies.length})
          </h2>
          <p className="text-xs text-slate-600 leading-relaxed">
            Guru yang bertugas sebagai <strong>Pembina Upacara Bendera Hari Senin</strong> (atau{' '}
            <strong>Pembina Pengganti</strong> yang ditunjuk Admin / Guru Piket terkonfirmasi Admin)
            mendapatkan JTM setelah pelaksanaan upacara dikonfirmasi.
          </p>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 sm:gap-6 items-start">
          {canOperateUpacara && (
            <div className="lg:col-span-5 min-w-0 space-y-4">
              {canManageEvents && (
                <form
                  onSubmit={handleCreateCeremony}
                  noValidate
                  className="p-4 rounded-2xl bg-slate-50/90 border border-slate-200/80 space-y-3.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                      <Flag className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                      <span>Jadwalkan Pembina Upacara (Hari Senin)</span>
                    </p>
                    {isCreateDirty && (
                      <button
                        type="button"
                        disabled={submitting}
                        onClick={() =>
                          setCeremonyForm({
                            ceremony_date: defaultMonday,
                            teacher_id: '',
                            jtm_input: '2',
                            notes: '',
                          })
                        }
                        className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-semibold text-slate-500 hover:text-slate-800 hover:bg-slate-200/70 disabled:opacity-40 transition cursor-pointer"
                      >
                        <RotateCcw className="w-3 h-3" /> Reset
                      </button>
                    )}
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="space-y-1 min-w-0">
                      <label
                        htmlFor="upacara-date-input"
                        className="block text-[11px] font-semibold text-slate-700"
                      >
                        Tanggal (Hari Senin) <span className="text-rose-500">*</span>
                      </label>
                      <input
                        id="upacara-date-input"
                        type="date"
                        required
                        value={ceremonyForm.ceremony_date}
                        onChange={(e) =>
                          setCeremonyForm({ ...ceremonyForm, ceremony_date: e.target.value })
                        }
                        className={`w-full min-w-0 max-w-full rounded-xl border bg-white px-3 py-2.5 text-xs text-slate-900 focus:outline-none focus:ring-2 transition ${
                          !isCeremonyDateValidMonday || isDuplicateCeremonyDate
                            ? 'border-rose-400 focus:ring-rose-500/30 focus:border-rose-500'
                            : 'border-slate-300 focus:ring-emerald-500/30 focus:border-emerald-500'
                        }`}
                      />
                    </div>
                    <div className="space-y-1 min-w-0">
                      <label
                        htmlFor="upacara-jtm-input"
                        className="block text-[11px] font-semibold text-slate-700"
                      >
                        Alokasi JTM (1–12) <span className="text-rose-500">*</span>
                      </label>
                      <input
                        id="upacara-jtm-input"
                        type="number"
                        inputMode="numeric"
                        min={1}
                        max={12}
                        step={1}
                        value={ceremonyForm.jtm_input}
                        onChange={(e) =>
                          setCeremonyForm({ ...ceremonyForm, jtm_input: e.target.value })
                        }
                        onBlur={() => {
                          const val = Number.parseInt(ceremonyForm.jtm_input, 10);
                          if (!Number.isInteger(val)) {
                            setCeremonyForm((prev) => ({ ...prev, jtm_input: '2' }));
                          } else {
                            setCeremonyForm((prev) => ({
                              ...prev,
                              jtm_input: String(Math.min(12, Math.max(1, val))),
                            }));
                          }
                        }}
                        placeholder="2"
                        className={`w-full min-w-0 max-w-full rounded-xl border bg-white px-3 py-2.5 text-xs text-slate-900 focus:outline-none focus:ring-2 transition ${
                          hasJtmError
                            ? 'border-rose-400 focus:ring-rose-500/30 focus:border-rose-500'
                            : 'border-slate-300 focus:ring-emerald-500/30 focus:border-emerald-500'
                        }`}
                      />
                      {hasJtmError && (
                        <p className="text-[11px] text-rose-600">Masukkan angka bulat 1–12.</p>
                      )}
                    </div>
                  </div>

                  {!isCeremonyDateValidMonday && (
                    <div className="p-2.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-[11px] flex flex-col gap-1.5">
                      <div className="flex items-start gap-1.5">
                        <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                        <span>
                          Tanggal yang dipilih bukan hari Senin. Jadwal upacara wajib jatuh pada
                          hari Senin.
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          setCeremonyForm((prev) => ({ ...prev, ceremony_date: defaultMonday }))
                        }
                        className="self-start px-2.5 py-1 rounded-lg bg-rose-100 hover:bg-rose-200 text-rose-800 font-semibold transition cursor-pointer"
                      >
                        Pilih Senin Terdekat ({defaultMonday})
                      </button>
                    </div>
                  )}

                  {isCeremonyDateValidMonday && isDuplicateCeremonyDate && (
                    <div className="p-2.5 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-[11px] flex items-start gap-1.5">
                      <Info className="w-3.5 h-3.5 text-amber-600 shrink-0 mt-0.5" />
                      <span>
                        Jadwal upacara untuk tanggal <strong>{ceremonyForm.ceremony_date}</strong>{' '}
                        sudah terdaftar.
                      </span>
                    </div>
                  )}

                  <div className="space-y-1">
                    <label
                      htmlFor="upacara-teacher-select"
                      className="block text-[11px] font-semibold text-slate-700"
                    >
                      Guru Pembina Upacara <span className="text-rose-500">*</span>
                    </label>
                    <select
                      id="upacara-teacher-select"
                      required
                      value={ceremonyForm.teacher_id}
                      onChange={(e) =>
                        setCeremonyForm({ ...ceremonyForm, teacher_id: e.target.value })
                      }
                      className="w-full min-w-0 max-w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-500 transition"
                    >
                      <option value="">-- Pilih Guru Pembina Upacara --</option>
                      {teachers.map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.full_name}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="space-y-1">
                    <label
                      htmlFor="upacara-notes-input"
                      className="block text-[11px] font-semibold text-slate-700"
                    >
                      Catatan (Opsional)
                    </label>
                    <input
                      id="upacara-notes-input"
                      maxLength={500}
                      placeholder="Catatan (opsional)"
                      value={ceremonyForm.notes}
                      onChange={(e) => setCeremonyForm({ ...ceremonyForm, notes: e.target.value })}
                      className="w-full min-w-0 max-w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-500 transition"
                    />
                  </div>

                  <button
                    type="submit"
                    disabled={
                      submitting ||
                      !isCeremonyDateValidMonday ||
                      isDuplicateCeremonyDate ||
                      hasJtmError
                    }
                    className="w-full min-h-[42px] inline-flex items-center justify-center gap-2 bg-emerald-700 hover:bg-emerald-800 active:bg-emerald-900 disabled:opacity-50 text-white font-semibold py-2.5 rounded-xl text-xs transition cursor-pointer"
                  >
                    {submitting ? (
                      <>
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        Menyimpan Jadwal...
                      </>
                    ) : (
                      'Simpan Jadwal Pembina Upacara'
                    )}
                  </button>
                </form>
              )}

              <form
                onSubmit={handleSubstituteLeader}
                noValidate
                className="p-4 rounded-2xl bg-slate-50/90 border border-slate-200/80 space-y-3.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <p className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                    <UserCog className="w-3.5 h-3.5 text-slate-700 shrink-0" />
                    <span>Tunjuk Pembina Upacara Pengganti</span>
                  </p>
                  {isSubDirty && (
                    <button
                      type="button"
                      disabled={submitting}
                      onClick={() =>
                        setSubCeremonyForm({
                          ceremony_id: '',
                          substitute_teacher_id: '',
                          picket_attendance_id: '',
                          reason: '',
                        })
                      }
                      className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-semibold text-slate-500 hover:text-slate-800 hover:bg-slate-200/70 disabled:opacity-40 transition cursor-pointer"
                    >
                      <RotateCcw className="w-3 h-3" /> Reset
                    </button>
                  )}
                </div>

                <div className="space-y-1">
                  <label
                    htmlFor="upacara-sub-ceremony-select"
                    className="block text-[11px] font-semibold text-slate-700"
                  >
                    Jadwal Upacara Senin (Terjadwal) <span className="text-rose-500">*</span>
                  </label>
                  <select
                    id="upacara-sub-ceremony-select"
                    required
                    value={subCeremonyForm.ceremony_id}
                    onChange={(e) => {
                      const nextId = e.target.value;
                      const nextCer = scheduledCeremonies.find((c) => c.id === nextId);
                      const matchedPicket =
                        !canManageEvents && nextCer
                          ? confirmedPickets.find(
                              (p) => p.attendance_date === nextCer.ceremony_date
                            )
                          : null;
                      setSubCeremonyForm((prev) => ({
                        ...prev,
                        ceremony_id: nextId,
                        substitute_teacher_id:
                          nextCer && nextCer.teacher_id === prev.substitute_teacher_id
                            ? ''
                            : prev.substitute_teacher_id,
                        picket_attendance_id: matchedPicket
                          ? matchedPicket.id
                          : prev.picket_attendance_id,
                      }));
                    }}
                    className="w-full min-w-0 max-w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-500 transition"
                  >
                    <option value="">-- Pilih Jadwal Upacara Senin (Terjadwal) --</option>
                    {scheduledCeremonies.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.ceremony_date} • Pembina: {c.teacher?.full_name || 'Guru'} (
                        {c.jtm_allocated} JTM)
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1">
                  <label
                    htmlFor="upacara-sub-teacher-select"
                    className="block text-[11px] font-semibold text-slate-700"
                  >
                    Guru Pembina Pengganti <span className="text-rose-500">*</span>
                  </label>
                  <select
                    id="upacara-sub-teacher-select"
                    required
                    value={subCeremonyForm.substitute_teacher_id}
                    onChange={(e) =>
                      setSubCeremonyForm({
                        ...subCeremonyForm,
                        substitute_teacher_id: e.target.value,
                      })
                    }
                    className="w-full min-w-0 max-w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-500 transition"
                  >
                    <option value="">-- Pilih Guru Pembina Pengganti --</option>
                    {teachers
                      .filter((t) => !selectedCeremony || t.id !== selectedCeremony.teacher_id)
                      .map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.full_name}
                        </option>
                      ))}
                  </select>
                </div>

                <div className="space-y-1">
                  <label
                    htmlFor="upacara-sub-picket-select"
                    className="block text-[11px] font-semibold text-slate-700"
                  >
                    Aktor Penunjukan {!canManageEvents && <span className="text-rose-500">*</span>}
                  </label>
                  <select
                    id="upacara-sub-picket-select"
                    value={effectiveSubPicketId}
                    onChange={(e) =>
                      setSubCeremonyForm({
                        ...subCeremonyForm,
                        picket_attendance_id: e.target.value,
                      })
                    }
                    className="w-full min-w-0 max-w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-500 transition"
                  >
                    <option value="">
                      {canManageEvents
                        ? '-- Sebagai Admin (atau pilih Guru Piket Terkonfirmasi) --'
                        : '-- Pilih Presensi Guru Piket Anda --'}
                    </option>
                    {confirmedPickets.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.attendance_date} • {p.teacher?.full_name || 'Guru Piket'}
                      </option>
                    ))}
                  </select>
                </div>

                {isSubPicketDateMismatch && (
                  <div className="p-2.5 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-[11px] flex items-start gap-1.5">
                    <AlertCircle className="w-3.5 h-3.5 text-amber-600 shrink-0 mt-0.5" />
                    <span>
                      Tanggal Guru Piket (<strong>{selectedSubPicket?.attendance_date}</strong>)
                      berbeda dengan tanggal upacara (
                      <strong>{selectedCeremony?.ceremony_date}</strong>).
                    </span>
                  </div>
                )}

                <div className="space-y-1">
                  <label
                    htmlFor="upacara-sub-reason-input"
                    className="block text-[11px] font-semibold text-slate-700"
                  >
                    Alasan Penggantian (Opsional)
                  </label>
                  <input
                    id="upacara-sub-reason-input"
                    maxLength={500}
                    placeholder="Alasan penggantian (Sakit/Izin/Dinas)"
                    value={subCeremonyForm.reason}
                    onChange={(e) =>
                      setSubCeremonyForm({ ...subCeremonyForm, reason: e.target.value })
                    }
                    className="w-full min-w-0 max-w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-500 transition"
                  />
                </div>

                <button
                  type="submit"
                  disabled={
                    submitting ||
                    scheduledCeremonies.length === 0 ||
                    isSameCeremonyTeacher ||
                    isSubPicketDateMismatch ||
                    (!canManageEvents && !effectiveSubPicketId)
                  }
                  className="w-full min-h-[42px] inline-flex items-center justify-center gap-2 bg-slate-900 hover:bg-emerald-700 active:bg-emerald-800 disabled:opacity-50 text-white font-semibold py-2.5 rounded-xl text-xs transition cursor-pointer"
                >
                  {submitting ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      Menyimpan Pengganti...
                    </>
                  ) : (
                    'Tunjuk Pembina Pengganti'
                  )}
                </button>
              </form>
            </div>
          )}

          <div
            className={`${
              canOperateUpacara ? 'lg:col-span-7' : 'lg:col-span-12'
            } space-y-3.5 min-w-0`}
          >
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
              <div className="flex flex-wrap items-center gap-1.5">
                {(
                  [
                    { id: 'ALL', label: `Semua (${ceremonies.length})` },
                    { id: 'TERJADWAL', label: `Terjadwal (${scheduledCeremonies.length})` },
                    { id: 'TERLAKSANA', label: `Terlaksana (${completedCeremonies.length})` },
                    ...(cancelledCeremonies.length > 0
                      ? [
                          {
                            id: 'DIBATALKAN' as const,
                            label: `Dibatalkan (${cancelledCeremonies.length})`,
                          },
                        ]
                      : []),
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => {
                      setUpacaraFilter(tab.id);
                      setUpacaraPage(1);
                    }}
                    className={`min-h-[34px] px-3 py-1.5 rounded-xl text-[11px] font-semibold transition-colors cursor-pointer ${
                      upacaraFilter === tab.id
                        ? 'bg-emerald-700 text-white shadow-xs'
                        : 'bg-white/85 text-slate-600 border border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>

              <div className="relative w-full sm:w-56 shrink-0">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={upacaraSearch}
                  onChange={(e) => {
                    setUpacaraSearch(e.target.value);
                    setUpacaraPage(1);
                  }}
                  aria-label="Cari pembina atau tanggal upacara"
                  placeholder="Cari pembina, tanggal..."
                  className="w-full min-w-0 min-h-[36px] pl-8 pr-9 py-1.5 rounded-xl border border-slate-200 bg-white/95 text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-500 transition"
                />
                {upacaraSearch && (
                  <button
                    type="button"
                    onClick={() => {
                      setUpacaraSearch('');
                      setUpacaraPage(1);
                    }}
                    aria-label="Hapus pencarian upacara"
                    className="absolute right-1 top-1/2 -translate-y-1/2 min-w-[30px] min-h-[30px] inline-flex items-center justify-center rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </div>

            {filteredCeremonies.length === 0 ? (
              <div className="space-y-3">
                <AkademikEmptyState
                  icon={<CalendarDays className="w-6 h-6" />}
                  message={
                    ceremonies.length === 0
                      ? 'Belum ada jadwal Pembina Upacara Bendera Hari Senin.'
                      : 'Tidak ada jadwal upacara yang cocok dengan filter atau pencarian Anda.'
                  }
                />
                {hasActiveFilter && ceremonies.length > 0 && (
                  <div className="flex justify-center">
                    <button
                      type="button"
                      onClick={() => {
                        setUpacaraFilter('ALL');
                        setUpacaraSearch('');
                        setUpacaraPage(1);
                      }}
                      className="min-h-[36px] px-4 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 transition cursor-pointer"
                    >
                      Tampilkan Semua Jadwal
                    </button>
                  </div>
                )}
              </div>
            ) : (
              <>
                <div className="space-y-2.5">
                  {paginatedCeremonies.map((c) => {
                    const matchingPicket = confirmedPickets.find(
                      (p) => p.attendance_date === c.ceremony_date
                    );
                    const canConfirmRow =
                      c.status === 'TERJADWAL' && (canManageEvents || Boolean(matchingPicket));
                    return (
                      <div
                        key={c.id}
                        className="modular-card rounded-2xl p-3.5 sm:p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs"
                      >
                        <div className="space-y-1 min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => setDetailCeremony(c)}
                              className="font-bold text-slate-900 hover:text-emerald-700 text-left break-words transition cursor-pointer"
                            >
                              Senin, {c.ceremony_date} • {c.teacher?.full_name || 'Guru'}
                            </button>
                            <span
                              className={`px-2 py-0.5 rounded-full text-[10px] font-semibold border ${getStatusBadgeClasses(
                                c.status
                              )}`}
                            >
                              {c.status}
                            </span>
                          </div>
                          {c.original_teacher?.full_name && (
                            <p className="text-[11px] text-slate-500 break-words">
                              Menggantikan:{' '}
                              <span className="font-medium text-slate-700">
                                {c.original_teacher.full_name}
                              </span>
                              {c.substitution_reason ? ` • ${c.substitution_reason}` : ''}
                            </p>
                          )}
                          {!c.original_teacher?.full_name && c.notes && (
                            <p className="text-[11px] text-slate-500 line-clamp-1 break-words">
                              Catatan: {c.notes}
                            </p>
                          )}
                        </div>

                        <div className="flex flex-wrap items-center justify-between sm:justify-end gap-2 shrink-0 pt-2 sm:pt-0 border-t sm:border-t-0 border-slate-100">
                          <span
                            className={`px-2.5 py-1 rounded-full font-bold text-[11px] border tabular-nums ${
                              c.status === 'TERLAKSANA'
                                ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                : c.status === 'DIBATALKAN'
                                  ? 'bg-rose-50 text-rose-700 border-rose-200'
                                  : 'bg-amber-50 text-amber-800 border-amber-200'
                            }`}
                          >
                            {c.status === 'TERLAKSANA'
                              ? `+${c.jtm_allocated} JTM`
                              : c.status === 'DIBATALKAN'
                                ? '0 JTM'
                                : `0/${c.jtm_allocated} JTM`}
                          </span>

                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => setDetailCeremony(c)}
                              aria-label={`Lihat detail upacara ${c.ceremony_date}`}
                              className="min-h-[36px] inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-[11px] font-semibold transition cursor-pointer"
                            >
                              <Eye className="w-3.5 h-3.5" />
                              Detail
                            </button>
                            {canConfirmRow && (
                              <button
                                type="button"
                                disabled={submitting}
                                onClick={() => setConfirmTarget(c)}
                                className="min-h-[36px] inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 disabled:opacity-40 text-white text-[11px] font-semibold transition cursor-pointer"
                              >
                                <CheckCircle2 className="w-3.5 h-3.5" />
                                <span>Terlaksana</span>
                              </button>
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>

                {totalUpacaraPages > 1 && (
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-slate-200/60 text-xs text-slate-600">
                    <span>
                      Halaman <strong>{safeUpacaraPage}</strong> dari{' '}
                      <strong>{totalUpacaraPages}</strong> ({filteredCeremonies.length} jadwal)
                    </span>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={safeUpacaraPage <= 1}
                        onClick={() => setUpacaraPage((p) => Math.max(1, p - 1))}
                        className="min-h-[36px] inline-flex items-center gap-1 px-3 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-40 font-semibold transition cursor-pointer"
                      >
                        <ChevronLeft className="w-3.5 h-3.5" />
                        Sebelumnya
                      </button>
                      <button
                        type="button"
                        disabled={safeUpacaraPage >= totalUpacaraPages}
                        onClick={() => setUpacaraPage((p) => Math.min(totalUpacaraPages, p + 1))}
                        className="min-h-[36px] inline-flex items-center gap-1 px-3 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-40 font-semibold transition cursor-pointer"
                      >
                        Berikutnya
                        <ChevronRight className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      </div>

      {/* Modal Detail Jadwal Upacara */}
      <AkademikModal
        open={Boolean(detailCeremony)}
        onClose={() => setDetailCeremony(null)}
        title="Detail Jadwal Upacara Senin"
      >
        {detailCeremony && (
          <div className="space-y-4 text-xs">
            <div className="space-y-2">
              <h4 className="text-sm font-bold text-slate-900 break-words">
                Senin, {detailCeremony.ceremony_date}
              </h4>
              <div className="flex flex-wrap items-center gap-1.5">
                <span
                  className={`px-2.5 py-0.5 rounded-full text-[11px] font-semibold border ${getStatusBadgeClasses(
                    detailCeremony.status
                  )}`}
                >
                  {detailCeremony.status}
                </span>
                <span className="px-2.5 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 font-bold tabular-nums">
                  {detailCeremony.status === 'TERLAKSANA'
                    ? `+${detailCeremony.jtm_allocated} JTM`
                    : `${detailCeremony.jtm_allocated} JTM (Alokasi)`}
                </span>
              </div>
            </div>

            <div className="rounded-2xl bg-slate-50 border border-slate-200/80 p-3.5 space-y-2.5">
              <div>
                <p className="text-[11px] font-semibold text-slate-500">Pembina Upacara Bertugas</p>
                <p className="text-slate-900 font-bold break-words">
                  {detailCeremony.teacher?.full_name || 'Guru'}
                </p>
              </div>
              {detailCeremony.original_teacher?.full_name && (
                <div>
                  <p className="text-[11px] font-semibold text-slate-500">
                    Pembina Awal (Digantikan)
                  </p>
                  <p className="text-slate-900 font-medium break-words">
                    {detailCeremony.original_teacher.full_name}
                    {detailCeremony.substituted_by_role
                      ? ` • Ditunjuk oleh ${
                          detailCeremony.substituted_by_role === 'GURU_PIKET'
                            ? 'Guru Piket'
                            : 'Admin'
                        }`
                      : ''}
                  </p>
                </div>
              )}
              {detailCeremony.substitution_reason && (
                <div>
                  <p className="text-[11px] font-semibold text-slate-500">Alasan Penggantian</p>
                  <p className="text-slate-700 leading-relaxed whitespace-pre-wrap break-words">
                    {detailCeremony.substitution_reason}
                  </p>
                </div>
              )}
              {detailCeremony.confirmed_at && (
                <div>
                  <p className="text-[11px] font-semibold text-slate-500">Waktu Konfirmasi</p>
                  <p className="text-slate-900 font-medium">
                    {formatTimestampWib(detailCeremony.confirmed_at)} WIB
                  </p>
                </div>
              )}
            </div>

            {detailCeremony.notes && (
              <div className="space-y-1">
                <p className="text-[11px] font-semibold text-slate-500">Catatan</p>
                <p className="text-slate-700 leading-relaxed whitespace-pre-wrap break-words">
                  {detailCeremony.notes}
                </p>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-slate-100">
              {detailCeremony.status === 'TERJADWAL' &&
                (canManageEvents ||
                  confirmedPickets.some(
                    (p) => p.attendance_date === detailCeremony.ceremony_date
                  )) && (
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() => {
                      const target = detailCeremony;
                      setDetailCeremony(null);
                      setConfirmTarget(target);
                    }}
                    className="min-h-[38px] inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold transition cursor-pointer"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    Konfirmasi Terlaksana
                  </button>
                )}
              <button
                type="button"
                onClick={() => setDetailCeremony(null)}
                className="min-h-[38px] px-4 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 font-semibold transition cursor-pointer"
              >
                Tutup
              </button>
            </div>
          </div>
        )}
      </AkademikModal>

      {/* Modal Konfirmasi Pelaksanaan Upacara */}
      <AkademikModal
        open={Boolean(confirmTarget)}
        onClose={() => {
          if (!submitting) setConfirmTarget(null);
        }}
        disableClose={submitting}
        title="Konfirmasi Upacara Terlaksana?"
      >
        {confirmTarget && (
          <div className="space-y-4 text-xs">
            <div className="flex items-start gap-3 rounded-2xl bg-emerald-50/80 border border-emerald-200/80 p-3.5 text-emerald-950">
              <AlertTriangle className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
              <div className="space-y-1 min-w-0">
                <p className="font-bold break-words">
                  Senin, {confirmTarget.ceremony_date} • {confirmTarget.teacher?.full_name || 'Guru'}
                </p>
                <p className="leading-relaxed text-emerald-900">
                  Konfirmasi ini akan menandai upacara sebagai <strong>TERLAKSANA</strong> dan
                  mengkreditkan <strong>+{confirmTarget.jtm_allocated} JTM</strong> kepada pembina
                  bertugas. Aksi ini tidak dapat dibatalkan dari halaman ini.
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
              <button
                type="button"
                disabled={submitting}
                onClick={() => setConfirmTarget(null)}
                className="min-h-[38px] px-4 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 font-semibold disabled:opacity-40 transition cursor-pointer"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={submitting}
                onClick={() => void handleConfirmCeremonyExecution()}
                className="min-h-[38px] inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white font-semibold disabled:opacity-50 transition cursor-pointer"
              >
                {submitting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                Ya, Konfirmasi Terlaksana
              </button>
            </div>
          </div>
        )}
      </AkademikModal>
    </div>
  );
}
