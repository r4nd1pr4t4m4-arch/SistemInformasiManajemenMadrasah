'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  GraduationCap,
  Link2,
  Loader2,
  RefreshCw,
  Save,
  Search,
  ShieldAlert,
  X,
} from 'lucide-react';
import { PERMISSIONS } from '@/lib/auth/rbac';
import { usePortalSession } from '@/lib/hooks/use-portal-session';
import { PermissionDeniedState, SessionExpiredModal } from '@/components/ui/state-views';
import {
  ACTIVITY_LABELS as SHARED_ACTIVITY_LABELS,
  getActivitiesForEducationLevel,
  type AlumniActivityType,
} from '@/lib/alumni/education-level';
import { AlumniHistoryModal } from '@/components/portal/sdm/alumni/alumni-history-modal';
import { AlumniBoardSection } from '@/components/portal/sdm/alumni/alumni-board-section';
import { AlumniMyGraduationDocsSection } from '@/components/portal/sdm/alumni/alumni-my-graduation-docs-section';

interface AlumniRow {
  id: string;
  full_name: string;
  graduation_year: number;
  current_activity: string;
  institution_or_company: string | null;
  major_or_position: string | null;
  city?: string | null;
  testimonial?: string | null;
}

interface ToastState {
  type: 'success' | 'error';
  message: string;
}

type AlumniActivity = AlumniActivityType;

const ACTIVITY_LABELS = SHARED_ACTIVITY_LABELS;

class HttpStatusError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export default function AlumniPage() {
  const { roles, hasPermission } = usePortalSession();
  const canSubmit = hasPermission(PERMISSIONS.ALUMNI_SUBMIT);
  const isAlumniRole = roles.includes('ALUMNI');
  const canClaimProfile =
    isAlumniRole || roles.includes('SUPERADMIN') || roles.includes('OPERATOR');
  const [docsRefreshKey, setDocsRefreshKey] = useState(0);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [claiming, setClaiming] = useState(false);
  const [educationLevel, setEducationLevel] = useState<string>('MA');
  const [claimForm, setClaimForm] = useState({
    nisn: '',
    graduation_year: String(new Date().getFullYear()),
  });
  const [historyTarget, setHistoryTarget] = useState<AlumniRow | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [sessionExpired, setSessionExpired] = useState(false);
  const [permissionDenied, setPermissionDenied] = useState(false);
  const [toast, setToast] = useState<ToastState | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const refreshAbortRef = useRef<AbortController | null>(null);

  const [alumni, setAlumni] = useState<AlumniRow[]>([]);
  const [alumniSearch, setAlumniSearch] = useState('');
  const [activityFilter, setActivityFilter] = useState<'ALL' | AlumniActivity>('ALL');

  const [alumniForm, setAlumniForm] = useState(() => ({
    full_name: '',
    graduation_year: new Date().getFullYear(),
    current_activity: 'KULIAH' as AlumniActivity,
    institution_or_company: '',
    major_or_position: '',
    city: '',
    testimonial: '',
  }));

  const dismissToast = useCallback(() => {
    if (toastTimerRef.current) {
      clearTimeout(toastTimerRef.current);
      toastTimerRef.current = null;
    }
    setToast(null);
  }, []);

  const showToast = useCallback((message: string, type: 'success' | 'error' = 'success') => {
    if (toastTimerRef.current) {
      clearTimeout(toastTimerRef.current);
    }
    setToast({ type, message });
    toastTimerRef.current = setTimeout(() => {
      setToast(null);
    }, 4500);
  }, []);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) {
        clearTimeout(toastTimerRef.current);
      }
      refreshAbortRef.current?.abort();
    };
  }, []);

  const fetchAlumniData = useCallback(async (signal?: AbortSignal) => {
    const res = await fetch('/api/layanan/alumni', { cache: 'no-store', signal });
    const data = await res.json().catch(() => null);
    if (res.status === 401) {
      throw new HttpStatusError(401, data?.error || 'Sesi Anda telah berakhir. Silakan masuk kembali.');
    }
    if (res.status === 403) {
      throw new HttpStatusError(403, data?.error || 'Anda tidak memiliki izin mengakses halaman alumni.');
    }
    if (!res.ok || !data) {
      throw new Error(data?.error || 'Gagal memuat data tracer study alumni dari server.');
    }
    if (data.educationLevel) {
      const lvl = String(data.educationLevel);
      setEducationLevel(lvl);
      const acts = getActivitiesForEducationLevel(lvl);
      setAlumniForm((prev) =>
        acts.includes(prev.current_activity)
          ? prev
          : { ...prev, current_activity: acts[0] || 'KULIAH' }
      );
    }
    return (data.alumni || []) as AlumniRow[];
  }, []);

  async function handleClaimProfile(e: React.FormEvent) {
    e.preventDefault();
    if (!canClaimProfile || claiming) return;
    setClaiming(true);
    try {
      const res = await fetch('/api/layanan/alumni/claim', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          nisn: claimForm.nisn.trim(),
          graduation_year: Number(claimForm.graduation_year),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.status === 401) {
        setSessionExpired(true);
        return;
      }
      if (!res.ok) {
        showToast(data?.error || 'Gagal mengklaim profil alumni.', 'error');
      } else {
        showToast(data?.message || 'Profil alumni berhasil diklaim.');
        setClaimForm({ nisn: '', graduation_year: String(new Date().getFullYear()) });
        setDocsRefreshKey((k) => k + 1);
        await loadData('refresh');
      }
    } catch {
      showToast('Gagal terhubung ke server saat mengklaim profil.', 'error');
    } finally {
      setClaiming(false);
    }
  }

  const loadData = useCallback(
    async (mode: 'initial' | 'refresh' = 'refresh') => {
      refreshAbortRef.current?.abort();
      const controller = new AbortController();
      refreshAbortRef.current = controller;

      if (mode === 'refresh') setRefreshing(true);
      try {
        const list = await fetchAlumniData(controller.signal);
        if (!controller.signal.aborted) {
          setAlumni(list);
          setLoadError(null);
          setPermissionDenied(false);
        }
      } catch (err) {
        if (controller.signal.aborted) return;
        if (err instanceof HttpStatusError) {
          if (err.status === 401) {
            setSessionExpired(true);
            if (mode === 'initial') setLoadError(err.message);
            return;
          }
          if (err.status === 403) {
            setPermissionDenied(true);
            return;
          }
        }
        const message =
          err instanceof Error ? err.message : 'Terjadi kesalahan saat memuat data alumni.';
        if (mode === 'initial') {
          setLoadError(message);
        } else {
          showToast(message, 'error');
        }
      } finally {
        if (!controller.signal.aborted) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [fetchAlumniData, showToast]
  );

  useEffect(() => {
    const controller = new AbortController();
    (async () => {
      try {
        const list = await fetchAlumniData(controller.signal);
        if (!controller.signal.aborted) {
          setAlumni(list);
          setLoadError(null);
          setPermissionDenied(false);
        }
      } catch (err) {
        if (controller.signal.aborted) return;
        if (err instanceof HttpStatusError) {
          if (err.status === 401) {
            setSessionExpired(true);
            setLoadError(err.message);
            return;
          }
          if (err.status === 403) {
            setPermissionDenied(true);
            return;
          }
        }
        setLoadError(
          err instanceof Error ? err.message : 'Terjadi kesalahan saat memuat data alumni.'
        );
      } finally {
        if (!controller.signal.aborted) {
          setLoading(false);
        }
      }
    })();
    return () => {
      controller.abort();
    };
  }, [fetchAlumniData]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!canSubmit || submitting) return;

    const fullName = alumniForm.full_name.trim();
    if (fullName.length < 2) {
      showToast('Nama lengkap alumni minimal 2 karakter.', 'error');
      return;
    }
    if (
      !Number.isInteger(alumniForm.graduation_year) ||
      alumniForm.graduation_year < 1980 ||
      alumniForm.graduation_year > 2100
    ) {
      showToast('Tahun kelulusan harus antara 1980 sampai 2100.', 'error');
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch('/api/layanan/alumni', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          full_name: fullName,
          graduation_year: alumniForm.graduation_year,
          current_activity: alumniForm.current_activity,
          institution_or_company: alumniForm.institution_or_company.trim() || null,
          major_or_position: alumniForm.major_or_position.trim() || null,
          city: alumniForm.city.trim() || null,
          testimonial: alumniForm.testimonial.trim() || null,
        }),
      });
      const data = await res.json().catch(() => null);
      if (res.status === 401) {
        setSessionExpired(true);
        return;
      }
      if (!res.ok) {
        showToast(data?.error || 'Gagal menyimpan data alumni.', 'error');
        return;
      }
      showToast('Data tracer study alumni berhasil disimpan.', 'success');
      setAlumniForm((prev) => ({
        ...prev,
        full_name: '',
        institution_or_company: '',
        major_or_position: '',
        city: '',
        testimonial: '',
      }));
      await loadData('refresh');
    } catch {
      showToast('Koneksi ke server terputus. Silakan coba lagi.', 'error');
    } finally {
      setSubmitting(false);
    }
  }

  const alumniSummary = useMemo(() => {
    let kuliah = 0;
    let bekerja = 0;
    for (const a of alumni) {
      if (a.current_activity === 'KULIAH') kuliah += 1;
      else if (a.current_activity === 'BEKERJA') bekerja += 1;
    }
    return { kuliah, bekerja };
  }, [alumni]);

  const filteredAlumni = useMemo(() => {
    const q = alumniSearch.trim().toLowerCase();
    return alumni.filter((a) => {
      if (activityFilter !== 'ALL' && a.current_activity !== activityFilter) return false;
      if (q) {
        const haystack = `${a.full_name} ${a.graduation_year} ${a.institution_or_company || ''} ${
          a.major_or_position || ''
        } ${a.city || ''}`.toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      return true;
    });
  }, [activityFilter, alumni, alumniSearch]);

  if (loading) {
    return (
      <div className="max-w-7xl mx-auto glass-card rounded-3xl p-10 text-center text-sm text-slate-500 flex items-center justify-center gap-2">
        <Loader2 className="w-4 h-4 animate-spin text-emerald-600" />
        <span>Memuat Tracer Study Alumni...</span>
      </div>
    );
  }

  if (permissionDenied) {
    return (
      <div className="max-w-3xl mx-auto">
        <PermissionDeniedState
          title="Akses Tracer Study Alumni Dibatasi"
          description="Peran akun Anda tidak memiliki izin untuk mengakses halaman Alumni ini."
        />
      </div>
    );
  }

  if (loadError) {
    return (
      <>
        <div className="max-w-3xl mx-auto glass-card rounded-3xl p-8 text-center space-y-4">
          <div className="w-12 h-12 rounded-2xl bg-rose-50 text-rose-600 flex items-center justify-center mx-auto">
            <AlertCircle className="w-6 h-6" />
          </div>
          <div className="space-y-1">
            <h1 className="text-base font-bold text-slate-900">Gagal Memuat Tracer Study Alumni</h1>
            <p className="text-xs text-slate-500">{loadError}</p>
          </div>
          <button
            type="button"
            onClick={() => void loadData('refresh')}
            disabled={refreshing}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-slate-900 hover:bg-emerald-700 text-white text-xs font-semibold transition disabled:opacity-60"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            Muat Ulang
          </button>
        </div>
        <SessionExpiredModal open={sessionExpired} loginHref="/login?next=/portal/layanan/alumni" />
      </>
    );
  }

  return (
    <div className="max-w-7xl mx-auto space-y-6">
      {toast && (
        <div
          role={toast.type === 'error' ? 'alert' : 'status'}
          aria-live="polite"
          className={`fixed top-20 right-4 sm:right-6 z-[60] max-w-sm sm:max-w-md w-[calc(100vw-2rem)] p-3.5 sm:p-4 rounded-2xl border text-xs font-medium flex items-start gap-2.5 shadow-xl backdrop-blur-md transition-all ${
            toast.type === 'error'
              ? 'bg-rose-50/95 border-rose-200 text-rose-950'
              : 'bg-emerald-50/95 border-emerald-200 text-emerald-950'
          }`}
        >
          {toast.type === 'error' ? (
            <AlertCircle className="w-4 h-4 shrink-0 text-rose-600 mt-0.5" />
          ) : (
            <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600 mt-0.5" />
          )}
          <span className="min-w-0 flex-1 break-words">{toast.message}</span>
          <button
            type="button"
            onClick={dismissToast}
            aria-label="Tutup notifikasi"
            className="shrink-0 p-1 rounded-lg hover:bg-black/5 text-current opacity-70 hover:opacity-100 transition"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      <div className="glass-card rounded-3xl p-5 sm:p-6 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div className="space-y-1 min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <h1 className="text-base sm:text-lg font-bold text-slate-900 flex items-center gap-2">
              <GraduationCap className="w-5 h-5 text-emerald-700 shrink-0" />
              <span>Tracer Study &amp; Sebaran Alumni</span>
            </h1>
            {!canSubmit && (
              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-amber-50 border border-amber-200 text-amber-800 text-[11px] font-semibold">
                <ShieldAlert className="w-3 h-3" /> Mode Lihat Saja
              </span>
            )}
          </div>
          <p className="text-xs text-slate-500">
            Pantau dan perbarui data aktivitas lulusan di perguruan tinggi, dunia kerja, pesantren,
            maupun wirausaha.
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap shrink-0">
          <div className="px-3 py-1.5 rounded-xl bg-emerald-50 border border-emerald-200/80 text-[11px]">
            <span className="text-slate-500">Kuliah: </span>
            <span className="font-bold text-emerald-800">{alumniSummary.kuliah}</span>
          </div>
          <div className="px-3 py-1.5 rounded-xl bg-sky-50 border border-sky-200/80 text-[11px]">
            <span className="text-slate-500">Bekerja: </span>
            <span className="font-bold text-sky-800">{alumniSummary.bekerja}</span>
          </div>
          <button
            type="button"
            onClick={() => {
              setDocsRefreshKey((k) => k + 1);
              void loadData('refresh');
            }}
            disabled={refreshing || submitting}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold transition disabled:opacity-60"
            title="Muat ulang data alumni"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            <span className="hidden sm:inline">Segarkan</span>
          </button>
        </div>
      </div>

      <AlumniMyGraduationDocsSection
        isAlumniRole={isAlumniRole}
        refreshKey={docsRefreshKey}
        onAuthError={(status) => {
          if (status === 401) setSessionExpired(true);
        }}
      />

      {canClaimProfile && (
        <form
          onSubmit={handleClaimProfile}
          className="glass-card rounded-2xl p-4 sm:p-5 flex flex-col sm:flex-row sm:items-end gap-3 border border-sky-200/80 bg-sky-50/40"
        >
          <div className="flex-1 min-w-0 space-y-1">
            <p className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
              <Link2 className="w-3.5 h-3.5 text-sky-600" />
              Klaim Profil Alumni Mandiri
            </p>
            <p className="text-[11px] text-slate-600">
              Masukkan NISN dan Tahun Lulus untuk menautkan data lulusan ke akun Anda agar dapat memperbarui riwayat studi/karir secara mandiri.
            </p>
          </div>
          <div className="flex flex-wrap sm:flex-nowrap items-center gap-2 shrink-0">
            <input
              aria-label="NISN (10 digit)"
              required
              minLength={8}
              disabled={claiming}
              value={claimForm.nisn}
              onChange={(e) =>
                setClaimForm({ ...claimForm, nisn: e.target.value.replace(/\D/g, '').slice(0, 10) })
              }
              placeholder="NISN (10 digit)"
              className="w-36 min-h-[38px] rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-mono disabled:bg-slate-100"
            />
            <input
              aria-label="Tahun Lulus"
              required
              type="number"
              min={1980}
              max={2100}
              disabled={claiming}
              value={claimForm.graduation_year}
              onChange={(e) => setClaimForm({ ...claimForm, graduation_year: e.target.value })}
              placeholder="Tahun Lulus"
              className="w-24 min-h-[38px] rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-mono disabled:bg-slate-100"
            />
            <button
              type="submit"
              disabled={claiming}
              className="min-h-[38px] inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-sky-600 hover:bg-sky-700 disabled:opacity-50 text-white text-xs font-semibold transition"
            >
              {claiming && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              Klaim Profil
            </button>
          </div>
        </form>
      )}

      <div className="grid lg:grid-cols-12 gap-6 items-start">
        {canSubmit && (
          <form
            onSubmit={handleSubmit}
            className="lg:col-span-5 glass-card rounded-3xl p-5 sm:p-6 space-y-3.5"
          >
            <div className="space-y-0.5">
              <h2 className="text-sm font-bold text-slate-900">Input Tracer Study Alumni</h2>
              <p className="text-[11px] text-slate-500">
                Catat data kelulusan dan aktivitas terkini alumni.
              </p>
            </div>

            <div className="space-y-1">
              <label
                htmlFor="alumni-full-name"
                className="block text-[11px] font-semibold text-slate-700"
              >
                Nama Lengkap Alumni
              </label>
              <input
                id="alumni-full-name"
                required
                minLength={2}
                disabled={submitting}
                placeholder="Nama Lengkap Alumni"
                value={alumniForm.full_name}
                onChange={(e) => setAlumniForm({ ...alumniForm, full_name: e.target.value })}
                className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-600 disabled:bg-slate-100"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1">
                <label
                  htmlFor="alumni-grad-year"
                  className="block text-[11px] font-semibold text-slate-700"
                >
                  Tahun Lulus
                </label>
                <input
                  id="alumni-grad-year"
                  type="number"
                  min={1980}
                  max={2100}
                  required
                  disabled={submitting}
                  value={alumniForm.graduation_year}
                  onChange={(e) => {
                    const val = Number(e.target.value);
                    setAlumniForm({
                      ...alumniForm,
                      graduation_year: Number.isFinite(val) ? val : new Date().getFullYear(),
                    });
                  }}
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-mono text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-600 disabled:bg-slate-100"
                />
              </div>

              <div className="space-y-1">
                <label
                  htmlFor="alumni-activity"
                  className="block text-[11px] font-semibold text-slate-700"
                >
                  Aktivitas Saat Ini
                </label>
                <select
                  id="alumni-activity"
                  disabled={submitting}
                  value={alumniForm.current_activity}
                  onChange={(e) =>
                    setAlumniForm({
                      ...alumniForm,
                      current_activity: e.target.value as AlumniActivity,
                    })
                  }
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-600 disabled:bg-slate-100"
                >
                  {getActivitiesForEducationLevel(educationLevel).map((act) => (
                    <option key={act} value={act}>
                      {ACTIVITY_LABELS[act]}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="space-y-1">
              <label
                htmlFor="alumni-institution"
                className="block text-[11px] font-semibold text-slate-700"
              >
                Kampus / Perusahaan / Instansi (Opsional)
              </label>
              <input
                id="alumni-institution"
                disabled={submitting}
                placeholder="Kampus / Perusahaan / Instansi"
                value={alumniForm.institution_or_company}
                onChange={(e) =>
                  setAlumniForm({ ...alumniForm, institution_or_company: e.target.value })
                }
                className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-600 disabled:bg-slate-100"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1">
                <label
                  htmlFor="alumni-major"
                  className="block text-[11px] font-semibold text-slate-700"
                >
                  Jurusan / Jabatan (Opsional)
                </label>
                <input
                  id="alumni-major"
                  disabled={submitting}
                  placeholder="Jurusan / Jabatan"
                  value={alumniForm.major_or_position}
                  onChange={(e) =>
                    setAlumniForm({ ...alumniForm, major_or_position: e.target.value })
                  }
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-600 disabled:bg-slate-100"
                />
              </div>

              <div className="space-y-1">
                <label
                  htmlFor="alumni-city"
                  className="block text-[11px] font-semibold text-slate-700"
                >
                  Kota Domisili (Opsional)
                </label>
                <input
                  id="alumni-city"
                  disabled={submitting}
                  placeholder="mis. Surabaya"
                  value={alumniForm.city}
                  onChange={(e) => setAlumniForm({ ...alumniForm, city: e.target.value })}
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-600 disabled:bg-slate-100"
                />
              </div>
            </div>

            <div className="space-y-1">
              <label
                htmlFor="alumni-testimonial"
                className="block text-[11px] font-semibold text-slate-700"
              >
                Testimoni / Pesan Singkat (Opsional)
              </label>
              <textarea
                id="alumni-testimonial"
                rows={2}
                disabled={submitting}
                placeholder="Pesan atau kesan untuk almamater"
                value={alumniForm.testimonial}
                onChange={(e) => setAlumniForm({ ...alumniForm, testimonial: e.target.value })}
                className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-600 disabled:bg-slate-100"
              />
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="w-full inline-flex items-center justify-center gap-2 bg-emerald-600 hover:bg-emerald-700 text-white font-semibold py-2.5 px-4 rounded-xl text-xs transition disabled:opacity-60"
            >
              {submitting ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Save className="w-3.5 h-3.5" />
              )}
              <span>Simpan Data Alumni</span>
            </button>
          </form>
        )}

        <div
          className={`${
            canSubmit ? 'lg:col-span-7' : 'lg:col-span-12'
          } glass-card rounded-3xl p-5 sm:p-6 space-y-4`}
        >
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <h2 className="text-sm sm:text-base font-bold text-slate-900">
              Sebaran Alumni ({filteredAlumni.length})
            </h2>

            <div className="flex items-center gap-1.5 flex-wrap">
              <button
                type="button"
                aria-pressed={activityFilter === 'ALL'}
                onClick={() => setActivityFilter('ALL')}
                className={`min-h-[34px] px-3 py-1.5 rounded-lg text-[11px] font-semibold transition ${
                  activityFilter === 'ALL'
                    ? 'bg-slate-900 text-white'
                    : 'bg-slate-100 hover:bg-slate-200 text-slate-700'
                }`}
              >
                Semua
              </button>
              {(Object.entries(ACTIVITY_LABELS) as Array<[AlumniActivity, string]>).map(
                ([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    aria-pressed={activityFilter === key}
                    onClick={() => setActivityFilter(key)}
                    className={`min-h-[34px] px-3 py-1.5 rounded-lg text-[11px] font-semibold transition ${
                      activityFilter === key
                        ? 'bg-slate-900 text-white'
                        : 'bg-slate-100 hover:bg-slate-200 text-slate-700'
                    }`}
                  >
                    {label}
                  </button>
                )
              )}
            </div>
          </div>

          <div className="relative">
            <label htmlFor="alumni-search" className="sr-only">
              Cari data alumni
            </label>
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              id="alumni-search"
              type="search"
              value={alumniSearch}
              onChange={(e) => setAlumniSearch(e.target.value)}
              placeholder="Cari nama alumni, angkatan, kampus/perusahaan, atau kota..."
              className="w-full rounded-xl border border-slate-300 bg-white pl-8 pr-3 py-2 text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-600"
            />
          </div>

          {filteredAlumni.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-slate-300 p-8 text-center space-y-1">
              <p className="text-xs font-semibold text-slate-700">
                {alumni.length === 0
                  ? 'Belum ada data tracer study alumni.'
                  : 'Tidak ada data alumni yang cocok dengan filter pencarian.'}
              </p>
              {(alumniSearch || activityFilter !== 'ALL') && (
                <button
                  type="button"
                  onClick={() => {
                    setAlumniSearch('');
                    setActivityFilter('ALL');
                  }}
                  className="text-[11px] font-semibold text-emerald-700 hover:underline"
                >
                  Reset pencarian &amp; filter
                </button>
              )}
            </div>
          ) : (
            <div className="space-y-2.5 max-h-[36rem] overflow-y-auto pr-0.5">
              {filteredAlumni.map((a) => {
                const activityLabel =
                  a.current_activity in ACTIVITY_LABELS
                    ? ACTIVITY_LABELS[a.current_activity as AlumniActivity]
                    : a.current_activity;
                return (
                  <div
                    key={a.id}
                    className="modular-card rounded-xl p-3.5 flex flex-col sm:flex-row sm:items-start sm:justify-between gap-2.5 text-xs"
                  >
                    <div className="min-w-0 space-y-0.5">
                      <p className="font-bold text-slate-900 break-words">
                        {a.full_name}{' '}
                        <span className="font-medium text-slate-500">
                          (Angkatan {a.graduation_year})
                        </span>
                      </p>
                      <p className="text-[11px] text-slate-500 break-words">
                        {a.institution_or_company || '-'} • {a.major_or_position || '-'}
                        {a.city ? ` • ${a.city}` : ''}
                      </p>
                      {a.testimonial && (
                        <p className="text-[11px] italic text-slate-600 break-words pt-0.5">
                          &ldquo;{a.testimonial}&rdquo;
                        </p>
                      )}
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0 self-start">
                      <button
                        type="button"
                        onClick={() => setHistoryTarget(a)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-sky-50 border border-sky-200/80 text-sky-700 hover:bg-sky-100 font-semibold text-[11px] transition"
                        title="Lihat & kelola riwayat multi-tahap"
                      >
                        <Clock className="w-3 h-3" />
                        Riwayat
                      </button>
                      <span className="px-2.5 py-0.5 rounded-full bg-emerald-50 border border-emerald-200/80 text-emerald-700 font-semibold text-[11px]">
                        {activityLabel}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      <AlumniBoardSection
        canSubmitBoard={canSubmit}
        onAuthError={(status) => {
          if (status === 401) setSessionExpired(true);
        }}
      />

      {historyTarget && (
        <AlumniHistoryModal
          tracerId={historyTarget.id}
          alumniName={historyTarget.full_name}
          canEdit={canSubmit}
          onClose={() => setHistoryTarget(null)}
          onUpdated={() => void loadData('refresh')}
          onAuthError={(status) => {
            if (status === 401) setSessionExpired(true);
          }}
        />
      )}

      <SessionExpiredModal open={sessionExpired} loginHref="/login?next=/portal/layanan/alumni" />
    </div>
  );
}
