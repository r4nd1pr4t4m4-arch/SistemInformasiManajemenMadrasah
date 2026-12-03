'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import {
  AlertCircle,
  ArrowLeft,
  Award,
  CheckCircle2,
  Clock,
  Loader2,
  XCircle,
} from 'lucide-react';
import { CBT_QUESTION_TYPE_LABELS, type CbtQuestionType } from '@/lib/cbt/types';
import { prepareRichTextHtmlForRender, stripHtmlToPlainText } from '@/lib/security/rich-text';

function formatReviewKey(type: CbtQuestionType, key: Record<string, unknown> | null | undefined): string {
  if (!key) return '-';
  if (type === 'PG') return `Opsi ${String(key.correctOptionId || '-')}`;
  if (type === 'PG_KOMPLEKS') {
    const ids = Array.isArray(key.correctOptionIds) ? (key.correctOptionIds as string[]) : [];
    return ids.length > 0 ? `Opsi ${ids.join(', ')}` : '-';
  }
  if (type === 'BENAR_SALAH') {
    const st = (key.statements || {}) as Record<string, boolean>;
    return Object.entries(st)
      .map(([k, v]) => `${k}: ${v ? 'Benar' : 'Salah'}`)
      .join(' · ');
  }
  if (type === 'MENJODOHKAN') {
    const pairs = (key.pairs || {}) as Record<string, string>;
    return Object.entries(pairs)
      .map(([k, v]) => `${k} → ${stripHtmlToPlainText(v)}`)
      .join(' · ');
  }
  if (type === 'ISIAN_SINGKAT') {
    if (Array.isArray(key.blanks) && key.blanks.length > 0) {
      return (key.blanks as Array<{ label?: string; acceptedAnswers?: string[] }>)
        .map((b, i) => `${b.label || `Isian ${i + 1}`}: ${(b.acceptedAnswers || []).join(' / ')}`)
        .join(' | ');
    }
    const acc = Array.isArray(key.acceptedAnswers) ? (key.acceptedAnswers as string[]) : [];
    return acc.join(' / ') || '-';
  }
  return '-';
}

interface ResultResponse {
  ok: boolean;
  policyHidden: boolean;
  canShowReview?: boolean;
  examTitle?: string;
  student?: { fullName: string; classroomName: string | null };
  exam?: { title: string; subject_name: string; passing_grade: number };
  attempt?: {
    id: string;
    status: string;
    final_score: number;
    auto_score: number;
    essay_score: number;
    max_possible_score: number;
    submitted_at: string | null;
    essay_pending: boolean;
  };
  items?: Array<{
    no: number;
    question_id: string;
    question_type: CbtQuestionType;
    content_html: string;
    weight: number;
    student_answer?: Record<string, unknown> | null;
    answer_key?: Record<string, unknown> | null;
    essay_rubric?: string | null;
    is_correct: boolean | null;
    score_awarded: number;
    grader_note: string | null;
  }>;
}

export default function CbtStudentResultPage() {
  const params = useParams<{ attemptId: string }>();
  const router = useRouter();
  const [loading, setLoading] = useState(true);
  const [data, setData] = useState<ResultResponse | null>(null);

  useEffect(() => {
    fetch(`/api/cbt/student/result/${encodeURIComponent(params.attemptId)}`, { cache: 'no-store' })
      .then((res) => {
        if (res.status === 401) {
          router.replace('/cbt/login');
          return null;
        }
        return res.json();
      })
      .then((json: ResultResponse | null) => {
        if (json) setData(json);
      })
      .finally(() => setLoading(false));
  }, [params.attemptId, router]);

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <Loader2 className="w-6 h-6 animate-spin text-emerald-600" />
      </div>
    );
  }

  const passed =
    data?.attempt && data?.exam
      ? data.attempt.final_score >= data.exam.passing_grade
      : false;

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
          <span className="text-xs font-bold text-emerald-700">Hasil Ujian CBT</span>
        </div>
      </header>

      <main className="max-w-4xl mx-auto p-4 sm:p-6 space-y-5">
        {data?.policyHidden ? (
          <div className="bg-white rounded-3xl border border-slate-200 p-8 text-center space-y-3">
            <CheckCircle2 className="w-12 h-12 text-emerald-600 mx-auto" />
            <h1 className="text-lg font-extrabold text-slate-900">
              Jawaban Ujian Berhasil Dikumpulkan!
            </h1>
            <p className="text-xs text-slate-500 max-w-md mx-auto">
              Terima kasih telah menyelesaikan <strong>{data.examTitle}</strong>. Tampilan nilai saat ini disembunyikan sesuai kebijakan panitia/guru.
            </p>
          </div>
        ) : data?.attempt && data?.exam ? (
          <>
            {/* Score Summary Card */}
            <div className="bg-white rounded-3xl border border-slate-200 p-6 flex flex-col sm:flex-row items-center justify-between gap-5">
              <div className="space-y-1 text-center sm:text-left">
                <span className="text-[11px] font-bold text-emerald-700 uppercase">
                  {data.exam.subject_name}
                </span>
                <h1 className="text-lg font-extrabold text-slate-900">{data.exam.title}</h1>
                <p className="text-xs text-slate-500">
                  {data.student?.fullName} · {data.student?.classroomName || ''}
                </p>
                {data.attempt.essay_pending && (
                  <p className="inline-flex items-center gap-1 text-[11px] font-semibold text-amber-700 bg-amber-50 px-2.5 py-1 rounded-lg mt-2">
                    <Clock className="w-3.5 h-3.5" /> Nilai sementara (jawaban esai menunggu koreksi guru)
                  </p>
                )}
              </div>
              <div className="text-center shrink-0">
                <div
                  className={`w-24 h-24 rounded-full border-4 flex flex-col items-center justify-center ${
                    passed
                      ? 'border-emerald-500 bg-emerald-50 text-emerald-800'
                      : 'border-rose-400 bg-rose-50 text-rose-800'
                  }`}
                >
                  <span className="text-2xl font-extrabold tabular-nums">
                    {data.attempt.final_score}
                  </span>
                  <span className="text-[10px] font-bold">KKM {data.exam.passing_grade}</span>
                </div>
                <span
                  className={`inline-flex items-center gap-1 mt-2 text-xs font-bold ${
                    passed ? 'text-emerald-700' : 'text-rose-700'
                  }`}
                >
                  <Award className="w-3.5 h-3.5" />
                  {passed ? 'Lulus / Tuntas' : 'Belum Tuntas'}
                </span>
              </div>
            </div>

            {/* Per-Question Detail */}
            <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
              <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between text-xs font-bold text-slate-800">
                <span>Rincian Jawaban Per Soal</span>
                {data.canShowReview && (
                  <span className="px-2 py-0.5 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-800 text-[10px] font-bold">
                    Pembahasan Aktif
                  </span>
                )}
              </div>
              <div className="divide-y divide-slate-100">
                {(data.items || []).map((item) => (
                  <div key={item.question_id} className="p-4 flex items-start justify-between gap-3">
                    <div className="space-y-1.5 min-w-0 flex-1">
                      <div className="flex items-center gap-2 text-[11px]">
                        <span className="font-bold text-slate-700">#{item.no}</span>
                        <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 font-semibold">
                          {CBT_QUESTION_TYPE_LABELS[item.question_type]}
                        </span>
                      </div>
                      <div
                        className="prose prose-xs max-w-none text-slate-800"
                        dangerouslySetInnerHTML={{
                          __html: prepareRichTextHtmlForRender(item.content_html, 'block', {
                            proxyExternalMedia: true,
                          }),
                        }}
                      />
                      {data.canShowReview && (
                        <div className="p-2.5 rounded-xl bg-amber-50/70 border border-amber-200 text-[11px] text-amber-950 space-y-1">
                          {item.question_type === 'ESAI' ? (
                            item.essay_rubric ? (
                              <div>
                                <strong>Rubrik / Pedoman:</strong>{' '}
                                <span
                                  dangerouslySetInnerHTML={{
                                    __html: prepareRichTextHtmlForRender(item.essay_rubric, 'inline'),
                                  }}
                                />
                              </div>
                            ) : null
                          ) : (
                            <div>
                              <strong>Kunci Jawaban:</strong>{' '}
                              <span
                                className="prose prose-xs max-w-none inline [&_p]:inline [&_p]:m-0"
                                dangerouslySetInnerHTML={{
                                  __html: prepareRichTextHtmlForRender(
                                    formatReviewKey(item.question_type, item.answer_key),
                                    'inline'
                                  ),
                                }}
                              />
                            </div>
                          )}
                        </div>
                      )}
                      {item.grader_note && (
                        <p className="text-[11px] text-indigo-700 italic">
                          Catatan guru: {item.grader_note}
                        </p>
                      )}
                    </div>
                    <div className="text-right shrink-0">
                      {item.is_correct === true ? (
                        <span className="inline-flex items-center gap-1 text-xs font-bold text-emerald-700">
                          <CheckCircle2 className="w-4 h-4" /> +{item.score_awarded}
                        </span>
                      ) : item.is_correct === false ? (
                        <span className="inline-flex items-center gap-1 text-xs font-bold text-rose-600">
                          <XCircle className="w-4 h-4" /> {item.score_awarded}
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-xs font-bold text-amber-700">
                          <AlertCircle className="w-4 h-4" /> {item.score_awarded}/{item.weight}
                        </span>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </>
        ) : (
          <div className="bg-white rounded-2xl border border-slate-200 p-8 text-center text-xs text-slate-400">
            Data hasil ujian tidak ditemukan.
          </div>
        )}
      </main>
    </div>
  );
}
