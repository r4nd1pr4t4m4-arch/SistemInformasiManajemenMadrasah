'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  AlertCircle,
  CheckCircle2,
  Edit3,
  Eye,
  IdCard,
  RefreshCw,
  Search,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { useFocusTrap } from '@/lib/hooks/use-focus-trap';
import { KoperasiMemberCardViewer } from '@/components/koperasi/KoperasiMemberCardViewer';
import type { KoperasiCardBranding } from '@/lib/koperasi/member-card-canvas';

interface MemberRow {
  id: string;
  member_code: string;
  simms_primary_role: string;
  member_category: 'Siswa' | 'Guru' | 'Ortu_Wali' | 'Masyarakat';
  staff_role: string | null;
  status: 'Aktif' | 'Pending' | 'Nonaktif';
  full_name: string;
  email: string;
  phone: string;
  class_or_position: string;
  avatar_url?: string | null;
  poin_balance: number;
  simpanan_pokok?: number;
  simpanan_wajib?: number;
  simpanan_sukarela: number;
  joined_at?: string | null;
  created_at?: string | null;
}

type ConfirmActionState =
  | { kind: 'activate'; member: MemberRow }
  | { kind: 'delete'; member: MemberRow }
  | null;

function fmtRp(n: number | undefined | null): string {
  return `Rp ${Number(n || 0).toLocaleString('id-ID')}`;
}

function formatDateSafe(val?: string | null): string {
  if (!val) return '-';
  const d = new Date(val);
  if (Number.isNaN(d.getTime())) return val;
  return d.toLocaleDateString('id-ID', { day: '2-digit', month: 'short', year: 'numeric' });
}

async function parseJsonSafe<T = Record<string, unknown>>(res: Response): Promise<T | null> {
  try {
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

export function AdminMembersSection({
  canDelete,
  onToast,
}: {
  canDelete: boolean;
  onToast: (msg: string, type?: 'success' | 'error') => void;
}) {
  const router = useRouter();
  const [members, setMembers] = useState<MemberRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [q, setQ] = useState('');
  const [category, setCategory] = useState('ALL');
  const [status, setStatus] = useState('ALL');

  // Modal states
  const [editing, setEditing] = useState<MemberRow | null>(null);
  const [detailMember, setDetailMember] = useState<MemberRow | null>(null);
  const [cardMember, setCardMember] = useState<MemberRow | null>(null);
  const [cardBranding, setCardBranding] = useState<KoperasiCardBranding>({
    namaKoperasi: 'Koperasi Madrasah',
  });
  const [confirmAction, setConfirmAction] = useState<ConfirmActionState>(null);
  const [busy, setBusy] = useState(false);

  const busyRef = useRef(false);
  const abortRef = useRef<AbortController | null>(null);
  const loadSeqRef = useRef(0);

  const editModalRef = useRef<HTMLDivElement>(null);
  const detailModalRef = useRef<HTMLDivElement>(null);
  const cardModalRef = useRef<HTMLDivElement>(null);
  const confirmModalRef = useRef<HTMLDivElement>(null);

  useFocusTrap(editModalRef, Boolean(editing) && !confirmAction);
  useFocusTrap(detailModalRef, Boolean(detailMember) && !editing && !confirmAction && !cardMember);
  useFocusTrap(cardModalRef, Boolean(cardMember) && !confirmAction);
  useFocusTrap(confirmModalRef, Boolean(confirmAction));

  const redirectExpired = useCallback(() => {
    onToast('Sesi Anda telah berakhir. Mengarahkan ke halaman masuk...', 'error');
    router.replace('/koperasi/login?expired=1');
  }, [onToast, router]);

  const load = useCallback(async () => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const seq = ++loadSeqRef.current;

    setLoading(true);
    setLoadError(null);
    try {
      const qs = new URLSearchParams();
      if (q.trim()) qs.set('q', q.trim());
      if (category !== 'ALL') qs.set('category', category);
      if (status !== 'ALL') qs.set('status', status);

      const res = await fetch(`/api/koperasi/members?${qs.toString()}`, {
        cache: 'no-store',
        signal: controller.signal,
      });

      if (seq !== loadSeqRef.current) return;

      if (res.status === 401) {
        redirectExpired();
        return;
      }

      const data = await parseJsonSafe<{
        members?: MemberRow[];
        branding?: KoperasiCardBranding;
        error?: string;
      }>(res);
      if (!res.ok) {
        setLoadError(data?.error || 'Gagal memuat daftar anggota koperasi.');
        return;
      }

      setMembers(Array.isArray(data?.members) ? data.members : []);
      if (data?.branding) {
        setCardBranding(data.branding);
      }
    } catch (err) {
      if ((err as { name?: string })?.name === 'AbortError') return;
      if (seq === loadSeqRef.current) {
        setLoadError('Koneksi terputus saat memuat daftar anggota.');
      }
    } finally {
      if (seq === loadSeqRef.current) {
        setLoading(false);
      }
    }
  }, [q, category, status, redirectExpired]);

  useEffect(() => {
    const t = window.setTimeout(() => {
      void load();
    }, 250);
    return () => {
      window.clearTimeout(t);
      abortRef.current?.abort();
    };
  }, [load]);

  const closeEditModal = useCallback(() => {
    if (busyRef.current) return;
    setEditing(null);
  }, []);

  const closeDetailModal = useCallback(() => {
    setDetailMember(null);
  }, []);

  const closeConfirmModal = useCallback(() => {
    if (busyRef.current) return;
    setConfirmAction(null);
  }, []);

  const anyModalOpen = Boolean(editing || detailMember || confirmAction);

  useEffect(() => {
    if (!anyModalOpen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || busyRef.current) return;
      if (confirmAction) {
        closeConfirmModal();
      } else if (editing) {
        closeEditModal();
      } else if (detailMember) {
        closeDetailModal();
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [
    anyModalOpen,
    confirmAction,
    editing,
    detailMember,
    closeConfirmModal,
    closeEditModal,
    closeDetailModal,
  ]);

  const executeActivateMember = async (m: MemberRow) => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    try {
      const res = await fetch('/api/koperasi/members', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: m.id, action: 'ACTIVATE' }),
      });
      if (res.status === 401) {
        redirectExpired();
        return;
      }
      const data = await parseJsonSafe<{ message?: string; error?: string }>(res);
      if (!res.ok) {
        onToast(data?.error || 'Gagal mengaktifkan anggota.', 'error');
        return;
      }
      setConfirmAction(null);
      onToast(data?.message || 'Anggota diaktifkan.', 'success');
      void load();
    } catch {
      onToast('Koneksi terputus saat mengaktifkan anggota.', 'error');
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  const saveEdit = async () => {
    if (!editing || busyRef.current) return;
    if (editing.full_name.trim().length < 2) {
      onToast('Nama lengkap minimal 2 karakter.', 'error');
      return;
    }

    busyRef.current = true;
    setBusy(true);
    try {
      const res = await fetch('/api/koperasi/members', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: editing.id,
          action: 'UPDATE',
          full_name: editing.full_name.trim(),
          phone: (editing.phone || '').trim(),
          class_or_position: (editing.class_or_position || '').trim(),
          member_category: editing.member_category,
          status: editing.status,
        }),
      });
      if (res.status === 401) {
        redirectExpired();
        return;
      }
      const data = await parseJsonSafe<{ message?: string; error?: string }>(res);
      if (!res.ok) {
        onToast(data?.error || 'Gagal menyimpan perubahan.', 'error');
        return;
      }
      onToast(data?.message || 'Perubahan disimpan.', 'success');
      setEditing(null);
      void load();
    } catch {
      onToast('Koneksi terputus saat menyimpan perubahan.', 'error');
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  const executeDeleteMember = async (m: MemberRow) => {
    if (!canDelete || busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    try {
      const res = await fetch(`/api/koperasi/members?id=${encodeURIComponent(m.id)}`, {
        method: 'DELETE',
      });
      if (res.status === 401) {
        redirectExpired();
        return;
      }
      const data = await parseJsonSafe<{ message?: string; error?: string }>(res);
      if (!res.ok) {
        onToast(data?.error || 'Gagal mencabut keanggotaan.', 'error');
        return;
      }
      setConfirmAction(null);
      if (detailMember?.id === m.id) setDetailMember(null);
      onToast(data?.message || 'Keanggotaan dicabut.', 'success');
      void load();
    } catch {
      onToast('Koneksi terputus saat mencabut keanggotaan.', 'error');
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  const activeCount = members.filter((m) => m.status === 'Aktif').length;
  const pendingCount = members.filter((m) => m.status === 'Pending').length;
  const hasFilter = Boolean(q.trim() || category !== 'ALL' || status !== 'ALL');

  const statusBadgeClass = (s: MemberRow['status']) =>
    s === 'Aktif'
      ? 'bg-emerald-100 text-emerald-800'
      : s === 'Pending'
        ? 'bg-amber-100 text-amber-800'
        : 'bg-slate-200 text-slate-700';

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 rounded-2xl border border-slate-200 bg-white p-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-sm font-bold text-slate-900">Manajemen Anggota Koperasi</h2>
          <p className="mt-0.5 text-xs text-slate-500">
            {loading
              ? 'Memuat data anggota...'
              : `${members.length} ditampilkan • ${activeCount} aktif • ${pendingCount} menunggu aktivasi`}
          </p>
        </div>
        <button
          type="button"
          onClick={() => void load()}
          disabled={loading}
          className="inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-60"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      </div>

      <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
        <div className="relative w-full sm:min-w-[220px] sm:flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            type="search"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Cari nama, email, atau kode anggota..."
            aria-label="Cari anggota koperasi"
            className="min-h-[42px] w-full rounded-xl border border-slate-300 bg-white pl-9 pr-3 py-2 text-sm text-slate-800 placeholder:text-slate-400 focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
          />
        </div>
        <div className="grid grid-cols-2 gap-2 sm:flex">
          <select
            value={category}
            onChange={(e) => setCategory(e.target.value)}
            aria-label="Filter kategori anggota"
            className="min-h-[42px] rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 sm:text-sm"
          >
            <option value="ALL">Semua Kategori</option>
            <option value="Siswa">Siswa</option>
            <option value="Guru">Guru / GTK</option>
            <option value="Ortu_Wali">Ortu / Wali</option>
            <option value="Masyarakat">Masyarakat</option>
          </select>
          <select
            value={status}
            onChange={(e) => setStatus(e.target.value)}
            aria-label="Filter status anggota"
            className="min-h-[42px] rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 sm:text-sm"
          >
            <option value="ALL">Semua Status</option>
            <option value="Aktif">Aktif</option>
            <option value="Pending">Pending</option>
            <option value="Nonaktif">Nonaktif</option>
          </select>
        </div>
        {hasFilter && (
          <button
            type="button"
            onClick={() => {
              setQ('');
              setCategory('ALL');
              setStatus('ALL');
            }}
            className="min-h-[42px] rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-600 transition hover:bg-slate-100"
          >
            Reset Filter
          </button>
        )}
      </div>

      {loadError && (
        <div
          role="alert"
          className="flex flex-col gap-3 rounded-2xl border border-rose-200 bg-rose-50 p-4 text-xs text-rose-800 sm:flex-row sm:items-center sm:justify-between"
        >
          <div className="flex items-start gap-2.5">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
            <p className="font-medium leading-relaxed">{loadError}</p>
          </div>
          <button
            type="button"
            onClick={() => void load()}
            disabled={loading}
            className="inline-flex min-h-[40px] shrink-0 items-center justify-center gap-1.5 rounded-xl bg-rose-600 px-3.5 py-2 text-xs font-bold text-white transition hover:bg-rose-700 disabled:opacity-60"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            Coba Lagi
          </button>
        </div>
      )}

      {loading ? (
        <div className="space-y-2.5">
          {[1, 2, 3, 4].map((idx) => (
            <div key={idx} className="h-20 animate-pulse rounded-2xl border border-slate-200 bg-white p-4" />
          ))}
        </div>
      ) : members.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-10 text-center">
          <Users className="mx-auto h-10 w-10 text-slate-300" />
          <p className="mt-2 text-sm font-semibold text-slate-700">
            {hasFilter ? 'Tidak ada anggota yang cocok dengan filter.' : 'Belum ada data anggota.'}
          </p>
        </div>
      ) : (
        <>
          {/* Mobile Cards */}
          <div className="space-y-3 md:hidden">
            {members.map((m) => (
              <div
                key={m.id}
                className="rounded-2xl border border-slate-200 bg-white p-4 text-xs space-y-3 shadow-sm"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="break-words text-sm font-bold text-slate-900">{m.full_name}</p>
                    <p className="break-all text-[11px] text-slate-500">
                      {m.member_code} • {m.email}
                    </p>
                  </div>
                  <span
                    className={`shrink-0 inline-flex rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${statusBadgeClass(m.status)}`}
                  >
                    {m.status}
                  </span>
                </div>

                <div className="grid grid-cols-2 gap-2 rounded-xl bg-slate-50 p-2.5 text-[11px]">
                  <div>
                    <p className="text-slate-500">Kategori</p>
                    <p className="font-semibold text-slate-800">
                      {m.member_category}
                      {m.staff_role ? ` (${m.staff_role})` : ''}
                    </p>
                    {m.class_or_position && (
                      <p className="truncate text-slate-500">{m.class_or_position}</p>
                    )}
                  </div>
                  <div>
                    <p className="text-slate-500">Poin &amp; Sukarela</p>
                    <p className="font-semibold text-amber-700">{m.poin_balance} poin</p>
                    <p className="text-slate-600">{fmtRp(m.simpanan_sukarela)}</p>
                  </div>
                </div>

                <div className="flex flex-wrap gap-2">
                  {m.status === 'Pending' && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => setConfirmAction({ kind: 'activate', member: m })}
                      className="inline-flex min-h-[42px] flex-1 items-center justify-center gap-1 rounded-xl bg-emerald-600 px-3 py-2 font-semibold text-white transition hover:bg-emerald-700 disabled:opacity-50"
                    >
                      <CheckCircle2 className="h-3.5 w-3.5" /> Aktivasi
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setCardMember(m)}
                    className="inline-flex min-h-[42px] flex-1 items-center justify-center gap-1 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 font-semibold text-emerald-700 transition hover:bg-emerald-100"
                  >
                    <IdCard className="h-3.5 w-3.5" /> Kartu
                  </button>
                  <button
                    type="button"
                    onClick={() => setDetailMember(m)}
                    className="inline-flex min-h-[42px] flex-1 items-center justify-center gap-1 rounded-xl border border-slate-200 bg-white px-3 py-2 font-semibold text-slate-700 transition hover:bg-slate-50"
                  >
                    <Eye className="h-3.5 w-3.5" /> Detail
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => setEditing({ ...m })}
                    className="inline-flex min-h-[42px] flex-1 items-center justify-center gap-1 rounded-xl border border-slate-300 bg-white px-3 py-2 font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-50"
                  >
                    <Edit3 className="h-3.5 w-3.5" /> Edit
                  </button>
                  {canDelete && (
                    <button
                      type="button"
                      disabled={busy}
                      aria-label={`Cabut keanggotaan ${m.full_name}`}
                      onClick={() => setConfirmAction({ kind: 'delete', member: m })}
                      className="inline-flex min-h-[42px] items-center justify-center rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 font-semibold text-rose-700 transition hover:bg-rose-100 disabled:opacity-50"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>

          {/* Desktop Table */}
          <div className="hidden overflow-x-auto rounded-2xl border border-slate-200 bg-white md:block">
            <table className="min-w-full divide-y divide-slate-200 text-sm">
              <thead className="bg-slate-50 text-left text-xs font-semibold uppercase text-slate-600">
                <tr>
                  <th className="px-4 py-3">Anggota</th>
                  <th className="px-4 py-3">Kategori / Kelas</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3">Poin &amp; Sukarela</th>
                  <th className="px-4 py-3 text-right">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {members.map((m) => (
                  <tr key={m.id} className="hover:bg-slate-50/70">
                    <td className="px-4 py-3">
                      <p className="font-semibold text-slate-900">{m.full_name}</p>
                      <p className="text-xs text-slate-500">
                        {m.member_code} • {m.email}
                      </p>
                    </td>
                    <td className="px-4 py-3 text-xs">
                      <span className="font-medium text-slate-800">{m.member_category}</span>
                      {m.staff_role && (
                        <span className="ml-1.5 rounded bg-indigo-50 px-1.5 py-0.5 font-semibold text-indigo-700">
                          {m.staff_role}
                        </span>
                      )}
                      <p className="text-slate-500">{m.class_or_position || '-'}</p>
                    </td>
                    <td className="px-4 py-3">
                      <span
                        className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold ${statusBadgeClass(m.status)}`}
                      >
                        {m.status}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-xs">
                      <p className="font-semibold text-amber-700">{m.poin_balance} poin</p>
                      <p className="text-slate-500">{fmtRp(m.simpanan_sukarela)}</p>
                    </td>
                    <td className="px-4 py-3 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1.5">
                        {m.status === 'Pending' && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => setConfirmAction({ kind: 'activate', member: m })}
                            className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-2.5 py-1.5 text-xs font-semibold text-white transition hover:bg-emerald-700 disabled:opacity-50"
                          >
                            <CheckCircle2 className="h-3.5 w-3.5" />
                            Aktivasi
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => setCardMember(m)}
                          aria-label={`Lihat dan unduh kartu anggota ${m.full_name}`}
                          className="inline-flex items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1.5 text-xs font-semibold text-emerald-700 transition hover:bg-emerald-100"
                        >
                          <IdCard className="h-3.5 w-3.5" />
                          Kartu
                        </button>
                        <button
                          type="button"
                          onClick={() => setDetailMember(m)}
                          aria-label={`Lihat detail ${m.full_name}`}
                          className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-50"
                        >
                          <Eye className="h-3.5 w-3.5" />
                          Detail
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => setEditing({ ...m })}
                          className="inline-flex items-center gap-1 rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-50 disabled:opacity-50"
                        >
                          <Edit3 className="h-3.5 w-3.5" />
                          Edit
                        </button>
                        {canDelete && (
                          <button
                            type="button"
                            disabled={busy}
                            aria-label={`Cabut keanggotaan ${m.full_name}`}
                            onClick={() => setConfirmAction({ kind: 'delete', member: m })}
                            className="inline-flex items-center gap-1 rounded-lg border border-rose-200 px-2.5 py-1.5 text-xs font-medium text-rose-700 transition hover:bg-rose-50 disabled:opacity-50"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}

      {/* Modal Lihat / Unduh Kartu Anggota PNG (Admin) */}
      {cardMember && (
        <div
          className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-900/60 p-3 backdrop-blur-[1px] sm:p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) setCardMember(null);
          }}
        >
          <div
            ref={cardModalRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby="koperasi-admin-card-title"
            className="flex max-h-[92dvh] w-full max-w-4xl flex-col overflow-hidden rounded-3xl border border-slate-200 bg-white text-slate-900 shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4 shrink-0">
              <div className="min-w-0">
                <h3 id="koperasi-admin-card-title" className="truncate text-sm font-bold text-slate-900">
                  Kartu Anggota — {cardMember.full_name}
                </h3>
                <p className="font-mono text-[11px] text-slate-500">{cardMember.member_code}</p>
              </div>
              <button
                type="button"
                data-autofocus="true"
                onClick={() => setCardMember(null)}
                aria-label="Tutup modal kartu anggota"
                className="inline-flex h-10 w-10 items-center justify-center rounded-xl text-slate-400 hover:bg-slate-100 hover:text-slate-600 transition"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-4 sm:p-5">
              <KoperasiMemberCardViewer
                key={cardMember.id}
                member={{
                  memberCode: cardMember.member_code,
                  fullName: cardMember.full_name,
                  memberCategory: cardMember.member_category,
                  classOrPosition: cardMember.class_or_position,
                  staffRole: cardMember.staff_role,
                  status: cardMember.status,
                  joinedAt: cardMember.joined_at || cardMember.created_at,
                  avatarUrl: cardMember.avatar_url || null,
                  isUmum: String(cardMember.simms_primary_role || 'UMUM').toUpperCase() === 'UMUM',
                }}
                branding={cardBranding}
                isAdminView
              />
            </div>
            <div className="flex items-center justify-end border-t border-slate-100 bg-slate-50/70 px-5 py-3.5 shrink-0">
              <button
                type="button"
                onClick={() => setCardMember(null)}
                className="min-h-[42px] rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 transition"
              >
                Tutup
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal Detail Anggota */}
      {detailMember && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/55 p-4 backdrop-blur-[1px]"
          onClick={(e) => {
            if (e.target === e.currentTarget) closeDetailModal();
          }}
        >
          <div
            ref={detailModalRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby="koperasi-member-detail-title"
            className="flex max-h-[90dvh] w-full max-w-md flex-col overflow-hidden rounded-2xl bg-white shadow-xl text-xs"
          >
            <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4">
              <h3 id="koperasi-member-detail-title" className="text-sm font-bold text-slate-900">
                Detail Anggota Koperasi
              </h3>
              <button
                type="button"
                onClick={closeDetailModal}
                aria-label="Tutup detail anggota"
                className="rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-100 hover:text-slate-600"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="overflow-y-auto px-5 py-4 space-y-3">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="break-words text-base font-bold text-slate-900">
                    {detailMember.full_name}
                  </p>
                  <p className="font-mono text-[11px] text-slate-500">{detailMember.member_code}</p>
                </div>
                <span
                  className={`shrink-0 rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${statusBadgeClass(detailMember.status)}`}
                >
                  {detailMember.status}
                </span>
              </div>

              <dl className="grid grid-cols-2 gap-2.5 rounded-xl border border-slate-100 bg-slate-50/70 p-3.5 text-[11px]">
                <div className="col-span-2">
                  <dt className="text-slate-500">Email</dt>
                  <dd className="break-all font-semibold text-slate-800">{detailMember.email || '-'}</dd>
                </div>
                <div>
                  <dt className="text-slate-500">No. HP</dt>
                  <dd className="font-semibold text-slate-800">{detailMember.phone || '-'}</dd>
                </div>
                <div>
                  <dt className="text-slate-500">Kategori</dt>
                  <dd className="font-semibold text-slate-800">{detailMember.member_category}</dd>
                </div>
                <div>
                  <dt className="text-slate-500">Kelas / Jabatan</dt>
                  <dd className="font-semibold text-slate-800">
                    {detailMember.class_or_position || '-'}
                  </dd>
                </div>
                <div>
                  <dt className="text-slate-500">Role SiM-M / Staf</dt>
                  <dd className="font-semibold text-slate-800">
                    {detailMember.simms_primary_role || '-'}
                    {detailMember.staff_role ? ` • ${detailMember.staff_role}` : ''}
                  </dd>
                </div>
                <div>
                  <dt className="text-slate-500">Saldo Poin</dt>
                  <dd className="font-bold text-amber-700">{detailMember.poin_balance} poin</dd>
                </div>
                <div>
                  <dt className="text-slate-500">Bergabung</dt>
                  <dd className="font-semibold text-slate-800">
                    {formatDateSafe(detailMember.joined_at || detailMember.created_at)}
                  </dd>
                </div>
              </dl>

              <div className="grid grid-cols-3 gap-2 text-center">
                <div className="rounded-xl border border-slate-200 bg-white p-2.5">
                  <p className="text-[10px] text-slate-500">Pokok</p>
                  <p className="mt-0.5 font-bold text-slate-800">{fmtRp(detailMember.simpanan_pokok)}</p>
                </div>
                <div className="rounded-xl border border-slate-200 bg-white p-2.5">
                  <p className="text-[10px] text-slate-500">Wajib</p>
                  <p className="mt-0.5 font-bold text-slate-800">{fmtRp(detailMember.simpanan_wajib)}</p>
                </div>
                <div className="rounded-xl border border-emerald-200 bg-emerald-50/60 p-2.5">
                  <p className="text-[10px] text-emerald-700">Sukarela</p>
                  <p className="mt-0.5 font-bold text-emerald-800">
                    {fmtRp(detailMember.simpanan_sukarela)}
                  </p>
                </div>
              </div>
            </div>
            <div className="flex flex-col-reverse gap-2 border-t border-slate-100 px-5 py-3.5 sm:flex-row sm:justify-end">
              <button
                type="button"
                onClick={closeDetailModal}
                className="min-h-[42px] rounded-xl border border-slate-300 px-4 py-2 font-semibold text-slate-700 transition hover:bg-slate-50"
              >
                Tutup
              </button>
              <button
                type="button"
                onClick={() => {
                  const target = detailMember;
                  setDetailMember(null);
                  setEditing({ ...target });
                }}
                className="min-h-[42px] rounded-xl bg-emerald-600 px-4 py-2 font-bold text-white transition hover:bg-emerald-700"
              >
                Edit Anggota
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal Edit Anggota */}
      {editing && (
        <div
          className="fixed inset-0 z-[55] flex items-center justify-center bg-slate-900/55 p-4 backdrop-blur-[1px]"
          onClick={(e) => {
            if (e.target === e.currentTarget) closeEditModal();
          }}
        >
          <div
            ref={editModalRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby="koperasi-member-edit-title"
            className="flex max-h-[90dvh] w-full max-w-md flex-col overflow-hidden rounded-2xl bg-white shadow-xl"
          >
            <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4">
              <h3 id="koperasi-member-edit-title" className="text-sm font-bold text-slate-900">
                Edit Anggota Koperasi
              </h3>
              <button
                type="button"
                onClick={closeEditModal}
                disabled={busy}
                aria-label="Tutup modal edit"
                className="rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-100 hover:text-slate-600 disabled:opacity-40"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="overflow-y-auto px-5 py-4 space-y-3 text-sm">
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-600">Nama Lengkap</label>
                <input
                  value={editing.full_name}
                  onChange={(e) => setEditing({ ...editing, full_name: e.target.value })}
                  className="min-h-[42px] w-full rounded-xl border border-slate-300 px-3 py-2"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-600">No. HP</label>
                <input
                  value={editing.phone || ''}
                  onChange={(e) => setEditing({ ...editing, phone: e.target.value })}
                  placeholder="Contoh: 0812xxxxxxxx"
                  className="min-h-[42px] w-full rounded-xl border border-slate-300 px-3 py-2"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-600">
                  Kelas / Jabatan
                </label>
                <input
                  value={editing.class_or_position || ''}
                  onChange={(e) => setEditing({ ...editing, class_or_position: e.target.value })}
                  placeholder="Contoh: XII IPA 1 / Guru Matematika"
                  className="min-h-[42px] w-full rounded-xl border border-slate-300 px-3 py-2"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-600">Kategori</label>
                  <select
                    value={editing.member_category}
                    onChange={(e) =>
                      setEditing({
                        ...editing,
                        member_category: e.target.value as MemberRow['member_category'],
                      })
                    }
                    className="min-h-[42px] w-full rounded-xl border border-slate-300 px-3 py-2 text-xs sm:text-sm"
                  >
                    <option value="Siswa">Siswa</option>
                    <option value="Guru">Guru</option>
                    <option value="Ortu_Wali">Ortu / Wali</option>
                    <option value="Masyarakat">Masyarakat</option>
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-600">Status</label>
                  <select
                    value={editing.status}
                    onChange={(e) =>
                      setEditing({ ...editing, status: e.target.value as MemberRow['status'] })
                    }
                    className="min-h-[42px] w-full rounded-xl border border-slate-300 px-3 py-2 text-xs sm:text-sm"
                  >
                    <option value="Aktif">Aktif</option>
                    <option value="Pending">Pending</option>
                    <option value="Nonaktif">Nonaktif</option>
                  </select>
                </div>
              </div>
            </div>
            <div className="flex flex-col-reverse gap-2 border-t border-slate-100 px-5 py-3.5 sm:flex-row sm:justify-end">
              <button
                type="button"
                onClick={closeEditModal}
                disabled={busy}
                className="min-h-[42px] rounded-xl border border-slate-300 px-4 py-2 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-50"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={busy || editing.full_name.trim().length < 2}
                onClick={() => void saveEdit()}
                className="min-h-[42px] rounded-xl bg-emerald-600 px-5 py-2 text-xs font-bold text-white transition hover:bg-emerald-700 disabled:opacity-50"
              >
                {busy ? 'Menyimpan...' : 'Simpan Perubahan'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal Konfirmasi Aktivasi / Cabut Keanggotaan */}
      {confirmAction && (
        <div
          className="fixed inset-0 z-[65] flex items-center justify-center bg-slate-900/60 p-4 backdrop-blur-[1px]"
          onClick={(e) => {
            if (e.target === e.currentTarget) closeConfirmModal();
          }}
        >
          <div
            ref={confirmModalRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby="koperasi-member-confirm-title"
            className="flex max-h-[90dvh] w-full max-w-md flex-col overflow-hidden rounded-2xl bg-white shadow-xl text-xs"
          >
            <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4">
              <h3 id="koperasi-member-confirm-title" className="text-sm font-bold text-slate-900">
                {confirmAction.kind === 'activate'
                  ? 'Konfirmasi Aktivasi Anggota'
                  : 'Konfirmasi Cabut Keanggotaan'}
              </h3>
              <button
                type="button"
                onClick={closeConfirmModal}
                disabled={busy}
                aria-label="Tutup konfirmasi"
                className="rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-100 hover:text-slate-600 disabled:opacity-40"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="overflow-y-auto px-5 py-4 text-slate-600 space-y-2.5">
              {confirmAction.kind === 'activate' ? (
                <p>
                  Aktifkan keanggotaan{' '}
                  <span className="font-bold text-slate-900">{confirmAction.member.full_name}</span>?
                  Akun pengguna di DB Utama SiM-M juga akan otomatis diaktifkan dan menerima notifikasi.
                </p>
              ) : (
                <p>
                  Cabut keanggotaan Koperasi milik{' '}
                  <span className="font-bold text-slate-900">{confirmAction.member.full_name}</span>?
                  Aksi ini melakukan soft-delete di database Koperasi saja (akun utama SiM-M tetap aman
                  dan tidak dihapus).
                </p>
              )}
            </div>
            <div className="flex flex-col-reverse gap-2 border-t border-slate-100 px-5 py-3.5 sm:flex-row sm:justify-end">
              <button
                type="button"
                onClick={closeConfirmModal}
                disabled={busy}
                className="min-h-[42px] rounded-xl border border-slate-300 bg-white px-4 py-2 font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-50"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  confirmAction.kind === 'activate'
                    ? void executeActivateMember(confirmAction.member)
                    : void executeDeleteMember(confirmAction.member)
                }
                className={`min-h-[42px] rounded-xl px-5 py-2 font-bold text-white transition disabled:opacity-60 ${
                  confirmAction.kind === 'activate'
                    ? 'bg-emerald-600 hover:bg-emerald-700'
                    : 'bg-rose-600 hover:bg-rose-700'
                }`}
              >
                {busy
                  ? 'Memproses...'
                  : confirmAction.kind === 'activate'
                    ? 'Ya, Aktifkan'
                    : 'Ya, Cabut Keanggotaan'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
