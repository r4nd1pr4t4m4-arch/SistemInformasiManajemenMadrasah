'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { AlertCircle, ArrowLeft, Award, CheckCircle2, Loader2 } from 'lucide-react';
import { CbtStudentAvatar } from '@/components/cbt/cbt-student-avatar';

interface GradeStudent {
  studentId?: string;
  fullName: string;
  classroomName: string | null;
  avatarUrl?: string | null;
}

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
  const [student, setStudent] = useState<GradeStudent | null>(null);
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
      .then((json: { student?: GradeStudent; globalShowResult?: boolean; exams?: GradeExam[] } | null) => {
        if (!json) return;
        setStudent(json.student || null);
        setGlobalShowResult(json.globalShowResult ?? true);
        setFinished((json.exams || []).filter((e) => e.student_status === 'SELESAI'));
      })
      .finally(() => setLoading(false));
  }, [router]);

  return (
    <div className="min-h-screen bg-slate-50">
      <header className="bg-white border-b border-slate-200 px-4 sm:px-6 py-3">
        <div className="max-w-4xl mx-auto flex items-center justify-between gap-3">
          <Link
            href="/cbt"
            className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-700 hover:text-emerald-700 shrink-0"
          >
            <ArrowLeft className="w-4 h-4" />
            <span className="hidden sm:inline">Kembali ke Dashboard CBT</span>
            <span className="sm:hidden">Kembali</span>
          </Link>
          <div className="flex items-center gap-3 min-w-0">
            <span className="hidden md:inline-flex text-xs font-bold text-emerald-700 items-center gap-1 shrink-0">
              <Award className="w-4 h-4" /> Daftar Nilai CBT Saya
            </span>
            {student && (
              <div className="flex items-center gap-2 min-w-0 pl-2 sm:border-l border-slate-200">
                <CbtStudentAvatar
                  fullName={student.fullName}
                  seed={student.studentId || student.fullName}
                  avatarUrl={student.avatarUrl}
                  size="xs"
                />
                <div className="min-w-0 text-left">
                  <p className="text-xs font-bold text-slate-900 truncate max-w-[140px] sm:max-w-[200px]">
                    {student.fullName}
                  </p>
                  {student.classroomName && (
                    <p className="text-[10px] text-slate-500 truncate">
                      {student.classroomName}
                    </p>
                  )}
                </div>
              </div>
            )}
          </div>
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
