'use client';

import { useCallback, useEffect, useState } from 'react';
import * as XLSX from 'xlsx';
import {
  BarChart3,
  FileSpreadsheet,
  Loader2,
  RefreshCw,
  Users,
  X,
} from 'lucide-react';
import { groupExamsBySchedule } from '@/lib/cbt/exam-grouping';

interface ExamOpt {
  id: string;
  title: string;
  schedule_name?: string | null;
  grade_level?: string | null;
  subject_name?: string;
}

interface AnalysisData {
  exam: { id: string; title: string; passing_grade: number };
  totalParticipants: number;
  pgItems: Array<{
    no: number;
    stem: string;
    correctKey: string;
    correctCount: number;
    totalN: number;
    pIndex: number;
    dIndex: number;
    difficultyLabel: string;
    distractorStatus?: string;
    recommendation: string;
    distribution: Record<string, number>;
  }>;
  pgkItems: Array<{
    no: number;
    stem: string;
    correctCount: number;
    totalN: number;
    pIndex: number;
    difficultyLabel: string;
  }>;
  bsItems: Array<{
    no: number;
    stem: string;
    correctCount: number;
    totalN: number;
    pIndex: number;
    wrongStudents: string[];
  }>;
  jodohItems: Array<{
    no: number;
    stem: string;
    correctCount: number;
    totalN: number;
    pIndex: number;
    wrongStudents: string[];
  }>;
  isianItems?: Array<{
    no: number;
    stem: string;
    correctCount: number;
    totalN: number;
    pIndex: number;
    dIndex: number;
    difficultyLabel: string;
    wrongStudents: string[];
  }>;
  esaiItems: Array<{
    no: number;
    stem: string;
    weight: number;
    avgScore: number;
    responsesCount: number;
    ungradedCount: number;
  }>;
  studentReports: Array<{
    attempt_id: string;
    student_name: string;
    classroom_name: string;
    final_score: number;
    correct: number;
    wrong: number;
    passed: boolean;
  }>;
  classRecaps: Array<{
    classroom: string;
    count: number;
    avg: number;
    highest: number;
    lowest: number;
    passed: number;
    passRate: number;
  }>;
}

type AnalysisTab = 'PG' | 'PGK' | 'BS' | 'JODOH' | 'ISIAN' | 'ESAI' | 'SISWA' | 'KELAS';

export default function CbtItemAnalysisPage() {
  const [exams, setExams] = useState<ExamOpt[]>([]);
  const [selectedExamId, setSelectedExamId] = useState('');
  const [tab, setTab] = useState<AnalysisTab>('PG');
  const [data, setData] = useState<AnalysisData | null>(null);
  const [loading, setLoading] = useState(true);
  const [wrongModal, setWrongModal] = useState<{ title: string; names: string[] } | null>(null);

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

  const loadAnalysis = useCallback(async () => {
    if (!selectedExamId) return;
    setLoading(true);
    try {
      const res = await fetch(`/api/cbt/analysis?exam_id=${encodeURIComponent(selectedExamId)}`, {
        cache: 'no-store',
      });
      const json = (await res.json()) as AnalysisData & { ok?: boolean };
      if (json.ok && json.exam) setData(json);
      else setData(null);
    } finally {
      setLoading(false);
    }
  }, [selectedExamId]);

  useEffect(() => {
    const id = window.setTimeout(() => {
      void loadAnalysis();
    }, 0);
    return () => window.clearTimeout(id);
  }, [loadAnalysis]);

  function handleExportExcel() {
    if (!data) return;
    const wb = XLSX.utils.book_new();
    if (data.pgItems.length > 0) {
      XLSX.utils.book_append_sheet(
        wb,
        XLSX.utils.json_to_sheet(
          data.pgItems.map((i) => ({
            No: i.no,
            Soal: i.stem,
            Kunci: i.correctKey,
            Benar: i.correctCount,
            Indeks_P: i.pIndex,
            Daya_Beda_D: i.dIndex,
            Kesukaran: i.difficultyLabel,
            Efektivitas_Pengecoh: i.distractorStatus || '-',
            Rekomendasi: i.recommendation,
          }))
        ),
        'Analisis_PG'
      );
    }
    if (data.isianItems && data.isianItems.length > 0) {
      XLSX.utils.book_append_sheet(
        wb,
        XLSX.utils.json_to_sheet(
          data.isianItems.map((i) => ({
            No: i.no,
            Soal: i.stem,
            Benar: i.correctCount,
            Indeks_P: i.pIndex,
            Daya_Beda_D: i.dIndex,
            Kesukaran: i.difficultyLabel,
          }))
        ),
        'Analisis_Isian'
      );
    }
    if (data.classRecaps.length > 0) {
      XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(data.classRecaps), 'Rekap_Kelas');
    }
    if (data.studentReports.length > 0) {
      XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(data.studentReports), 'Laporan_Siswa');
    }
    XLSX.writeFile(wb, `analisis-butir-cbt-${new Date().toISOString().slice(0, 10)}.xlsx`);
  }

  return (
    <div className="space-y-5">
      <div className="bg-white rounded-2xl border border-slate-200/80 p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-2xl bg-teal-50 border border-teal-100 text-teal-700 flex items-center justify-center shrink-0">
            <BarChart3 className="w-5 h-5" />
          </div>
          <div>
            <h1 className="text-base sm:text-lg font-extrabold text-slate-900">
              Analisis Butir Soal (7 Sub-Tab)
            </h1>
            <p className="text-xs text-slate-500 mt-0.5">
              Indeks kesukaran (P), daya beda (D), distribusi pengecoh, akurasi BS/Menjodohkan, laporan siswa &amp; rekap kelas.
            </p>
          </div>
        </div>
        <button
          type="button"
          disabled={!data}
          onClick={handleExportExcel}
          className="min-h-[38px] inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-slate-900 text-white text-xs font-semibold disabled:opacity-40"
        >
          <FileSpreadsheet className="w-3.5 h-3.5" /> Export Excel Lengkap
        </button>
      </div>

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
        <div className="flex items-center gap-2 text-xs text-slate-600">
          {data && (
            <span className="px-2.5 py-1 rounded-lg bg-emerald-50 text-emerald-800 font-bold">
              N = {data.totalParticipants} peserta
            </span>
          )}
          <button
            type="button"
            onClick={() => void loadAnalysis()}
            className="min-h-[38px] px-3 py-1.5 rounded-xl border border-slate-200 hover:bg-slate-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {/* 7 Sub-Tabs */}
      <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
        {(
          [
            { id: 'PG', label: `PG (${data?.pgItems.length ?? 0})` },
            { id: 'PGK', label: `PG Kompleks (${data?.pgkItems.length ?? 0})` },
            { id: 'BS', label: `Benar/Salah (${data?.bsItems.length ?? 0})` },
            { id: 'JODOH', label: `Menjodohkan (${data?.jodohItems.length ?? 0})` },
            { id: 'ISIAN', label: `Isian / Cloze (${data?.isianItems?.length ?? 0})` },
            { id: 'ESAI', label: `Esai (${data?.esaiItems.length ?? 0})` },
            { id: 'SISWA', label: `Laporan Siswa (${data?.studentReports.length ?? 0})` },
            { id: 'KELAS', label: `Rekap Kelas (${data?.classRecaps.length ?? 0})` },
          ] as const
        ).map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id)}
            className={`min-h-[36px] px-3.5 py-1.5 rounded-xl text-xs font-semibold whitespace-nowrap ${
              tab === t.id
                ? 'bg-emerald-700 text-white'
                : 'bg-white border border-slate-200 text-slate-600'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* Tab Panels */}
      <div className="bg-white rounded-2xl border border-slate-200/80 overflow-hidden">
        {loading ? (
          <div className="py-16 flex justify-center">
            <Loader2 className="w-6 h-6 animate-spin text-emerald-600" />
          </div>
        ) : !data ? (
          <div className="py-16 text-center text-xs text-slate-400">
            Pilih ujian untuk menampilkan analisis butir soal.
          </div>
        ) : (
          <div className="overflow-x-auto">
            {tab === 'PG' && (
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                  <tr>
                    <th className="px-3 py-2.5">No</th>
                    <th className="px-3 py-2.5">Cuplikan Soal</th>
                    <th className="px-3 py-2.5 text-center">Kunci</th>
                    <th className="px-3 py-2.5 text-center">Indeks P</th>
                    <th className="px-3 py-2.5 text-center">Daya Beda D</th>
                    <th className="px-3 py-2.5">Sebaran Opsi</th>
                    <th className="px-3 py-2.5">Pengecoh (&ge;5%)</th>
                    <th className="px-3 py-2.5">Rekomendasi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {data.pgItems.map((i) => (
                    <tr key={i.no}>
                      <td className="px-3 py-2.5 font-bold">#{i.no}</td>
                      <td className="px-3 py-2.5 max-w-xs truncate">{i.stem}</td>
                      <td className="px-3 py-2.5 text-center font-mono font-bold">{i.correctKey}</td>
                      <td className="px-3 py-2.5 text-center">
                        {i.pIndex} <span className="text-[10px] text-slate-400">({i.difficultyLabel})</span>
                      </td>
                      <td className="px-3 py-2.5 text-center font-mono">{i.dIndex}</td>
                      <td className="px-3 py-2.5 font-mono text-[11px]">
                        {Object.entries(i.distribution)
                          .map(([k, v]) => `${k}:${v}`)
                          .join(' · ') || '-'}
                      </td>
                      <td className="px-3 py-2.5 text-[11px] font-semibold text-indigo-700">
                        {i.distractorStatus || '-'}
                      </td>
                      <td className="px-3 py-2.5 font-semibold text-emerald-700">{i.recommendation}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}

            {tab === 'PGK' && (
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                  <tr>
                    <th className="px-3 py-2.5">No</th>
                    <th className="px-3 py-2.5">Soal</th>
                    <th className="px-3 py-2.5 text-center">Benar Tepat</th>
                    <th className="px-3 py-2.5 text-center">Indeks P</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {data.pgkItems.map((i) => (
                    <tr key={i.no}>
                      <td className="px-3 py-2.5 font-bold">#{i.no}</td>
                      <td className="px-3 py-2.5">{i.stem}</td>
                      <td className="px-3 py-2.5 text-center">{i.correctCount}/{i.totalN}</td>
                      <td className="px-3 py-2.5 text-center">{i.pIndex} ({i.difficultyLabel})</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}

            {(tab === 'BS' || tab === 'JODOH' || tab === 'ISIAN') && (
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                  <tr>
                    <th className="px-3 py-2.5">No</th>
                    <th className="px-3 py-2.5">Soal</th>
                    <th className="px-3 py-2.5 text-center">Akurasi</th>
                    <th className="px-3 py-2.5 text-right">Siswa Keliru</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {(tab === 'BS'
                    ? data.bsItems
                    : tab === 'JODOH'
                    ? data.jodohItems
                    : data.isianItems || []
                  ).map((i) => (
                    <tr key={i.no}>
                      <td className="px-3 py-2.5 font-bold">#{i.no}</td>
                      <td className="px-3 py-2.5">{i.stem}</td>
                      <td className="px-3 py-2.5 text-center font-bold">{Math.round(i.pIndex * 100)}%</td>
                      <td className="px-3 py-2.5 text-right">
                        <button
                          type="button"
                          onClick={() =>
                            setWrongModal({ title: `Siswa Keliru Soal #${i.no}`, names: i.wrongStudents })
                          }
                          className="px-2.5 py-1 rounded-lg bg-rose-50 text-rose-700 font-semibold text-[11px] inline-flex items-center gap-1"
                        >
                          <Users className="w-3 h-3" /> {i.wrongStudents.length} siswa
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}

            {tab === 'ESAI' && (
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                  <tr>
                    <th className="px-3 py-2.5">No</th>
                    <th className="px-3 py-2.5">Soal Esai</th>
                    <th className="px-3 py-2.5 text-center">Bobot Maks</th>
                    <th className="px-3 py-2.5 text-center">Rata-Rata Skor</th>
                    <th className="px-3 py-2.5 text-center">Belum Dikoreksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {data.esaiItems.map((i) => (
                    <tr key={i.no}>
                      <td className="px-3 py-2.5 font-bold">#{i.no}</td>
                      <td className="px-3 py-2.5">{i.stem}</td>
                      <td className="px-3 py-2.5 text-center">{i.weight}</td>
                      <td className="px-3 py-2.5 text-center font-bold text-emerald-700">{i.avgScore}</td>
                      <td className="px-3 py-2.5 text-center text-amber-700 font-bold">{i.ungradedCount}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}

            {tab === 'SISWA' && (
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                  <tr>
                    <th className="px-3 py-2.5">Nama Siswa</th>
                    <th className="px-3 py-2.5">Kelas</th>
                    <th className="px-3 py-2.5 text-center">Benar</th>
                    <th className="px-3 py-2.5 text-center">Salah</th>
                    <th className="px-3 py-2.5 text-center">Nilai Akhir</th>
                    <th className="px-3 py-2.5">Status KKM</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {data.studentReports.map((s) => (
                    <tr key={s.attempt_id}>
                      <td className="px-3 py-2.5 font-bold text-slate-900">{s.student_name}</td>
                      <td className="px-3 py-2.5">{s.classroom_name}</td>
                      <td className="px-3 py-2.5 text-center text-emerald-700 font-bold">{s.correct}</td>
                      <td className="px-3 py-2.5 text-center text-rose-600 font-bold">{s.wrong}</td>
                      <td className="px-3 py-2.5 text-center font-extrabold">{s.final_score}</td>
                      <td className="px-3 py-2.5">
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                            s.passed ? 'bg-emerald-50 text-emerald-700' : 'bg-rose-50 text-rose-700'
                          }`}
                        >
                          {s.passed ? 'Tuntas' : 'Belum Tuntas'}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}

            {tab === 'KELAS' && (
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                  <tr>
                    <th className="px-3 py-2.5">Rombel / Kelas</th>
                    <th className="px-3 py-2.5 text-center">Peserta</th>
                    <th className="px-3 py-2.5 text-center">Rata-Rata</th>
                    <th className="px-3 py-2.5 text-center">Tertinggi</th>
                    <th className="px-3 py-2.5 text-center">Terendah</th>
                    <th className="px-3 py-2.5 text-center">Ketuntasan KKM</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {data.classRecaps.map((c) => (
                    <tr key={c.classroom}>
                      <td className="px-3 py-2.5 font-bold text-slate-900">{c.classroom}</td>
                      <td className="px-3 py-2.5 text-center">{c.count}</td>
                      <td className="px-3 py-2.5 text-center font-bold">{c.avg}</td>
                      <td className="px-3 py-2.5 text-center text-emerald-700">{c.highest}</td>
                      <td className="px-3 py-2.5 text-center text-rose-600">{c.lowest}</td>
                      <td className="px-3 py-2.5 text-center font-bold text-sky-700">
                        {c.passed}/{c.count} ({c.passRate}%)
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        )}
      </div>

      {/* Modal Daftar Siswa Salah */}
      {wrongModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-xl w-full max-w-md p-5 space-y-3">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <h3 className="text-sm font-bold text-slate-900">{wrongModal.title}</h3>
              <button type="button" onClick={() => setWrongModal(null)}>
                <X className="w-4 h-4 text-slate-400" />
              </button>
            </div>
            {wrongModal.names.length === 0 ? (
              <p className="text-xs text-slate-400 py-6 text-center">Semua peserta menjawab benar.</p>
            ) : (
              <ul className="max-h-60 overflow-y-auto divide-y divide-slate-100 text-xs">
                {wrongModal.names.map((n, i) => (
                  <li key={`${n}-${i}`} className="py-2 text-slate-700">
                    {i + 1}. {n}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
