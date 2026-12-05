'use client';

import { useCallback, useEffect, useState } from 'react';
import * as XLSX from 'xlsx';
import {
  AlertTriangle,
  Award,
  CheckCircle2,
  ClipboardCheck,
  Eye,
  EyeOff,
  FileSpreadsheet,
  Layers,
  Loader2,
  RefreshCw,
  Save,
  UploadCloud,
  X,
} from 'lucide-react';
import { CBT_QUESTION_TYPE_LABELS, type CbtQuestionType } from '@/lib/cbt/types';
import { groupExamsBySchedule } from '@/lib/cbt/exam-grouping';

interface ExamOpt {
  id: string;
  title: string;
  schedule_name?: string | null;
  grade_level?: string | null;
  subject_name?: string;
}

interface AttemptResult {
  id: string;
  student_id: string;
  student_name: string;
  student_nis: string | null;
  classroom_name: string;
  status: string;
  auto_score: number;
  essay_score: number;
  final_score: number;
  essay_pending: boolean;
  synced_to_assessment_at: string | null;
  submitted_at: string | null;
}

interface ResultSummary {
  totalAttempts: number;
  gradedCount: number;
  avg: number;
  highest: number;
  lowest: number;
  kkm: number;
  passedCount: number;
  passRate: number;
  pendingEssayCount: number;
}

interface AnswerDetail {
  no: number;
  question_id: string;
  question_type: CbtQuestionType;
  content_html: string;
  weight: number;
  essay_rubric: string | null;
  answer_json: Record<string, unknown> | null;
  essay_canvas_url: string | null;
  is_correct: boolean | null;
  score_awarded: number;
  grader_note: string | null;
}

interface EssayByQuestionItem {
  no: number;
  question_id: string;
  order_no: number;
  content_html: string;
  weight: number;
  essay_rubric: string | null;
  responses: Array<{
    attempt_id: string;
    blind_code: string;
    student_name: string;
    classroom_name: string;
    answer_text: string;
    essay_canvas_url: string | null;
    score_awarded: number;
    grader_note: string;
  }>;
}

export default function CbtResultsAndGradingPage() {
  const [exams, setExams] = useState<ExamOpt[]>([]);
  const [selectedExamId, setSelectedExamId] = useState('');
  const [attempts, setAttempts] = useState<AttemptResult[]>([]);
  const [summary, setSummary] = useState<ResultSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Grading / Detail Modal
  const [gradingTarget, setGradingTarget] = useState<AttemptResult | null>(null);
  const [details, setDetails] = useState<AnswerDetail[]>([]);
  const [essayScores, setEssayScores] = useState<Record<string, { score: number; note: string }>>({});
  const [detailsLoading, setDetailsLoading] = useState(false);

  // Sync Modal
  const [syncOpen, setSyncOpen] = useState(false);
  const [syncTargetType, setSyncTargetType] = useState<'STS' | 'SAS' | 'SUMATIF'>('SUMATIF');
  const [syncLabel, setSyncLabel] = useState('');

  // Fase A6: Modal Koreksi Esai per Nomor Soal + Mode Blind Grading
  const [perQOpen, setPerQOpen] = useState(false);
  const [perQLoading, setPerQLoading] = useState(false);
  const [perQList, setPerQList] = useState<EssayByQuestionItem[]>([]);
  const [activeEssayIdx, setActiveEssayIdx] = useState(0);
  const [blindMode, setBlindMode] = useState(true);
  const [perQDraft, setPerQDraft] = useState<Record<string, { score: number; note: string }>>({});
  const [savingAttemptId, setSavingAttemptId] = useState<string | null>(null);

  useEffect(() => {
    fetch('/api/cbt/exams', { cache: 'no-store' })
      .then((r) => r.json())
      .then((json: { exams?: ExamOpt[] }) => {
        const list = json.exams || [];
        setExams(list);
        if (list.length > 0) {
          const urlExamId =
            typeof window !== 'undefined'
              ? new URLSearchParams(window.location.search).get('exam_id')
              : null;
          const matched = urlExamId ? list.find((e) => e.id === urlExamId) : null;
          setSelectedExamId(matched ? matched.id : list[0].id);
        }
      })
      .finally(() => setLoading(false));
  }, []);

  const loadResults = useCallback(async () => {
    if (!selectedExamId) return;
    setLoading(true);
    try {
      const res = await fetch(`/api/cbt/results?exam_id=${encodeURIComponent(selectedExamId)}`, {
        cache: 'no-store',
      });
      const json = (await res.json()) as {
        summary?: ResultSummary;
        attempts?: AttemptResult[];
      };
      setSummary(json.summary || null);
      setAttempts(json.attempts || []);
    } finally {
      setLoading(false);
    }
  }, [selectedExamId]);

  useEffect(() => {
    const id = window.setTimeout(() => {
      void loadResults();
    }, 0);
    return () => window.clearTimeout(id);
  }, [loadResults]);

  async function openGradingModal(att: AttemptResult) {
    setGradingTarget(att);
    setDetailsLoading(true);
    try {
      const res = await fetch(`/api/cbt/results?attempt_id=${encodeURIComponent(att.id)}`, {
        cache: 'no-store',
      });
      const json = (await res.json()) as { details?: AnswerDetail[] };
      const list = json.details || [];
      setDetails(list);
      const initScores: Record<string, { score: number; note: string }> = {};
      for (const d of list) {
        if (d.question_type === 'ESAI') {
          initScores[d.question_id] = {
            score: d.score_awarded,
            note: d.grader_note || '',
          };
        }
      }
      setEssayScores(initScores);
    } finally {
      setDetailsLoading(false);
    }
  }

  async function handleSaveEssayGrades() {
    if (!gradingTarget) return;
    const entries = Object.entries(essayScores).map(([question_id, v]) => ({
      question_id,
      score_awarded: Number(v.score) || 0,
      grader_note: v.note.trim() || null,
    }));
    if (entries.length === 0) return;

    setBusy(true);
    setToast(null);
    try {
      const res = await fetch('/api/cbt/results', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'GRADE_ESSAY',
          attempt_id: gradingTarget.id,
          scores: entries,
        }),
      });
      const json = (await res.json()) as { message?: string; error?: string };
      if (!res.ok) {
        setToast({ type: 'err', text: json.error || 'Gagal menyimpan koreksi esai.' });
      } else {
        setToast({ type: 'ok', text: json.message || 'Nilai esai tersimpan.' });
        setGradingTarget(null);
        await loadResults();
      }
    } finally {
      setBusy(false);
    }
  }

  async function handleSyncPenilaian() {
    if (!selectedExamId) return;
    setBusy(true);
    setToast(null);
    try {
      const res = await fetch('/api/cbt/results', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'SYNC_TO_PENILAIAN',
          exam_id: selectedExamId,
          target_type: syncTargetType,
          column_label: syncLabel.trim() || undefined,
        }),
      });
      const json = (await res.json()) as { message?: string; error?: string };
      if (!res.ok) {
        setToast({ type: 'err', text: json.error || 'Gagal sinkronisasi nilai.' });
      } else {
        setToast({ type: 'ok', text: json.message || 'Nilai berhasil disinkronkan.' });
        setSyncOpen(false);
        await loadResults();
      }
    } finally {
      setBusy(false);
    }
  }

  async function openPerQuestionGrading() {
    if (!selectedExamId) return;
    setPerQOpen(true);
    setPerQLoading(true);
    setActiveEssayIdx(0);
    try {
      const res = await fetch(
        `/api/cbt/results?exam_id=${encodeURIComponent(selectedExamId)}&mode=essay_by_question`,
        { cache: 'no-store' }
      );
      const json = (await res.json()) as { essayQuestions?: EssayByQuestionItem[] };
      const list = json.essayQuestions || [];
      setPerQList(list);
      const draft: Record<string, { score: number; note: string }> = {};
      for (const q of list) {
        for (const r of q.responses) {
          draft[`${r.attempt_id}:${q.question_id}`] = {
            score: r.score_awarded,
            note: r.grader_note || '',
          };
        }
      }
      setPerQDraft(draft);
    } finally {
      setPerQLoading(false);
    }
  }

  async function handleSaveSinglePerQGrade(attemptId: string, questionId: string) {
    const key = `${attemptId}:${questionId}`;
    const entry = perQDraft[key];
    if (!entry) return;
    setSavingAttemptId(key);
    try {
      const res = await fetch('/api/cbt/results', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'GRADE_ESSAY',
          attempt_id: attemptId,
          scores: [
            {
              question_id: questionId,
              score_awarded: Number(entry.score) || 0,
              grader_note: entry.note.trim() || null,
            },
          ],
        }),
      });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) {
        setToast({ type: 'err', text: json.error || 'Gagal menyimpan skor esai.' });
      } else {
        setToast({ type: 'ok', text: 'Skor esai berhasil disimpan.' });
        await loadResults();
      }
    } finally {
      setSavingAttemptId(null);
    }
  }

  function handleExportExcel() {
    const ws = XLSX.utils.json_to_sheet(
      attempts.map((a, i) => ({
        No: i + 1,
        Nama: a.student_name,
        NIS: a.student_nis || '-',
        Kelas: a.classroom_name,
        Status: a.status,
        Poin_Objektif: a.auto_score,
        Poin_Esai: a.essay_score,
        Nilai_Akhir: a.final_score,
        Ketuntasan: summary && a.final_score >= summary.kkm ? 'Tuntas' : 'Belum Tuntas',
      }))
    );
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Nilai_CBT');
    XLSX.writeFile(wb, `rekap-nilai-cbt-${new Date().toISOString().slice(0, 10)}.xlsx`);
  }

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="bg-white rounded-2xl border border-slate-200/80 p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-2xl bg-violet-50 border border-violet-100 text-violet-700 flex items-center justify-center shrink-0">
            <Award className="w-5 h-5" />
          </div>
          <div>
            <h1 className="text-base sm:text-lg font-extrabold text-slate-900">
              Hasil Ujian, Koreksi Esai &amp; Sinkronisasi Nilai
            </h1>
            <p className="text-xs text-slate-500 mt-0.5">
              Koreksi jawaban esai, ekspor rekap nilai Excel, dan kirim nilai langsung ke Modul Penilaian (`/portal/penilaian`).
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={!selectedExamId || attempts.length === 0}
            onClick={() => void openPerQuestionGrading()}
            className="min-h-[38px] inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-indigo-200 bg-indigo-50 hover:bg-indigo-100 text-indigo-800 text-xs font-bold disabled:opacity-40"
          >
            <Layers className="w-4 h-4" /> Koreksi Esai per Soal
          </button>
          <button
            type="button"
            disabled={!selectedExamId || attempts.length === 0}
            onClick={() => setSyncOpen(true)}
            className="min-h-[38px] inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold disabled:opacity-40"
          >
            <UploadCloud className="w-4 h-4" /> Sinkron ke Penilaian
          </button>
          <button
            type="button"
            disabled={attempts.length === 0}
            onClick={handleExportExcel}
            className="min-h-[38px] inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-slate-900 text-white text-xs font-semibold disabled:opacity-40"
          >
            <FileSpreadsheet className="w-3.5 h-3.5" /> Export Excel
          </button>
        </div>
      </div>

      {toast && (
        <div
          className={`rounded-2xl border p-3.5 text-xs flex items-center gap-2 ${
            toast.type === 'ok'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
              : 'border-rose-200 bg-rose-50 text-rose-800'
          }`}
        >
          {toast.type === 'ok' ? <CheckCircle2 className="w-4 h-4 shrink-0" /> : <AlertTriangle className="w-4 h-4 shrink-0" />}
          <span>{toast.text}</span>
        </div>
      )}

      {/* Exam Selector */}
      <div className="bg-white rounded-2xl border border-slate-200/80 p-4 flex items-center justify-between gap-3">
        <select
          value={selectedExamId}
          onChange={(e) => setSelectedExamId(e.target.value)}
          className="flex-1 max-w-xl min-h-[40px] rounded-xl border border-slate-300 px-3 py-1.5 text-xs font-semibold bg-white"
        >
          {exams.length === 0 && <option value="">Belum ada jadwal ujian</option>}
          {groupExamsBySchedule(exams).map((grp) => (
            <optgroup key={grp.groupLabel} label={grp.groupLabel}>
              {grp.items.map((ex) => (
                <option key={ex.id} value={ex.id}>
                  {ex.title} ({ex.subject_name})
                </option>
              ))}
            </optgroup>
          ))}
        </select>
        <button
          type="button"
          onClick={() => void loadResults()}
          className="min-h-[38px] px-3 py-1.5 rounded-xl border border-slate-200 text-slate-700 hover:bg-slate-50"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
        </button>
      </div>

      {/* Summary Stats */}
      {summary && (
        <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
          {[
            { label: 'Rata-Rata Kelas', val: summary.avg, cls: 'text-slate-900' },
            { label: 'Nilai Tertinggi', val: summary.highest, cls: 'text-emerald-700' },
            { label: 'Nilai Terendah', val: summary.lowest, cls: 'text-rose-700' },
            { label: `Tuntas KKM (${summary.kkm})`, val: `${summary.passRate}%`, cls: 'text-sky-700' },
            { label: 'Esai Belum Dikoreksi', val: summary.pendingEssayCount, cls: 'text-amber-700' },
          ].map((s) => (
            <div key={s.label} className="bg-white rounded-2xl border border-slate-200/80 p-3.5">
              <p className="text-[11px] text-slate-500 font-medium">{s.label}</p>
              <p className={`text-xl font-extrabold mt-1 tabular-nums ${s.cls}`}>{s.val}</p>
            </div>
          ))}
        </div>
      )}

      {/* Results Table */}
      <div className="bg-white rounded-2xl border border-slate-200/80 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 text-slate-600 font-semibold border-b border-slate-200">
              <tr>
                <th className="px-3 py-2.5">Siswa &amp; Kelas</th>
                <th className="px-3 py-2.5">Status</th>
                <th className="px-3 py-2.5 text-center">Objektif</th>
                <th className="px-3 py-2.5 text-center">Esai</th>
                <th className="px-3 py-2.5 text-center">Nilai Akhir</th>
                <th className="px-3 py-2.5">Sinkron Penilaian</th>
                <th className="px-3 py-2.5 text-right">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <tr>
                  <td colSpan={7} className="px-3 py-12 text-center">
                    <Loader2 className="w-5 h-5 animate-spin mx-auto text-slate-400" />
                  </td>
                </tr>
              ) : attempts.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-3 py-12 text-center text-slate-400">
                    Belum ada peserta yang mengumpulkan ujian ini.
                  </td>
                </tr>
              ) : (
                attempts.map((a) => (
                  <tr key={a.id} className="hover:bg-slate-50/70">
                    <td className="px-3 py-2.5">
                      <div className="font-bold text-slate-900">{a.student_name}</div>
                      <div className="text-[11px] text-slate-500">{a.classroom_name}</div>
                    </td>
                    <td className="px-3 py-2.5">
                      {a.essay_pending ? (
                        <span className="px-2 py-0.5 rounded-full bg-amber-50 text-amber-800 border border-amber-200 text-[10px] font-bold">
                          Perlu Koreksi Esai
                        </span>
                      ) : (
                        <span className="px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 text-[10px] font-bold">
                          {a.status}
                        </span>
                      )}
                    </td>
                    <td className="px-3 py-2.5 text-center font-mono">{a.auto_score}</td>
                    <td className="px-3 py-2.5 text-center font-mono">{a.essay_score}</td>
                    <td className="px-3 py-2.5 text-center font-extrabold text-sm text-slate-900">
                      {a.final_score}
                    </td>
                    <td className="px-3 py-2.5 text-[11px] text-slate-500">
                      {a.synced_to_assessment_at
                        ? `Tersinkron (${new Date(a.synced_to_assessment_at).toLocaleDateString('id-ID')})`
                        : 'Belum'}
                    </td>
                    <td className="px-3 py-2.5 text-right">
                      <button
                        type="button"
                        onClick={() => void openGradingModal(a)}
                        className="px-3 py-1.5 rounded-lg border border-indigo-200 bg-indigo-50 hover:bg-indigo-100 text-indigo-800 text-[11px] font-bold inline-flex items-center gap-1"
                      >
                        {a.essay_pending ? (
                          <>
                            <ClipboardCheck className="w-3.5 h-3.5" /> Koreksi Esai
                          </>
                        ) : (
                          <>
                            <Eye className="w-3.5 h-3.5" /> Detail / Edit Esai
                          </>
                        )}
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Modal Koreksi Esai & Detail Jawaban */}
      {gradingTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-xl w-full max-w-3xl max-h-[88vh] flex flex-col overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between">
              <div>
                <h3 className="text-sm font-bold text-slate-900">
                  Detail Jawaban &amp; Koreksi Esai — {gradingTarget.student_name}
                </h3>
                <p className="text-xs text-slate-500">
                  {gradingTarget.classroom_name} · Nilai saat ini: {gradingTarget.final_score}
                </p>
              </div>
              <button type="button" onClick={() => setGradingTarget(null)}>
                <X className="w-4 h-4 text-slate-400" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto space-y-3 flex-1">
              {detailsLoading ? (
                <div className="py-12 flex justify-center">
                  <Loader2 className="w-6 h-6 animate-spin text-emerald-600" />
                </div>
              ) : (
                details.map((d) => (
                  <div key={d.question_id} className="p-4 rounded-xl border border-slate-200 space-y-2">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="font-bold text-slate-700">
                        #{d.no} · {CBT_QUESTION_TYPE_LABELS[d.question_type]} (Maks {d.weight} poin)
                      </span>
                      <span className="font-bold text-emerald-700">Skor: {d.score_awarded}</span>
                    </div>
                    <div
                      className="text-xs text-slate-800"
                      dangerouslySetInnerHTML={{ __html: d.content_html }}
                    />
                    <div className="p-2.5 rounded-lg bg-slate-50 text-xs text-slate-800">
                      <strong>Jawaban Siswa:</strong>{' '}
                      {d.question_type === 'ESAI' || d.question_type === 'ISIAN_SINGKAT'
                        ? String(d.answer_json?.text || '(Kosong)')
                        : JSON.stringify(d.answer_json || {})}
                    </div>
                    {d.essay_canvas_url && (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={d.essay_canvas_url}
                        alt="Kanvas siswa"
                        className="max-h-40 rounded-lg border border-slate-200"
                      />
                    )}
                    {d.question_type === 'ESAI' && (
                      <div className="pt-2 border-t border-slate-100 grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                        {d.essay_rubric && (
                          <div className="sm:col-span-3 text-[11px] text-indigo-800 bg-indigo-50 p-2 rounded-lg">
                            <strong>Rubrik:</strong> {d.essay_rubric}
                          </div>
                        )}
                        <div>
                          <label className="block text-[10px] font-semibold text-slate-600 mb-1">
                            Skor Esai (0 – {d.weight})
                          </label>
                          <input
                            type="number"
                            step="0.5"
                            min={0}
                            max={d.weight}
                            value={essayScores[d.question_id]?.score ?? d.score_awarded}
                            onChange={(e) =>
                              setEssayScores((prev) => ({
                                ...prev,
                                [d.question_id]: {
                                  score: Number(e.target.value),
                                  note: prev[d.question_id]?.note ?? '',
                                },
                              }))
                            }
                            className="w-full min-h-[34px] rounded-lg border border-slate-300 px-2.5 text-xs font-bold"
                          />
                        </div>
                        <div className="sm:col-span-2">
                          <label className="block text-[10px] font-semibold text-slate-600 mb-1">
                            Catatan Guru (Opsional)
                          </label>
                          <input
                            type="text"
                            value={essayScores[d.question_id]?.note ?? ''}
                            onChange={(e) =>
                              setEssayScores((prev) => ({
                                ...prev,
                                [d.question_id]: {
                                  score: prev[d.question_id]?.score ?? d.score_awarded,
                                  note: e.target.value,
                                },
                              }))
                            }
                            placeholder="Umpan balik singkat..."
                            className="w-full min-h-[34px] rounded-lg border border-slate-300 px-2.5 text-xs"
                          />
                        </div>
                      </div>
                    )}
                  </div>
                ))
              )}
            </div>

            {Object.keys(essayScores).length > 0 && (
              <div className="px-5 py-3 border-t border-slate-100 flex justify-end gap-2 bg-slate-50">
                <button
                  type="button"
                  onClick={() => setGradingTarget(null)}
                  className="px-4 py-2 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-600"
                >
                  Tutup
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleSaveEssayGrades()}
                  className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold inline-flex items-center gap-1.5"
                >
                  {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
                  Simpan &amp; Hitung Ulang Nilai
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Modal Sinkronisasi ke Modul Penilaian */}
      {syncOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-xl w-full max-w-md p-5 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <h3 className="text-sm font-bold text-slate-900">Sinkronkan Nilai ke Modul Penilaian</h3>
              <button type="button" onClick={() => setSyncOpen(false)}>
                <X className="w-4 h-4 text-slate-400" />
              </button>
            </div>
            <div className="space-y-3 text-xs">
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                  Tujuan Komponen Penilaian (`/portal/penilaian`)
                </label>
                <select
                  value={syncTargetType}
                  onChange={(e) => setSyncTargetType(e.target.value as typeof syncTargetType)}
                  className="w-full min-h-[38px] rounded-xl border border-slate-300 px-3 py-1.5 text-xs bg-white"
                >
                  <option value="SUMATIF">Kolom Nilai Sumatif (PH / Kuis / LM)</option>
                  <option value="STS">Nilai STS / PTS</option>
                  <option value="SAS">Nilai SAS / PAS</option>
                </select>
              </div>
              {syncTargetType === 'SUMATIF' && (
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                    Nama Kolom Sumatif (Opsional)
                  </label>
                  <input
                    type="text"
                    value={syncLabel}
                    onChange={(e) => setSyncLabel(e.target.value)}
                    placeholder="Otomatis menggunakan judul ujian CBT"
                    className="w-full min-h-[38px] rounded-xl border border-slate-300 px-3 py-1.5 text-xs"
                  />
                </div>
              )}
              <div className="pt-2 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setSyncOpen(false)}
                  className="px-4 py-2 rounded-xl border border-slate-200 font-semibold text-slate-600"
                >
                  Batal
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleSyncPenilaian()}
                  className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold inline-flex items-center gap-1.5"
                >
                  {busy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  Sinkronkan Sekarang
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
      {/* Modal Koreksi Esai per Nomor Soal & Mode Blind Grading */}
      {perQOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-xl w-full max-w-4xl max-h-[90vh] flex flex-col overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-100 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-extrabold text-slate-900">
                  Koreksi Esai per Nomor Soal
                </h3>
                <p className="text-[11px] text-slate-500">
                  Nilai jawaban seluruh peserta untuk 1 soal esai secara berurutan agar lebih cepat &amp; konsisten.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setBlindMode((v) => !v)}
                  className={`min-h-[34px] px-3 py-1 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 border transition ${
                    blindMode
                      ? 'bg-indigo-700 border-indigo-700 text-white'
                      : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  {blindMode ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                  {blindMode ? 'Blind Grading: ON' : 'Blind Grading: OFF'}
                </button>
                <button
                  type="button"
                  onClick={() => setPerQOpen(false)}
                  className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="p-5 overflow-y-auto space-y-4 flex-1">
              {perQLoading ? (
                <div className="py-16 flex justify-center">
                  <Loader2 className="w-6 h-6 animate-spin text-emerald-600" />
                </div>
              ) : perQList.length === 0 ? (
                <div className="py-12 text-center text-xs text-slate-400">
                  Ujian ini tidak memiliki soal bertipe Esai.
                </div>
              ) : (
                <>
                  {/* Tab Nomor Soal Esai */}
                  <div className="flex flex-wrap items-center gap-1.5">
                    {perQList.map((eq, idx) => (
                      <button
                        key={eq.question_id}
                        type="button"
                        onClick={() => setActiveEssayIdx(idx)}
                        className={`px-3 py-1.5 rounded-xl text-xs font-bold border transition ${
                          activeEssayIdx === idx
                            ? 'bg-emerald-700 border-emerald-700 text-white'
                            : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                        }`}
                      >
                        Esai #{eq.no} (Maks {eq.weight} poin)
                      </button>
                    ))}
                  </div>

                  {perQList[activeEssayIdx] && (
                    <div className="space-y-4">
                      {/* Soal & Rubrik */}
                      <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-2">
                        <div className="text-[11px] font-bold text-slate-500">
                          Pertanyaan Esai #{perQList[activeEssayIdx].no} · Bobot Maksimal{' '}
                          {perQList[activeEssayIdx].weight} poin
                        </div>
                        <div
                          className="prose prose-sm max-w-none text-slate-900"
                          dangerouslySetInnerHTML={{ __html: perQList[activeEssayIdx].content_html }}
                        />
                        {perQList[activeEssayIdx].essay_rubric && (
                          <div className="p-2.5 rounded-lg bg-indigo-50 border border-indigo-200 text-xs text-indigo-900">
                            <strong>Rubrik Penskoran:</strong>{' '}
                            <span
                              dangerouslySetInnerHTML={{
                                __html: perQList[activeEssayIdx].essay_rubric || '',
                              }}
                            />
                          </div>
                        )}
                      </div>

                      {/* Daftar Jawaban Semua Peserta untuk Soal Ini */}
                      <div className="space-y-2.5">
                        {perQList[activeEssayIdx].responses.map((resp) => {
                          const qId = perQList[activeEssayIdx].question_id;
                          const draftKey = `${resp.attempt_id}:${qId}`;
                          const cur = perQDraft[draftKey] || {
                            score: resp.score_awarded,
                            note: resp.grader_note || '',
                          };
                          return (
                            <div
                              key={draftKey}
                              className="p-3.5 rounded-xl border border-slate-200 bg-white space-y-2.5"
                            >
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-xs font-extrabold text-slate-900">
                                  {blindMode
                                    ? `${resp.blind_code} (Identitas Disembunyikan)`
                                    : `${resp.student_name} · ${resp.classroom_name}`}
                                </span>
                                <span className="text-[11px] font-bold text-emerald-700">
                                  Skor: {cur.score}/{perQList[activeEssayIdx].weight}
                                </span>
                              </div>
                              <div className="p-2.5 rounded-lg bg-slate-50 text-xs text-slate-800 whitespace-pre-wrap">
                                {resp.answer_text || (
                                  <span className="italic text-slate-400">(Jawaban teks kosong)</span>
                                )}
                              </div>
                              {resp.essay_canvas_url && (
                                // eslint-disable-next-line @next/next/no-img-element
                                <img
                                  src={resp.essay_canvas_url}
                                  alt="Kanvas siswa"
                                  className="max-h-36 rounded-lg border border-slate-200"
                                />
                              )}
                              <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-end">
                                <div className="sm:col-span-3">
                                  <label className="block text-[10px] font-semibold text-slate-600 mb-1">
                                    Skor (0–{perQList[activeEssayIdx].weight})
                                  </label>
                                  <input
                                    type="number"
                                    step="0.5"
                                    min={0}
                                    max={perQList[activeEssayIdx].weight}
                                    value={cur.score}
                                    onChange={(e) =>
                                      setPerQDraft((prev) => ({
                                        ...prev,
                                        [draftKey]: { ...cur, score: Number(e.target.value) },
                                      }))
                                    }
                                    className="w-full min-h-[34px] rounded-lg border border-slate-300 px-2.5 text-xs font-bold"
                                  />
                                </div>
                                <div className="sm:col-span-6">
                                  <label className="block text-[10px] font-semibold text-slate-600 mb-1">
                                    Catatan Korektor (Opsional)
                                  </label>
                                  <input
                                    type="text"
                                    value={cur.note}
                                    onChange={(e) =>
                                      setPerQDraft((prev) => ({
                                        ...prev,
                                        [draftKey]: { ...cur, note: e.target.value },
                                      }))
                                    }
                                    placeholder="Catatan singkat..."
                                    className="w-full min-h-[34px] rounded-lg border border-slate-300 px-2.5 text-xs"
                                  />
                                </div>
                                <div className="sm:col-span-3">
                                  <button
                                    type="button"
                                    disabled={savingAttemptId === draftKey}
                                    onClick={() => void handleSaveSinglePerQGrade(resp.attempt_id, qId)}
                                    className="w-full min-h-[34px] rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold inline-flex items-center justify-center gap-1 disabled:opacity-50"
                                  >
                                    {savingAttemptId === draftKey ? (
                                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                    ) : (
                                      <Save className="w-3.5 h-3.5" />
                                    )}
                                    Simpan
                                  </button>
                                </div>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
