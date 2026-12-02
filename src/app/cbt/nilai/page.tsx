'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { AlertCircle, ArrowLeft, Award, CheckCircle2, Loader2 } from 'lucide-react';

interface GradeExam {
  id: string;
  title: string;
  subject_name: string;
  passing_grade: number;
  student_status: string;
  can_view_result: boolean;
  attempt: {
    id: string;
    status: string;
    final_score: number | null;
    submitted_at: string | null;
  } | null;
}

export default function CbtStudentGradesPage() {
  const router = useRouter();
  const [loading, setLoading] = useState(true);
  const [globalShowResult, setGlobalShowResult] = useState(true);
  const [finished, setFinished] = useState<GradeExam[]>([]);

  useEffect(() => {
    fetch('/api/cbt/student/exams', { cache: 'no-store' })
      .then((res) => {
        if (res.status === 401) {
          router.replace('/cbt/login');
          return null;
        }
        return res.json();
      })
      .then((json: { globalShowResult?: boolean; exams?: GradeExam[] } | null) => {
        if (!json) return;
        setGlobalShowResult(json.globalShowResult ?? true);
        setFinished((json.exams || []).filter((e) => e.student_status === 'SELESAI'));
      })
      .finally(() => setLoading(false));
  }, [router]);

  return (
    <div className="min-h-screen bg-slate-50">
      <header className="bg-white border-b border-slate-200 px-4 sm:px-6 py-3">
        <div className="max-w-4xl mx-auto flex items-center justify-between">
          <Link
            href="/cbt"
            className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-700 hover:text-emerald-700"
          >
            <ArrowLeft className="w-4 h-4" /> Kembali ke Dashboard CBT
          </Link>
          <span className="text-xs font-bold text-emerald-700 inline-flex items-center gap-1">
            <Award className="w-4 h-4" /> Daftar Nilai CBT Saya
          </span>
        </div>
      </header>

      <main className="max-w-4xl mx-auto p-4 sm:p-6 space-y-4">
        {!globalShowResult && (
          <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-xs text-amber-900 flex items-start gap-2.5">
            <AlertCircle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
            <span>
              Admin/Panitia saat ini menonaktifkan tampilan nilai hasil ujian sementara waktu. Nilai akan tampil setelah dibuka kembali.
            </span>
          </div>
        )}

        {loading ? (
          <div className="py-16 flex justify-center">
            <Loader2 className="w-6 h-6 animate-spin text-emerald-600" />
          </div>
        ) : finished.length === 0 ? (
          <div className="bg-white rounded-2xl border border-slate-200 py-16 text-center text-xs text-slate-400">
            Belum ada ujian CBT yang diselesaikan.
          </div>
        ) : (
          <div className="space-y-3">
            {finished.map((ex) => {
              const score = ex.attempt?.final_score;
              const passed = typeof score === 'number' && score >= ex.passing_grade;
              return (
                <div
                  key={ex.id}
                  className="bg-white rounded-2xl border border-slate-200 p-4 flex flex-wrap items-center justify-between gap-3"
                >
                  <div>
                    <h2 className="text-sm font-bold text-slate-900">{ex.title}</h2>
                    <p className="text-xs text-slate-500">
                      {ex.subject_name} · KKM {ex.passing_grade}
                    </p>
                  </div>
                  <div className="flex items-center gap-3">
                    {ex.can_view_result && typeof score === 'number' ? (
                      <div className="text-right">
                        <div className="text-lg font-extrabold text-slate-900 tabular-nums">
                          {score}
                        </div>
                        <span
                          className={`inline-flex items-center gap-1 text-[10px] font-bold ${
                            passed ? 'text-emerald-700' : 'text-rose-700'
                          }`}
                        >
                          {passed && <CheckCircle2 className="w-3 h-3" />}
                          {passed ? 'Tuntas KKM' : 'Belum Tuntas'}
                        </span>
                      </div>
                    ) : (
                      <span className="text-xs text-slate-400 italic">Nilai disembunyikan</span>
                    )}
                    {ex.attempt?.id && (
                      <Link
                        href={`/cbt/hasil/${ex.attempt.id}`}
                        className="px-3 py-1.5 rounded-xl border border-slate-200 hover:bg-slate-50 text-xs font-semibold text-slate-700"
                      >
                        Detail
                      </Link>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </main>
    </div>
  );
}
