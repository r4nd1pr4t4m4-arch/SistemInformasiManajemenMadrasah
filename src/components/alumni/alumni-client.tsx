'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import Link from 'next/link';
import {
  AlertCircle,
  Calendar,
  CheckCircle2,
  ExternalLink,
  Loader2,
  MapPin,
  Megaphone,
  Newspaper,
  Search,
  Send,
  X,
} from 'lucide-react';
import {
  BOARD_CATEGORY_LABELS,
  type AlumniBoardPost,
} from '@/components/portal/sdm/alumni/alumni-board-section';
import {
  SmartCaptchaBadge,
  SmartCaptchaMount,
  useSmartCaptcha,
} from '@/components/security/smart-captcha';
import { PublicAlumniDocsSection } from '@/components/alumni/public-alumni-docs-section';
import { EmptyState, ErrorState } from '@/components/ui/state-views';
import {
  ACTIVITY_LABELS,
  ALL_ENTRY_PATHWAYS,
  ENTRY_PATHWAY_LABELS,
  getActivitiesForEducationLevel,
  getActivityFieldLabels,
} from '@/lib/alumni/education-level';

interface AlumniPublicRow {
  id: string;
  full_name: string;
  graduation_year: number;
  current_activity: string;
  institution_or_company: string | null;
  major_or_position: string | null;
  entry_pathway?: string | null;
  city: string | null;
  testimonial: string | null;
  featured_post_slug?: string | null;
  featured_post_title?: string | null;
}

const INPUT_CLASS =
  'w-full min-h-[42px] rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 placeholder:text-slate-400 transition focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-600 disabled:bg-slate-100';

const ALUMNI_PAGE_SIZE = 15;

export function AlumniClient() {
  const captcha = useSmartCaptcha(true, { action: 'alumni' });
  const currentYear = new Date().getFullYear();

  const [loading, setLoading] = useState(true);
  const [fetchError, setFetchError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const [educationLevel, setEducationLevel] = useState<string>('MA');
  const [stats, setStats] = useState({
    total: 0,
    continuingRate: 0,
    byActivity: {} as Record<string, number>,
  });
  const [byYear, setByYear] = useState<Array<{ year: number; count: number }>>([]);
  const [alumni, setAlumni] = useState<AlumniPublicRow[]>([]);
  const [boardPosts, setBoardPosts] = useState<AlumniBoardPost[]>([]);
  const [boardCategoryFilter, setBoardCategoryFilter] = useState<string>('ALL');

  const [alumniSearch, setAlumniSearch] = useState('');
  const [activityFilter, setActivityFilter] = useState('ALL');
  const [visibleCount, setVisibleCount] = useState(ALUMNI_PAGE_SIZE);

  const [form, setForm] = useState({
    full_name: '',
    nisn: '',
    graduation_year: String(currentYear),
    current_activity: 'KULIAH',
    institution_or_company: '',
    major_or_position: '',
    entry_pathway: '',
    city: '',
    testimonial: '',
    is_public_consent: true,
    feedback_rating: '',
  });

  const abortRef = useRef<AbortController | null>(null);

  const loadData = useCallback(async () => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setLoading(true);
    setFetchError(null);
    try {
      const res = await fetch('/api/public/alumni', {
        cache: 'no-store',
        signal: controller.signal,
      });
      const data = await res.json().catch(() => null);
      if (controller.signal.aborted) return;
      if (!res.ok || !data) {
        throw new Error(data?.error || 'Gagal memuat data sebaran alumni.');
      }
      if (data.educationLevel) {
        const lvl = String(data.educationLevel);
        setEducationLevel(lvl);
        const acts = getActivitiesForEducationLevel(lvl);
        setForm((prev) =>
          acts.includes(prev.current_activity as never)
            ? prev
            : { ...prev, current_activity: acts[0] || 'KULIAH' }
        );
      }
      if (data.stats) setStats(data.stats);
      setByYear(Array.isArray(data.byYear) ? data.byYear : []);
      setAlumni(Array.isArray(data.alumni) ? data.alumni : []);
      setBoardPosts(Array.isArray(data.boardPosts) ? data.boardPosts : []);
    } catch (err) {
      if ((err as { name?: string })?.name === 'AbortError') return;
      setFetchError(
        err instanceof Error ? err.message : 'Tidak dapat terhubung ke server Tracer Study.'
      );
    } finally {
      if (abortRef.current === controller) {
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadData();
    }, 0);
    return () => {
      window.clearTimeout(timer);
      abortRef.current?.abort();
    };
  }, [loadData]);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (submitting) return;
    setFeedback(null);

    const trimmedName = form.full_name.trim();
    const cleanNisn = form.nisn.trim();
    const parsedYear = Number.parseInt(form.graduation_year, 10);
    if (trimmedName.length < 2) {
      setFeedback({ type: 'err', text: 'Nama lengkap alumni minimal 2 karakter.' });
      return;
    }
    if (cleanNisn.length > 0 && cleanNisn.length !== 10) {
      setFeedback({ type: 'err', text: 'NISN harus tepat 10 digit angka (atau kosongkan jika lupa).' });
      return;
    }
    if (!Number.isInteger(parsedYear) || parsedYear < 1980 || parsedYear > currentYear + 1) {
      setFeedback({
        type: 'err',
        text: `Tahun lulus harus di antara 1980 hingga ${currentYear + 1}.`,
      });
      return;
    }

    setSubmitting(true);
    try {
      const captchaPayload = await captcha.executeCaptcha();
      const res = await fetch('/api/public/alumni', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          full_name: trimmedName,
          nisn: form.nisn.trim(),
          graduation_year: parsedYear,
          current_activity: form.current_activity,
          institution_or_company: form.institution_or_company.trim(),
          major_or_position: form.major_or_position.trim(),
          entry_pathway: form.entry_pathway || null,
          city: form.city.trim(),
          testimonial: form.testimonial.trim(),
          is_public_consent: form.is_public_consent,
          feedback_rating: form.feedback_rating ? Number(form.feedback_rating) : null,
          captcha: captchaPayload,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (data.turnstileUnavailable) captcha.forceLocalFallback();
        setFeedback({
          type: 'err',
          text:
            data.error ||
            (res.status === 429
              ? 'Terlalu banyak pengiriman Tracer Study. Silakan tunggu beberapa menit.'
              : 'Gagal mengirim Tracer Study.'),
        });
      } else {
        setFeedback({ type: 'ok', text: data.message || 'Data Tracer Study berhasil disimpan!' });
        const defaultActivity =
          getActivitiesForEducationLevel(educationLevel)[0] || 'KULIAH';
        setForm({
          full_name: '',
          nisn: '',
          graduation_year: String(currentYear),
          current_activity: defaultActivity,
          institution_or_company: '',
          major_or_position: '',
          entry_pathway: '',
          city: '',
          testimonial: '',
          is_public_consent: true,
          feedback_rating: '',
        });
        await loadData();
      }
    } catch {
      setFeedback({ type: 'err', text: 'Gagal terhubung ke server.' });
    } finally {
      setSubmitting(false);
    }
  }

  const filteredAlumni = useMemo(() => {
    const q = alumniSearch.trim().toLowerCase();
    return alumni.filter((a) => {
      if (activityFilter !== 'ALL' && a.current_activity !== activityFilter) return false;
      if (!q) return true;
      return (
        (a.full_name || '').toLowerCase().includes(q) ||
        (a.institution_or_company || '').toLowerCase().includes(q) ||
        (a.major_or_position || '').toLowerCase().includes(q) ||
        (a.city || '').toLowerCase().includes(q) ||
        String(a.graduation_year || '').includes(q)
      );
    });
  }, [alumni, alumniSearch, activityFilter]);

  const displayedAlumni = filteredAlumni.slice(0, visibleCount);
  const hasMoreAlumni = visibleCount < filteredAlumni.length;

  const allowedActivities = useMemo(
    () => getActivitiesForEducationLevel(educationLevel),
    [educationLevel]
  );
  const fieldLabels = useMemo(() => getActivityFieldLabels(educationLevel), [educationLevel]);

  const BAR_COLORS = [
    'bg-emerald-500',
    'bg-sky-500',
    'bg-amber-500',
    'bg-indigo-500',
    'bg-violet-500',
    'bg-slate-400',
  ];
  const activityBars = allowedActivities.slice(0, 6).map((act, idx) => ({
    label: ACTIVITY_LABELS[act],
    count: stats.byActivity?.[act] ?? 0,
    color: BAR_COLORS[idx % BAR_COLORS.length],
  }));

  return (
    <div className="max-w-6xl mx-auto py-6 sm:py-10 px-4 sm:px-6 space-y-6 sm:space-y-8 overflow-x-clip">
      <div className="glass-card rounded-3xl p-5 sm:p-8 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3">
          <div className="space-y-1.5">
            <h1 className="text-2xl sm:text-3xl font-extrabold text-slate-900 [overflow-wrap:anywhere]">
              Sebaran Lulusan &amp; Tracer Study Alumni
            </h1>
            <p className="text-xs sm:text-sm text-slate-600 max-w-2xl leading-relaxed">
              Data sebaran alumni di perguruan tinggi, dunia kerja, pesantren, dan wirausaha. Alumni
              dapat mengisi pendataan maupun mengunduh dokumen kelulusan secara mandiri tanpa perlu login.
            </p>
          </div>
          <a
            href="#dokumen-kelulusan"
            className="shrink-0 inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold shadow-xs transition"
          >
            Unduh Dokumen Kelulusan
          </a>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-6 pt-2">
          <div className="space-y-3 min-w-0">
            <h2 className="text-sm font-bold text-slate-900 flex flex-wrap items-center gap-2">
              <span>
                Distribusi Aktivitas Lulusan ({stats.total.toLocaleString('id-ID')} Alumni Terdata)
              </span>
              {stats.total > 0 && (
                <span className="px-2.5 py-0.5 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-700 text-[11px] font-bold">
                  Angka Melanjutkan: {stats.continuingRate}%
                </span>
              )}
            </h2>
            <div className="space-y-2.5 text-xs">
              {activityBars.map((bar) => {
                const pct = stats.total > 0 ? Math.round((bar.count / stats.total) * 100) : 0;
                return (
                  <div key={bar.label} className="space-y-1">
                    <div className="flex justify-between font-semibold text-slate-700 tabular-nums">
                      <span>{bar.label}</span>
                      <span>
                        {bar.count.toLocaleString('id-ID')} ({pct}%)
                      </span>
                    </div>
                    <div
                      role="progressbar"
                      aria-label={bar.label}
                      aria-valuenow={pct}
                      aria-valuemin={0}
                      aria-valuemax={100}
                      className="w-full h-2.5 rounded-full bg-slate-100 overflow-hidden"
                    >
                      <div
                        className={`h-full rounded-full transition-all duration-300 ${bar.color}`}
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="space-y-3 min-w-0">
            <h2 className="text-sm font-bold text-slate-900">Sebaran per Angkatan Lulus</h2>
            {byYear.length === 0 ? (
              <p className="text-xs text-slate-500">Belum ada data angkatan.</p>
            ) : (
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                {byYear.map((y) => (
                  <div key={y.year} className="modular-card rounded-2xl p-3 text-center">
                    <p className="text-[11px] text-slate-500 font-semibold">Angkatan {y.year}</p>
                    <p className="text-lg font-black text-emerald-700 tabular-nums">
                      {y.count.toLocaleString('id-ID')}
                    </p>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Akses & Unduh Dokumen Kelulusan Alumni (Tanpa Login + Verifikasi) */}
      <PublicAlumniDocsSection />

      {/* Form Tracer Study Mandiri & Daftar Alumni */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <form
          onSubmit={handleSubmit}
          className="lg:col-span-6 glass-card rounded-3xl p-5 sm:p-6 space-y-4"
        >
          <div>
            <h2 className="text-base font-bold text-slate-900">Isi Tracer Study Mandiri</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Bantu lembaga memperbarui data akreditasi &amp; jejaring alumni.
            </p>
          </div>
          {feedback && (
            <div
              role={feedback.type === 'err' ? 'alert' : 'status'}
              aria-live="polite"
              className={`p-3.5 rounded-2xl border flex items-start gap-2 text-xs ${
                feedback.type === 'ok'
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                  : 'bg-rose-50 border-rose-200 text-rose-900'
              }`}
            >
              {feedback.type === 'ok' ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
              ) : (
                <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
              )}
              <span className="leading-relaxed [overflow-wrap:anywhere]">{feedback.text}</span>
            </div>
          )}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div className="space-y-1">
              <label htmlFor="alumni-name" className="block text-xs font-semibold text-slate-700">
                Nama Lengkap Alumni <span className="text-rose-600">*</span>
              </label>
              <input
                id="alumni-name"
                required
                disabled={submitting}
                value={form.full_name}
                onChange={(e) => setForm({ ...form, full_name: e.target.value })}
                placeholder="Nama lengkap"
                className={INPUT_CLASS}
              />
            </div>
            <div className="space-y-1">
              <label htmlFor="alumni-nisn" className="block text-xs font-semibold text-slate-700">
                NISN 10 Digit (Opsional)
              </label>
              <input
                id="alumni-nisn"
                inputMode="numeric"
                disabled={submitting}
                value={form.nisn}
                onChange={(e) =>
                  setForm({ ...form, nisn: e.target.value.replace(/\D/g, '').slice(0, 10) })
                }
                placeholder="0012345678"
                className={`${INPUT_CLASS} font-mono`}
              />
            </div>
            <div className="space-y-1">
              <label htmlFor="alumni-year" className="block text-xs font-semibold text-slate-700">
                Tahun Lulus <span className="text-rose-600">*</span>
              </label>
              <input
                id="alumni-year"
                type="number"
                inputMode="numeric"
                min={1980}
                max={currentYear + 1}
                required
                disabled={submitting}
                value={form.graduation_year}
                onChange={(e) => setForm({ ...form, graduation_year: e.target.value })}
                placeholder={String(currentYear)}
                className={`${INPUT_CLASS} font-mono`}
              />
            </div>
            <div className="space-y-1">
              <label
                htmlFor="alumni-activity"
                className="block text-xs font-semibold text-slate-700"
              >
                Aktivitas Saat Ini <span className="text-rose-600">*</span>
              </label>
              <select
                id="alumni-activity"
                disabled={submitting}
                value={form.current_activity}
                onChange={(e) => setForm({ ...form, current_activity: e.target.value })}
                className={INPUT_CLASS}
              >
                {allowedActivities.map((act) => (
                  <option key={act} value={act}>
                    {ACTIVITY_LABELS[act]}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1">
              <label htmlFor="alumni-pathway" className="block text-xs font-semibold text-slate-700">
                Jalur Masuk (Opsional)
              </label>
              <select
                id="alumni-pathway"
                disabled={submitting}
                value={form.entry_pathway}
                onChange={(e) => setForm({ ...form, entry_pathway: e.target.value })}
                className={INPUT_CLASS}
              >
                <option value="">-- Pilih Jalur Masuk --</option>
                {ALL_ENTRY_PATHWAYS.map((pw) => (
                  <option key={pw} value={pw}>
                    {ENTRY_PATHWAY_LABELS[pw]}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1">
              <label htmlFor="alumni-inst" className="block text-xs font-semibold text-slate-700">
                {fieldLabels.institutionLabel}
              </label>
              <input
                id="alumni-inst"
                disabled={submitting}
                value={form.institution_or_company}
                onChange={(e) => setForm({ ...form, institution_or_company: e.target.value })}
                placeholder={fieldLabels.institutionPlaceholder}
                className={INPUT_CLASS}
              />
            </div>
            <div className="space-y-1">
              <label htmlFor="alumni-major" className="block text-xs font-semibold text-slate-700">
                {fieldLabels.majorLabel}
              </label>
              <input
                id="alumni-major"
                disabled={submitting}
                value={form.major_or_position}
                onChange={(e) => setForm({ ...form, major_or_position: e.target.value })}
                placeholder={fieldLabels.majorPlaceholder}
                className={INPUT_CLASS}
              />
            </div>
            <div className="sm:col-span-2 space-y-1">
              <label htmlFor="alumni-city" className="block text-xs font-semibold text-slate-700">
                Kota / Kabupaten Domisili (Opsional)
              </label>
              <input
                id="alumni-city"
                disabled={submitting}
                value={form.city}
                onChange={(e) => setForm({ ...form, city: e.target.value })}
                placeholder="cth: Bandung, Jakarta, Yogyakarta"
                className={INPUT_CLASS}
              />
            </div>
            <div className="sm:col-span-2 space-y-1">
              <label
                htmlFor="alumni-testimonial"
                className="block text-xs font-semibold text-slate-700"
              >
                Kesan &amp; Pesan (Opsional)
              </label>
              <textarea
                id="alumni-testimonial"
                rows={2}
                disabled={submitting}
                value={form.testimonial}
                onChange={(e) => setForm({ ...form, testimonial: e.target.value })}
                placeholder="Kesan & pesan untuk adik kelas / lembaga"
                className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 transition focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-600 disabled:bg-slate-100"
              />
            </div>
            <div className="sm:col-span-2 space-y-1">
              <label htmlFor="alumni-rating" className="block text-xs font-semibold text-slate-700">
                Penilaian Bekal Pendidikan Lembaga (Opsional, untuk EDM)
              </label>
              <select
                id="alumni-rating"
                disabled={submitting}
                value={form.feedback_rating}
                onChange={(e) => setForm({ ...form, feedback_rating: e.target.value })}
                className={INPUT_CLASS}
              >
                <option value="">-- Pilih Rating (1–5) --</option>
                <option value="5">5 — Sangat Baik / Sangat Membantu</option>
                <option value="4">4 — Baik</option>
                <option value="3">3 — Cukup</option>
                <option value="2">2 — Kurang</option>
                <option value="1">1 — Perlu Banyak Perbaikan</option>
              </select>
            </div>
            <label className="sm:col-span-2 flex items-start gap-2.5 text-xs text-slate-700 cursor-pointer select-none pt-1">
              <input
                type="checkbox"
                checked={form.is_public_consent}
                disabled={submitting}
                onChange={(e) => setForm({ ...form, is_public_consent: e.target.checked })}
                className="w-4 h-4 mt-0.5 rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
              />
              <span>
                Saya bersedia profil ringkas &amp; testimoni saya ditampilkan di direktori publik
                alumni setelah diverifikasi (nomor HP/email/NISN tidak pernah dipublikasikan).
              </span>
            </label>
          </div>
          <button
            type="submit"
            aria-busy={submitting || undefined}
            disabled={submitting}
            className="w-full min-h-[46px] inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-sm font-semibold transition shadow-xs"
          >
            {submitting ? (
              <Loader2 className="w-4 h-4 animate-spin shrink-0" />
            ) : (
              <Send className="w-4 h-4 shrink-0" />
            )}
            <span>{submitting ? 'Menyimpan...' : 'Kirim Data Tracer Study'}</span>
          </button>
        </form>

        <div className="lg:col-span-6 glass-card rounded-3xl p-5 sm:p-6 space-y-4 min-w-0">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-base font-bold text-slate-900">Jejak Alumni Terbaru</h2>
            {!loading && !fetchError && (
              <span className="text-xs font-medium text-slate-500 tabular-nums">
                {displayedAlumni.length}/{filteredAlumni.length} alumni
              </span>
            )}
          </div>

          {alumni.length > 0 && (
            <div className="flex flex-col sm:flex-row gap-2">
              <div className="relative flex-1 min-w-0">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="search"
                  value={alumniSearch}
                  onChange={(e) => {
                    setAlumniSearch(e.target.value);
                    setVisibleCount(ALUMNI_PAGE_SIZE);
                  }}
                  placeholder="Cari nama, kampus, angkatan..."
                  aria-label="Cari data alumni"
                  className="w-full min-h-[40px] rounded-xl border border-slate-300 bg-white pl-9 pr-9 py-1.5 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-600"
                />
                {alumniSearch && (
                  <button
                    type="button"
                    onClick={() => {
                      setAlumniSearch('');
                      setVisibleCount(ALUMNI_PAGE_SIZE);
                    }}
                    aria-label="Hapus pencarian alumni"
                    className="absolute right-1 top-1/2 -translate-y-1/2 min-w-[36px] min-h-[36px] inline-flex items-center justify-center rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
              <select
                value={activityFilter}
                onChange={(e) => {
                  setActivityFilter(e.target.value);
                  setVisibleCount(ALUMNI_PAGE_SIZE);
                }}
                aria-label="Filter aktivitas alumni"
                className="min-h-[40px] rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 focus:outline-none focus:ring-2 focus:ring-emerald-500/30"
              >
                <option value="ALL">Semua Aktivitas</option>
                {allowedActivities.map((act) => (
                  <option key={act} value={act}>
                    {ACTIVITY_LABELS[act]}
                  </option>
                ))}
              </select>
            </div>
          )}

          {loading ? (
            <div className="py-8 flex items-center justify-center gap-2 text-xs text-slate-500">
              <Loader2 className="w-4 h-4 animate-spin text-emerald-600" />
              <span>Memuat data alumni...</span>
            </div>
          ) : fetchError ? (
            <ErrorState
              compact
              title="Gagal Memuat Data Alumni"
              message={fetchError}
              onRetry={() => void loadData()}
            />
          ) : alumni.length === 0 ? (
            <EmptyState
              compact
              title="Belum Ada Data Alumni"
              description="Jadilah yang pertama mengisi formulir Tracer Study di samping."
            />
          ) : filteredAlumni.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-slate-300 p-6 text-center space-y-2">
              <p className="text-xs font-semibold text-slate-600">
                Tidak ada alumni yang cocok dengan pencarian atau filter.
              </p>
              <button
                type="button"
                onClick={() => {
                  setAlumniSearch('');
                  setActivityFilter('ALL');
                  setVisibleCount(ALUMNI_PAGE_SIZE);
                }}
                className="min-h-[36px] px-3 py-1 rounded-lg bg-emerald-50 text-xs font-semibold text-emerald-700 hover:bg-emerald-100"
              >
                Reset Filter
              </button>
            </div>
          ) : (
            <div className="space-y-2.5 max-h-[520px] overflow-y-auto overscroll-contain pr-1 text-xs">
              {displayedAlumni.map((a) => (
                <article
                  key={a.id}
                  className="modular-card rounded-2xl p-3.5 space-y-1.5 border border-slate-200/80 min-w-0"
                >
                  <div className="flex items-start justify-between gap-2">
                    <p className="font-bold text-slate-900 [overflow-wrap:anywhere]">
                      {a.full_name}{' '}
                      <span className="text-slate-400 font-normal">({a.graduation_year})</span>
                    </p>
                    <span className="px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200/70 font-bold text-[10px] shrink-0">
                      {ACTIVITY_LABELS[a.current_activity as keyof typeof ACTIVITY_LABELS] ||
                        a.current_activity}
                    </span>
                  </div>
                  <p className="text-slate-600 [overflow-wrap:anywhere]">
                    {[a.institution_or_company, a.major_or_position].filter(Boolean).join(' — ') ||
                      '-'}
                  </p>
                  <div className="flex flex-wrap items-center gap-2">
                    {a.city && (
                      <p className="text-[11px] text-slate-500 inline-flex items-center gap-1">
                        <MapPin className="w-3 h-3 text-emerald-600 shrink-0" />
                        <span>{a.city}</span>
                      </p>
                    )}
                    {a.entry_pathway && (
                      <span className="px-2 py-0.5 rounded-md bg-sky-50 text-sky-700 border border-sky-200/70 text-[10px] font-semibold">
                        {ENTRY_PATHWAY_LABELS[a.entry_pathway as keyof typeof ENTRY_PATHWAY_LABELS] ||
                          a.entry_pathway}
                      </span>
                    )}
                    {a.featured_post_slug && (
                      <Link
                        href={`/berita/${encodeURIComponent(a.featured_post_slug)}`}
                        title={a.featured_post_title || undefined}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-50 text-amber-800 border border-amber-200/80 text-[10px] font-bold hover:bg-amber-100 transition"
                      >
                        <Newspaper className="w-3 h-3 shrink-0" />
                        <span>Baca Liputan Jurnalistik</span>
                      </Link>
                    )}
                  </div>
                  {a.testimonial && (
                    <p className="text-slate-500 italic leading-relaxed [overflow-wrap:anywhere]">
                      &ldquo;{a.testimonial}&rdquo;
                    </p>
                  )}
                </article>
              ))}

              {hasMoreAlumni && (
                <button
                  type="button"
                  onClick={() => setVisibleCount((prev) => prev + ALUMNI_PAGE_SIZE)}
                  className="w-full min-h-[40px] py-2 rounded-xl border border-slate-200 bg-white hover:bg-emerald-50/60 text-xs font-semibold text-slate-700 hover:text-emerald-800 transition"
                >
                  Tampilkan Lebih Banyak ({filteredAlumni.length - displayedAlumni.length} tersisa)
                </button>
              )}
            </div>
          )}
        </div>
      </div>
      {/* Papan Info Reuni, Beasiswa, & Jejaring Alumni Terkurasi */}
      {boardPosts.length > 0 && (
        <section className="glass-card rounded-3xl p-5 sm:p-8 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div>
              <h2 className="text-base sm:text-lg font-extrabold text-slate-900 flex items-center gap-2">
                <Megaphone className="w-5 h-5 text-emerald-700" />
                Papan Info Reuni, Beasiswa, &amp; Jejaring Alumni
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Informasi beasiswa, mentoring, lowongan, dan agenda temu alumni yang telah dikurasi lembaga.
              </p>
            </div>
            <div role="group" aria-label="Filter kategori papan info alumni" className="flex flex-wrap gap-1.5">
              <button
                type="button"
                aria-pressed={boardCategoryFilter === 'ALL'}
                onClick={() => setBoardCategoryFilter('ALL')}
                className={`min-h-[36px] px-3 py-1.5 rounded-full text-[11px] font-semibold border transition ${
                  boardCategoryFilter === 'ALL'
                    ? 'bg-emerald-700 text-white border-emerald-700'
                    : 'bg-white text-slate-600 border-slate-200 hover:border-emerald-300'
                }`}
              >
                Semua ({boardPosts.length})
              </button>
              {Object.entries(BOARD_CATEGORY_LABELS).map(([k, label]) => {
                const count = boardPosts.filter((b) => b.category === k).length;
                if (count === 0) return null;
                return (
                  <button
                    key={k}
                    type="button"
                    aria-pressed={boardCategoryFilter === k}
                    onClick={() => setBoardCategoryFilter(k)}
                    className={`min-h-[36px] px-3 py-1.5 rounded-full text-[11px] font-semibold border transition ${
                      boardCategoryFilter === k
                        ? 'bg-emerald-700 text-white border-emerald-700'
                        : 'bg-white text-slate-600 border-slate-200 hover:border-emerald-300'
                    }`}
                  >
                    {label} ({count})
                  </button>
                );
              })}
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3.5">
            {boardPosts
              .filter(
                (b) => boardCategoryFilter === 'ALL' || b.category === boardCategoryFilter
              )
              .map((b) => (
                <article
                  key={b.id}
                  className="modular-card rounded-2xl p-4 border border-slate-200/80 space-y-2 text-xs flex flex-col justify-between"
                >
                  <div className="space-y-1.5">
                    <span className="inline-block px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200/70 font-bold text-[10px]">
                      {BOARD_CATEGORY_LABELS[b.category]}
                    </span>
                    <h3 className="font-bold text-slate-900 text-sm leading-snug">{b.title}</h3>
                    <p className="text-slate-600 leading-relaxed whitespace-pre-line">
                      {b.content}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100 text-[11px] text-slate-500">
                    {b.event_date ? (
                      <span className="inline-flex items-center gap-1">
                        <Calendar className="w-3 h-3 text-emerald-600" />
                        {b.event_date}
                      </span>
                    ) : (
                      <span>{b.submitted_by_name || 'Humas / Alumni'}</span>
                    )}
                    {b.location_or_url &&
                      (/^https?:\/\//i.test(b.location_or_url) ? (
                        <a
                          href={b.location_or_url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-emerald-700 font-semibold hover:underline"
                        >
                          <ExternalLink className="w-3 h-3" />
                          Info / Daftar
                        </a>
                      ) : (
                        <span className="truncate max-w-[160px]">{b.location_or_url}</span>
                      ))}
                  </div>
                </article>
              ))}
          </div>
        </section>
      )}

      <SmartCaptchaBadge captcha={captcha} className="pt-2" />
      <SmartCaptchaMount captcha={captcha} />
    </div>
  );
}
