'use client';

import { useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import {
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  FileText,
  Link2,
  Loader2,
  Lock,
  RotateCcw,
  Search,
  Unlock,
  X,
} from 'lucide-react';
import { AkademikModal } from '@/components/portal/akademik/akademik-ui';
import { AlumniGraduationDocsModal } from './alumni-graduation-docs-modal';
import {
  ALUMNI_GRADUATION_DOC_SHORT_LABELS,
  ALUMNI_GRADUATION_DOC_TYPES,
} from '@/lib/alumni/graduation-documents';
import {
  PAGE_SIZE,
  type ActiveAccount,
  type ActiveStudent,
  type AlumniStudent,
  type WorkspaceMessage,
} from './types';

async function parseJsonSafe(res: Response): Promise<Record<string, unknown>> {
  try {
    const parsed: unknown = await res.json();
    if (parsed && typeof parsed === 'object') return parsed as Record<string, unknown>;
    return {};
  } catch {
    return {};
  }
}

interface LulusanSectionProps {
  alumniStudents: AlumniStudent[];
  activeStudents: ActiveStudent[];
  accounts: ActiveAccount[];
  loading: boolean;
  refreshing?: boolean;
  canManageLulusan: boolean;
  canManageGraduationDocs: boolean;
  graduateModalOpen: boolean;
  onCloseGraduateModal: () => void;
  onMessage: (message: WorkspaceMessage | null) => void;
  onReload: () => Promise<void>;
  onAuthError?: (status: 401 | 403) => void;
}

export function LulusanSection({
  alumniStudents,
  activeStudents,
  accounts,
  loading,
  refreshing = false,
  canManageLulusan,
  canManageGraduationDocs,
  graduateModalOpen,
  onCloseGraduateModal,
  onMessage,
  onReload,
  onAuthError,
}: LulusanSectionProps) {
  const [search, setSearch] = useState('');
  const [yearFilter, setYearFilter] = useState<string>('ALL');
  const [page, setPage] = useState(1);
  const [saving, setSaving] = useState(false);
  const [modalError, setModalError] = useState<string | null>(null);

  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [togglingAccessId, setTogglingAccessId] = useState<string | null>(null);
  const [bulkAccessLoading, setBulkAccessLoading] = useState(false);
  const [docsModalStudent, setDocsModalStudent] = useState<AlumniStudent | null>(null);

  const [graduateStudentId, setGraduateStudentId] = useState('');
  const [graduateYear, setGraduateYear] = useState(String(new Date().getFullYear()));

  const [linkModalStudent, setLinkModalStudent] = useState<AlumniStudent | null>(null);
  const [linkProfileId, setLinkProfileId] = useState('');

  const savingRef = useRef(false);
  const togglingRef = useRef(false);
  const bulkRef = useRef(false);

  const validStudentIdSet = useMemo(
    () => new Set(alumniStudents.map((s) => s.id)),
    [alumniStudents]
  );
  const validSelectedIds = useMemo(
    () => selectedIds.filter((id) => validStudentIdSet.has(id)),
    [selectedIds, validStudentIdSet]
  );

  const graduationYears = useMemo(() => {
    const years = Array.from(
      new Set(
        alumniStudents
          .map((s) => s.graduation_year)
          .filter((y): y is number => typeof y === 'number' && y > 0)
      )
    );
    return years.sort((a, b) => b - a);
  }, [alumniStudents]);

  const filteredLulusan = useMemo(() => {
    const q = search.trim().toLowerCase();
    return alumniStudents.filter((s) => {
      if (yearFilter !== 'ALL' && String(s.graduation_year || '') !== yearFilter) {
        return false;
      }
      if (!q) return true;
      return (
        s.full_name.toLowerCase().includes(q) ||
        (s.nis || '').toLowerCase().includes(q) ||
        (s.nisn || '').toLowerCase().includes(q) ||
        (s.email || '').toLowerCase().includes(q) ||
        String(s.graduation_year || '').includes(q)
      );
    });
  }, [alumniStudents, search, yearFilter]);

  const activeCount = filteredLulusan.length;
  const totalPages = Math.max(1, Math.ceil(activeCount / PAGE_SIZE));
  const currentPage = Math.min(page, totalPages);
  const pageStart = (currentPage - 1) * PAGE_SIZE;

  const pagedLulusan = useMemo(
    () => filteredLulusan.slice(pageStart, pageStart + PAGE_SIZE),
    [filteredLulusan, pageStart]
  );

  function closeGraduateModal() {
    if (savingRef.current) return;
    setModalError(null);
    onCloseGraduateModal();
  }

  function closeLinkModal() {
    if (savingRef.current) return;
    setModalError(null);
    setLinkModalStudent(null);
  }

  const pagedIds = useMemo(() => pagedLulusan.map((s) => s.id), [pagedLulusan]);
  const allPagedSelected =
    pagedIds.length > 0 && pagedIds.every((id) => validSelectedIds.includes(id));

  function toggleSelectOne(id: string) {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  }

  function toggleSelectAllPaged() {
    if (allPagedSelected) {
      setSelectedIds((prev) => prev.filter((id) => !pagedIds.includes(id)));
    } else {
      setSelectedIds((prev) => Array.from(new Set([...prev, ...pagedIds])));
    }
  }

  async function handleToggleSingleAccess(student: AlumniStudent) {
    if (!canManageGraduationDocs) {
      onMessage({ type: 'err', text: 'Anda tidak memiliki izin mengubah akses dokumen kelulusan.' });
      return;
    }
    if (togglingRef.current) return;
    togglingRef.current = true;
    setTogglingAccessId(student.id);
    onMessage(null);
    try {
      const nextAllowed = !student.can_access_graduation_docs;
      const res = await fetch('/api/sdm/alumni/documents/access', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode: 'SINGLE',
          student_id: student.id,
          allowed: nextAllowed,
        }),
      });
      const data = await parseJsonSafe(res);
      if (res.status === 401) {
        onAuthError?.(401);
        return;
      }
      if (!res.ok) {
        throw new Error(
          typeof data.error === 'string' ? data.error : 'Gagal memperbarui izin akses.'
        );
      }
      onMessage({
        type: 'ok',
        text: `Akses dokumen kelulusan ${student.full_name} berhasil ${nextAllowed ? 'dibuka' : 'dikunci'}.`,
      });
      await onReload();
    } catch (e) {
      onMessage({
        type: 'err',
        text: e instanceof Error ? e.message : 'Gagal memperbarui izin akses.',
      });
    } finally {
      togglingRef.current = false;
      setTogglingAccessId(null);
    }
  }

  async function handleBulkAccess(
    payload:
      | { mode: 'BULK_IDS'; student_ids: string[]; allowed: boolean }
      | { mode: 'BY_YEAR'; graduation_year: number; allowed: boolean }
  ) {
    if (!canManageGraduationDocs) {
      onMessage({ type: 'err', text: 'Anda tidak memiliki izin mengubah akses dokumen kelulusan.' });
      return;
    }
    if (bulkRef.current) return;
    bulkRef.current = true;
    setBulkAccessLoading(true);
    onMessage(null);
    try {
      const res = await fetch('/api/sdm/alumni/documents/access', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await parseJsonSafe(res);
      if (res.status === 401) {
        onAuthError?.(401);
        return;
      }
      if (!res.ok) {
        throw new Error(
          typeof data.error === 'string' ? data.error : 'Gagal memperbarui izin akses massal.'
        );
      }
      if (payload.mode === 'BULK_IDS') {
        setSelectedIds([]);
      }
      onMessage({
        type: 'ok',
        text:
          typeof data.message === 'string'
            ? data.message
            : 'Izin akses dokumen kelulusan berhasil diperbarui.',
      });
      await onReload();
    } catch (e) {
      onMessage({
        type: 'err',
        text: e instanceof Error ? e.message : 'Gagal memperbarui izin akses massal.',
      });
    } finally {
      bulkRef.current = false;
      setBulkAccessLoading(false);
    }
  }

  async function handleGraduate(e: React.FormEvent) {
    e.preventDefault();
    if (!canManageLulusan) {
      setModalError('Akses ditolak. Peran Anda tidak memiliki izin meluluskan siswa.');
      return;
    }
    if (savingRef.current) return;

    const gradYearNum = Number(graduateYear.trim());
    if (!graduateStudentId) {
      setModalError('Pilih siswa aktif terlebih dahulu.');
      return;
    }
    if (!Number.isInteger(gradYearNum) || gradYearNum < 1980 || gradYearNum > 2100) {
      setModalError('Tahun lulus harus antara 1980 dan 2100.');
      return;
    }

    savingRef.current = true;
    setSaving(true);
    setModalError(null);
    onMessage(null);
    try {
      const res = await fetch('/api/sdm', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          scope: 'alumni-graduate',
          student_id: graduateStudentId,
          graduation_year: gradYearNum,
        }),
      });
      const data = await parseJsonSafe(res);
      if (res.status === 401) {
        onCloseGraduateModal();
        onAuthError?.(401);
        return;
      }
      if (!res.ok) {
        throw new Error(
          typeof data.error === 'string' ? data.error : 'Gagal meluluskan siswa.'
        );
      }
      onCloseGraduateModal();
      setGraduateStudentId('');
      onMessage({ type: 'ok', text: 'Siswa berhasil ditetapkan sebagai Alumni (LULUS).' });
      await onReload();
    } catch (e) {
      setModalError(e instanceof Error ? e.message : 'Gagal meluluskan siswa.');
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }

  async function handleSaveLink(e: React.FormEvent) {
    e.preventDefault();
    if (!canManageLulusan) {
      setModalError('Akses ditolak. Peran Anda tidak memiliki izin menautkan akun alumni.');
      return;
    }
    if (!linkModalStudent || savingRef.current) return;
    savingRef.current = true;
    setSaving(true);
    setModalError(null);
    onMessage(null);
    try {
      const res = await fetch('/api/sdm', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          scope: 'siswa',
          id: linkModalStudent.id,
          profile_id: linkProfileId || null,
        }),
      });
      const data = await parseJsonSafe(res);
      if (res.status === 401) {
        setLinkModalStudent(null);
        onAuthError?.(401);
        return;
      }
      if (!res.ok) {
        throw new Error(
          typeof data.error === 'string' ? data.error : 'Gagal menautkan akun alumni.'
        );
      }
      setLinkModalStudent(null);
      onMessage({ type: 'ok', text: 'Penautan akun alumni berhasil disimpan.' });
      await onReload();
    } catch (e) {
      setModalError(e instanceof Error ? e.message : 'Gagal menautkan akun alumni.');
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }

  return (
    <>
      <div className="bg-white rounded-2xl border border-slate-200 p-4 sm:p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <h2 className="text-sm font-bold text-slate-800">
            Daftar Lulusan ({filteredLulusan.length})
          </h2>

          <div className="flex flex-col sm:flex-row gap-2 w-full sm:w-auto">
            {graduationYears.length > 0 && (
              <select
                value={yearFilter}
                onChange={(e) => {
                  setYearFilter(e.target.value);
                  setSelectedIds([]);
                  setPage(1);
                }}
                aria-label="Filter Tahun Lulus"
                className="px-3 py-2 rounded-xl border border-slate-200 bg-white text-sm text-slate-700 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-500"
              >
                <option value="ALL">Semua Angkatan</option>
                {graduationYears.map((yr) => (
                  <option key={yr} value={String(yr)}>
                    Angkatan {yr}
                  </option>
                ))}
              </select>
            )}
            <div className="relative w-full sm:w-72">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setPage(1);
                }}
                placeholder="Cari nama, NIS, NISN, tahun lulus..."
                aria-label="Cari data alumni"
                className="w-full pl-9 pr-8 py-2 rounded-xl border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-500"
              />
              {search && (
                <button
                  type="button"
                  onClick={() => {
                    setSearch('');
                    setPage(1);
                  }}
                  aria-label="Hapus pencarian"
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 p-0.5 rounded-md text-slate-400 hover:text-slate-600 hover:bg-slate-100"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Toolbar Aksi Massal Izin Dokumen Kelulusan */}
        {canManageGraduationDocs && (validSelectedIds.length > 0 || yearFilter !== 'ALL') && (
          <div className="rounded-xl border border-indigo-200/80 bg-indigo-50/70 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex flex-wrap items-center gap-2 text-indigo-950 font-semibold">
              {validSelectedIds.length > 0 && (
                <span>{validSelectedIds.length} alumni dipilih</span>
              )}
              {validSelectedIds.length > 0 && yearFilter !== 'ALL' && (
                <span className="text-indigo-300">|</span>
              )}
              {yearFilter !== 'ALL' && (
                <span>Filter: Angkatan {yearFilter}</span>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {validSelectedIds.length > 0 && (
                <>
                  <button
                    type="button"
                    disabled={bulkAccessLoading}
                    onClick={() =>
                      void handleBulkAccess({
                        mode: 'BULK_IDS',
                        student_ids: validSelectedIds,
                        allowed: true,
                      })
                    }
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 min-h-[34px] rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-semibold disabled:opacity-50 cursor-pointer"
                  >
                    <Unlock className="w-3.5 h-3.5" />
                    Buka Akses Terpilih ({validSelectedIds.length})
                  </button>
                  <button
                    type="button"
                    disabled={bulkAccessLoading}
                    onClick={() =>
                      void handleBulkAccess({
                        mode: 'BULK_IDS',
                        student_ids: validSelectedIds,
                        allowed: false,
                      })
                    }
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 min-h-[34px] rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-semibold disabled:opacity-50 cursor-pointer"
                  >
                    <Lock className="w-3.5 h-3.5" />
                    Kunci Akses Terpilih
                  </button>
                  <button
                    type="button"
                    onClick={() => setSelectedIds([])}
                    className="px-2.5 py-1.5 min-h-[34px] rounded-lg text-slate-600 hover:bg-white/80 font-semibold cursor-pointer"
                  >
                    Batal Pilih
                  </button>
                </>
              )}
              {yearFilter !== 'ALL' && (
                <>
                  <button
                    type="button"
                    disabled={bulkAccessLoading}
                    onClick={() =>
                      void handleBulkAccess({
                        mode: 'BY_YEAR',
                        graduation_year: Number(yearFilter),
                        allowed: true,
                      })
                    }
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-emerald-300 bg-white hover:bg-emerald-50 text-emerald-800 font-semibold disabled:opacity-50"
                  >
                    <Unlock className="w-3.5 h-3.5" />
                    Buka Angkatan {yearFilter}
                  </button>
                  <button
                    type="button"
                    disabled={bulkAccessLoading}
                    onClick={() =>
                      void handleBulkAccess({
                        mode: 'BY_YEAR',
                        graduation_year: Number(yearFilter),
                        allowed: false,
                      })
                    }
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-amber-300 bg-white hover:bg-amber-50 text-amber-800 font-semibold disabled:opacity-50"
                  >
                    <Lock className="w-3.5 h-3.5" />
                    Kunci Angkatan {yearFilter}
                  </button>
                </>
              )}
            </div>
          </div>
        )}

        {loading ? (
          <div className="py-12 text-center text-sm text-slate-400 flex items-center justify-center gap-2">
            <Loader2 className="w-4 h-4 animate-spin text-emerald-600" />
            Memuat data alumni...
          </div>
        ) : pagedLulusan.length === 0 ? (
          <div className="py-10 text-center space-y-2.5">
            <p className="text-sm text-slate-500">
              {alumniStudents.length === 0
                ? 'Belum ada siswa berstatus LULUS.'
                : 'Tidak ada data lulusan yang cocok dengan pencarian.'}
            </p>
            {(Boolean(search.trim()) || yearFilter !== 'ALL') && (
              <button
                type="button"
                onClick={() => {
                  setSearch('');
                  setYearFilter('ALL');
                  setSelectedIds([]);
                  setPage(1);
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold transition cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Reset Filter
              </button>
            )}
          </div>
        ) : (
          <div className={`transition-opacity ${refreshing ? 'opacity-60 pointer-events-none' : ''}`}>
            {/* Mobile Cards for Lulusan */}
            <div className="md:hidden space-y-3">
              {pagedLulusan.map((item) => (
                <div
                  key={item.id}
                  className="rounded-2xl border border-slate-200/90 bg-slate-50/40 p-3.5 space-y-2.5 text-xs"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-start gap-2 min-w-0">
                      {canManageGraduationDocs && (
                        <input
                          type="checkbox"
                          checked={selectedIds.includes(item.id)}
                          onChange={() => toggleSelectOne(item.id)}
                          aria-label={`Pilih ${item.full_name}`}
                          className="mt-1 rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
                        />
                      )}
                      <div className="min-w-0">
                        <p className="font-bold text-sm text-slate-900 break-words">
                          {item.full_name}
                        </p>
                        <p className="text-slate-500 break-all mt-0.5">
                          {item.phone || '-'} · {item.email || '-'}
                        </p>
                      </div>
                    </div>
                    <span className="shrink-0 px-2.5 py-0.5 rounded-full bg-blue-50 text-blue-700 font-bold tabular-nums">
                      Lulus {item.graduation_year || '-'}
                    </span>
                  </div>

                  <div className="grid grid-cols-2 gap-2 text-[11px] text-slate-600 bg-white rounded-xl p-2 border border-slate-100 tabular-nums">
                    <div className="truncate">NIS: {item.nis || '-'}</div>
                    <div className="truncate">NISN: {item.nisn || '-'}</div>
                  </div>

                  {/* Ringkasan Dokumen Kelulusan & Status Akses */}
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1">
                      {ALUMNI_GRADUATION_DOC_TYPES.map((dt) => {
                        const uploaded = Boolean(item.graduation_docs?.[dt]);
                        const lbl = ALUMNI_GRADUATION_DOC_SHORT_LABELS[dt];
                        return (
                          <span
                            key={dt}
                            className={`px-1.5 py-0.5 rounded text-[10px] font-bold border ${
                              uploaded
                                ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                : 'bg-slate-100 text-slate-400 border-slate-200'
                            }`}
                          >
                            {lbl} {uploaded ? '✓' : '—'}
                          </span>
                        );
                      })}
                    </div>
                    {canManageGraduationDocs ? (
                      <button
                        type="button"
                        disabled={togglingAccessId === item.id}
                        onClick={() => void handleToggleSingleAccess(item)}
                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold border transition ${
                          item.can_access_graduation_docs
                            ? 'bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-emerald-100'
                            : 'bg-amber-50 text-amber-800 border-amber-200 hover:bg-amber-100'
                        }`}
                      >
                        {item.can_access_graduation_docs ? (
                          <Unlock className="w-3 h-3" />
                        ) : (
                          <Lock className="w-3 h-3" />
                        )}
                        {item.can_access_graduation_docs ? 'Akses Terbuka' : 'Akses Terkunci'}
                      </button>
                    ) : (
                      <span
                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                          item.can_access_graduation_docs
                            ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                            : 'bg-slate-100 text-slate-500 border-slate-200'
                        }`}
                      >
                        {item.can_access_graduation_docs ? 'Terbuka' : 'Terkunci'}
                      </span>
                    )}
                  </div>

                  {item.profile && (
                    <div className="flex">
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-50 text-emerald-700 font-medium text-[11px]">
                        <Link2 className="w-3 h-3 shrink-0" />
                        {item.profile.full_name}
                      </span>
                    </div>
                  )}

                  <div className="flex flex-wrap items-center justify-end gap-2 pt-1 border-t border-slate-200/70">
                    {canManageGraduationDocs && (
                      <button
                        type="button"
                        onClick={() => setDocsModalStudent(item)}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-semibold text-indigo-700 bg-indigo-50 hover:bg-indigo-100 transition"
                      >
                        <FileText className="w-3.5 h-3.5" />
                        Dokumen
                      </button>
                    )}
                    <Link
                      href={`/portal/sdm/alumni/${item.id}`}
                      className="px-3 py-1.5 rounded-lg text-xs font-semibold text-blue-700 bg-blue-50 hover:bg-blue-100 transition"
                    >
                      Detail
                    </Link>
                    {canManageLulusan && (
                      <button
                        type="button"
                        onClick={() => {
                          setModalError(null);
                          setLinkModalStudent(item);
                          setLinkProfileId(item.profile_id || '');
                        }}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-semibold text-emerald-700 bg-emerald-50 hover:bg-emerald-100 transition"
                      >
                        <Link2 className="w-3.5 h-3.5" />
                        Tautkan Akun
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>

            {/* Desktop Table for Lulusan */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-sm min-w-[920px]">
                <thead>
                  <tr className="border-b border-slate-200 text-left text-xs font-semibold text-slate-500 uppercase whitespace-nowrap">
                    {canManageGraduationDocs && (
                      <th className="py-3 px-2.5 w-9">
                        <input
                          type="checkbox"
                          checked={allPagedSelected}
                          onChange={toggleSelectAllPaged}
                          aria-label="Pilih semua alumni di halaman ini"
                          className="rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
                        />
                      </th>
                    )}
                    <th className="py-3 px-3">Nama Alumni</th>
                    <th className="py-3 px-3">NIS / NISN</th>
                    <th className="py-3 px-3">Lulus</th>
                    <th className="py-3 px-3">Dokumen Kelulusan</th>
                    <th className="py-3 px-3">Akses Alumni</th>
                    <th className="py-3 px-3">Akun Portal</th>
                    <th className="py-3 px-3 text-right">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {pagedLulusan.map((item) => (
                    <tr key={item.id} className="hover:bg-slate-50 transition-colors">
                      {canManageGraduationDocs && (
                        <td className="py-3 px-2.5">
                          <input
                            type="checkbox"
                            checked={selectedIds.includes(item.id)}
                            onChange={() => toggleSelectOne(item.id)}
                            aria-label={`Pilih ${item.full_name}`}
                            className="rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
                          />
                        </td>
                      )}
                      <td className="py-3 px-3">
                        <p className="font-semibold text-slate-900">{item.full_name}</p>
                        <p className="text-xs text-slate-500">
                          {item.phone || '-'} · {item.email || '-'}
                        </p>
                      </td>
                      <td className="py-3 px-3 text-xs text-slate-600 tabular-nums">
                        <div>NIS: {item.nis || '-'}</div>
                        <div>NISN: {item.nisn || '-'}</div>
                      </td>
                      <td className="py-3 px-3 font-semibold text-slate-700 tabular-nums">
                        {item.graduation_year || '-'}
                      </td>
                      <td className="py-3 px-3">
                        <div className="flex flex-wrap items-center gap-1">
                          {ALUMNI_GRADUATION_DOC_TYPES.map((dt) => {
                            const uploaded = Boolean(item.graduation_docs?.[dt]);
                            const lbl = ALUMNI_GRADUATION_DOC_SHORT_LABELS[dt];
                            return (
                              <span
                                key={dt}
                                className={`px-1.5 py-0.5 rounded text-[10px] font-bold border ${
                                  uploaded
                                    ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                    : 'bg-slate-100 text-slate-400 border-slate-200'
                                }`}
                              >
                                {lbl} {uploaded ? '✓' : '—'}
                              </span>
                            );
                          })}
                        </div>
                      </td>
                      <td className="py-3 px-3 text-xs whitespace-nowrap">
                        {canManageGraduationDocs ? (
                          <button
                            type="button"
                            disabled={togglingAccessId === item.id}
                            onClick={() => void handleToggleSingleAccess(item)}
                            className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-bold border transition disabled:opacity-50 ${
                              item.can_access_graduation_docs
                                ? 'bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-emerald-100'
                                : 'bg-amber-50 text-amber-800 border-amber-200 hover:bg-amber-100'
                            }`}
                            title={
                              item.can_access_graduation_docs
                                ? 'Klik untuk mengunci akses dokumen alumni'
                                : 'Klik untuk membuka akses dokumen alumni'
                            }
                          >
                            {togglingAccessId === item.id ? (
                              <Loader2 className="w-3 h-3 animate-spin" />
                            ) : item.can_access_graduation_docs ? (
                              <Unlock className="w-3 h-3" />
                            ) : (
                              <Lock className="w-3 h-3" />
                            )}
                            {item.can_access_graduation_docs ? 'Terbuka' : 'Terkunci'}
                          </button>
                        ) : (
                          <span
                            className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-bold border ${
                              item.can_access_graduation_docs
                                ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                : 'bg-slate-100 text-slate-500 border-slate-200'
                            }`}
                          >
                            {item.can_access_graduation_docs ? 'Terbuka' : 'Terkunci'}
                          </span>
                        )}
                      </td>
                      <td className="py-3 px-3 text-xs">
                        {item.profile ? (
                          <span className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-emerald-50 text-emerald-700 font-medium">
                            <Link2 className="w-3 h-3 shrink-0" />
                            {item.profile.full_name}
                          </span>
                        ) : (
                          <span className="text-slate-400">Belum ditautkan</span>
                        )}
                      </td>
                      <td className="py-3 px-3 text-right">
                        <div className="inline-flex items-center gap-1.5">
                          {canManageGraduationDocs && (
                            <button
                              type="button"
                              onClick={() => setDocsModalStudent(item)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-semibold text-indigo-700 bg-indigo-50 hover:bg-indigo-100 transition"
                            >
                              <FileText className="w-3.5 h-3.5" />
                              Dokumen
                            </button>
                          )}
                          <Link
                            href={`/portal/sdm/alumni/${item.id}`}
                            className="px-2.5 py-1.5 rounded-lg text-xs font-semibold text-blue-700 bg-blue-50 hover:bg-blue-100 transition"
                          >
                            Detail
                          </Link>
                          {canManageLulusan && (
                            <button
                              type="button"
                              onClick={() => {
                                setModalError(null);
                                setLinkModalStudent(item);
                                setLinkProfileId(item.profile_id || '');
                              }}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-semibold text-emerald-700 bg-emerald-50 hover:bg-emerald-100 transition"
                            >
                              <Link2 className="w-3.5 h-3.5" />
                              Tautkan Akun
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {!loading && activeCount > PAGE_SIZE && (
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pt-2 border-t border-slate-100 text-xs text-slate-500">
            <span>
              Menampilkan {pageStart + 1}–{Math.min(pageStart + PAGE_SIZE, activeCount)} dari{' '}
              {activeCount} data
            </span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                disabled={currentPage <= 1}
                aria-label="Halaman sebelumnya"
                className="min-w-[36px] min-h-[36px] inline-flex items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 disabled:opacity-40 transition cursor-pointer"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <span className="px-2 font-medium text-slate-700 tabular-nums">
                Hal {currentPage} / {totalPages}
              </span>
              <button
                type="button"
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                disabled={currentPage >= totalPages}
                aria-label="Halaman berikutnya"
                className="min-w-[36px] min-h-[36px] inline-flex items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 disabled:opacity-40 transition cursor-pointer"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          </div>
        )}
      </div>

      <AkademikModal
        open={canManageLulusan && graduateModalOpen}
        onClose={closeGraduateModal}
        disableClose={saving}
        title="Tetapkan Siswa sebagai Alumni"
      >
        <div className="space-y-4">
          {modalError && (
            <div
              role="alert"
              className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs flex items-start gap-2"
            >
              <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
              <span className="break-words">{modalError}</span>
            </div>
          )}

          <form onSubmit={handleGraduate} className="space-y-4 text-sm">
            <div>
              <label
                htmlFor="grad-student"
                className="block text-xs font-semibold text-slate-600 mb-1"
              >
                Pilih Siswa Aktif *
              </label>
              <select
                id="grad-student"
                required
                value={graduateStudentId}
                onChange={(e) => setGraduateStudentId(e.target.value)}
                className="w-full min-w-0 min-h-[38px] px-3 py-2 rounded-xl border border-slate-200 bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-500"
              >
                <option value="">-- Pilih Siswa --</option>
                {activeStudents.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.full_name} {s.nis ? `(NIS: ${s.nis})` : ''}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label
                htmlFor="grad-year"
                className="block text-xs font-semibold text-slate-600 mb-1"
              >
                Tahun Lulus *
              </label>
              <input
                id="grad-year"
                required
                min={1980}
                max={2100}
                type="number"
                value={graduateYear}
                onChange={(e) => setGraduateYear(e.target.value)}
                className="w-full min-w-0 min-h-[38px] px-3 py-2 rounded-xl border border-slate-200 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-500"
              />
            </div>
            <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
              <button
                type="button"
                disabled={saving}
                onClick={closeGraduateModal}
                className="px-4 py-2 min-h-[38px] rounded-xl border border-slate-200 text-slate-600 text-xs sm:text-sm font-semibold hover:bg-slate-50 disabled:opacity-40 transition cursor-pointer"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={saving}
                className="inline-flex items-center gap-1.5 px-4 py-2 min-h-[38px] rounded-xl bg-emerald-600 text-white text-xs sm:text-sm font-semibold hover:bg-emerald-700 disabled:opacity-50 transition cursor-pointer"
              >
                {saving && <Loader2 className="w-4 h-4 animate-spin" />}
                {saving ? 'Memproses...' : 'Luluskan'}
              </button>
            </div>
          </form>
        </div>
      </AkademikModal>

      <AkademikModal
        open={canManageLulusan && Boolean(linkModalStudent)}
        onClose={closeLinkModal}
        disableClose={saving}
        title="Tautkan Akun Alumni"
      >
        {linkModalStudent && (
          <div className="space-y-4">
            {modalError && (
              <div
                role="alert"
                className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs flex items-start gap-2"
              >
                <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                <span className="break-words">{modalError}</span>
              </div>
            )}

            <form onSubmit={handleSaveLink} className="space-y-4 text-sm">
              <p className="text-xs text-slate-600">
                Alumni:{' '}
                <span className="font-semibold text-slate-900">{linkModalStudent.full_name}</span>
              </p>
              <div>
                <label
                  htmlFor="link-profile"
                  className="block text-xs font-semibold text-slate-600 mb-1"
                >
                  Akun Portal Aktif
                </label>
                <select
                  id="link-profile"
                  value={linkProfileId}
                  onChange={(e) => setLinkProfileId(e.target.value)}
                  className="w-full min-w-0 min-h-[38px] px-3 py-2 rounded-xl border border-slate-200 bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-500"
                >
                  <option value="">-- Lepas Tautan --</option>
                  {accounts.map((acc) => (
                    <option key={acc.id} value={acc.id}>
                      {acc.full_name} ({acc.email || acc.phone || acc.id.slice(0, 8)})
                    </option>
                  ))}
                </select>
              </div>
              <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
                <button
                  type="button"
                  disabled={saving}
                  onClick={closeLinkModal}
                  className="px-4 py-2 min-h-[38px] rounded-xl border border-slate-200 text-slate-600 text-xs sm:text-sm font-semibold hover:bg-slate-50 disabled:opacity-40 transition cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="inline-flex items-center gap-1.5 px-4 py-2 min-h-[38px] rounded-xl bg-emerald-600 text-white text-xs sm:text-sm font-semibold hover:bg-emerald-700 disabled:opacity-50 transition cursor-pointer"
                >
                  {saving && <Loader2 className="w-4 h-4 animate-spin" />}
                  {saving ? 'Menyimpan...' : 'Simpan'}
                </button>
              </div>
            </form>
          </div>
        )}
      </AkademikModal>

      <AlumniGraduationDocsModal
        student={docsModalStudent}
        canManage={canManageGraduationDocs}
        onClose={() => setDocsModalStudent(null)}
        onChanged={onReload}
        onAuthError={onAuthError}
      />
    </>
  );
}
