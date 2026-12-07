'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useParams } from 'next/navigation';
import {
  AlertCircle,
  ClipboardCheck,
  Loader2,
  RefreshCw,
  ShieldCheck,
  UserRoundCheck,
  Users,
} from 'lucide-react';
import {
  SurveyModuleRunner,
  type SurveyTaskDescriptor,
} from '@/components/survei/survey-module-runner';
import type { SurveyQuestionItem } from '@/lib/domain/survei';

interface VerifyPageData {
  period: {
    id: string;
    title: string;
    academic_year_label: string;
    semester: string;
    status: string;
  };
  classrooms: Array<{ id: string; name: string }>;
  verifiedSession: { studentName: string; classroomName: string } | null;
}

interface PublicSurveyData {
  period: {
    id: string;
    title: string;
    academic_year_label: string;
    semester: string;
    status: string;
  };
  child: {
    studentName: string;
    classroomName: string;
  };
  questions: SurveyQuestionItem[];
  completedKeys: string[];
  totalRequiredItems: number;
  startTokens: Record<string, string>;
}

export default function PublicParentSurveyPage() {
  const params = useParams<{ slug: string }>();
  const slug = typeof params?.slug === 'string' ? params.slug.trim() : '';

  const [loading, setLoading] = useState(() => Boolean(slug));
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(() =>
    slug ? null : 'Tautan survei tidak valid.'
  );
  const [verifyData, setVerifyData] = useState<VerifyPageData | null>(null);
  const [surveyData, setSurveyData] = useState<PublicSurveyData | null>(null);

  const [classroomId, setClassroomId] = useState('');
  const [nisn, setNisn] = useState('');
  const [verifying, setVerifying] = useState(false);
  const [switchingChild, setSwitchingChild] = useState(false);
  const [verifyError, setVerifyError] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const loadSeqRef = useRef(0);

  const loadSurveyForm = useCallback(
    async (
      signal?: AbortSignal,
      expectedSeq?: number
    ): Promise<{ ok: boolean; status?: number; error?: string }> => {
      try {
        const res = await fetch(
          `/api/survei/public-parent/${encodeURIComponent(slug)}/submit`,
          { cache: 'no-store', signal }
        );
        const json = await res.json().catch(() => ({}));
        if (
          signal?.aborted ||
          (expectedSeq !== undefined && expectedSeq !== loadSeqRef.current)
        ) {
          return { ok: false };
        }
        if (!res.ok) {
          return {
            ok: false,
            status: res.status,
            error:
              json?.error ||
              'Gagal memuat formulir survei. Pastikan cookie browser aktif lalu coba verifikasi ulang.',
          };
        }
        setSurveyData(json as PublicSurveyData);
        return { ok: true, status: res.status };
      } catch (err) {
        if ((err as Error)?.name === 'AbortError') {
          return { ok: false };
        }
        return {
          ok: false,
          error:
            (err as Error)?.message ||
            'Gagal terhubung ke server. Periksa koneksi internet Anda.',
        };
      }
    },
    [slug]
  );

  const executeInitialLoad = useCallback(
    async (controller: AbortController, seq: number) => {
      try {
        const res = await fetch(
          `/api/survei/public-parent/${encodeURIComponent(slug)}/verify`,
          { cache: 'no-store', signal: controller.signal }
        );
        const json = await res.json().catch(() => ({}));
        if (controller.signal.aborted || seq !== loadSeqRef.current) return;
        if (!res.ok) {
          throw new Error(json?.error || 'Tautan survei tidak ditemukan.');
        }
        const parsed = json as VerifyPageData;
        setVerifyData(parsed);
        setError(null);
        if (parsed.verifiedSession && parsed.period.status === 'OPEN') {
          const loaded = await loadSurveyForm(controller.signal, seq);
          if (
            !loaded.ok &&
            !controller.signal.aborted &&
            seq === loadSeqRef.current
          ) {
            setSurveyData(null);
            if (loaded.status === 403) {
              setVerifyData((prev) =>
                prev
                  ? {
                      ...prev,
                      period: { ...prev.period, status: 'CLOSED' },
                    }
                  : prev
              );
            } else if (loaded.status === 401 && loaded.error) {
              setVerifyError(loaded.error);
            }
          }
        } else {
          setSurveyData(null);
        }
      } catch (err) {
        if ((err as Error)?.name === 'AbortError') return;
        if (!controller.signal.aborted && seq === loadSeqRef.current) {
          setError(
            (err as Error)?.message ||
              'Gagal memuat tautan survei. Periksa koneksi internet Anda.'
          );
        }
      } finally {
        if (!controller.signal.aborted && seq === loadSeqRef.current) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [slug, loadSurveyForm]
  );

  const loadInitial = useCallback(
    async (isRefresh = false) => {
      if (!slug) {
        setError('Tautan survei tidak valid.');
        setLoading(false);
        return;
      }

      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      const seq = ++loadSeqRef.current;

      if (isRefresh) {
        setRefreshing(true);
      }

      await executeInitialLoad(controller, seq);
    },
    [slug, executeInitialLoad]
  );

  useEffect(() => {
    if (!slug) return;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const seq = ++loadSeqRef.current;

    void executeInitialLoad(controller, seq);
    return () => {
      controller.abort();
    };
  }, [slug, executeInitialLoad]);

  async function handleVerify(e: React.FormEvent) {
    e.preventDefault();
    if (verifying) return;

    const cleanNisn = nisn.replace(/\s+/g, '').trim();
    if (!classroomId) {
      setVerifyError('Silakan pilih rombel / kelas anak terlebih dahulu.');
      return;
    }
    if (cleanNisn.length < 4) {
      setVerifyError('Masukkan NISN anak dengan benar (minimal 4 digit).');
      return;
    }

    setVerifying(true);
    setVerifyError(null);
    try {
      const res = await fetch(
        `/api/survei/public-parent/${encodeURIComponent(slug)}/verify`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ classroomId, nisn: cleanNisn }),
        }
      );
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (res.status === 403) {
          setVerifyData((prev) =>
            prev
              ? { ...prev, period: { ...prev.period, status: 'CLOSED' } }
              : prev
          );
        }
        throw new Error(json?.error || 'Verifikasi gagal.');
      }

      const seq = ++loadSeqRef.current;
      const loaded = await loadSurveyForm(undefined, seq);
      if (!loaded.ok) {
        throw new Error(
          loaded.error ||
            'Verifikasi berhasil, tetapi sesi tidak tersimpan. Pastikan cookie di browser Anda aktif.'
        );
      }
      if (json?.studentName) {
        setVerifyData((prev) =>
          prev
            ? {
                ...prev,
                verifiedSession: {
                  studentName: String(json.studentName),
                  classroomName: String(json.classroomName ?? '-'),
                },
              }
            : prev
        );
      }
    } catch (err) {
      setVerifyError(
        (err as Error)?.message ||
          'Verifikasi gagal. Periksa kembali kelas & NISN anak Anda.'
      );
    } finally {
      setVerifying(false);
    }
  }

  async function handleSwitchChild() {
    if (switchingChild) return;
    setSwitchingChild(true);
    try {
      await fetch(`/api/survei/public-parent/${encodeURIComponent(slug)}/verify`, {
        method: 'DELETE',
        cache: 'no-store',
      }).catch(() => {});
    } finally {
      setSurveyData(null);
      setVerifyData((prev) => (prev ? { ...prev, verifiedSession: null } : prev));
      setVerifyError(null);
      setClassroomId('');
      setNisn('');
      setSwitchingChild(false);
      if (typeof window !== 'undefined') {
        window.scrollTo({ top: 0, behavior: 'smooth' });
      }
    }
  }

  const tasks = useMemo<SurveyTaskDescriptor[]>(() => {
    if (!surveyData?.questions) return [];
    const byMod = (mod: string) =>
      surveyData.questions.filter((q) => q.module_code === mod);
    return [
      {
        key: 'ORTU_UMUM::GENERAL',
        moduleCode: 'ORTU_UMUM',
        targetKey: 'GENERAL',
        badge: 'Modul 1',
        title: 'Evaluasi Layanan & Perkembangan Anak',
        subtitle: 'Komunikasi, Layanan TU, Perkembangan Anak & Keamanan',
        questions: byMod('ORTU_UMUM'),
      },
      {
        key: 'ORTU_REFLEKSI::GENERAL',
        moduleCode: 'ORTU_REFLEKSI',
        targetKey: 'GENERAL',
        badge: 'Modul 2',
        title: 'Apresiasi, Masukan & Harapan Orang Tua',
        subtitle: '3 pertanyaan terbuka (anonim)',
        questions: byMod('ORTU_REFLEKSI'),
      },
    ];
  }, [surveyData]);

  return (
    <div className="min-h-screen min-w-0 max-w-full overflow-x-clip bg-slate-50 px-3 py-6 sm:px-4 sm:py-8">
      <div className="mx-auto w-full max-w-5xl min-w-0">
        {loading ? (
          <div className="flex flex-col items-center justify-center gap-3 rounded-2xl border border-slate-200 bg-white px-6 py-16 text-center text-sm text-slate-500 shadow-sm">
            <Loader2 className="h-6 w-6 animate-spin text-emerald-600" />
            <p className="font-medium text-slate-700">
              Memuat formulir survei orang tua/wali...
            </p>
          </div>
        ) : error ? (
          <div
            role="alert"
            className="mx-auto max-w-lg rounded-2xl border border-rose-200 bg-rose-50 p-6 text-center text-sm text-rose-800 space-y-3"
          >
            <AlertCircle className="mx-auto h-9 w-9 text-rose-600" />
            <div className="space-y-1">
              <p className="text-base font-bold text-rose-900">
                Tautan Survei Tidak Tersedia
              </p>
              <p className="break-words leading-relaxed">{error}</p>
            </div>
            <div className="pt-1">
              <button
                type="button"
                onClick={() => void loadInitial(true)}
                disabled={refreshing}
                className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-rose-300 bg-white px-4 py-2 text-xs font-semibold text-rose-800 hover:bg-rose-100/70 disabled:opacity-50 transition"
              >
                <RefreshCw
                  className={`h-4 w-4 ${refreshing ? 'animate-spin' : ''}`}
                />
                {refreshing ? 'Memeriksa...' : 'Coba Lagi'}
              </button>
            </div>
          </div>
        ) : verifyData && verifyData.period.status !== 'OPEN' ? (
          <div className="mx-auto max-w-lg rounded-2xl border border-slate-200 bg-white p-8 text-center space-y-3 shadow-sm">
            <ClipboardCheck className="mx-auto h-10 w-10 text-slate-300" />
            <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
              TA {verifyData.period.academic_year_label} • Semester{' '}
              {verifyData.period.semester}
            </p>
            <h1 className="text-lg font-bold text-slate-900 break-words">
              {verifyData.period.title}
            </h1>
            <p className="text-sm text-slate-600 leading-relaxed">
              Periode survei ini saat ini sedang ditutup. Terima kasih atas
              partisipasi Bapak/Ibu.
            </p>
            <div className="pt-1">
              <button
                type="button"
                onClick={() => void loadInitial(true)}
                disabled={refreshing}
                className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-50 transition"
              >
                <RefreshCw
                  className={`h-4 w-4 ${refreshing ? 'animate-spin' : ''}`}
                />
                {refreshing ? 'Memeriksa...' : 'Periksa Status Lagi'}
              </button>
            </div>
          </div>
        ) : surveyData ? (
          <div className="space-y-4">
            {/* Bar Identitas Anak & Tombol Ganti Anak (untuk Orang Tua dengan >1 Anak) */}
            <div className="flex flex-col gap-3 rounded-2xl border border-slate-200 bg-white px-4 py-3 shadow-xs sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-center gap-2.5 min-w-0">
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-emerald-50 text-emerald-700">
                  <UserRoundCheck className="h-4 w-4" />
                </span>
                <div className="min-w-0">
                  <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                    Sesi Terverifikasi
                  </p>
                  <p className="truncate text-sm font-bold text-slate-900">
                    {surveyData.child.studentName}{' '}
                    <span className="font-normal text-slate-500">
                      • Kelas {surveyData.child.classroomName}
                    </span>
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={switchingChild}
                aria-busy={switchingChild || undefined}
                onClick={() => void handleSwitchChild()}
                className="inline-flex min-h-[40px] w-full sm:w-auto shrink-0 items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2 text-xs font-semibold text-slate-700 hover:border-emerald-300 hover:bg-emerald-50/50 hover:text-emerald-800 disabled:opacity-60 transition"
              >
                {switchingChild ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Users className="h-3.5 w-3.5" />
                )}
                {switchingChild ? 'Mengakhiri Sesi...' : 'Isi untuk Anak Lain'}
              </button>
            </div>

            <SurveyModuleRunner
              key={`${surveyData.period.id}::${surveyData.child.studentName}::${surveyData.child.classroomName}`}
              periodTitle={surveyData.period.title}
              periodSubtitle={`Tahun Ajaran ${surveyData.period.academic_year_label} • Semester ${surveyData.period.semester}`}
              respondentLabel={`Orang Tua / Wali dari: ${surveyData.child.studentName} • Kelas ${surveyData.child.classroomName}`}
              tasks={tasks}
              completedKeys={surveyData.completedKeys}
              totalRequiredItems={surveyData.totalRequiredItems}
              startTokens={surveyData.startTokens}
              onSubmitTask={async (payload) => {
                try {
                  const res = await fetch(
                    `/api/survei/public-parent/${encodeURIComponent(slug)}/submit`,
                    {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify(payload),
                    }
                  );
                  const json = await res.json().catch(() => ({}));
                  if (res.status === 401) {
                    setSurveyData(null);
                    setVerifyData((prev) =>
                      prev ? { ...prev, verifiedSession: null } : prev
                    );
                    setVerifyError(
                      json?.error ||
                        'Sesi verifikasi berakhir. Silakan verifikasi Rombel & NISN anak kembali.'
                    );
                    return {
                      ok: false,
                      error:
                        json?.error ||
                        'Sesi verifikasi berakhir. Silakan verifikasi ulang.',
                    };
                  }
                  if (res.status === 403) {
                    void loadInitial(true);
                    return {
                      ok: false,
                      error:
                        json?.error || 'Periode survei ini saat ini sedang ditutup.',
                    };
                  }
                  if (res.status === 409) {
                    const seq = ++loadSeqRef.current;
                    await loadSurveyForm(undefined, seq);
                    return { ok: true };
                  }
                  if (res.status === 429) {
                    return {
                      ok: false,
                      error:
                        json?.error ||
                        'Terlalu banyak pengiriman dalam waktu singkat. Tunggu sebentar lalu coba lagi.',
                    };
                  }
                  if (!res.ok) {
                    return {
                      ok: false,
                      error: json?.error || 'Gagal menyimpan jawaban survei.',
                      fieldErrors: json?.fieldErrors,
                    };
                  }
                  const seq = ++loadSeqRef.current;
                  await loadSurveyForm(undefined, seq);
                  return { ok: true };
                } catch (err) {
                  return {
                    ok: false,
                    error:
                      (err as Error)?.message ||
                      'Gagal terhubung ke server. Periksa koneksi internet Anda lalu coba lagi.',
                  };
                }
              }}
            />
          </div>
        ) : verifyData ? (
          <div className="mx-auto max-w-md rounded-2xl border border-slate-200 bg-white p-5 sm:p-7 shadow-sm space-y-5">
            <div className="text-center space-y-1.5">
              <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-emerald-50 text-emerald-600">
                <ClipboardCheck className="h-6 w-6" />
              </div>
              <p className="text-xs font-semibold uppercase tracking-wide text-emerald-700">
                TA {verifyData.period.academic_year_label} • Semester{' '}
                {verifyData.period.semester}
              </p>
              <h1 className="text-lg font-bold text-slate-900 break-words">
                {verifyData.period.title}
              </h1>
              <p className="text-xs text-slate-600 leading-relaxed">
                Khusus Orang Tua / Wali Murid (tanpa login — cukup pilih kelas
                &amp; masukkan NISN putra/putri Anda).
              </p>
            </div>

            {verifyError && (
              <div
                role="alert"
                className="flex items-start gap-2.5 rounded-xl border border-rose-200 bg-rose-50 p-3.5 text-xs text-rose-800 leading-relaxed"
              >
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
                <span className="min-w-0 break-words">{verifyError}</span>
              </div>
            )}

            <form onSubmit={handleVerify} noValidate className="space-y-4">
              <div>
                <label
                  htmlFor="public-parent-classroom"
                  className="mb-1.5 block text-xs font-semibold text-slate-700"
                >
                  Pilih Rombel / Kelas Anak
                </label>
                <select
                  id="public-parent-classroom"
                  value={classroomId}
                  onChange={(e) => {
                    setClassroomId(e.target.value);
                    if (verifyError) setVerifyError(null);
                  }}
                  required
                  className="w-full min-h-[44px] rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 focus:border-emerald-600 focus:outline-none focus:ring-2 focus:ring-emerald-500/30"
                >
                  <option value="">-- Pilih Kelas --</option>
                  {verifyData.classrooms.map((cls) => (
                    <option key={cls.id} value={cls.id}>
                      {cls.name}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label
                  htmlFor="public-parent-nisn"
                  className="mb-1.5 block text-xs font-semibold text-slate-700"
                >
                  NISN Anak
                </label>
                <input
                  id="public-parent-nisn"
                  type="text"
                  inputMode="numeric"
                  autoComplete="off"
                  maxLength={20}
                  value={nisn}
                  onChange={(e) => {
                    setNisn(e.target.value.replace(/[^\d]/g, ''));
                    if (verifyError) setVerifyError(null);
                  }}
                  placeholder="Contoh: 0091234567"
                  required
                  className="w-full min-h-[44px] rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-emerald-600 focus:outline-none focus:ring-2 focus:ring-emerald-500/30"
                />
                <p className="mt-1 text-[11px] text-slate-500">
                  Masukkan angka NISN anak tanpa spasi.
                </p>
              </div>

              <button
                type="submit"
                disabled={verifying}
                className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm hover:bg-emerald-700 disabled:opacity-50 transition"
              >
                {verifying ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <ShieldCheck className="h-4 w-4" />
                )}
                {verifying ? 'Memverifikasi...' : 'Lanjut ke Formulir Survei'}
              </button>
            </form>

            <div className="flex items-start gap-2 rounded-xl bg-emerald-50/70 p-3 text-[11px] text-emerald-900 leading-relaxed">
              <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-700" />
              <span>
                NISN hanya digunakan untuk memastikan 1 siswa = 1 respons orang
                tua serta menandai status <strong>Tuntas</strong>. Isi jawaban
                Anda tetap tersimpan <strong>100% anonim</strong>.
              </span>
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}
