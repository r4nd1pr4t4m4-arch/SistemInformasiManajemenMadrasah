'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import {
  AlertTriangle,
  ArrowLeft,
  Briefcase,
  FileText,
  GraduationCap,
  Link2,
  Loader2,
  Lock,
  LogIn,
  RefreshCw,
  ShieldAlert,
  Unlock,
} from 'lucide-react';
import { SdmDocumentSection, type SdmDocumentItem } from '@/components/sdm/sdm-document-section';
import { clearPortalSessionCache, usePortalSession } from '@/lib/hooks/use-portal-session';
import { PERMISSIONS } from '@/lib/auth/rbac';
import { ALUMNI_DOC_MANAGER_ROLES } from '@/lib/alumni/graduation-documents';
import { ACTIVITY_LABELS, type AlumniActivityType } from '@/lib/alumni/education-level';

type AlumniProfileSummary = {
  id?: string;
  full_name?: string | null;
  primary_role?: string | null;
};

type AlumniStudentDetailRecord = {
  id: string;
  full_name: string;
  nis?: string | null;
  nisn?: string | null;
  nik?: string | null;
  birth_place?: string | null;
  birth_date?: string | null;
  entry_year?: number | null;
  graduation_year?: number | null;
  phone?: string | null;
  email?: string | null;
  address?: string | null;
  can_access_graduation_docs?: boolean;
  profile?: AlumniProfileSummary | null;
};

type AlumniTracerDetailItem = {
  id: string;
  current_activity?: string | null;
  graduation_year?: number | null;
  institution_or_company?: string | null;
  major_or_position?: string | null;
  city?: string | null;
  testimonial?: string | null;
};

const ALUMNI_DOC_OPTIONS = [
  { value: 'SKL', label: 'Surat Keterangan Lulus (SKL)' },
  { value: 'IJAZAH', label: 'Ijazah Kelulusan' },
  { value: 'TRANSKRIP_NILAI', label: 'Transkrip Nilai' },
  { value: 'IJAZAH_MI_SD', label: 'Ijazah Jenjang Sebelumnya' },
  { value: 'KK', label: 'Kartu Keluarga (KK)' },
  { value: 'AKTA_KELAHIRAN', label: 'Akta Kelahiran' },
  { value: 'LAINNYA', label: 'Sertifikat / Dokumen Alumni Lainnya' },
];

async function parseJsonSafe(res: Response): Promise<Record<string, unknown>> {
  try {
    const parsed: unknown = await res.json();
    if (parsed && typeof parsed === 'object') return parsed as Record<string, unknown>;
    return {};
  } catch {
    return {};
  }
}

function formatPair(
  first?: string | number | null,
  second?: string | number | null,
  sep = ' / '
): string {
  const a = first !== null && first !== undefined ? String(first).trim() : '';
  const b = second !== null && second !== undefined ? String(second).trim() : '';
  if (!a && !b) return '-';
  return `${a || '-'}${sep}${b || '-'}`;
}

export default function DetailAlumniPage() {
  const params = useParams<{ id: string }>();
  const id = typeof params?.id === 'string' ? params.id : '';

  const { hasPermission } = usePortalSession();
  const sessionCanManage = hasPermission(PERMISSIONS.SDM_MANAGE);
  const sessionCanManageGraduationDocs = hasPermission([...ALUMNI_DOC_MANAGER_ROLES]);

  const [serverPerms, setServerPerms] = useState<{
    canManage?: boolean;
    canManageGraduationDocs?: boolean;
  }>({});
  const canManage = serverPerms.canManage ?? sessionCanManage;
  const canManageGraduationDocs =
    serverPerms.canManageGraduationDocs ?? sessionCanManageGraduationDocs;

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [togglingAccess, setTogglingAccess] = useState(false);
  const [accessNotice, setAccessNotice] = useState<{ type: 'ok' | 'err'; text: string } | null>(
    null
  );
  const [error, setError] = useState<string | null>(null);
  const [authStatus, setAuthStatus] = useState<null | 'unauthenticated' | 'forbidden'>(null);

  const [student, setStudent] = useState<AlumniStudentDetailRecord | null>(null);
  const [tracers, setTracers] = useState<AlumniTracerDetailItem[]>([]);
  const [documents, setDocuments] = useState<SdmDocumentItem[]>([]);

  const requestIdRef = useRef(0);
  const abortControllerRef = useRef<AbortController | null>(null);
  const hasLoadedOnceRef = useRef(false);
  const togglingRef = useRef(false);

  const loadDetail = useCallback(
    async (isBackgroundRefresh = false) => {
      if (!id) {
        setError('ID alumni tidak valid.');
        setLoading(false);
        return;
      }

      abortControllerRef.current?.abort();
      const controller = new AbortController();
      abortControllerRef.current = controller;

      const reqId = ++requestIdRef.current;
      if (isBackgroundRefresh || hasLoadedOnceRef.current) {
        setRefreshing(true);
      } else {
        setLoading(true);
      }
      setError(null);

      try {
        const res = await fetch(`/api/sdm/detail?scope=alumni&id=${encodeURIComponent(id)}`, {
          cache: 'no-store',
          signal: controller.signal,
        });
        const data = await parseJsonSafe(res);
        if (reqId !== requestIdRef.current || controller.signal.aborted) return;

        if (res.status === 401) {
          clearPortalSessionCache();
          setAuthStatus('unauthenticated');
          return;
        }
        if (res.status === 403) {
          setAuthStatus('forbidden');
          return;
        }
        if (!res.ok) {
          throw new Error(
            typeof data.error === 'string' ? data.error : 'Gagal memuat detail alumni.'
          );
        }

        hasLoadedOnceRef.current = true;
        setAuthStatus(null);
        setStudent((data.student as AlumniStudentDetailRecord) || null);
        setTracers(
          Array.isArray(data.tracers) ? (data.tracers as AlumniTracerDetailItem[]) : []
        );
        setDocuments(
          Array.isArray(data.documents) ? (data.documents as SdmDocumentItem[]) : []
        );
        setServerPerms({
          canManage: typeof data.canManage === 'boolean' ? data.canManage : undefined,
          canManageGraduationDocs:
            typeof data.canManageGraduationDocs === 'boolean'
              ? data.canManageGraduationDocs
              : undefined,
        });
      } catch (e) {
        if (controller.signal.aborted || reqId !== requestIdRef.current) return;
        setError(e instanceof Error ? e.message : 'Gagal memuat detail alumni.');
      } finally {
        if (reqId === requestIdRef.current) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [id]
  );

  useEffect(() => {
    const timer = setTimeout(() => {
      void loadDetail(false);
    }, 0);
    return () => {
      clearTimeout(timer);
      abortControllerRef.current?.abort();
    };
  }, [loadDetail]);

  async function handleToggleAccess() {
    if (!student || !canManageGraduationDocs) {
      setAccessNotice({
        type: 'err',
        text: 'Anda tidak memiliki izin mengubah akses dokumen kelulusan.',
      });
      return;
    }
    if (togglingRef.current) return;

    togglingRef.current = true;
    setTogglingAccess(true);
    setAccessNotice(null);

    try {
      const nextAllowed = !Boolean(student.can_access_graduation_docs);
      const res = await fetch('/api/sdm/alumni/documents/access', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode: 'SINGLE',
          student_id: id,
          allowed: nextAllowed,
        }),
      });
      const data = await parseJsonSafe(res);
      if (res.status === 401) {
        clearPortalSessionCache();
        setAuthStatus('unauthenticated');
        return;
      }
      if (res.status === 403) {
        setServerPerms((prev) => ({ ...prev, canManageGraduationDocs: false }));
        setAccessNotice({
          type: 'err',
          text:
            typeof data.error === 'string'
              ? data.error
              : 'Akses ditolak. Peran Anda tidak memiliki izin mengubah akses dokumen.',
        });
        return;
      }
      if (!res.ok) {
        throw new Error(
          typeof data.error === 'string' ? data.error : 'Gagal mengubah izin akses.'
        );
      }
      setAccessNotice({
        type: 'ok',
        text: nextAllowed
          ? 'Akses dokumen kelulusan berhasil DIBUKA.'
          : 'Akses dokumen kelulusan berhasil DIKUNCI.',
      });
      await loadDetail(true);
    } catch (e) {
      setAccessNotice({
        type: 'err',
        text: e instanceof Error ? e.message : 'Gagal mengubah izin akses.',
      });
    } finally {
      togglingRef.current = false;
      setTogglingAccess(false);
    }
  }

  if (authStatus === 'unauthenticated') {
    const nextPath = id
      ? `/portal/sdm/alumni/${encodeURIComponent(id)}`
      : '/portal/sdm/alumni/lulusan';
    return (
      <div className="max-w-lg mx-auto my-12 bg-white rounded-2xl border border-slate-200 p-6 sm:p-8 text-center space-y-4 shadow-sm">
        <div className="w-12 h-12 rounded-2xl bg-amber-50 text-amber-600 flex items-center justify-center mx-auto">
          <LogIn className="w-6 h-6" />
        </div>
        <div className="space-y-1">
          <h1 className="text-lg font-bold text-slate-900">Sesi Berakhir</h1>
          <p className="text-sm text-slate-500">
            Sesi login Anda telah habis. Silakan masuk kembali untuk melihat detail alumni.
          </p>
        </div>
        <Link
          href={`/login?next=${encodeURIComponent(nextPath)}`}
          className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-emerald-600 text-white text-sm font-semibold hover:bg-emerald-700 transition"
        >
          <LogIn className="w-4 h-4" />
          Masuk Kembali
        </Link>
      </div>
    );
  }

  if (authStatus === 'forbidden') {
    return (
      <div className="max-w-lg mx-auto my-12 bg-white rounded-2xl border border-rose-200 p-6 sm:p-8 text-center space-y-4 shadow-sm">
        <div className="w-12 h-12 rounded-2xl bg-rose-50 text-rose-600 flex items-center justify-center mx-auto">
          <ShieldAlert className="w-6 h-6" />
        </div>
        <div className="space-y-1">
          <h1 className="text-lg font-bold text-slate-900">Akses Ditolak</h1>
          <p className="text-sm text-slate-500">
            Peran akun Anda tidak memiliki izin untuk melihat halaman Detail Alumni ini.
          </p>
        </div>
        <Link
          href="/portal"
          className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl border border-slate-200 bg-white text-slate-700 text-sm font-semibold hover:bg-slate-50 transition"
        >
          Kembali ke Beranda Portal
        </Link>
      </div>
    );
  }

  if (loading) {
    return (
      <div className="w-full min-w-0 max-w-6xl mx-auto p-10 text-center text-sm text-slate-500 flex items-center justify-center gap-2">
        <Loader2 className="w-4 h-4 animate-spin text-emerald-600" />
        Memuat detail alumni...
      </div>
    );
  }

  if (error || !student) {
    return (
      <div className="w-full min-w-0 max-w-6xl mx-auto space-y-4">
        <Link
          href="/portal/sdm/alumni/lulusan"
          className="inline-flex items-center gap-2 text-xs font-semibold text-emerald-700 hover:underline"
        >
          <ArrowLeft className="w-4 h-4" /> Kembali ke Manajemen Alumni
        </Link>
        <div
          role="alert"
          className="p-4 rounded-2xl bg-rose-50 border border-rose-200 text-rose-800 text-sm flex flex-col sm:flex-row sm:items-center justify-between gap-3"
        >
          <div className="flex items-start sm:items-center gap-2 min-w-0">
            <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5 sm:mt-0" />
            <span className="break-words">{error || 'Data alumni tidak ditemukan.'}</span>
          </div>
          <button
            type="button"
            onClick={() => void loadDetail(false)}
            className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 min-h-[36px] rounded-xl bg-white border border-rose-200 hover:bg-rose-100 text-rose-800 text-xs font-semibold shrink-0 transition cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Coba Lagi
          </button>
        </div>
      </div>
    );
  }

  const profile = student.profile || null;
  const isReadOnly = !canManage && !canManageGraduationDocs;
  const hasDocAccess = Boolean(student.can_access_graduation_docs);

  return (
    <div className="w-full min-w-0 max-w-6xl mx-auto space-y-5 sm:space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="space-y-1 min-w-0">
          <Link
            href="/portal/sdm/alumni/lulusan"
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700 hover:underline"
          >
            <ArrowLeft className="w-3.5 h-3.5" /> Kembali ke Manajemen Alumni
          </Link>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-xl sm:text-2xl font-bold text-slate-900 tracking-tight break-words">
              Detail Alumni: {student.full_name || '-'}
            </h1>
            {isReadOnly && (
              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-slate-100 text-slate-600 border border-slate-200">
                <Lock className="w-3 h-3" />
                Mode Lihat Saja
              </span>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <span className="px-3 py-1 rounded-full text-xs font-bold bg-blue-100 text-blue-700 tabular-nums">
            Lulusan Tahun {student.graduation_year || '-'}
          </span>
          <button
            type="button"
            onClick={() => void loadDetail(true)}
            disabled={refreshing}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[36px] rounded-xl border border-slate-200 bg-white text-slate-700 text-xs font-semibold hover:bg-slate-50 disabled:opacity-50 transition cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            Muat Ulang
          </button>
        </div>
      </div>

      <div className={`space-y-5 sm:space-y-6 transition-opacity ${refreshing ? 'opacity-65' : ''}`}>
        <div className="grid grid-cols-2 gap-3">
          <div className="bg-white rounded-2xl border border-slate-200 p-3.5 sm:p-4 min-w-0">
            <p className="text-[11px] font-medium text-slate-500 truncate">Riwayat Tracer Study</p>
            <p className="text-lg sm:text-xl font-bold text-blue-700 mt-1 tabular-nums">
              {tracers.length}
            </p>
          </div>
          <div className="bg-white rounded-2xl border border-slate-200 p-3.5 sm:p-4 min-w-0">
            <p className="text-[11px] font-medium text-slate-500 flex items-center gap-1 truncate">
              <FileText className="w-3.5 h-3.5 text-emerald-600 hidden sm:inline shrink-0" />
              <span className="truncate">Dokumen Terkait</span>
            </p>
            <p className="text-lg sm:text-xl font-bold text-emerald-700 mt-1 tabular-nums">
              {documents.length}
            </p>
          </div>
        </div>

        <div className="grid md:grid-cols-2 gap-4">
          <div className="bg-white rounded-2xl border border-slate-200 p-4 sm:p-5 space-y-3 min-w-0">
            <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2 border-b border-slate-100 pb-2.5">
              <GraduationCap className="w-4 h-4 text-emerald-600 shrink-0" />
              Biodata Pribadi Alumni
            </h2>
            <dl className="grid grid-cols-1 sm:grid-cols-[140px_1fr] gap-x-3 gap-y-2 text-xs">
              <dt className="text-slate-500">Nama Lengkap</dt>
              <dd className="font-semibold text-slate-900 min-w-0 break-words">
                {student.full_name || '-'}
              </dd>

              <dt className="text-slate-500">NIS / NISN</dt>
              <dd className="text-slate-800 min-w-0 break-words tabular-nums">
                {formatPair(student.nis, student.nisn)}
              </dd>

              <dt className="text-slate-500">NIK</dt>
              <dd className="text-slate-800 min-w-0 break-words tabular-nums">
                {student.nik || '-'}
              </dd>

              <dt className="text-slate-500">Tempat, Tgl Lahir</dt>
              <dd className="text-slate-800 min-w-0 break-words">
                {formatPair(student.birth_place, student.birth_date, ', ')}
              </dd>

              <dt className="text-slate-500">Tahun Masuk / Lulus</dt>
              <dd className="text-slate-800 tabular-nums">
                {formatPair(student.entry_year, student.graduation_year)}
              </dd>

              <dt className="text-slate-500">No. HP / Email</dt>
              <dd className="text-slate-800 min-w-0 break-all">
                {formatPair(student.phone, student.email)}
              </dd>

              <dt className="text-slate-500">Alamat</dt>
              <dd className="text-slate-800 min-w-0 break-words leading-relaxed">
                {student.address || '-'}
              </dd>

              <dt className="text-slate-500">Akun Portal</dt>
              <dd className="min-w-0">
                {profile ? (
                  <span className="inline-flex flex-wrap items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-50 text-emerald-700 font-semibold break-words">
                    <Link2 className="w-3 h-3 shrink-0" />
                    <span>{profile.full_name || '-'}</span>
                  </span>
                ) : (
                  <span className="text-slate-400">Belum ditautkan</span>
                )}
              </dd>
            </dl>
          </div>

          <div className="bg-white rounded-2xl border border-slate-200 p-4 sm:p-5 space-y-3 min-w-0">
            <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2 border-b border-slate-100 pb-2.5">
              <Briefcase className="w-4 h-4 text-blue-600 shrink-0" />
              Riwayat Tracer Study ({tracers.length})
            </h2>
            {tracers.length === 0 ? (
              <p className="text-xs text-slate-400 py-2">
                Belum ada data tracer study yang tertaut.
              </p>
            ) : (
              <div className="space-y-2.5">
                {tracers.map((t) => {
                  const activityKey = (t.current_activity || '') as AlumniActivityType;
                  const activityLabel = ACTIVITY_LABELS[activityKey] || activityKey || '-';
                  return (
                    <div
                      key={t.id}
                      className="p-3 rounded-xl bg-slate-50 border border-slate-200/80 text-xs space-y-1"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="px-2 py-0.5 rounded bg-blue-100 text-blue-700 font-bold text-[10px]">
                          {activityLabel}
                        </span>
                        <span className="text-slate-500 tabular-nums">
                          Angkatan {t.graduation_year || '-'}
                        </span>
                      </div>
                      <p className="font-semibold text-slate-900 break-words">
                        {t.institution_or_company || '-'}
                      </p>
                      <p className="text-slate-600 break-words">
                        {formatPair(t.major_or_position, t.city, ' • ')}
                      </p>
                      {t.testimonial && (
                        <p className="text-slate-500 italic break-words leading-relaxed">
                          &ldquo;{t.testimonial}&rdquo;
                        </p>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        <div
          className={`rounded-2xl border p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
            hasDocAccess
              ? 'border-emerald-200 bg-emerald-50/70'
              : 'border-amber-200 bg-amber-50/70'
          }`}
        >
          <div className="flex items-start gap-3 min-w-0">
            <div
              className={`mt-0.5 w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                hasDocAccess ? 'bg-emerald-600 text-white' : 'bg-amber-100 text-amber-700'
              }`}
            >
              {hasDocAccess ? (
                <Unlock className="w-4.5 h-4.5" />
              ) : (
                <Lock className="w-4.5 h-4.5" />
              )}
            </div>
            <div className="min-w-0">
              <h2 className="text-sm font-bold text-slate-900">
                Izin Akses Dokumen Kelulusan (SKL, Ijazah, Transkrip):{' '}
                <span className={hasDocAccess ? 'text-emerald-700' : 'text-amber-800'}>
                  {hasDocAccess ? 'TERBUKA' : 'TERKUNCI'}
                </span>
              </h2>
              <p className="text-xs text-slate-600 mt-0.5 leading-relaxed">
                Mengatur apakah alumni ini diperbolehkan melihat &amp; mengunduh SKL, Ijazah, dan
                Transkrip Nilai di Portal Peran Alumni maupun halaman publik <code>/alumni</code>.
              </p>
              {accessNotice && (
                <p
                  role={accessNotice.type === 'err' ? 'alert' : 'status'}
                  className={`text-xs font-semibold mt-1 break-words ${
                    accessNotice.type === 'err' ? 'text-rose-700' : 'text-emerald-700'
                  }`}
                >
                  {accessNotice.text}
                </p>
              )}
            </div>
          </div>
          {canManageGraduationDocs && (
            <button
              type="button"
              disabled={togglingAccess}
              onClick={() => void handleToggleAccess()}
              className={`shrink-0 inline-flex items-center justify-center gap-1.5 px-4 py-2 min-h-[38px] rounded-xl text-xs font-bold transition disabled:opacity-50 cursor-pointer ${
                hasDocAccess
                  ? 'bg-amber-600 hover:bg-amber-700 text-white'
                  : 'bg-emerald-600 hover:bg-emerald-700 text-white'
              }`}
            >
              {togglingAccess ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : hasDocAccess ? (
                <Lock className="w-4 h-4" />
              ) : (
                <Unlock className="w-4 h-4" />
              )}
              {hasDocAccess ? 'Kunci Akses' : 'Buka Akses'}
            </button>
          )}
        </div>

        <SdmDocumentSection
          entityType="ALUMNI"
          entityId={id}
          documentOptions={ALUMNI_DOC_OPTIONS}
          documents={documents}
          canManageOverride={canManage}
          onAuthError={(status) => {
            setAuthStatus(status === 401 ? 'unauthenticated' : 'forbidden');
          }}
          onRefresh={() => loadDetail(true)}
          supportsVerification
        />
      </div>
    </div>
  );
}
