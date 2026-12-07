'use client';

import { useState } from 'react';
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  Expand,
  FileSignature,
  Loader2,
  RefreshCw,
  Search,
  X,
  XCircle,
} from 'lucide-react';
import { Modal } from '@/components/ui/primitives';
import type { AppRole } from '@/types/database';

export type AccountStatus = 'PENDING' | 'AKTIF' | 'NONAKTIF' | 'DITOLAK' | 'DITOLAK_PERMANEN';

export interface AvatarChangeRequest {
  id: string;
  profile_id: string;
  old_avatar_url: string | null;
  new_avatar_url: string;
  status: 'MENUNGGU' | 'DISETUJUI' | 'DITOLAK';
  review_notes: string | null;
  created_at: string;
  profile?: {
    id: string;
    full_name: string | null;
    email: string | null;
    primary_role: string | null;
  } | null;
}

export interface NameChangeRequest {
  id: string;
  profile_id: string;
  old_full_name: string;
  new_full_name: string;
  reason: string | null;
  status: 'MENUNGGU' | 'DISETUJUI' | 'DITOLAK';
  reviewed_by: string | null;
  reviewed_at: string | null;
  review_notes: string | null;
  created_at: string;
  profile?: { id: string; email: string | null; primary_role: string } | null;
}

export interface ManagedUser {
  id: string;
  full_name: string;
  email: string | null;
  phone: string | null;
  primary_role: AppRole;
  is_active: boolean;
  account_status: AccountStatus;
  rejection_reason: string | null;
  reviewed_at: string | null;
  created_at: string;
  linked_student: { id: string; nis: string | null; nisn: string | null } | null;
  linked_teacher: { id: string; staff_type: string; nip: string | null } | null;
  linked_library: { id: string; member_code: string; member_type: string } | null;
}

export interface UserSummary {
  total: number;
  pending: number;
  active: number;
  inactive: number;
  rejected: number;
}

function formatIdDate(iso: string | null | undefined): string {
  if (!iso) return '-';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '-';
  return d.toLocaleDateString('id-ID');
}

function formatIdDateTime(iso: string | null | undefined): string {
  if (!iso) return '-';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '-';
  return d.toLocaleString('id-ID');
}

function isSafeImageSrc(url: string | null | undefined): boolean {
  if (!url) return false;
  const trimmed = url.trim();
  if (!trimmed) return false;
  if (/^data:image\/(jpeg|jpg|png|webp);base64,/i.test(trimmed)) return true;
  if (trimmed.startsWith('/')) return !trimmed.startsWith('//');
  return /^https?:\/\//i.test(trimmed);
}

export function NameChangeApprovalsTab({
  nameRequests,
  filteredNameRequests,
  filterNameStatus,
  setFilterNameStatus,
  search,
  setSearch,
  loadingRequests,
  error,
  onReload,
  canManage,
  busyId,
  onApprove,
  onOpenRejectModal,
}: {
  nameRequests: NameChangeRequest[];
  filteredNameRequests: NameChangeRequest[];
  filterNameStatus: 'ALL' | 'MENUNGGU' | 'DISETUJUI' | 'DITOLAK';
  setFilterNameStatus: (s: 'ALL' | 'MENUNGGU' | 'DISETUJUI' | 'DITOLAK') => void;
  search: string;
  setSearch: (v: string) => void;
  loadingRequests: boolean;
  error?: string | null;
  onReload?: () => void;
  canManage: boolean;
  busyId: string | null;
  onApprove: (id: string) => void;
  onOpenRejectModal: (req: NameChangeRequest) => void;
}) {
  return (
    <div
      id="user-mgmt-panel-name"
      role="tabpanel"
      aria-labelledby="user-mgmt-tab-name"
      className="glass-card rounded-3xl p-4 sm:p-5 space-y-4"
    >
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="flex items-center gap-1.5 overflow-x-auto pb-1 sm:pb-0 sm:flex-wrap sm:overflow-visible -mx-1 px-1">
          {(
            [
              { key: 'ALL', label: `Semua (${nameRequests.length})` },
              {
                key: 'MENUNGGU',
                label: `Menunggu (${nameRequests.filter((r) => r.status === 'MENUNGGU').length})`,
              },
              {
                key: 'DISETUJUI',
                label: `Disetujui (${nameRequests.filter((r) => r.status === 'DISETUJUI').length})`,
              },
              {
                key: 'DITOLAK',
                label: `Ditolak (${nameRequests.filter((r) => r.status === 'DITOLAK').length})`,
              },
            ] as const
          ).map((f) => (
            <button
              key={f.key}
              type="button"
              aria-pressed={filterNameStatus === f.key}
              onClick={() => setFilterNameStatus(f.key)}
              className={`min-h-[38px] px-3 py-1.5 rounded-xl text-xs font-semibold transition shrink-0 whitespace-nowrap ${
                filterNameStatus === f.key
                  ? 'bg-emerald-700 text-white'
                  : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>

        <div className="relative w-full md:w-72 shrink-0">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            aria-label="Cari pengajuan perubahan nama"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Cari nama lama/baru atau email..."
            className="w-full min-h-[42px] pl-9 pr-10 py-2 rounded-xl border border-slate-200 bg-white text-sm sm:text-xs focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-600"
          />
          {search && (
            <button
              type="button"
              onClick={() => setSearch('')}
              aria-label="Hapus pencarian"
              className="absolute right-1.5 top-1/2 -translate-y-1/2 min-w-[32px] min-h-[32px] inline-flex items-center justify-center rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-100"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      {error ? (
        <div className="py-10 px-4 text-center space-y-3">
          <AlertTriangle className="w-8 h-8 text-amber-500 mx-auto" />
          <p className="text-xs text-slate-600 break-words">{error}</p>
          {onReload && (
            <button
              type="button"
              onClick={onReload}
              className="min-h-[40px] inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold transition"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Coba Lagi
            </button>
          )}
        </div>
      ) : loadingRequests ? (
        <div className="space-y-3 animate-pulse" aria-busy="true">
          {[1, 2, 3].map((row) => (
            <div key={row} className="p-4 rounded-2xl bg-white border border-slate-200/80 space-y-2.5">
              <div className="h-4 w-2/3 rounded-md bg-slate-200" />
              <div className="h-3 w-1/2 rounded-md bg-slate-200/70" />
            </div>
          ))}
        </div>
      ) : filteredNameRequests.length === 0 ? (
        <div className="py-12 text-center text-xs text-slate-500">
          <FileSignature className="w-8 h-8 text-slate-300 mx-auto mb-2" />
          Tidak ada data pengajuan perubahan nama yang sesuai filter.
        </div>
      ) : (
        <div className="space-y-3">
          {filteredNameRequests.map((r) => {
            const isBusy = busyId === r.id;
            return (
              <div
                key={r.id}
                className="p-4 rounded-2xl bg-white border border-slate-200/80 flex flex-col lg:flex-row lg:items-center justify-between gap-4"
              >
                <div className="space-y-2 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs text-slate-500 break-words">
                      Nama Lama:{' '}
                      <span className="font-semibold text-slate-700 line-through">
                        {r.old_full_name}
                      </span>
                    </span>
                    <span className="text-slate-400">→</span>
                    <span className="text-sm font-bold bg-emerald-50 text-emerald-900 border border-emerald-200 px-2.5 py-0.5 rounded-lg break-words">
                      {r.new_full_name}
                    </span>
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                        r.status === 'MENUNGGU'
                          ? 'bg-amber-100 text-amber-800 border border-amber-200'
                          : r.status === 'DISETUJUI'
                            ? 'bg-emerald-100 text-emerald-800 border border-emerald-200'
                            : 'bg-rose-100 text-rose-800 border border-rose-200'
                      }`}
                    >
                      {r.status}
                    </span>
                  </div>

                  <div className="text-xs text-slate-600 flex flex-wrap items-center gap-x-3 gap-y-1">
                    <span className="break-all">
                      Email: <strong className="text-slate-800">{r.profile?.email || '-'}</strong>
                    </span>
                    <span>•</span>
                    <span>
                      Role:{' '}
                      <strong className="text-slate-800">{r.profile?.primary_role || '-'}</strong>
                    </span>
                    <span>•</span>
                    <span className="tabular-nums">Diajukan: {formatIdDateTime(r.created_at)}</span>
                  </div>

                  {r.reason && (
                    <p className="text-xs text-slate-600 bg-slate-50 p-2.5 rounded-xl border border-slate-100 break-words">
                      Alasan: <span className="text-slate-800">{r.reason}</span>
                    </p>
                  )}

                  {r.review_notes && (
                    <p className="text-xs text-rose-700 bg-rose-50/70 p-2.5 rounded-xl border border-rose-100 break-words">
                      Catatan Review: {r.review_notes}
                    </p>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  {r.status === 'MENUNGGU' && canManage ? (
                    <>
                      <button
                        type="button"
                        disabled={isBusy}
                        aria-busy={isBusy || undefined}
                        onClick={() => onApprove(r.id)}
                        className="flex-1 sm:flex-none min-h-[40px] inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold transition disabled:opacity-50"
                      >
                        {isBusy ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <CheckCircle2 className="w-3.5 h-3.5" />
                        )}
                        Setujui
                      </button>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => onOpenRejectModal(r)}
                        className="flex-1 sm:flex-none min-h-[40px] inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-xs font-semibold transition disabled:opacity-50"
                      >
                        <XCircle className="w-3.5 h-3.5" />
                        Tolak
                      </button>
                    </>
                  ) : (
                    <span className="text-[11px] text-slate-400">
                      {r.status === 'DISETUJUI'
                        ? `Disetujui pada ${formatIdDate(r.reviewed_at)}`
                        : r.status === 'DITOLAK'
                          ? `Ditolak pada ${formatIdDate(r.reviewed_at)}`
                          : '-'}
                    </span>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

export function AvatarChangeApprovalsTab({
  avatarRequests,
  loadingRequests = false,
  error,
  onReload,
  canManage,
  busyId,
  onApprove,
  onOpenRejectModal,
}: {
  avatarRequests: AvatarChangeRequest[];
  loadingRequests?: boolean;
  error?: string | null;
  onReload?: () => void;
  canManage: boolean;
  busyId: string | null;
  onApprove: (id: string) => void;
  onOpenRejectModal: (req: AvatarChangeRequest) => void;
}) {
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'MENUNGGU' | 'DISETUJUI' | 'DITOLAK'>(
    'ALL'
  );
  const [brokenUrls, setBrokenUrls] = useState<Record<string, boolean>>({});
  const [previewPhoto, setPreviewPhoto] = useState<{
    url: string;
    title: string;
    subtitle: string;
  } | null>(null);

  const filteredRequests =
    statusFilter === 'ALL'
      ? avatarRequests
      : avatarRequests.filter((r) => r.status === statusFilter);

  return (
    <>
      <div
        id="user-mgmt-panel-avatar"
        role="tabpanel"
        aria-labelledby="user-mgmt-tab-avatar"
        className="glass-card rounded-3xl p-4 sm:p-5 space-y-4 min-w-0 max-w-full overflow-hidden"
      >
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 min-w-0">
          <div className="min-w-0">
            <h2 className="text-sm font-bold text-slate-900 break-words">
              Pengajuan Perubahan Foto Profil ({avatarRequests.length})
            </h2>
            <p className="text-xs text-slate-500 break-words">
              Setujui atau tolak foto profil yang diunggah pengguna sebelum tampil di profil dan kartu
              digital. Ketuk foto untuk memperbesar pratinjau.
            </p>
          </div>

          <div className="flex items-center gap-1.5 overflow-x-auto pb-1 sm:pb-0 sm:flex-wrap sm:overflow-visible -mx-1 px-1 shrink-0">
            {(
              [
                { key: 'ALL', label: `Semua (${avatarRequests.length})` },
                {
                  key: 'MENUNGGU',
                  label: `Menunggu (${avatarRequests.filter((r) => r.status === 'MENUNGGU').length})`,
                },
                {
                  key: 'DISETUJUI',
                  label: `Disetujui (${avatarRequests.filter((r) => r.status === 'DISETUJUI').length})`,
                },
                {
                  key: 'DITOLAK',
                  label: `Ditolak (${avatarRequests.filter((r) => r.status === 'DITOLAK').length})`,
                },
              ] as const
            ).map((f) => (
              <button
                key={f.key}
                type="button"
                aria-pressed={statusFilter === f.key}
                onClick={() => setStatusFilter(f.key)}
                className={`min-h-[36px] px-3 py-1.5 rounded-xl text-xs font-semibold transition shrink-0 whitespace-nowrap ${
                  statusFilter === f.key
                    ? 'bg-emerald-700 text-white'
                    : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>
        </div>

        {error ? (
          <div className="py-10 px-4 text-center space-y-3">
            <AlertTriangle className="w-8 h-8 text-amber-500 mx-auto" />
            <p className="text-xs text-slate-600 break-words">{error}</p>
            {onReload && (
              <button
                type="button"
                onClick={onReload}
                className="min-h-[40px] inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold transition"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                Coba Lagi
              </button>
            )}
          </div>
        ) : loadingRequests ? (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 animate-pulse" aria-busy="true">
            {[1, 2].map((card) => (
              <div key={card} className="rounded-2xl border border-slate-200 bg-white p-4 space-y-3">
                <div className="h-4 w-44 rounded-md bg-slate-200" />
                <div className="h-20 rounded-xl bg-slate-200/70" />
              </div>
            ))}
          </div>
        ) : filteredRequests.length === 0 ? (
          <div className="py-12 text-center text-xs text-slate-500">
            <Camera className="w-8 h-8 text-slate-300 mx-auto mb-2" />
            {statusFilter === 'ALL'
              ? 'Belum ada pengajuan perubahan foto profil.'
              : 'Tidak ada pengajuan foto profil yang sesuai filter.'}
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 min-w-0">
            {filteredRequests.map((req) => {
              const oldKey = `old:${req.id}`;
              const newKey = `new:${req.id}`;
              const canShowOld = isSafeImageSrc(req.old_avatar_url) && !brokenUrls[oldKey];
              const canShowNew = isSafeImageSrc(req.new_avatar_url) && !brokenUrls[newKey];
              const userName = req.profile?.full_name || 'Pengguna';

              return (
                <div
                  key={req.id}
                  className="rounded-2xl border border-slate-200 bg-white p-3.5 sm:p-4 space-y-3 min-w-0 max-w-full overflow-hidden"
                >
                  <div className="flex items-start sm:items-center justify-between gap-2 min-w-0">
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-bold text-slate-900 truncate">{userName}</p>
                      <p className="text-[11px] text-slate-500 truncate">
                        {req.profile?.email || '-'} • {req.profile?.primary_role || '-'}
                      </p>
                    </div>
                    <span
                      className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold shrink-0 ${
                        req.status === 'MENUNGGU'
                          ? 'bg-amber-100 text-amber-800'
                          : req.status === 'DISETUJUI'
                            ? 'bg-emerald-100 text-emerald-800'
                            : 'bg-rose-100 text-rose-800'
                      }`}
                    >
                      {req.status}
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center justify-center sm:justify-start gap-3 sm:gap-4 bg-slate-50 rounded-xl p-3 border border-slate-100 min-w-0">
                    <div className="text-center space-y-1 shrink-0">
                      <p className="text-[11px] text-slate-500 font-semibold">Foto Lama</p>
                      {canShowOld && req.old_avatar_url ? (
                        <button
                          type="button"
                          onClick={() =>
                            setPreviewPhoto({
                              url: req.old_avatar_url!,
                              title: `Foto Lama — ${userName}`,
                              subtitle: req.profile?.email || '',
                            })
                          }
                          aria-label={`Perbesar foto lama ${userName}`}
                          className="group relative w-16 h-16 rounded-xl overflow-hidden border border-slate-200 block"
                        >
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img
                            src={req.old_avatar_url}
                            alt="Foto lama"
                            onError={() =>
                              setBrokenUrls((prev) => ({ ...prev, [oldKey]: true }))
                            }
                            className="w-full h-full object-cover"
                          />
                          <span className="absolute inset-0 bg-slate-900/0 group-hover:bg-slate-900/35 transition flex items-center justify-center">
                            <Expand className="w-4 h-4 text-white opacity-0 group-hover:opacity-100 transition" />
                          </span>
                        </button>
                      ) : (
                        <div className="w-16 h-16 rounded-xl bg-slate-200 text-slate-600 text-[11px] flex items-center justify-center">
                          Kosong
                        </div>
                      )}
                    </div>
                    <span className="text-slate-500 font-bold shrink-0">→</span>
                    <div className="text-center space-y-1 shrink-0">
                      <p className="text-[11px] text-emerald-700 font-semibold">Foto Baru</p>
                      {canShowNew ? (
                        <button
                          type="button"
                          onClick={() =>
                            setPreviewPhoto({
                              url: req.new_avatar_url,
                              title: `Foto Baru — ${userName}`,
                              subtitle: `Status: ${req.status}`,
                            })
                          }
                          aria-label={`Perbesar foto baru ${userName}`}
                          className="group relative w-16 h-16 rounded-xl overflow-hidden border-2 border-emerald-400 shadow-xs block"
                        >
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img
                            src={req.new_avatar_url}
                            alt="Foto baru"
                            onError={() =>
                              setBrokenUrls((prev) => ({ ...prev, [newKey]: true }))
                            }
                            className="w-full h-full object-cover"
                          />
                          <span className="absolute inset-0 bg-slate-900/0 group-hover:bg-slate-900/35 transition flex items-center justify-center">
                            <Expand className="w-4 h-4 text-white opacity-0 group-hover:opacity-100 transition" />
                          </span>
                        </button>
                      ) : (
                        <div className="w-16 h-16 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-[10px] flex items-center justify-center p-1 text-center">
                          Gagal Muat
                        </div>
                      )}
                    </div>
                  </div>

                  {req.review_notes && (
                    <p className="text-[11px] text-slate-600 bg-slate-50 rounded-lg px-2.5 py-1.5 break-words">
                      Catatan: {req.review_notes}
                    </p>
                  )}

                  {canManage && req.status === 'MENUNGGU' && (
                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      <button
                        type="button"
                        aria-busy={busyId === req.id || undefined}
                        disabled={busyId === req.id}
                        onClick={() => onApprove(req.id)}
                        className="flex-1 min-w-[110px] min-h-[40px] inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold disabled:opacity-50"
                      >
                        {busyId === req.id ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <CheckCircle2 className="w-3.5 h-3.5" />
                        )}{' '}
                        Setujui
                      </button>
                      <button
                        type="button"
                        disabled={busyId === req.id}
                        onClick={() => onOpenRejectModal(req)}
                        className="flex-1 min-w-[110px] min-h-[40px] inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-xs font-semibold disabled:opacity-50"
                      >
                        <XCircle className="w-3.5 h-3.5" /> Tolak
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Modal Pratinjau Foto Profil */}
      <Modal
        open={Boolean(previewPhoto)}
        onClose={() => setPreviewPhoto(null)}
        title={previewPhoto?.title || 'Pratinjau Foto Profil'}
        description={previewPhoto?.subtitle}
        maxWidthClass="max-w-md"
      >
        {previewPhoto && (
          <div className="space-y-4">
            <div className="rounded-2xl bg-slate-100 border border-slate-200 p-2 flex items-center justify-center overflow-hidden">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={previewPhoto.url}
                alt={previewPhoto.title}
                className="max-h-[60vh] w-auto rounded-xl object-contain"
              />
            </div>
            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => setPreviewPhoto(null)}
                className="w-full sm:w-auto min-h-[42px] px-4 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 transition"
              >
                Tutup
              </button>
            </div>
          </div>
        )}
      </Modal>
    </>
  );
}
