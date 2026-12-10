'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import {
  AlertTriangle,
  ArrowLeft,
  Briefcase,
  ExternalLink,
  FileText,
  Link2,
  Loader2,
  Lock,
  LogIn,
  RefreshCw,
  ShieldAlert,
  User,
} from 'lucide-react';
import { clearPortalSessionCache, usePortalSession } from '@/lib/hooks/use-portal-session';
import { useInstitutionSettings } from '@/lib/hooks/use-institution-settings';
import { buildGtkIdentityRows, isMadrasahInstitution } from '@/lib/domain/gtk-identity';
import { PERMISSIONS } from '@/lib/auth/rbac';
import { SdmDocumentSection, type SdmDocumentItem } from '@/components/sdm/sdm-document-section';

type GtkProfileSummary = {
  id?: string;
  full_name?: string | null;
  email?: string | null;
  phone?: string | null;
  primary_role?: string | null;
};

type GtkDetailRecord = {
  id: string;
  full_name: string;
  staff_type?: string | null;
  nip?: string | null;
  npk?: string | null;
  peg_id?: string | null;
  nuptk?: string | null;
  nik?: string | null;
  gender?: 'L' | 'P' | string | null;
  birth_place?: string | null;
  birth_date?: string | null;
  employment_status?: string | null;
  join_date?: string | null;
  education_level?: string | null;
  major?: string | null;
  last_campus?: string | null;
  graduation_year?: number | null;
  thesis_title?: string | null;
  thesis_article_url?: string | null;
  phone?: string | null;
  email?: string | null;
  address?: string | null;
  is_active?: boolean;
  profile?: GtkProfileSummary | null;
};

type EmploymentHistoryItem = {
  id: string;
  position_title?: string | null;
  unit_or_institution?: string | null;
  decree_number?: string | null;
  start_date?: string | null;
  end_date?: string | null;
};

type AdditionalDutyItem = {
  id: string;
  decree_number?: string | null;
  start_date?: string | null;
  duty_type?: { code?: string | null; name?: string | null } | null;
  academic_year?: { name?: string | null } | null;
};

const GTK_DOC_OPTIONS = [
  { value: 'KTP', label: 'KTP' },
  { value: 'KK', label: 'Kartu Keluarga (KK)' },
  { value: 'IJAZAH_TERAKHIR', label: 'Ijazah Pendidikan Terakhir' },
  { value: 'SK_PENGANGKATAN', label: 'SK Pengangkatan (PNS/PPPK/GTY/GTT)' },
  { value: 'SK_PEMBAGIAN_TUGAS', label: 'SK Pembagian Tugas Mengajar' },
  { value: 'SERTIFIKAT_PENDIDIK', label: 'Sertifikat Pendidik / NRG' },
  { value: 'NPWP', label: 'NPWP' },
  { value: 'BUKU_REKENING', label: 'Buku Rekening Honorarium' },
  { value: 'LAINNYA', label: 'Dokumen Pendukung Lainnya' },
];

const STAFF_TYPE_LABELS: Record<string, string> = {
  GURU: 'Guru',
  TATA_USAHA: 'Tata Usaha',
  LAINNYA: 'Lainnya',
};

async function parseJsonSafe(res: Response): Promise<Record<string, unknown>> {
  try {
    const parsed: unknown = await res.json();
    if (parsed && typeof parsed === 'object') {
      return parsed as Record<string, unknown>;
    }
    return {};
  } catch {
    return {};
  }
}

function formatPair(first?: string | null, second?: string | null, sep = ' / '): string {
  const a = first?.trim();
  const b = second?.trim();
  if (!a && !b) return '-';
  return `${a || '-'}${sep}${b || '-'}`;
}

function isSafeHttpUrl(url?: string | null): url is string {
  return Boolean(url && /^https?:\/\//i.test(url.trim()));
}

export default function DetailGtkPage() {
  const params = useParams<{ id: string }>();
  const id = typeof params?.id === 'string' ? params.id : '';

  const { hasPermission } = usePortalSession();
  const school = useInstitutionSettings();
  const isMadrasah = isMadrasahInstitution(school.institution_type);
  const sessionCanManage = hasPermission(PERMISSIONS.SDM_MANAGE);
  const [serverCanManage, setServerCanManage] = useState<boolean | null>(null);
  const canManage = serverCanManage ?? sessionCanManage;

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [authStatus, setAuthStatus] = useState<null | 'unauthenticated' | 'forbidden'>(null);

  const [teacher, setTeacher] = useState<GtkDetailRecord | null>(null);
  const [histories, setHistories] = useState<EmploymentHistoryItem[]>([]);
  const [duties, setDuties] = useState<AdditionalDutyItem[]>([]);
  const [documents, setDocuments] = useState<SdmDocumentItem[]>([]);

  const requestIdRef = useRef(0);
  const abortControllerRef = useRef<AbortController | null>(null);
  const hasLoadedOnceRef = useRef(false);

  const loadDetail = useCallback(
    async (isBackgroundRefresh = false) => {
      if (!id) {
        setError('ID GTK tidak valid.');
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
        const res = await fetch(`/api/sdm/detail?scope=gtk&id=${encodeURIComponent(id)}`, {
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
            typeof data.error === 'string' ? data.error : 'Gagal memuat detail GTK.'
          );
        }

        hasLoadedOnceRef.current = true;
        setAuthStatus(null);
        setTeacher((data.teacher as GtkDetailRecord) || null);
        setHistories(
          Array.isArray(data.employmentHistories)
            ? (data.employmentHistories as EmploymentHistoryItem[])
            : []
        );
        setDuties(
          Array.isArray(data.additionalDuties)
            ? (data.additionalDuties as AdditionalDutyItem[])
            : []
        );
        setDocuments(
          Array.isArray(data.documents) ? (data.documents as SdmDocumentItem[]) : []
        );
        if (typeof data.canManage === 'boolean') {
          setServerCanManage(data.canManage);
        }
      } catch (e) {
        if (controller.signal.aborted || reqId !== requestIdRef.current) return;
        setError(e instanceof Error ? e.message : 'Gagal memuat detail GTK.');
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

  if (authStatus === 'unauthenticated') {
    const nextPath = id ? `/portal/sdm/gtk/${encodeURIComponent(id)}` : '/portal/sdm/gtk';
    return (
      <div className="max-w-lg mx-auto my-12 bg-white rounded-2xl border border-slate-200 p-6 sm:p-8 text-center space-y-4 shadow-sm">
        <div className="w-12 h-12 rounded-2xl bg-amber-50 text-amber-600 flex items-center justify-center mx-auto">
          <LogIn className="w-6 h-6" />
        </div>
        <div className="space-y-1">
          <h1 className="text-lg font-bold text-slate-900">Sesi Berakhir</h1>
          <p className="text-sm text-slate-500">
            Sesi login Anda telah habis. Silakan masuk kembali untuk melihat detail GTK.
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
            Peran akun Anda tidak memiliki izin untuk melihat halaman Detail GTK ini.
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
        Memuat detail GTK...
      </div>
    );
  }

  if (error || !teacher) {
    return (
      <div className="w-full min-w-0 max-w-6xl mx-auto space-y-4">
        <Link
          href="/portal/sdm/gtk"
          className="inline-flex items-center gap-2 text-xs font-semibold text-emerald-700 hover:underline"
        >
          <ArrowLeft className="w-4 h-4" /> Kembali ke Manajemen GTK
        </Link>
        <div
          role="alert"
          className="p-4 rounded-2xl bg-rose-50 border border-rose-200 text-rose-800 text-sm flex flex-col sm:flex-row sm:items-center justify-between gap-3"
        >
          <div className="flex items-start sm:items-center gap-2 min-w-0">
            <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5 sm:mt-0" />
            <span className="break-words">{error || 'Data GTK tidak ditemukan.'}</span>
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

  const profile = teacher.profile || null;
  const staffTypeKey = teacher.staff_type || '';
  const staffTypeLabel = STAFF_TYPE_LABELS[staffTypeKey] || staffTypeKey || '-';
  const educationSummary = [
    teacher.education_level?.trim(),
    teacher.major?.trim() ? `(${teacher.major.trim()})` : null,
  ]
    .filter(Boolean)
    .join(' ');
  const campusSummary = [
    teacher.last_campus?.trim(),
    teacher.graduation_year ? `Lulus ${teacher.graduation_year}` : null,
  ]
    .filter(Boolean)
    .join(' • ');

  return (
    <div className="w-full min-w-0 max-w-6xl mx-auto space-y-5 sm:space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="space-y-1 min-w-0">
          <Link
            href="/portal/sdm/gtk"
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700 hover:underline"
          >
            <ArrowLeft className="w-3.5 h-3.5" /> Kembali ke Manajemen GTK
          </Link>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-xl sm:text-2xl font-bold text-slate-900 tracking-tight break-words">
              Detail GTK: {teacher.full_name || '-'}
            </h1>
            {!canManage && (
              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-slate-100 text-slate-600 border border-slate-200">
                <Lock className="w-3 h-3" />
                Mode Lihat Saja
              </span>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <span
            className={`px-3 py-1 rounded-full text-xs font-bold ${
              teacher.is_active
                ? 'bg-emerald-100 text-emerald-700'
                : 'bg-slate-200 text-slate-600'
            }`}
          >
            {teacher.is_active ? 'Aktif' : 'Nonaktif'} • {staffTypeLabel}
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
        <div className="grid grid-cols-3 gap-2 sm:gap-3">
          <div className="bg-white rounded-2xl border border-slate-200 p-3 sm:p-4 min-w-0">
            <p className="text-[11px] font-medium text-slate-500 truncate">Tugas Tambahan</p>
            <p className="text-lg sm:text-xl font-bold text-slate-900 mt-1 tabular-nums">
              {duties.length}
            </p>
          </div>
          <div className="bg-white rounded-2xl border border-slate-200 p-3 sm:p-4 min-w-0">
            <p className="text-[11px] font-medium text-slate-500 truncate">Riwayat Jabatan</p>
            <p className="text-lg sm:text-xl font-bold text-blue-700 mt-1 tabular-nums">
              {histories.length}
            </p>
          </div>
          <div className="bg-white rounded-2xl border border-slate-200 p-3 sm:p-4 min-w-0">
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
              <User className="w-4 h-4 text-emerald-600 shrink-0" />
              Biodata Pribadi &amp; Kepegawaian
            </h2>
            <dl className="grid grid-cols-1 sm:grid-cols-[148px_1fr] gap-x-3 gap-y-2 text-xs">
              <dt className="text-slate-500">Nama Lengkap</dt>
              <dd className="font-semibold text-slate-900 min-w-0 break-words">
                {teacher.full_name || '-'}
              </dd>

              {isMadrasah ? (
                buildGtkIdentityRows(teacher, school.institution_type).map(([label, val]) => (
                  <div key={label} className="contents">
                    <dt className="text-slate-500">{label}</dt>
                    <dd className="text-slate-800 min-w-0 break-all tabular-nums font-mono">
                      {val}
                    </dd>
                  </div>
                ))
              ) : (
                <>
                  <dt className="text-slate-500">NIP / NUPTK</dt>
                  <dd className="text-slate-800 min-w-0 break-all tabular-nums font-mono">
                    {formatPair(teacher.nip, teacher.nuptk)}
                  </dd>
                </>
              )}

              <dt className="text-slate-500">NIK</dt>
              <dd className="text-slate-800 min-w-0 break-words tabular-nums">
                {teacher.nik || '-'}
              </dd>

              <dt className="text-slate-500">Jenis Kelamin</dt>
              <dd className="text-slate-800">
                {teacher.gender === 'P' ? 'Perempuan' : teacher.gender === 'L' ? 'Laki-laki' : '-'}
              </dd>

              <dt className="text-slate-500">Tempat, Tgl Lahir</dt>
              <dd className="text-slate-800 min-w-0 break-words">
                {formatPair(teacher.birth_place, teacher.birth_date, ', ')}
              </dd>

              <dt className="text-slate-500">Status Kepegawaian</dt>
              <dd className="font-semibold text-slate-800">
                {teacher.employment_status || '-'}
              </dd>

              <dt className="text-slate-500">Tanggal Bergabung</dt>
              <dd className="text-slate-800 tabular-nums">{teacher.join_date || '-'}</dd>

              <dt className="text-slate-500">Pendidikan</dt>
              <dd className="text-slate-800 min-w-0 break-words">
                {educationSummary || '-'}
                {campusSummary && (
                  <p className="text-[11px] text-slate-500 mt-0.5 break-words">{campusSummary}</p>
                )}
              </dd>

              {(teacher.thesis_title || isSafeHttpUrl(teacher.thesis_article_url)) && (
                <>
                  <dt className="text-slate-500">Karya Ilmiah</dt>
                  <dd className="text-slate-800 min-w-0 space-y-1">
                    {teacher.thesis_title && (
                      <p className="break-words">{teacher.thesis_title}</p>
                    )}
                    {isSafeHttpUrl(teacher.thesis_article_url) && (
                      <a
                        href={teacher.thesis_article_url.trim()}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-emerald-700 font-semibold hover:underline"
                      >
                        <ExternalLink className="w-3 h-3 shrink-0" />
                        Buka Tautan Artikel
                      </a>
                    )}
                  </dd>
                </>
              )}

              <dt className="text-slate-500">No. HP / Email</dt>
              <dd className="text-slate-800 min-w-0 break-all">
                {formatPair(teacher.phone, teacher.email)}
              </dd>

              <dt className="text-slate-500">Alamat</dt>
              <dd className="text-slate-800 min-w-0 break-words leading-relaxed">
                {teacher.address || '-'}
              </dd>

              <dt className="text-slate-500">Akun Portal</dt>
              <dd className="min-w-0">
                {profile ? (
                  <span className="inline-flex flex-wrap items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-50 text-emerald-700 font-semibold break-words">
                    <Link2 className="w-3 h-3 shrink-0" />
                    <span>
                      {profile.full_name || '-'} ({profile.primary_role || '-'})
                    </span>
                  </span>
                ) : (
                  <span className="text-slate-400">Belum ditautkan</span>
                )}
              </dd>
            </dl>
          </div>

          <div className="bg-white rounded-2xl border border-slate-200 p-4 sm:p-5 space-y-4 min-w-0">
            <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2 border-b border-slate-100 pb-2.5">
              <Briefcase className="w-4 h-4 text-blue-600 shrink-0" />
              Tugas Tambahan &amp; Riwayat Jabatan
            </h2>

            <div className="space-y-2">
              <p className="text-xs font-semibold text-slate-600">
                Tugas Tambahan ({duties.length})
              </p>
              {duties.length === 0 ? (
                <p className="text-xs text-slate-400 py-2">Belum ada tugas tambahan tercatat.</p>
              ) : (
                duties.map((d) => (
                  <div
                    key={d.id}
                    className="p-3 rounded-xl bg-slate-50 border border-slate-200/80 text-xs space-y-0.5"
                  >
                    <p className="font-semibold text-slate-900 break-words">
                      {d.duty_type?.name || '-'}
                      {d.academic_year?.name ? ` • ${d.academic_year.name}` : ''}
                    </p>
                    <p className="text-slate-500 break-words">
                      SK: {d.decree_number || '-'} • Mulai: {d.start_date || '-'}
                    </p>
                  </div>
                ))
              )}
            </div>

            <div className="space-y-2 pt-3 border-t border-slate-100">
              <p className="text-xs font-semibold text-slate-600">
                Riwayat Jabatan ({histories.length})
              </p>
              {histories.length === 0 ? (
                <p className="text-xs text-slate-400 py-2">Belum ada riwayat jabatan tercatat.</p>
              ) : (
                histories.map((h) => (
                  <div
                    key={h.id}
                    className="p-3 rounded-xl bg-slate-50 border border-slate-200/80 text-xs space-y-0.5"
                  >
                    <p className="font-semibold text-slate-900 break-words">
                      {h.position_title || '-'}
                    </p>
                    <p className="text-slate-500 break-words">
                      {h.unit_or_institution || '-'} • SK: {h.decree_number || '-'}
                    </p>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>

        <SdmDocumentSection
          entityType="GTK"
          entityId={id}
          documentOptions={GTK_DOC_OPTIONS}
          documents={documents}
          canManageOverride={canManage}
          onAuthError={(status) => {
            setAuthStatus(status === 401 ? 'unauthenticated' : 'forbidden');
          }}
          onRefresh={() => loadDetail(true)}
        />
      </div>
    </div>
  );
}
