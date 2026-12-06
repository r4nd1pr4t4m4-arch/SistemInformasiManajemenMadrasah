'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { Award, CalendarClock, ExternalLink } from 'lucide-react';
import { CbtStudentAvatar } from '@/components/cbt/cbt-student-avatar';

interface CbtParentSummaryPayload {
  ok: boolean;
  configured: boolean;
  studentId?: string;
  studentName?: string;
  avatarUrl?: string | null;
  upcomingExams: Array<{
    id: string;
    title: string;
    subject_name: string;
    start_at: string;
    end_at: string;
    duration_minutes: number;
  }>;
  recentResults: Array<{
    attempt_id: string;
    exam_title: string;
    subject_name: string;
    submitted_at: string | null;
    final_score: number | null;
    kkm: number;
    passed: boolean | null;
  }>;
}

export function CbtStudentParentWidget(props: {
  studentId: string;
  isStudentRole?: boolean;
}) {
  const [data, setData] = useState<CbtParentSummaryPayload | null>(null);

  useEffect(() => {
    if (!props.studentId) return;
    const controller = new AbortController();
    fetch(`/api/cbt/parent-summary?studentId=${encodeURIComponent(props.studentId)}`, {
      cache: 'no-store',
      signal: controller.signal,
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((json: CbtParentSummaryPayload | null) => {
        if (controller.signal.aborted) return;
        if (json?.ok && json.configured) {
          setData(json);
        } else {
          setData(null);
        }
      })
      .catch((err) => {
        if ((err as { name?: string })?.name === 'AbortError') return;
        setData(null);
      });
    return () => {
      controller.abort();
    };
  }, [props.studentId]);

  if (
    !data ||
    (data.studentId && data.studentId !== props.studentId) ||
    (data.upcomingExams.length === 0 && data.recentResults.length === 0)
  ) {
    return null;
  }

  return (
    <section className="bg-white rounded-3xl border border-slate-200/80 p-5 sm:p-6 space-y-4 shadow-2xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <CbtStudentAvatar
            fullName={data.studentName || 'Siswa'}
            seed={data.studentId || props.studentId || data.studentName}
            avatarUrl={data.avatarUrl}
            size="sm"
          />
          <div>
            <h2 className="text-sm font-extrabold text-slate-900">
              Ujian &amp; Nilai CBT {data.studentName ? `— ${data.studentName}` : ''}
            </h2>
            <p className="text-[11px] text-slate-500">
              Ringkasan jadwal ujian CBT aktif dan riwayat hasil terbaru.
            </p>
          </div>
        </div>
        {props.isStudentRole && (
          <Link
            href="/cbt/login"
            className="min-h-[38px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold"
          >
            Buka Portal Ujian CBT <ExternalLink className="w-3.5 h-3.5" />
          </Link>
        )}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Jadwal Ujian Aktif */}
        <div className="rounded-2xl border border-slate-200/80 bg-slate-50/50 p-3.5 space-y-2.5">
          <p className="text-xs font-bold text-slate-800 inline-flex items-center gap-1.5">
            <CalendarClock className="w-3.5 h-3.5 text-emerald-600" />
            Ujian CBT Aktif ({data.upcomingExams.length})
          </p>
          {data.upcomingExams.length === 0 ? (
            <p className="text-xs text-slate-400 py-2">Tidak ada ujian CBT aktif saat ini.</p>
          ) : (
            <div className="space-y-2">
              {data.upcomingExams.map((ex) => (
                <div
                  key={ex.id}
                  className="p-2.5 rounded-xl bg-white border border-slate-200 flex items-center justify-between gap-2 text-xs"
                >
                  <div className="min-w-0">
                    <p className="font-bold text-slate-900 truncate">{ex.title}</p>
                    <p className="text-[11px] text-slate-500 truncate">
                      {ex.subject_name} · {ex.duration_minutes} menit
                    </p>
                  </div>
                  <span className="shrink-0 px-2 py-0.5 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-700 text-[10px] font-bold">
                    Aktif
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Riwayat Nilai CBT */}
        <div className="rounded-2xl border border-slate-200/80 bg-slate-50/50 p-3.5 space-y-2.5">
          <p className="text-xs font-bold text-slate-800 inline-flex items-center gap-1.5">
            <Award className="w-3.5 h-3.5 text-indigo-600" />
            Riwayat Nilai CBT Terbaru ({data.recentResults.length})
          </p>
          {data.recentResults.length === 0 ? (
            <p className="text-xs text-slate-400 py-2">Belum ada riwayat nilai CBT.</p>
          ) : (
            <div className="space-y-2">
              {data.recentResults.map((r) => (
                <div
                  key={r.attempt_id}
                  className="p-2.5 rounded-xl bg-white border border-slate-200 flex items-center justify-between gap-2 text-xs"
                >
                  <div className="min-w-0">
                    <p className="font-bold text-slate-900 truncate">{r.exam_title}</p>
                    <p className="text-[11px] text-slate-500 truncate">
                      {r.subject_name} · KKM {r.kkm}
                    </p>
                  </div>
                  {r.final_score !== null ? (
                    <span
                      className={`shrink-0 px-2.5 py-0.5 rounded-full text-xs font-extrabold tabular-nums ${
                        r.passed
                          ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                          : 'bg-rose-50 text-rose-700 border border-rose-200'
                      }`}
                    >
                      {r.final_score}
                    </span>
                  ) : (
                    <span className="shrink-0 text-[10px] text-slate-400 font-semibold">
                      Tersimpan
                    </span>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
