'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import {
  AlertTriangle,
  ArrowLeft,
  FileText,
  HeartHandshake,
  Link2,
  Loader2,
  Lock,
  LogIn,
  RefreshCw,
  ShieldAlert,
  User,
} from 'lucide-react';
import { clearPortalSessionCache, usePortalSession } from '@/lib/hooks/use-portal-session';
import { PERMISSIONS } from '@/lib/auth/rbac';
import { SdmDocumentSection, type SdmDocumentItem } from '@/components/sdm/sdm-document-section';

type StudentProfileSummary = {
  id?: string;
  full_name?: string | null;
  primary_role?: string | null;
};

type StudentDetailRecord = {
  id: string;
  full_name: string;
  status?: string | null;
  nis?: string | null;
  nisn?: string | null;
  nik?: string | null;
  kk_number?: string | null;
  birth_certificate_number?: string | null;
  birth_place?: string | null;
  birth_date?: string | null;
  gender?: 'L' | 'P' | string | null;
  religion?: string | null;
  previous_school?: string | null;
  entry_year?: number | null;
  graduation_year?: number | null;
  phone?: string | null;
  email?: string | null;
  address?: string | null;
  kip_number?: string | null;
  kis_number?: string | null;
  kks_number?: string | null;
  pkh_number?: string | null;
  father_name?: string | null;
  father_phone?: string | null;
  mother_name?: string | null;
  mother_phone?: string | null;
  guardian_name?: string | null;
  guardian_phone?: string | null;
  profile?: StudentProfileSummary | null;
};

type GuardianRelItem = {
  id: string;
  full_name?: string | null;
  relationship?: string | null;
  phone?: string | null;
};

type EnrollmentItem = {
  id: string;
  classroom?: { id?: string; name?: string | null; grade_level?: string | null } | null;
  academic_year?: { name?: string | null } | null;
};

const SISWA_DOC_OPTIONS = [
  { value: 'KK', label: 'Kartu Keluarga (KK)' },
  { value: 'AKTA_KELAHIRAN', label: 'Akta Kelahiran' },
  { value: 'IJAZAH_MI_SD', label: 'Ijazah MI / SD / Sederajat' },
  { value: 'IJAZAH_RA_TK', label: 'Ijazah RA / TK' },
  { value: 'KTP_AYAH', label: 'KTP Ayah' },
  { value: 'KTP_IBU', label: 'KTP Ibu' },
  { value: 'KTP_WALI', label: 'KTP Wali' },
  { value: 'KIP', label: 'Kartu Indonesia Pintar (KIP)' },
  { value: 'BPJS_KIS', label: 'BPJS Kesehatan / KIS' },
  { value: 'KKS', label: 'Kartu Keluarga Sejahtera (KKS)' },
  { value: 'PKH', label: 'Kartu PKH' },
  { value: 'LAINNYA', label: 'Dokumen Pendukung Lainnya' },
];

const STATUS_BADGES: Record<string, string> = {
  AKTIF: 'bg-emerald-100 text-emerald-700',
  LULUS: 'bg-blue-100 text-blue-700',
  MUTASI: 'bg-amber-100 text-amber-700',
  NONAKTIF: 'bg-slate-200 text-slate-700',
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

function formatParentPhone(name?: string | null, phone?: string | null): string {
  const n = name?.trim();
  const p = phone?.trim();
  if (!n && !p) return '-';
  if (n && p) return `${n} (${p})`;
  return n || p || '-';
}

export default function DetailSiswaPage() {
  const params = useParams<{ id: string }>();
  const id = typeof params?.id === 'string' ? params.id : '';

  const { hasPermission } = usePortalSession();
  const sessionCanManage = hasPermission(PERMISSIONS.SDM_MANAGE);
  const [serverCanManage, setServerCanManage] = useState<boolean | null>(null);
  const canManage = serverCanManage ?? sessionCanManage;

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [authStatus, setAuthStatus] = useState<null | 'unauthenticated' | 'forbidden'>(null);

  const [student, setStudent] = useState<StudentDetailRecord | null>(null);
  const [guardians, setGuardians] = useState<GuardianRelItem[]>([]);
  const [enrollments, setEnrollments] = useState<EnrollmentItem[]>([]);
  const [documents, setDocuments] = useState<SdmDocumentItem[]>([]);

  const requestIdRef = useRef(0);
  const abortControllerRef = useRef<AbortController | null>(null);
  const hasLoadedOnceRef = useRef(false);

  const loadDetail = useCallback(
    async (isBackgroundRefresh = false) => {
      if (!id) {
        setError('ID siswa tidak valid.');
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
        const res = await fetch(`/api/sdm/detail?scope=siswa&id=${encodeURIComponent(id)}`, {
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
            typeof data.error === 'string' ? data.error : 'Gagal memuat detail siswa.'
          );
        }

        hasLoadedOnceRef.current = true;
        setAuthStatus(null);
        setStudent((data.student as StudentDetailRecord) || null);
        setGuardians(
          Array.isArray(data.guardians) ? (data.guardians as GuardianRelItem[]) : []
        );
        setEnrollments(
          Array.isArray(data.enrollments) ? (data.enrollments as EnrollmentItem[]) : []
        );
        setDocuments(
          Array.isArray(data.documents) ? (data.documents as SdmDocumentItem[]) : []
        );
        if (typeof data.canManage === 'boolean') {
          setServerCanManage(data.canManage);
        }
      } catch (e) {
        if (controller.signal.aborted || reqId !== requestIdRef.current) return;
        setError(e instanceof Error ? e.message : 'Gagal memuat detail siswa.');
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
    const nextPath = id ? `/portal/sdm/siswa/${encodeURIComponent(id)}` : '/portal/sdm/siswa';
    return (
      <div className="max-w-lg mx-auto my-12 bg-white rounded-2xl border border-slate-200 p-6 sm:p-8 text-center space-y-4 shadow-sm">
        <div className="w-12 h-12 rounded-2xl bg-amber-50 text-amber-600 flex items-center justify-center mx-auto">
          <LogIn className="w-6 h-6" />
        </div>
        <div className="space-y-1">
          <h1 className="text-lg font-bold text-slate-900">Sesi Berakhir</h1>
          <p className="text-sm text-slate-500">
            Sesi login Anda telah habis. Silakan masuk kembali untuk melihat detail siswa.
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
            Peran akun Anda tidak memiliki izin untuk melihat halaman Detail Siswa ini.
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
        Memuat detail siswa...
      </div>
    );
  }

  if (error || !student) {
    return (
      <div className="w-full min-w-0 max-w-6xl mx-auto space-y-4">
        <Link
          href="/portal/sdm/siswa"
          className="inline-flex items-center gap-2 text-xs font-semibold text-emerald-700 hover:underline"
        >
          <ArrowLeft className="w-4 h-4" /> Kembali ke Manajemen Siswa
        </Link>
        <div
          role="alert"
          className="p-4 rounded-2xl bg-rose-50 border border-rose-200 text-rose-800 text-sm flex flex-col sm:flex-row sm:items-center justify-between gap-3"
        >
          <div className="flex items-start sm:items-center gap-2 min-w-0">
            <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5 sm:mt-0" />
            <span className="break-words">{error || 'Data siswa tidak ditemukan.'}</span>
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
  const statusStr = student.status || '-';
  const statusBadgeClass = STATUS_BADGES[statusStr] || 'bg-slate-200 text-slate-700';

  return (
    <div className="w-full min-w-0 max-w-6xl mx-auto space-y-5 sm:space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="space-y-1 min-w-0">
          <Link
            href="/portal/sdm/siswa"
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700 hover:underline"
          >
            <ArrowLeft className="w-3.5 h-3.5" /> Kembali ke Manajemen Siswa
          </Link>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-xl sm:text-2xl font-bold text-slate-900 tracking-tight break-words">
              Detail Siswa: {student.full_name || '-'}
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
          <span className={`px-3 py-1 rounded-full text-xs font-bold ${statusBadgeClass}`}>
            Status: {statusStr}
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
            <p className="text-[11px] font-medium text-slate-500 truncate">Relasi Wali</p>
            <p className="text-lg sm:text-xl font-bold text-slate-900 mt-1 tabular-nums">
              {guardians.length}
            </p>
          </div>
          <div className="bg-white rounded-2xl border border-slate-200 p-3 sm:p-4 min-w-0">
            <p className="text-[11px] font-medium text-slate-500 truncate">Riwayat Kelas</p>
            <p className="text-lg sm:text-xl font-bold text-blue-700 mt-1 tabular-nums">
              {enrollments.length}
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
              Data Pribadi &amp; Akademik Siswa
            </h2>
            <dl className="grid grid-cols-1 sm:grid-cols-[152px_1fr] gap-x-3 gap-y-2 text-xs">
              <dt className="text-slate-500">Nama Lengkap</dt>
              <dd className="font-semibold text-slate-900 min-w-0 break-words">
                {student.full_name || '-'}
              </dd>

              <dt className="text-slate-500">NIS / NISN</dt>
              <dd className="text-slate-800 min-w-0 break-words tabular-nums">
                {formatPair(student.nis, student.nisn)}
              </dd>

              <dt className="text-slate-500">NIK / No. KK</dt>
              <dd className="text-slate-800 min-w-0 break-words tabular-nums">
                {formatPair(student.nik, student.kk_number)}
              </dd>

              <dt className="text-slate-500">No. Akta Lahir</dt>
              <dd className="text-slate-800 min-w-0 break-words tabular-nums">
                {student.birth_certificate_number || '-'}
              </dd>

              <dt className="text-slate-500">Tempat, Tgl Lahir</dt>
              <dd className="text-slate-800 min-w-0 break-words">
                {formatPair(student.birth_place, student.birth_date, ', ')}
              </dd>

              <dt className="text-slate-500">Jenis Kelamin / Agama</dt>
              <dd className="text-slate-800">
                {student.gender === 'P' ? 'Perempuan' : student.gender === 'L' ? 'Laki-laki' : '-'}{' '}
                • {student.religion || '-'}
              </dd>

              <dt className="text-slate-500">Asal Sekolah</dt>
              <dd className="text-slate-800 min-w-0 break-words">
                {student.previous_school || '-'}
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

              <dt className="text-slate-500">KIP / KIS / KKS / PKH</dt>
              <dd className="text-slate-800 min-w-0 break-words tabular-nums leading-relaxed">
                KIP: {student.kip_number || '-'} • KIS: {student.kis_number || '-'} • KKS:{' '}
                {student.kks_number || '-'} • PKH: {student.pkh_number || '-'}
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

          <div className="bg-white rounded-2xl border border-slate-200 p-4 sm:p-5 space-y-4 min-w-0">
            <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2 border-b border-slate-100 pb-2.5">
              <HeartHandshake className="w-4 h-4 text-blue-600 shrink-0" />
              Data Orang Tua/Wali &amp; Rombel
            </h2>
            <dl className="grid grid-cols-1 sm:grid-cols-[88px_1fr] gap-x-3 gap-y-2 text-xs">
              <dt className="text-slate-500">Ayah</dt>
              <dd className="text-slate-800 min-w-0 break-words">
                {formatParentPhone(student.father_name, student.father_phone)}
              </dd>

              <dt className="text-slate-500">Ibu</dt>
              <dd className="text-slate-800 min-w-0 break-words">
                {formatParentPhone(student.mother_name, student.mother_phone)}
              </dd>

              <dt className="text-slate-500">Wali</dt>
              <dd className="text-slate-800 min-w-0 break-words">
                {formatParentPhone(student.guardian_name, student.guardian_phone)}
              </dd>
            </dl>

            <div className="space-y-2 pt-3 border-t border-slate-100">
              <p className="text-xs font-semibold text-slate-600">
                Relasi Orang Tua/Wali ({guardians.length})
              </p>
              {guardians.length === 0 ? (
                <p className="text-xs text-slate-400 py-1">
                  Belum ada relasi di Manajemen Orang Tua/Wali.
                </p>
              ) : (
                guardians.map((g) => (
                  <Link
                    key={g.id}
                    href={`/portal/sdm/orang-tua/${g.id}`}
                    className="block p-2.5 rounded-xl bg-slate-50 border border-slate-200/80 text-xs hover:bg-slate-100 transition break-words"
                  >
                    <span className="font-semibold text-slate-900">{g.full_name || '-'}</span> (
                    {g.relationship || '-'}) • {g.phone || '-'}
                  </Link>
                ))
              )}
            </div>

            <div className="space-y-2 pt-3 border-t border-slate-100">
              <p className="text-xs font-semibold text-slate-600">
                Riwayat Kelas ({enrollments.length})
              </p>
              {enrollments.length === 0 ? (
                <p className="text-xs text-slate-400 py-1">Belum terdaftar di rombel kelas.</p>
              ) : (
                enrollments.map((en) => (
                  <div
                    key={en.id}
                    className="p-2.5 rounded-xl bg-slate-50 border border-slate-200/80 text-xs break-words"
                  >
                    Kelas <strong>{en.classroom?.name || '-'}</strong> • TA{' '}
                    {en.academic_year?.name || '-'}
                  </div>
                ))
              )}
            </div>
          </div>
        </div>

        <SdmDocumentSection
          entityType="SISWA"
          entityId={id}
          documentOptions={SISWA_DOC_OPTIONS}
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
