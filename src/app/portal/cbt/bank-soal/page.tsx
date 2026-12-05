'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import Link from 'next/link';
import * as XLSX from 'xlsx';
import {
  AlertTriangle,
  BookOpenCheck,
  CheckCircle2,
  Copy,
  Database,
  Download,
  Eye,
  EyeOff,
  FileCheck2,
  FileSpreadsheet,
  FileText,
  Layers,
  Loader2,
  Music,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  CBT_COGNITIVE_LEVEL_LABELS,
  CBT_QUESTION_TYPE_LABELS,
  CBT_QUESTION_TYPE_ORDER,
  type CbtCognitiveLevel,
  type CbtQuestionType,
  type CbtTypeQuotas,
} from '@/lib/cbt/types';
import {
  normalizeCbtTypeQuotas,
  parseBatchQuestionsText,
  validateQuestionAgainstQuotas,
} from '@/lib/domain/cbt';
import { generateCbtBlueprintPdf } from '@/lib/cbt/question-blueprint-pdf';
import { generateCbtExamPaperPdf } from '@/lib/cbt/exam-paper-pdf';
import { fetchInstitutionSettings } from '@/lib/hooks/use-institution-settings';
import { fetchPortalUser } from '@/lib/hooks/use-portal-session';
import {
  CbtItemMediaBar,
  CbtRichTextInput,
} from '@/components/portal/cbt/cbt-rich-text-input';
import {
  prepareRichTextHtmlForRender,
  sanitizeRichTextHtml,
  stripHtmlToPlainText,
} from '@/lib/security/rich-text';
import {
  countInlineMediaInHtml,
  resolveCbtMediaUrl,
  validateMediaUrlLive,
} from '@/lib/cbt/media-url';
import { groupExamsBySchedule } from '@/lib/cbt/exam-grouping';

interface ExamOption {
  id: string;
  title: string;
  schedule_name?: string | null;
  grade_level?: string | null;
  subject_name?: string;
  classroom_names?: string[];
  question_count?: number;
  question_counts_by_type?: Record<string, number>;
  type_quotas?: CbtTypeQuotas;
  duration_minutes?: number;
  start_at?: string | null;
  semester?: string | null;
  academic_year_name?: string | null;
  author_name?: string | null;
  status?: string;
}

interface QuestionRow {
  id: string;
  exam_id: string;
  question_type: CbtQuestionType;
  order_no: number;
  content_html: string;
  media_url: string | null;
  audio_url: string | null;
  options_json: unknown;
  answer_key_json: Record<string, unknown>;
  essay_rubric: string | null;
  essay_min_chars: number;
  weight: number;
  is_required: boolean;
  is_imported_bank?: boolean;
  kd_tp?: string | null;
  cognitive_level?: CbtCognitiveLevel | null;
  max_audio_plays?: number;
}

interface MasterQuestionRow {
  id: string;
  subject_id: string;
  grade_level: string;
  semester: string;
  question_type: CbtQuestionType;
  content_html: string;
  default_weight: number;
  kd_tp?: string | null;
  cognitive_level?: CbtCognitiveLevel | null;
  usage_count: number;
  created_by_name?: string | null;
}

type MasterQuotaSummary = Record<
  CbtQuestionType,
  { importedCount: number; maxImport: number | null; totalCount: number; maxTotal: number }
>;

interface MediaAsset {
  id: string;
  asset_type: 'IMAGE' | 'AUDIO';
  title: string;
  file_url: string;
}

const SAMPLE_BATCH_TEMPLATE = `[PG]
Hasil dari 12 × 8 adalah ...
A. 84
B. 96
C. 104
D. 108
KUNCI: B
BOBOT: 2
---
[PGK]
Manakah yang termasuk bilangan prima?
A. 2
B. 4
C. 7
D. 9
KUNCI: A, C
BOBOT: 3
---
[BS]
Tentukan benar atau salah pernyataan berikut:
- Matahari terbit dari timur | B
- Air mendidih pada suhu 50 derajat Celcius | S
BOBOT: 2
---
[JODOH]
Pasangkan ibu kota negara berikut:
Indonesia => Jakarta
Jepang => Tokyo
Prancis => Paris
PENGECOH: Kuala Lumpur | Bangkok
BOBOT: 3
---
[ISIAN]
Ibu kota Provinsi Jawa Tengah adalah ...
KUNCI: Semarang | Kota Semarang
BOBOT: 2
---
[ESAI]
Jelaskan proses fotosintesis secara singkat!
RUBRIK: Menyebutkan cahaya matahari, klorofil, CO2, air, menghasilkan glukosa & O2.
MINCHAR: 30
BOBOT: 5`;

const BATCH_SNIPPETS: Record<CbtQuestionType, { label: string; snippet: string }> = {
  PG: {
    label: '[PG]',
    snippet: `[PG]
Tuliskan teks pertanyaan pilihan ganda di sini ...
A. Pilihan pertama
B. Pilihan kedua
C. Pilihan ketiga
D. Pilihan keempat
KUNCI: A
BOBOT: 2`,
  },
  PG_KOMPLEKS: {
    label: '[PGK]',
    snippet: `[PGK]
Pilih lebih dari satu jawaban yang benar:
A. Pernyataan 1
B. Pernyataan 2
C. Pernyataan 3
D. Pernyataan 4
KUNCI: A, C
BOBOT: 3`,
  },
  BENAR_SALAH: {
    label: '[BS]',
    snippet: `[BS]
Tentukan Benar atau Salah pernyataan berikut:
- Pernyataan pertama | B
- Pernyataan kedua | S
BOBOT: 2`,
  },
  MENJODOHKAN: {
    label: '[JODOH]',
    snippet: `[JODOH]
Pasangkan pernyataan kiri dengan jawaban kanan yang tepat:
Kiri 1 => Kanan 1
Kiri 2 => Kanan 2
PENGECOH: Pilihan Pengecoh 1
BOBOT: 3`,
  },
  ISIAN_SINGKAT: {
    label: '[ISIAN]',
    snippet: `[ISIAN]
Nama Ibu Kota Baru Indonesia, yakni {{1}} yang sekarang terletak di {{2}}.
KUNCI1: Nusantara | IKN
KUNCI2: Kalimantan Timur | Kaltim
BOBOT: 4`,
  },
  ESAI: {
    label: '[ESAI]',
    snippet: `[ESAI]
Tuliskan pertanyaan esai/uraian di sini ...
RUBRIK: Poin-poin kunci penilaian esai.
MINCHAR: 25
BOBOT: 5`,
  },
};

interface JodohDistractorDraft {
  id: string;
  right: string;
  rightImageUrl?: string | null;
  rightAudioUrl?: string | null;
}

interface IsianBlankDraft {
  id: string;
  label: string;
  keys: string;
}

interface PgOptionDraft {
  id: string;
  label: string;
  text: string;
  imageUrl?: string | null;
  audioUrl?: string | null;
}

interface BsStatementDraft {
  id: string;
  text: string;
  correct: boolean;
  imageUrl?: string | null;
  audioUrl?: string | null;
}

interface JodohPairDraft {
  id: string;
  left: string;
  right: string;
  isDistractor?: boolean;
  leftImageUrl?: string | null;
  leftAudioUrl?: string | null;
  rightImageUrl?: string | null;
  rightAudioUrl?: string | null;
}

function stripHtml(html: string): string {
  return stripHtmlToPlainText(html);
}

export default function CbtBankSoalPage() {
  const [mainTab, setMainTab] = useState<'BANK' | 'PROGRESS'>('BANK');
  const [inputMode, setInputMode] = useState<'MANUAL' | 'BATCH' | 'EXCEL' | 'COPY' | 'MASTER'>('MANUAL');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const [exams, setExams] = useState<ExamOption[]>([]);
  const [selectedExamId, setSelectedExamId] = useState('');
  const [questions, setQuestions] = useState<QuestionRow[]>([]);
  const [qLoading, setQLoading] = useState(false);
  const [filterType, setFilterType] = useState<'ALL' | CbtQuestionType>('ALL');
  const [searchQ, setSearchQ] = useState('');
  const [selectedQIds, setSelectedQIds] = useState<Set<string>>(new Set());

  // Manual Form state
  const [editingQId, setEditingQId] = useState<string | null>(null);
  const [qType, setQType] = useState<CbtQuestionType>('PG');
  const [contentText, setContentText] = useState('');
  const [mediaUrl, setMediaUrl] = useState('');
  const [audioUrl, setAudioUrl] = useState('');
  const [weight, setWeight] = useState(2);
  // PG & PGK
  const [pgOptions, setPgOptions] = useState<PgOptionDraft[]>([
    { id: 'A', label: 'A', text: '', imageUrl: null, audioUrl: null },
    { id: 'B', label: 'B', text: '', imageUrl: null, audioUrl: null },
    { id: 'C', label: 'C', text: '', imageUrl: null, audioUrl: null },
    { id: 'D', label: 'D', text: '', imageUrl: null, audioUrl: null },
  ]);
  const [pgCorrect, setPgCorrect] = useState('A');
  const [pgkCorrect, setPgkCorrect] = useState<string[]>(['A']);
  // BS
  const [bsStatements, setBsStatements] = useState<BsStatementDraft[]>([
    { id: 'S1', text: '', correct: true, imageUrl: null, audioUrl: null },
    { id: 'S2', text: '', correct: false, imageUrl: null, audioUrl: null },
  ]);
  // JODOH
  const [jodohPairs, setJodohPairs] = useState<JodohPairDraft[]>([
    {
      id: 'P1',
      left: '',
      right: '',
      leftImageUrl: null,
      leftAudioUrl: null,
      rightImageUrl: null,
      rightAudioUrl: null,
    },
    {
      id: 'P2',
      left: '',
      right: '',
      leftImageUrl: null,
      leftAudioUrl: null,
      rightImageUrl: null,
      rightAudioUrl: null,
    },
  ]);
  const [jodohDistractors, setJodohDistractors] = useState<JodohDistractorDraft[]>([]);
  // ISIAN (1 atau banyak kolom / Cloze Test) & ESAI
  const [isianBlanks, setIsianBlanks] = useState<IsianBlankDraft[]>([
    { id: 'B1', label: 'Isian 1', keys: '' },
  ]);
  const [essayRubric, setEssayRubric] = useState('');
  const [essayMinChars, setEssayMinChars] = useState(0);
  const [kdTp, setKdTp] = useState('');
  const [cognitiveLevel, setCognitiveLevel] = useState<'' | CbtCognitiveLevel>('');
  const [maxAudioPlays, setMaxAudioPlays] = useState(0);

  // Fase B: Bank Soal Induk state
  const [masterLoading, setMasterLoading] = useState(false);
  const [masterMigrationRequired, setMasterMigrationRequired] = useState(false);
  const [masterItems, setMasterItems] = useState<MasterQuestionRow[]>([]);
  const [masterQuotaSummary, setMasterQuotaSummary] = useState<MasterQuotaSummary | null>(null);
  const [masterSearch, setMasterSearch] = useState('');
  const [masterFilterType, setMasterFilterType] = useState<'ALL' | CbtQuestionType>('ALL');
  const [selectedMasterIds, setSelectedMasterIds] = useState<Set<string>>(new Set());

  // Batch & Copy state
  const [batchText, setBatchText] = useState('');
  const [copySourceExamId, setCopySourceExamId] = useState('');

  // Preview & Media Picker Modals
  const [previewQuestion, setPreviewQuestion] = useState<QuestionRow | null>(null);
  const [previewAllOpen, setPreviewAllOpen] = useState(false);
  const [previewAllShowKeys, setPreviewAllShowKeys] = useState(true);
  const questionStemRef = useRef<HTMLDivElement | null>(null);
  const [mediaPicker, setMediaPicker] = useState<{
    kind: 'IMAGE' | 'AUDIO';
    onSelect: (url: string) => void;
  } | null>(null);
  const [mediaAssets, setMediaAssets] = useState<MediaAsset[]>([]);

  const loadExams = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/cbt/exams', { cache: 'no-store' });
      const json = (await res.json()) as { exams?: ExamOption[]; configured?: boolean; message?: string };
      if (json.configured === false) {
        setToast({ type: 'err', text: json.message || 'DB-3 CBT belum dikonfigurasi.' });
      }
      const list = json.exams || [];
      setExams(list);
      const urlExamId = new URLSearchParams(window.location.search).get('exam_id');
      setSelectedExamId((prev) => {
        if (urlExamId && list.some((e) => e.id === urlExamId)) return urlExamId;
        if (prev && list.some((e) => e.id === prev)) return prev;
        return list[0]?.id || '';
      });
    } finally {
      setLoading(false);
    }
  }, []);

  const loadQuestions = useCallback(async (examId: string) => {
    if (!examId) {
      setQuestions([]);
      return;
    }
    setQLoading(true);
    try {
      const res = await fetch(`/api/cbt/questions?exam_id=${encodeURIComponent(examId)}`, {
        cache: 'no-store',
      });
      const json = (await res.json()) as { questions?: QuestionRow[] };
      setQuestions(json.questions || []);
      setSelectedQIds(new Set());
    } finally {
      setQLoading(false);
    }
  }, []);

  useEffect(() => {
    const id = window.setTimeout(() => {
      void loadExams();
    }, 0);
    return () => window.clearTimeout(id);
  }, [loadExams]);

  useEffect(() => {
    if (!selectedExamId) return;
    const id = window.setTimeout(() => {
      void loadQuestions(selectedExamId);
    }, 0);
    return () => window.clearTimeout(id);
  }, [selectedExamId, loadQuestions]);

  const batchPreview = useMemo(() => parseBatchQuestionsText(batchText), [batchText]);

  const filteredQuestions = useMemo(() => {
    const q = searchQ.trim().toLowerCase();
    return questions.filter((item) => {
      if (filterType !== 'ALL' && item.question_type !== filterType) return false;
      if (!q) return true;
      return stripHtml(item.content_html).toLowerCase().includes(q);
    });
  }, [questions, filterType, searchQ]);

  const countsByType = useMemo(() => {
    const map: Record<string, number> = {};
    for (const q of questions) {
      map[q.question_type] = (map[q.question_type] || 0) + 1;
    }
    return map;
  }, [questions]);

  const selectedExam = useMemo(
    () => exams.find((e) => e.id === selectedExamId) || null,
    [exams, selectedExamId]
  );

  const activeQuotas = useMemo(
    () => normalizeCbtTypeQuotas(selectedExam?.type_quotas),
    [selectedExam]
  );

  // Sinkronkan tipe soal aktif & bobot default saat berpindah jadwal ujian (hanya untuk soal baru)
  useEffect(() => {
    if (editingQId) return;
    const id = window.setTimeout(() => {
      if (activeQuotas[qType]?.enabled === false) {
        const firstEnabled = CBT_QUESTION_TYPE_ORDER.find(
          (t) => activeQuotas[t]?.enabled !== false
        );
        if (firstEnabled) {
          setQType(firstEnabled);
          setWeight(activeQuotas[firstEnabled]?.defaultWeight ?? 2);
          return;
        }
      }
      if (activeQuotas[qType]?.defaultWeight) {
        setWeight(activeQuotas[qType].defaultWeight);
      }
    }, 0);
    return () => window.clearTimeout(id);
  }, [selectedExamId, activeQuotas, qType, editingQId]);

  function resetManualForm() {
    setEditingQId(null);
    setContentText('');
    setMediaUrl('');
    setAudioUrl('');
    setWeight(activeQuotas[qType]?.defaultWeight ?? (qType === 'ESAI' ? 5 : 2));
    const maxPgOpts = activeQuotas[qType === 'PG_KOMPLEKS' ? 'PG_KOMPLEKS' : 'PG'].optionCount ?? 4;
    const defaultOptCount = Math.min(4, maxPgOpts);
    setPgOptions(
      Array.from({ length: defaultOptCount }, (_, i) => {
        const ch = String.fromCharCode(65 + i);
        return { id: ch, label: ch, text: '', imageUrl: null, audioUrl: null };
      })
    );
    setPgCorrect('A');
    setPgkCorrect(['A']);
    const minBs = Math.max(1, activeQuotas.BENAR_SALAH.minStatements ?? 2);
    setBsStatements(
      Array.from({ length: minBs }, (_, i) => ({
        id: `S${i + 1}`,
        text: '',
        correct: i % 2 === 0,
        imageUrl: null,
        audioUrl: null,
      }))
    );
    const minPairs = Math.max(1, activeQuotas.MENJODOHKAN.minPairs ?? 2);
    setJodohPairs(
      Array.from({ length: minPairs }, (_, i) => ({
        id: `P${i + 1}`,
        left: '',
        right: '',
        leftImageUrl: null,
        leftAudioUrl: null,
        rightImageUrl: null,
        rightAudioUrl: null,
      }))
    );
    const minDist = activeQuotas.MENJODOHKAN.minDistractors ?? 0;
    setJodohDistractors(
      Array.from({ length: minDist }, (_, i) => ({
        id: `D${i + 1}`,
        right: '',
        rightImageUrl: null,
        rightAudioUrl: null,
      }))
    );
    setIsianBlanks([{ id: 'B1', label: 'Isian 1', keys: '' }]);
    setEssayRubric('');
    setEssayMinChars(0);
    setKdTp('');
    setCognitiveLevel('');
    setMaxAudioPlays(0);
  }

  function startEditQuestion(row: QuestionRow) {
    setInputMode('MANUAL');
    setEditingQId(row.id);
    setQType(row.question_type);
    setContentText(row.content_html || '');
    setMediaUrl(row.media_url || '');
    setAudioUrl(row.audio_url || '');
    setWeight(Number(row.weight) || 2);
    setEssayRubric(row.essay_rubric || '');
    setEssayMinChars(row.essay_min_chars || 0);
    setKdTp(row.kd_tp || '');
    setCognitiveLevel(row.cognitive_level || '');
    setMaxAudioPlays(Number(row.max_audio_plays ?? 0));

    if ((row.question_type === 'PG' || row.question_type === 'PG_KOMPLEKS') && Array.isArray(row.options_json)) {
      const opts = (row.options_json as PgOptionDraft[]).map((o) => ({
        id: o.id,
        label: o.label || o.id,
        text: o.text || '',
        imageUrl: o.imageUrl ?? null,
        audioUrl: o.audioUrl ?? null,
      }));
      if (opts.length >= 2) setPgOptions(opts);
      if (row.question_type === 'PG') {
        setPgCorrect(String(row.answer_key_json?.correctOptionId || 'A'));
      } else {
        setPgkCorrect(
          Array.isArray(row.answer_key_json?.correctOptionIds)
            ? (row.answer_key_json.correctOptionIds as string[])
            : ['A']
        );
      }
    } else if (row.question_type === 'BENAR_SALAH' && Array.isArray(row.options_json)) {
      const keyMap = (row.answer_key_json?.statements || {}) as Record<string, boolean>;
      setBsStatements(
        (row.options_json as Array<{ id: string; text: string; imageUrl?: string | null; audioUrl?: string | null }>).map((s) => ({
          id: s.id,
          text: s.text || '',
          correct: Boolean(keyMap[s.id]),
          imageUrl: s.imageUrl ?? null,
          audioUrl: s.audioUrl ?? null,
        }))
      );
    } else if (row.question_type === 'MENJODOHKAN' && Array.isArray(row.options_json)) {
      const rawItems = row.options_json as JodohPairDraft[];
      const realPairs = rawItems.filter((p) => !p.isDistractor);
      const distItems = rawItems.filter((p) => Boolean(p.isDistractor));
      setJodohPairs(
        realPairs.map((p) => ({
          id: p.id,
          left: p.left || '',
          right: p.right || '',
          leftImageUrl: p.leftImageUrl ?? null,
          leftAudioUrl: p.leftAudioUrl ?? null,
          rightImageUrl: p.rightImageUrl ?? null,
          rightAudioUrl: p.rightAudioUrl ?? null,
        }))
      );
      setJodohDistractors(
        distItems.map((d, idx) => ({
          id: d.id || `D${idx + 1}`,
          right: d.right || '',
          rightImageUrl: d.rightImageUrl ?? null,
          rightAudioUrl: d.rightAudioUrl ?? null,
        }))
      );
    } else if (row.question_type === 'ISIAN_SINGKAT') {
      const blanksKey = Array.isArray(row.answer_key_json?.blanks)
        ? (row.answer_key_json.blanks as Array<{
            id?: string;
            label?: string;
            acceptedAnswers?: string[];
            acceptedAnswersHtml?: string;
          }>)
        : [];
      if (blanksKey.length > 0) {
        setIsianBlanks(
          blanksKey.map((b, idx) => ({
            id: b.id || `B${idx + 1}`,
            label: b.label || `Isian ${idx + 1}`,
            keys:
              typeof b.acceptedAnswersHtml === 'string' && b.acceptedAnswersHtml.trim()
                ? b.acceptedAnswersHtml
                : Array.isArray(b.acceptedAnswers)
                ? b.acceptedAnswers.join(' | ')
                : '',
          }))
        );
      } else {
        const richKey =
          typeof row.answer_key_json?.acceptedAnswersHtml === 'string'
            ? row.answer_key_json.acceptedAnswersHtml
            : '';
        const acc = Array.isArray(row.answer_key_json?.acceptedAnswers)
          ? (row.answer_key_json.acceptedAnswers as string[]).join(' | ')
          : '';
        setIsianBlanks([{ id: 'B1', label: 'Isian 1', keys: richKey || acc }]);
      }
    }

    // Arahkan viewport langsung ke field "Teks Pertanyaan"
    window.setTimeout(() => {
      questionStemRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }, 80);
  }

  async function handleSaveManual(e: FormEvent) {
    e.preventDefault();
    if (!selectedExamId) return;

    const cleanStemHtml = sanitizeRichTextHtml(contentText, 'block');
    const hasInlineStemMedia = /<(img|audio)\b/i.test(cleanStemHtml);
    if (!stripHtml(cleanStemHtml) && !hasInlineStemMedia && !mediaUrl.trim() && !audioUrl.trim()) {
      setToast({ type: 'err', text: 'Teks pertanyaan (atau sisipan gambar/audio) wajib diisi.' });
      return;
    }

    setBusy(true);
    setToast(null);
    try {
      let optionsJson: unknown = [];
      let answerKeyJson: Record<string, unknown> = {};

      if (qType === 'PG') {
        const cleanOpts = pgOptions
          .map((o) => ({
            id: o.id,
            label: o.label,
            text: sanitizeRichTextHtml(o.text, 'inline'),
            imageUrl: o.imageUrl || null,
            audioUrl: o.audioUrl || null,
          }))
          .filter((o) => Boolean(stripHtml(o.text) || o.imageUrl || o.audioUrl));
        if (cleanOpts.length < 2) {
          setToast({ type: 'err', text: 'Minimal 2 opsi jawaban (teks/gambar/audio) harus diisi.' });
          return;
        }
        optionsJson = cleanOpts;
        answerKeyJson = { correctOptionId: pgCorrect };
      } else if (qType === 'PG_KOMPLEKS') {
        const cleanOpts = pgOptions
          .map((o) => ({
            id: o.id,
            label: o.label,
            text: sanitizeRichTextHtml(o.text, 'inline'),
            imageUrl: o.imageUrl || null,
            audioUrl: o.audioUrl || null,
          }))
          .filter((o) => Boolean(stripHtml(o.text) || o.imageUrl || o.audioUrl));
        if (cleanOpts.length < 2 || pgkCorrect.length === 0) {
          setToast({ type: 'err', text: 'Isi minimal 2 opsi dan pilih minimal 1 kunci jawaban.' });
          return;
        }
        optionsJson = cleanOpts;
        answerKeyJson = { correctOptionIds: pgkCorrect };
      } else if (qType === 'BENAR_SALAH') {
        const cleanSt = bsStatements
          .map((s) => ({
            id: s.id,
            text: sanitizeRichTextHtml(s.text, 'inline'),
            correct: s.correct,
            imageUrl: s.imageUrl || null,
            audioUrl: s.audioUrl || null,
          }))
          .filter((s) => Boolean(stripHtml(s.text) || s.imageUrl || s.audioUrl));
        if (cleanSt.length === 0) {
          setToast({ type: 'err', text: 'Minimal 1 pernyataan Benar/Salah harus diisi.' });
          return;
        }
        optionsJson = cleanSt.map((s) => ({
          id: s.id,
          text: s.text,
          imageUrl: s.imageUrl,
          audioUrl: s.audioUrl,
        }));
        const keyMap: Record<string, boolean> = {};
        for (const s of cleanSt) keyMap[s.id] = s.correct;
        answerKeyJson = { statements: keyMap };
      } else if (qType === 'MENJODOHKAN') {
        const cleanPairs = jodohPairs
          .map((p) => ({
            id: p.id,
            left: sanitizeRichTextHtml(p.left, 'inline'),
            right: sanitizeRichTextHtml(p.right, 'inline'),
            isDistractor: false,
            leftImageUrl: p.leftImageUrl || null,
            leftAudioUrl: p.leftAudioUrl || null,
            rightImageUrl: p.rightImageUrl || null,
            rightAudioUrl: p.rightAudioUrl || null,
          }))
          .filter(
            (p) =>
              Boolean(stripHtml(p.left) || p.leftImageUrl || p.leftAudioUrl) &&
              Boolean(stripHtml(p.right) || p.rightImageUrl || p.rightAudioUrl)
          );
        const cleanDistractors = jodohDistractors
          .map((d, idx) => ({
            id: d.id || `D${idx + 1}`,
            left: '',
            right: sanitizeRichTextHtml(d.right, 'inline'),
            isDistractor: true,
            leftImageUrl: null,
            leftAudioUrl: null,
            rightImageUrl: d.rightImageUrl || null,
            rightAudioUrl: d.rightAudioUrl || null,
          }))
          .filter((d) => Boolean(stripHtml(d.right) || d.rightImageUrl || d.rightAudioUrl));
        optionsJson = [...cleanPairs, ...cleanDistractors];
        const keyMap: Record<string, string> = {};
        for (const p of cleanPairs) {
          keyMap[p.id] = stripHtml(p.right) || p.id;
        }
        answerKeyJson = { pairs: keyMap };
      } else if (qType === 'ISIAN_SINGKAT') {
        const parsedBlanks = isianBlanks
          .map((b, idx) => {
            const plainRaw = stripHtml(b.keys);
            const sep = plainRaw.includes('|') ? '|' : ';';
            const acc = plainRaw
              .split(sep)
              .map((s) => s.trim())
              .filter(Boolean);
            return {
              id: b.id || `B${idx + 1}`,
              label: b.label.trim() || `Isian ${idx + 1}`,
              acceptedAnswers: acc,
              acceptedAnswersHtml: sanitizeRichTextHtml(b.keys, 'inline'),
            };
          })
          .filter((b) => b.acceptedAnswers.length > 0);

        if (parsedBlanks.length === 0) {
          setToast({ type: 'err', text: 'Isi minimal 1 kunci jawaban isian singkat.' });
          return;
        }

        const usesClozeMarkers = /\{\{\s*[1-9]\d*\s*\}\}/.test(cleanStemHtml);
        if (parsedBlanks.length >= 2 || usesClozeMarkers) {
          optionsJson = parsedBlanks.map((b) => ({ id: b.id, label: b.label }));
          answerKeyJson = {
            blanks: parsedBlanks,
          };
        } else {
          optionsJson = [];
          answerKeyJson = {
            acceptedAnswers: parsedBlanks[0].acceptedAnswers,
            acceptedAnswersHtml: parsedBlanks[0].acceptedAnswersHtml,
          };
        }
      }

      // Validasi ketat terhadap aturan kuota & batas tipe soal ujian
      const existingSameType = questions.filter(
        (row) => row.question_type === qType && row.id !== editingQId
      ).length;
      const quotaErr = validateQuestionAgainstQuotas({
        questionType: qType,
        optionsJson,
        typeQuotas: activeQuotas,
        existingCountForType: existingSameType,
        addingCount: 1,
      });
      if (quotaErr) {
        setToast({ type: 'err', text: quotaErr });
        return;
      }

      const trimmedMediaUrl = mediaUrl.trim();
      if (trimmedMediaUrl) {
        const mediaCheck = await validateMediaUrlLive(trimmedMediaUrl, 'CBT_IMAGE');
        if (!mediaCheck.valid) {
          setToast({ type: 'err', text: `URL Gambar Soal: ${mediaCheck.message}` });
          return;
        }
      }
      const trimmedAudioUrl = audioUrl.trim();
      if (trimmedAudioUrl) {
        const audioCheck = await validateMediaUrlLive(trimmedAudioUrl, 'CBT_AUDIO');
        if (!audioCheck.valid) {
          setToast({ type: 'err', text: `URL Audio Soal: ${audioCheck.message}` });
          return;
        }
      }

      const stemTotalMedia =
        countInlineMediaInHtml(cleanStemHtml) +
        (trimmedMediaUrl ? 1 : 0) +
        (trimmedAudioUrl ? 1 : 0);
      if (stemTotalMedia > 5) {
        setToast({
          type: 'err',
          text: `Teks Pertanyaan maksimal 5 file media (gambar/audio). Saat ini terdeteksi ${stemTotalMedia} media.`,
        });
        return;
      }

      const contentHtml = cleanStemHtml || '<p>(Lihat lampiran media)</p>';
      const cleanRubric = sanitizeRichTextHtml(essayRubric, 'block') || null;

      const res = await fetch('/api/cbt/questions', {
        method: editingQId ? 'PUT' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: editingQId || undefined,
          exam_id: selectedExamId,
          question_type: qType,
          content_html: contentHtml,
          media_url: trimmedMediaUrl || null,
          audio_url: trimmedAudioUrl || null,
          options_json: optionsJson,
          answer_key_json: answerKeyJson,
          essay_rubric: cleanRubric,
          essay_min_chars: Number(essayMinChars) || 0,
          weight: Number(weight) || 2,
          is_required: true,
          kd_tp: kdTp.trim() || null,
          cognitive_level: cognitiveLevel || null,
          max_audio_plays: Math.max(0, Math.min(20, Number(maxAudioPlays) || 0)),
        }),
      });
      const json = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok) {
        setToast({ type: 'err', text: json.error || 'Gagal menyimpan soal.' });
      } else {
        setToast({
          type: 'ok',
          text: editingQId ? 'Butir soal berhasil diperbarui.' : 'Butir soal berhasil ditambahkan.',
        });
        resetManualForm();
        await Promise.all([loadQuestions(selectedExamId), loadExams()]);
      }
    } finally {
      setBusy(false);
    }
  }

  async function handleSaveBatch() {
    if (!selectedExamId || batchPreview.valid.length === 0) return;
    setBusy(true);
    setToast(null);
    try {
      const res = await fetch('/api/cbt/questions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'BULK_INSERT',
          exam_id: selectedExamId,
          questions: batchPreview.valid,
        }),
      });
      const json = (await res.json()) as { ok?: boolean; insertedCount?: number; error?: string };
      if (!res.ok) {
        setToast({ type: 'err', text: json.error || 'Gagal menyimpan soal batch.' });
      } else {
        setBatchText('');
        setToast({
          type: 'ok',
          text: `${json.insertedCount ?? batchPreview.valid.length} soal batch berhasil disimpan.`,
        });
        await Promise.all([loadQuestions(selectedExamId), loadExams()]);
      }
    } finally {
      setBusy(false);
    }
  }

  function handleDownloadExcelTemplate() {
    const ws = XLSX.utils.json_to_sheet([
      {
        TIPE: 'PG',
        PERTANYAAN: 'Berapakah hasil dari 5 + 7?',
        OPSI_A: '10',
        OPSI_B: '11',
        OPSI_C: '12',
        OPSI_D: '13',
        KUNCI: 'C',
        BOBOT: 2,
        RUBRIK: '',
      },
      {
        TIPE: 'ESAI',
        PERTANYAAN: 'Jelaskan pengertian ekosistem!',
        OPSI_A: '',
        OPSI_B: '',
        OPSI_C: '',
        OPSI_D: '',
        KUNCI: '',
        BOBOT: 5,
        RUBRIK: 'Menyebutkan interaksi makhluk hidup & lingkungan',
      },
    ]);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Soal_CBT');
    XLSX.writeFile(wb, 'template-soal-cbt.xlsx');
  }

  async function handleImportExcel(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file || !selectedExamId) return;
    setBusy(true);
    setToast(null);
    try {
      const buf = await file.arrayBuffer();
      const wb = XLSX.read(buf);
      const sheet = wb.Sheets[wb.SheetNames[0]];
      const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet);

      const formatted = rows
        .map((r) => {
          const tipeRaw = String(r.TIPE || 'PG').trim().toUpperCase();
          const qText = String(r.PERTANYAAN || '').trim();
          if (!qText) return null;
          const weightVal = Number(r.BOBOT) || (tipeRaw === 'ESAI' ? 5 : 2);
          const contentHtml = `<p>${qText.replace(/</g, '&lt;').replace(/>/g, '&gt;')}</p>`;

          if (tipeRaw === 'ESAI') {
            return {
              question_type: 'ESAI' as const,
              content_html: contentHtml,
              options_json: [],
              answer_key_json: {},
              essay_rubric: String(r.RUBRIK || '').trim() || null,
              essay_min_chars: 0,
              weight: weightVal,
              is_required: true,
            };
          }
          if (tipeRaw === 'ISIAN' || tipeRaw === 'ISIAN_SINGKAT') {
            const keys = String(r.KUNCI || '')
              .split('|')
              .map((s) => s.trim())
              .filter(Boolean);
            if (keys.length === 0) return null;
            return {
              question_type: 'ISIAN_SINGKAT' as const,
              content_html: contentHtml,
              options_json: [],
              answer_key_json: { acceptedAnswers: keys },
              essay_rubric: null,
              essay_min_chars: 0,
              weight: weightVal,
              is_required: true,
            };
          }
          // Default PG / PG_KOMPLEKS
          const opts = ['A', 'B', 'C', 'D', 'E']
            .map((lbl) => ({
              id: lbl,
              label: lbl,
              text: String(r[`OPSI_${lbl}`] || '').trim(),
            }))
            .filter((o) => o.text);
          if (opts.length < 2) return null;
          const kunci = String(r.KUNCI || 'A').trim().toUpperCase();
          if (tipeRaw === 'PGK' || tipeRaw === 'PG_KOMPLEKS') {
            return {
              question_type: 'PG_KOMPLEKS' as const,
              content_html: contentHtml,
              options_json: opts,
              answer_key_json: {
                correctOptionIds: kunci.split(/[,\s;]+/).filter(Boolean),
              },
              essay_rubric: null,
              essay_min_chars: 0,
              weight: weightVal,
              is_required: true,
            };
          }
          return {
            question_type: 'PG' as const,
            content_html: contentHtml,
            options_json: opts,
            answer_key_json: { correctOptionId: kunci.slice(0, 1) },
            essay_rubric: null,
            essay_min_chars: 0,
            weight: weightVal,
            is_required: true,
          };
        })
        .filter(Boolean);

      if (formatted.length === 0) {
        setToast({ type: 'err', text: 'Tidak ada baris soal valid pada file Excel tersebut.' });
        return;
      }

      const res = await fetch('/api/cbt/questions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'BULK_INSERT',
          exam_id: selectedExamId,
          questions: formatted,
        }),
      });
      const json = (await res.json()) as { insertedCount?: number; error?: string };
      if (!res.ok) {
        setToast({ type: 'err', text: json.error || 'Gagal mengimpor soal Excel.' });
      } else {
        setToast({
          type: 'ok',
          text: `${json.insertedCount ?? formatted.length} soal dari Excel berhasil diimpor.`,
        });
        await Promise.all([loadQuestions(selectedExamId), loadExams()]);
      }
    } finally {
      e.target.value = '';
      setBusy(false);
    }
  }

  async function handleImportDocx(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file || !selectedExamId) return;
    setBusy(true);
    setToast(null);
    try {
      const fd = new FormData();
      fd.append('exam_id', selectedExamId);
      fd.append('file', file);
      const res = await fetch('/api/cbt/questions/import-docx', {
        method: 'POST',
        body: fd,
      });
      const json = (await res.json()) as {
        insertedCount?: number;
        skippedErrors?: number;
        error?: string;
      };
      if (!res.ok) {
        setToast({ type: 'err', text: json.error || 'Gagal mengimpor file Word (.docx).' });
      } else {
        setToast({
          type: 'ok',
          text: `${json.insertedCount ?? 0} soal berhasil diimpor dari Word (.docx)${
            json.skippedErrors ? ` (${json.skippedErrors} blok dilewati karena format tidak valid)` : ''
          }.`,
        });
        await Promise.all([loadQuestions(selectedExamId), loadExams()]);
      }
    } finally {
      e.target.value = '';
      setBusy(false);
    }
  }

  async function handleCopyFromExam() {
    if (!selectedExamId || !copySourceExamId || selectedExamId === copySourceExamId) return;
    setBusy(true);
    setToast(null);
    try {
      const res = await fetch('/api/cbt/questions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'COPY_FROM_EXAM',
          source_exam_id: copySourceExamId,
          target_exam_id: selectedExamId,
        }),
      });
      const json = (await res.json()) as { insertedCount?: number; error?: string };
      if (!res.ok) {
        setToast({ type: 'err', text: json.error || 'Gagal menyalin soal.' });
      } else {
        setToast({
          type: 'ok',
          text: `${json.insertedCount ?? 0} soal berhasil disalin ke ujian ini.`,
        });
        await Promise.all([loadQuestions(selectedExamId), loadExams()]);
      }
    } finally {
      setBusy(false);
    }
  }

  async function handleDeleteQuestions(ids: string[]) {
    if (ids.length === 0) return;
    if (!window.confirm(`Hapus ${ids.length} butir soal terpilih?`)) return;
    setBusy(true);
    try {
      const res = await fetch(`/api/cbt/questions?ids=${encodeURIComponent(ids.join(','))}`, {
        method: 'DELETE',
      });
      if (res.ok) {
        setToast({ type: 'ok', text: `${ids.length} soal dihapus.` });
        await Promise.all([loadQuestions(selectedExamId), loadExams()]);
      } else {
        const json = (await res.json().catch(() => ({}))) as { error?: string };
        setToast({ type: 'err', text: json.error || 'Gagal menghapus soal.' });
      }
    } finally {
      setBusy(false);
    }
  }

  async function openMediaPicker(kind: 'IMAGE' | 'AUDIO', onSelect: (url: string) => void) {
    setMediaPicker({ kind, onSelect });
    const res = await fetch(`/api/cbt/media?type=${kind}`, { cache: 'no-store' });
    const json = (await res.json()) as { assets?: MediaAsset[] };
    setMediaAssets(json.assets || []);
  }

  const loadMasterBank = useCallback(async () => {
    if (!selectedExamId) return;
    setMasterLoading(true);
    try {
      const qs = new URLSearchParams({ exam_id: selectedExamId });
      if (masterFilterType !== 'ALL') qs.set('question_type', masterFilterType);
      if (masterSearch.trim()) qs.set('q', masterSearch.trim());
      const res = await fetch(`/api/cbt/master-bank?${qs.toString()}`, { cache: 'no-store' });
      const json = (await res.json()) as {
        ok?: boolean;
        migrationRequired?: boolean;
        items?: MasterQuestionRow[];
        quotaSummary?: MasterQuotaSummary | null;
      };
      setMasterMigrationRequired(Boolean(json.migrationRequired));
      setMasterItems(json.items || []);
      setMasterQuotaSummary(json.quotaSummary ?? null);
      setSelectedMasterIds(new Set());
    } finally {
      setMasterLoading(false);
    }
  }, [selectedExamId, masterFilterType, masterSearch]);

  useEffect(() => {
    if (inputMode !== 'MASTER' || !selectedExamId) return;
    const id = window.setTimeout(() => {
      void loadMasterBank();
    }, 0);
    return () => window.clearTimeout(id);
  }, [inputMode, selectedExamId, loadMasterBank]);

  async function handleImportFromMaster() {
    if (!selectedExamId || selectedMasterIds.size === 0) return;
    setBusy(true);
    setToast(null);
    try {
      const res = await fetch('/api/cbt/master-bank', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'IMPORT_TO_EXAM',
          target_exam_id: selectedExamId,
          master_question_ids: Array.from(selectedMasterIds),
        }),
      });
      const json = (await res.json()) as { importedCount?: number; error?: string };
      if (!res.ok) {
        setToast({ type: 'err', text: json.error || 'Gagal mengimpor dari Bank Soal Induk.' });
      } else {
        setToast({
          type: 'ok',
          text: `${json.importedCount ?? 0} soal berhasil diimpor dari Bank Soal Induk.`,
        });
        setSelectedMasterIds(new Set());
        await Promise.all([loadQuestions(selectedExamId), loadExams(), loadMasterBank()]);
      }
    } finally {
      setBusy(false);
    }
  }

  async function handlePublishSelectedToMaster() {
    if (!selectedExamId || selectedQIds.size === 0) return;
    setBusy(true);
    setToast(null);
    try {
      const res = await fetch('/api/cbt/master-bank', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'PUBLISH_FROM_EXAM',
          exam_id: selectedExamId,
          question_ids: Array.from(selectedQIds),
          semester: 'UMUM',
        }),
      });
      const json = (await res.json()) as { publishedCount?: number; error?: string };
      if (!res.ok) {
        setToast({ type: 'err', text: json.error || 'Gagal menyetor soal ke Bank Induk.' });
      } else {
        setToast({
          type: 'ok',
          text: `${json.publishedCount ?? 0} soal berhasil disetor ke Bank Soal Induk institusional.`,
        });
        setSelectedQIds(new Set());
      }
    } finally {
      setBusy(false);
    }
  }

  async function loadExamPdfMeta(exam: ExamOption) {
    const [instSettings, currentUser] = await Promise.all([
      fetchInstitutionSettings().catch(() => null),
      fetchPortalUser().catch(() => null),
    ]);
    const instRecord = instSettings as (typeof instSettings & {
      head_title_label?: string | null;
      headmaster_nip?: string | null;
    }) | null;

    return {
      examTitle: exam.title,
      subjectName: exam.subject_name || null,
      classroomsLabel: (exam.classroom_names || []).join(', ') || null,
      academicYear: exam.academic_year_name || null,
      semester: exam.semester || null,
      durationMinutes: exam.duration_minutes ?? null,
      startAt: exam.start_at || null,
      authorName: exam.author_name || currentUser?.fullName || null,
      institution: instRecord
        ? {
            name: instRecord.name || null,
            short_name: instRecord.short_name || null,
            npsn: instRecord.npsn || null,
            nsm: instRecord.nsm || null,
            accreditation: instRecord.accreditation || null,
            address: instRecord.address || null,
            phone: instRecord.phone || null,
            email: instRecord.email || null,
            website_url: instRecord.website_url || null,
            logo_url: instRecord.logo_url || null,
            head_title_label: instRecord.head_title_label || null,
            headmaster_name: instRecord.headmaster_name || null,
            headmaster_nip: instRecord.headmaster_nip || null,
          }
        : null,
    };
  }

  async function handleDownloadBlueprintPdf() {
    const exam = exams.find((e) => e.id === selectedExamId);
    if (!exam || questions.length === 0) return;
    const meta = await loadExamPdfMeta(exam);
    await generateCbtBlueprintPdf(questions, meta);
  }

  const allFilteredSelected =
    filteredQuestions.length > 0 && filteredQuestions.every((q) => selectedQIds.has(q.id));

  function toggleSelectAllFiltered() {
    setSelectedQIds((prev) => {
      const next = new Set(prev);
      if (allFilteredSelected) {
        for (const q of filteredQuestions) next.delete(q.id);
      } else {
        for (const q of filteredQuestions) next.add(q.id);
      }
      return next;
    });
  }

  function renderCleanAnswerKey(q: QuestionRow) {
    const key = q.answer_key_json || {};

    if (q.question_type === 'PG') {
      const correctId = String(key.correctOptionId || '').trim().toUpperCase();
      const opts = Array.isArray(q.options_json) ? (q.options_json as PgOptionDraft[]) : [];
      const matched = opts.find((o) => o.id.toUpperCase() === correctId);
      const optHtml = matched?.text ? prepareRichTextHtmlForRender(matched.text, 'inline') : '';
      return (
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="px-2 py-0.5 rounded-md bg-emerald-700 text-white font-extrabold text-[11px] shrink-0">
            Opsi {correctId || '—'}
          </span>
          {optHtml && (
            <span
              className="prose prose-xs max-w-none text-emerald-950 font-medium [&_p]:inline [&_p]:m-0"
              dangerouslySetInnerHTML={{ __html: optHtml }}
            />
          )}
        </div>
      );
    }

    if (q.question_type === 'PG_KOMPLEKS') {
      const ids = Array.isArray(key.correctOptionIds)
        ? (key.correctOptionIds as string[]).map((s) => String(s).toUpperCase())
        : [];
      const opts = Array.isArray(q.options_json) ? (q.options_json as PgOptionDraft[]) : [];
      if (ids.length === 0) return <span className="text-slate-500 italic">Belum ada kunci jawaban</span>;
      return (
        <ul className="space-y-1 mt-1">
          {ids.map((id) => {
            const matched = opts.find((o) => o.id.toUpperCase() === id);
            const optHtml = matched?.text ? prepareRichTextHtmlForRender(matched.text, 'inline') : '';
            return (
              <li key={id} className="flex items-start gap-1.5">
                <span className="px-1.5 py-0.5 rounded bg-emerald-700 text-white font-extrabold text-[10px] shrink-0">
                  {id}
                </span>
                {optHtml ? (
                  <span
                    className="prose prose-xs max-w-none text-emerald-950 font-medium [&_p]:inline [&_p]:m-0"
                    dangerouslySetInnerHTML={{ __html: optHtml }}
                  />
                ) : (
                  <span className="text-emerald-950 font-medium">Opsi {id}</span>
                )}
              </li>
            );
          })}
        </ul>
      );
    }

    if (q.question_type === 'BENAR_SALAH') {
      const stMap = (key.statements || {}) as Record<string, boolean>;
      const statements = Array.isArray(q.options_json) ? (q.options_json as BsStatementDraft[]) : [];
      if (statements.length === 0) return <span className="text-slate-500 italic">Belum ada pernyataan</span>;
      return (
        <div className="flex flex-wrap gap-1.5 mt-1">
          {statements.map((st, idx) => {
            const val = stMap[st.id];
            return (
              <span
                key={st.id}
                className={`px-2 py-0.5 rounded-md text-[11px] font-bold border ${
                  val === true
                    ? 'bg-emerald-100 border-emerald-300 text-emerald-900'
                    : val === false
                    ? 'bg-rose-100 border-rose-300 text-rose-900'
                    : 'bg-white border-slate-200 text-slate-600'
                }`}
              >
                #{idx + 1}: {typeof val === 'boolean' ? (val ? 'Benar' : 'Salah') : '—'}
              </span>
            );
          })}
        </div>
      );
    }

    if (q.question_type === 'MENJODOHKAN') {
      const pairsMap = (key.pairs || {}) as Record<string, string>;
      const items = Array.isArray(q.options_json)
        ? (q.options_json as JodohPairDraft[]).filter((p) => !p.isDistractor)
        : [];
      if (items.length === 0) return <span className="text-slate-500 italic">Belum ada pasangan</span>;
      return (
        <ul className="space-y-1 mt-1">
          {items.map((p, idx) => {
            const leftHtml = prepareRichTextHtmlForRender(p.left || `Item ${idx + 1}`, 'inline');
            const rightHtml = prepareRichTextHtmlForRender(pairsMap[p.id] || p.right || '—', 'inline');
            return (
              <li key={p.id} className="text-emerald-950 flex flex-wrap items-baseline gap-1">
                <span className="font-bold">{idx + 1}.</span>
                <span
                  className="prose prose-xs max-w-none [&_p]:inline [&_p]:m-0"
                  dangerouslySetInnerHTML={{ __html: leftHtml }}
                />
                <span className="font-extrabold text-emerald-700">→</span>
                <span
                  className="prose prose-xs max-w-none font-semibold [&_p]:inline [&_p]:m-0"
                  dangerouslySetInnerHTML={{ __html: rightHtml }}
                />
              </li>
            );
          })}
        </ul>
      );
    }

    if (q.question_type === 'ISIAN_SINGKAT') {
      const blanksKey = Array.isArray(key.blanks)
        ? (key.blanks as Array<{
            id?: string;
            label?: string;
            acceptedAnswers?: string[];
            acceptedAnswersHtml?: string;
          }>)
        : [];
      if (blanksKey.length > 0) {
        return (
          <ul className="space-y-1 mt-1">
            {blanksKey.map((b, idx) => {
              const rawSource =
                typeof b.acceptedAnswersHtml === 'string' && b.acceptedAnswersHtml.trim()
                  ? b.acceptedAnswersHtml
                  : Array.isArray(b.acceptedAnswers)
                  ? b.acceptedAnswers.join(' / ')
                  : '—';
              return (
                <li key={b.id || idx} className="text-emerald-950 flex flex-wrap items-baseline gap-1">
                  <span className="font-bold">{b.label || `Isian ${idx + 1}`}:</span>
                  <span
                    className="prose prose-xs max-w-none font-semibold [&_p]:inline [&_p]:m-0"
                    dangerouslySetInnerHTML={{
                      __html: prepareRichTextHtmlForRender(rawSource, 'inline'),
                    }}
                  />
                </li>
              );
            })}
          </ul>
        );
      }
      const rawSource =
        typeof key.acceptedAnswersHtml === 'string' && key.acceptedAnswersHtml.trim()
          ? key.acceptedAnswersHtml
          : Array.isArray(key.acceptedAnswers) && key.acceptedAnswers.length > 0
          ? (key.acceptedAnswers as string[]).join(' / ')
          : '';
      return rawSource ? (
        <span
          className="prose prose-xs max-w-none font-semibold text-emerald-950 [&_p]:inline [&_p]:m-0"
          dangerouslySetInnerHTML={{ __html: prepareRichTextHtmlForRender(rawSource, 'inline') }}
        />
      ) : (
        <span className="text-slate-500 italic">Belum ada kunci jawaban</span>
      );
    }

    // ESAI
    return q.essay_rubric ? (
      <div
        className="prose prose-xs max-w-none text-emerald-950 mt-0.5"
        dangerouslySetInnerHTML={{ __html: prepareRichTextHtmlForRender(q.essay_rubric, 'block') }}
      />
    ) : (
      <span className="text-emerald-950">
        Dikoreksi manual oleh guru berdasarkan rubrik penilaian.
      </span>
    );
  }

  async function handleDownloadExamPaperPdf() {
    const exam = exams.find((e) => e.id === selectedExamId);
    if (!exam || questions.length === 0) return;
    const meta = await loadExamPdfMeta(exam);
    await generateCbtExamPaperPdf(questions, meta);
  }

  function handleExportProgressExcel() {
    const rows = exams.map((e, i) => ({
      No: i + 1,
      Ujian: e.title,
      Mapel: e.subject_name || '-',
      Rombel: (e.classroom_names || []).join(', '),
      Status: e.status || 'DRAFT',
      Total_Soal: e.question_count ?? 0,
      PG: e.question_counts_by_type?.PG ?? 0,
      PG_Kompleks: e.question_counts_by_type?.PG_KOMPLEKS ?? 0,
      Benar_Salah: e.question_counts_by_type?.BENAR_SALAH ?? 0,
      Menjodohkan: e.question_counts_by_type?.MENJODOHKAN ?? 0,
      Isian: e.question_counts_by_type?.ISIAN_SINGKAT ?? 0,
      Esai: e.question_counts_by_type?.ESAI ?? 0,
    }));
    const ws = XLSX.utils.json_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Progress_Soal');
    XLSX.writeFile(wb, `progress-pembuatan-soal-${new Date().toISOString().slice(0, 10)}.xlsx`);
  }

  return (
    <div className="space-y-5">
      {/* Header & Main Sub-tabs */}
      <div className="bg-white rounded-2xl border border-slate-200/80 p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-2xl bg-indigo-50 border border-indigo-100 text-indigo-700 flex items-center justify-center shrink-0">
            <BookOpenCheck className="w-5 h-5" />
          </div>
          <div>
            <h1 className="text-base sm:text-lg font-extrabold text-slate-900">
              Bank Soal Multi-Tipe &amp; Progress Soal
            </h1>
            <p className="text-xs text-slate-500 mt-0.5">
              Input soal secara Manual, Batch Multi-Tipe, Import Excel, atau Salin antar ujian.
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setMainTab('BANK')}
            className={`min-h-[38px] px-3.5 py-2 rounded-xl text-xs font-semibold ${
              mainTab === 'BANK'
                ? 'bg-emerald-700 text-white'
                : 'bg-white border border-slate-200 text-slate-600'
            }`}
          >
            Kelola Bank Soal
          </button>
          <button
            type="button"
            onClick={() => setMainTab('PROGRESS')}
            className={`min-h-[38px] px-3.5 py-2 rounded-xl text-xs font-semibold ${
              mainTab === 'PROGRESS'
                ? 'bg-emerald-700 text-white'
                : 'bg-white border border-slate-200 text-slate-600'
            }`}
          >
            Progress Pembuatan Soal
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
          {toast.type === 'ok' ? (
            <CheckCircle2 className="w-4 h-4 shrink-0" />
          ) : (
            <AlertTriangle className="w-4 h-4 shrink-0" />
          )}
          <span>{toast.text}</span>
        </div>
      )}

      {mainTab === 'PROGRESS' ? (
        <div className="bg-white rounded-2xl border border-slate-200/80 p-4 sm:p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-bold text-slate-900">
              Rekap Progress Pembuatan Soal ({exams.length} Ujian)
            </h2>
            <button
              type="button"
              onClick={handleExportProgressExcel}
              disabled={exams.length === 0}
              className="min-h-[36px] inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold disabled:opacity-40"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              Export Excel
            </button>
          </div>
          <div className="overflow-x-auto rounded-xl border border-slate-200">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 text-slate-600 font-semibold border-b border-slate-200">
                <tr>
                  <th className="px-3 py-2.5">Ujian &amp; Mapel</th>
                  <th className="px-3 py-2.5 text-center">Total</th>
                  <th className="px-3 py-2.5 text-center">PG</th>
                  <th className="px-3 py-2.5 text-center">PGK</th>
                  <th className="px-3 py-2.5 text-center">B/S</th>
                  <th className="px-3 py-2.5 text-center">Jodoh</th>
                  <th className="px-3 py-2.5 text-center">Isian</th>
                  <th className="px-3 py-2.5 text-center">Esai</th>
                  <th className="px-3 py-2.5 text-right">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {exams.map((ex) => (
                  <tr key={ex.id} className="hover:bg-slate-50/70">
                    <td className="px-3 py-2.5">
                      <div className="font-bold text-slate-900">{ex.title}</div>
                      <div className="text-[11px] text-slate-500">{ex.subject_name}</div>
                    </td>
                    <td className="px-3 py-2.5 text-center font-extrabold text-emerald-700">
                      {ex.question_count ?? 0}
                    </td>
                    <td className="px-3 py-2.5 text-center">{ex.question_counts_by_type?.PG ?? 0}</td>
                    <td className="px-3 py-2.5 text-center">{ex.question_counts_by_type?.PG_KOMPLEKS ?? 0}</td>
                    <td className="px-3 py-2.5 text-center">{ex.question_counts_by_type?.BENAR_SALAH ?? 0}</td>
                    <td className="px-3 py-2.5 text-center">{ex.question_counts_by_type?.MENJODOHKAN ?? 0}</td>
                    <td className="px-3 py-2.5 text-center">{ex.question_counts_by_type?.ISIAN_SINGKAT ?? 0}</td>
                    <td className="px-3 py-2.5 text-center">{ex.question_counts_by_type?.ESAI ?? 0}</td>
                    <td className="px-3 py-2.5 text-right">
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedExamId(ex.id);
                          setMainTab('BANK');
                        }}
                        className="px-2.5 py-1 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-emerald-800 font-semibold text-[11px]"
                      >
                        Kelola Soal →
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        <>
          {/* Exam Selector + Quota Chips */}
          <div className="bg-white rounded-2xl border border-slate-200/80 p-4 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
              <div className="flex-1 max-w-xl">
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  Pilih Jadwal Ujian / Kuis
                </label>
                <select
                  value={selectedExamId}
                  onChange={(e) => setSelectedExamId(e.target.value)}
                  disabled={loading}
                  className="w-full min-h-[40px] rounded-xl border border-slate-300 px-3 py-1.5 text-xs font-semibold bg-white"
                >
                  {exams.length === 0 && <option value="">Belum ada jadwal ujian</option>}
                  {groupExamsBySchedule(exams).map((grp) => (
                    <optgroup key={grp.groupLabel} label={grp.groupLabel}>
                      {grp.items.map((ex) => (
                        <option key={ex.id} value={ex.id}>
                          {ex.title} ({ex.subject_name}) — {ex.question_count ?? 0} soal
                        </option>
                      ))}
                    </optgroup>
                  ))}
                </select>
              </div>
              <div className="flex flex-wrap items-center gap-2 pt-4 sm:pt-0">
                {selectedExamId && questions.length > 0 ? (
                  <Link
                    href={`/cbt/preview/${selectedExamId}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="min-h-[38px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold shadow-xs"
                  >
                    <Eye className="w-3.5 h-3.5" />
                    Preview Tampilan Siswa
                  </Link>
                ) : (
                  <button
                    type="button"
                    disabled
                    className="min-h-[38px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-700 text-white text-xs font-bold opacity-40"
                  >
                    <Eye className="w-3.5 h-3.5" />
                    Preview Tampilan Siswa
                  </button>
                )}
                <button
                  type="button"
                  onClick={handleDownloadExamPaperPdf}
                  disabled={questions.length === 0}
                  className="min-h-[38px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-200 hover:bg-slate-50 text-xs font-semibold text-slate-700 disabled:opacity-40"
                >
                  <FileText className="w-3.5 h-3.5" />
                  Lembar Soal PDF
                </button>
                <button
                  type="button"
                  onClick={handleDownloadBlueprintPdf}
                  disabled={questions.length === 0}
                  className="min-h-[38px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-indigo-200 bg-indigo-50 hover:bg-indigo-100 text-xs font-semibold text-indigo-800 disabled:opacity-40"
                >
                  <FileCheck2 className="w-3.5 h-3.5" />
                  Kisi-Kisi &amp; Kartu Soal PDF
                </button>
                <button
                  type="button"
                  onClick={() => selectedExamId && void loadQuestions(selectedExamId)}
                  className="min-h-[38px] px-3 py-1.5 rounded-xl border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${qLoading ? 'animate-spin' : ''}`} />
                </button>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
              <span className="px-2.5 py-1 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-800 font-bold">
                Total: {questions.length} soal
              </span>
              {CBT_QUESTION_TYPE_ORDER.map((t) => {
                const rule = activeQuotas[t];
                const count = countsByType[t] || 0;
                const max = rule?.max ?? 0;
                const isEnabled = rule?.enabled !== false;
                const fulfilled = isEnabled && max > 0 && count >= max;
                if (!isEnabled && count === 0) return null;
                return (
                  <span
                    key={t}
                    className={`px-2 py-1 rounded-lg font-medium ${
                      !isEnabled
                        ? 'bg-rose-50 border border-rose-200 text-rose-700'
                        : fulfilled
                        ? 'bg-emerald-50 border border-emerald-200 text-emerald-800'
                        : 'bg-amber-50 border border-amber-200 text-amber-800'
                    }`}
                  >
                    {CBT_QUESTION_TYPE_LABELS[t]}:{' '}
                    <strong>
                      {count}
                      {max > 0 ? `/${max}` : ''}
                    </strong>
                    {isEnabled ? (fulfilled ? ' ✓' : ' (kurang)') : ' (nonaktif)'}
                  </span>
                );
              })}
            </div>
          </div>

          {/* 4 Mode Input Panel */}
          {selectedExamId && (
            <div className="bg-white rounded-2xl border border-slate-200/80 p-4 sm:p-5 space-y-4">
              <div className="flex flex-wrap items-center gap-2 border-b border-slate-100 pb-3">
                {(
                  [
                    { id: 'MANUAL', label: editingQId ? 'Edit Soal Manual' : 'Input Manual', icon: Plus },
                    { id: 'BATCH', label: 'Batch Multi-Tipe', icon: Layers },
                    { id: 'EXCEL', label: 'Import Excel', icon: FileSpreadsheet },
                    { id: 'COPY', label: 'Salin dari Ujian Lain', icon: Copy },
                    { id: 'MASTER', label: 'Bank Soal Induk (Maks 50%)', icon: Database },
                  ] as const
                ).map((m) => {
                  const Icon = m.icon;
                  return (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => setInputMode(m.id)}
                      className={`min-h-[36px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold transition ${
                        inputMode === m.id
                          ? 'bg-slate-900 text-white'
                          : 'bg-slate-50 text-slate-600 hover:bg-slate-100'
                      }`}
                    >
                      <Icon className="w-3.5 h-3.5" />
                      {m.label}
                    </button>
                  );
                })}
              </div>

              {/* MODE 1: MANUAL */}
              {inputMode === 'MANUAL' && (
                <form onSubmit={handleSaveManual} className="space-y-3.5">
                  <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                    <div className="sm:col-span-2">
                      <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                        Tipe Soal
                      </label>
                      <select
                        value={qType}
                        onChange={(e) => {
                          const nextType = e.target.value as CbtQuestionType;
                          setQType(nextType);
                          if (!editingQId && activeQuotas[nextType]?.defaultWeight) {
                            setWeight(activeQuotas[nextType].defaultWeight);
                          }
                        }}
                        className="w-full min-h-[38px] rounded-xl border border-slate-300 px-3 py-1.5 text-xs bg-white"
                      >
                        {CBT_QUESTION_TYPE_ORDER.map((t) => {
                          const enabled = activeQuotas[t]?.enabled !== false;
                          return (
                            <option key={t} value={t} disabled={!enabled}>
                              {CBT_QUESTION_TYPE_LABELS[t]}
                              {!enabled
                                ? ' (Dinonaktifkan Admin)'
                                : ` · Default ${activeQuotas[t]?.defaultWeight ?? 2} poin`}
                            </option>
                          );
                        })}
                      </select>
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                        Bobot Poin{' '}
                        <span className="text-[10px] font-normal text-emerald-700">
                          (Default: {activeQuotas[qType]?.defaultWeight ?? 2})
                        </span>
                      </label>
                      <input
                        type="number"
                        step="0.5"
                        min={0.5}
                        max={100}
                        value={weight}
                        onChange={(e) => setWeight(Number(e.target.value))}
                        className="w-full min-h-[38px] rounded-xl border border-slate-300 px-3 py-1.5 text-xs"
                      />
                    </div>
                    {qType === 'ESAI' && (
                      <div>
                        <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                          Min. Karakter Esai
                        </label>
                        <input
                          type="number"
                          min={0}
                          value={essayMinChars}
                          onChange={(e) => setEssayMinChars(Number(e.target.value))}
                          className="w-full min-h-[38px] rounded-xl border border-slate-300 px-3 py-1.5 text-xs"
                        />
                      </div>
                    )}
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                        Level Kognitif (Kisi-Kisi)
                      </label>
                      <select
                        value={cognitiveLevel}
                        onChange={(e) => setCognitiveLevel(e.target.value as '' | CbtCognitiveLevel)}
                        className="w-full min-h-[38px] rounded-xl border border-slate-300 px-3 py-1.5 text-xs bg-white"
                      >
                        <option value="">-- Opsional --</option>
                        {(Object.keys(CBT_COGNITIVE_LEVEL_LABELS) as CbtCognitiveLevel[]).map((lv) => (
                          <option key={lv} value={lv}>
                            {CBT_COGNITIVE_LEVEL_LABELS[lv]}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                        Maks. Putar Audio (0 = Bebas)
                      </label>
                      <input
                        type="number"
                        min={0}
                        max={20}
                        value={maxAudioPlays}
                        onChange={(e) => setMaxAudioPlays(Math.max(0, Math.min(20, Number(e.target.value) || 0)))}
                        className="w-full min-h-[38px] rounded-xl border border-slate-300 px-3 py-1.5 text-xs"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                      KD / Tujuan Pembelajaran (TP) — Opsional (untuk Kisi-Kisi &amp; Kartu Soal)
                    </label>
                    <input
                      type="text"
                      maxLength={240}
                      value={kdTp}
                      onChange={(e) => setKdTp(e.target.value)}
                      placeholder="Contoh: Menganalisis proses fotosintesis dan faktor yang memengaruhinya"
                      className="w-full min-h-[36px] rounded-xl border border-slate-300 px-3 py-1.5 text-xs"
                    />
                  </div>

                  <div ref={questionStemRef} className="scroll-mt-24">
                    <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                      Teks Pertanyaan <span className="text-rose-600">*</span> (Rich Text Editor + Simbol Matematika + Sisip Gambar/Audio)
                    </label>
                    <CbtRichTextInput
                      value={contentText}
                      onChange={setContentText}
                      mode="full"
                      stickyToolbar
                      allowInlineMedia
                      maxMediaCount={5}
                      extraMediaCount={(mediaUrl.trim() ? 1 : 0) + (audioUrl.trim() ? 1 : 0)}
                      onPickGalleryMedia={(kind, onSelect) => void openMediaPicker(kind, onSelect)}
                      placeholder="Tulis pertanyaan di sini... Gunakan tombol Gambar / Audio di toolbar untuk menyisipkan hingga 5 media langsung."
                      ariaLabel="Teks Pertanyaan"
                    />
                  </div>

                  {/* Dynamic Option Editor per Type */}
                  {(qType === 'PG' || qType === 'PG_KOMPLEKS') && (
                    <div className="space-y-3 p-3.5 rounded-xl bg-slate-50 border border-slate-200">
                      <p className="text-[11px] font-bold text-slate-700">
                        Opsi Jawaban &amp; Kunci ({qType === 'PG' ? 'Pilih 1 benar' : 'Centang semua yang benar'}) — Mendukung Rich Text, Gambar &amp; Audio
                      </p>
                      {pgOptions.map((opt, idx) => (
                        <div key={opt.id} className="p-2.5 rounded-xl bg-white border border-slate-200 space-y-2">
                          <div className="flex items-start gap-2">
                            <div className="pt-2 flex items-center gap-1.5 shrink-0">
                              {qType === 'PG' ? (
                                <input
                                  type="radio"
                                  name="pg_key"
                                  checked={pgCorrect === opt.id}
                                  onChange={() => setPgCorrect(opt.id)}
                                />
                              ) : (
                                <input
                                  type="checkbox"
                                  checked={pgkCorrect.includes(opt.id)}
                                  onChange={(e) =>
                                    setPgkCorrect((prev) =>
                                      e.target.checked
                                        ? [...prev, opt.id]
                                        : prev.filter((x) => x !== opt.id)
                                    )
                                  }
                                />
                              )}
                              <span className="w-5 text-xs font-extrabold text-slate-800">{opt.id}.</span>
                            </div>
                            <div className="flex-1 min-w-0 space-y-1.5">
                              <CbtRichTextInput
                                value={opt.text}
                                onChange={(html) =>
                                  setPgOptions((prev) =>
                                    prev.map((item, i) => (i === idx ? { ...item, text: html } : item))
                                  )
                                }
                                mode="compact"
                                allowInlineMedia
                                maxMediaCount={3}
                                extraMediaCount={(opt.imageUrl ? 1 : 0) + (opt.audioUrl ? 1 : 0)}
                                onPickGalleryMedia={(kind, onSelect) => void openMediaPicker(kind, onSelect)}
                                placeholder={`Teks opsi ${opt.id}...`}
                                ariaLabel={`Opsi ${opt.id}`}
                              />
                              <CbtItemMediaBar
                                imageUrl={opt.imageUrl}
                                audioUrl={opt.audioUrl}
                                maxMediaCount={3}
                                currentTotalMedia={
                                  countInlineMediaInHtml(opt.text) +
                                  (opt.imageUrl ? 1 : 0) +
                                  (opt.audioUrl ? 1 : 0)
                                }
                                onChangeImage={(url) =>
                                  setPgOptions((prev) =>
                                    prev.map((item, i) => (i === idx ? { ...item, imageUrl: url } : item))
                                  )
                                }
                                onChangeAudio={(url) =>
                                  setPgOptions((prev) =>
                                    prev.map((item, i) => (i === idx ? { ...item, audioUrl: url } : item))
                                  )
                                }
                                onPickGallery={(kind) =>
                                  void openMediaPicker(kind, (url) =>
                                    setPgOptions((prev) =>
                                      prev.map((item, i) =>
                                        i === idx
                                          ? kind === 'IMAGE'
                                            ? { ...item, imageUrl: url }
                                            : { ...item, audioUrl: url }
                                          : item
                                      )
                                    )
                                  )
                                }
                              />
                            </div>
                          </div>
                        </div>
                      ))}
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-[10px] text-slate-500">
                          Maksimal opsi sesuai aturan ujian:{' '}
                          <strong>
                            {activeQuotas[qType === 'PG_KOMPLEKS' ? 'PG_KOMPLEKS' : 'PG'].optionCount ?? 5} opsi
                          </strong>
                        </span>
                        <div className="flex items-center gap-3">
                          {pgOptions.length > 2 && (
                            <button
                              type="button"
                              onClick={() => setPgOptions((prev) => prev.slice(0, -1))}
                              className="text-[11px] font-semibold text-rose-600 hover:underline"
                            >
                              - Hapus Opsi Terakhir
                            </button>
                          )}
                          {pgOptions.length <
                            (activeQuotas[qType === 'PG_KOMPLEKS' ? 'PG_KOMPLEKS' : 'PG'].optionCount ?? 5) && (
                            <button
                              type="button"
                              onClick={() => {
                                const nextChar = String.fromCharCode(65 + pgOptions.length);
                                setPgOptions((prev) => [
                                  ...prev,
                                  { id: nextChar, label: nextChar, text: '', imageUrl: null, audioUrl: null },
                                ]);
                              }}
                              className="text-[11px] font-semibold text-emerald-700 hover:underline"
                            >
                              + Tambah Opsi {String.fromCharCode(65 + pgOptions.length)}
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  )}

                  {qType === 'BENAR_SALAH' && (
                    <div className="space-y-3 p-3.5 rounded-xl bg-slate-50 border border-slate-200">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <p className="text-[11px] font-bold text-slate-700">
                          Daftar Pernyataan Benar / Salah — Mendukung Rich Text, Gambar &amp; Audio
                        </p>
                        <span className="text-[10px] font-semibold text-slate-500">
                          Aturan: {activeQuotas.BENAR_SALAH.minStatements ?? 2}–
                          {activeQuotas.BENAR_SALAH.maxStatements ?? 5} pernyataan
                        </span>
                      </div>
                      {bsStatements.map((st, idx) => (
                        <div key={st.id} className="p-2.5 rounded-xl bg-white border border-slate-200 space-y-2">
                          <div className="flex flex-col sm:flex-row sm:items-start gap-2">
                            <div className="flex-1 min-w-0 space-y-1.5">
                              <CbtRichTextInput
                                value={st.text}
                                onChange={(html) =>
                                  setBsStatements((prev) =>
                                    prev.map((x, i) => (i === idx ? { ...x, text: html } : x))
                                  )
                                }
                                mode="compact"
                                allowInlineMedia
                                maxMediaCount={3}
                                extraMediaCount={(st.imageUrl ? 1 : 0) + (st.audioUrl ? 1 : 0)}
                                onPickGalleryMedia={(kind, onSelect) => void openMediaPicker(kind, onSelect)}
                                placeholder={`Pernyataan ${idx + 1}...`}
                                ariaLabel={`Pernyataan ${idx + 1}`}
                              />
                              <CbtItemMediaBar
                                imageUrl={st.imageUrl}
                                audioUrl={st.audioUrl}
                                maxMediaCount={3}
                                currentTotalMedia={
                                  countInlineMediaInHtml(st.text) +
                                  (st.imageUrl ? 1 : 0) +
                                  (st.audioUrl ? 1 : 0)
                                }
                                onChangeImage={(url) =>
                                  setBsStatements((prev) =>
                                    prev.map((x, i) => (i === idx ? { ...x, imageUrl: url } : x))
                                  )
                                }
                                onChangeAudio={(url) =>
                                  setBsStatements((prev) =>
                                    prev.map((x, i) => (i === idx ? { ...x, audioUrl: url } : x))
                                  )
                                }
                                onPickGallery={(kind) =>
                                  void openMediaPicker(kind, (url) =>
                                    setBsStatements((prev) =>
                                      prev.map((x, i) =>
                                        i === idx
                                          ? kind === 'IMAGE'
                                            ? { ...x, imageUrl: url }
                                            : { ...x, audioUrl: url }
                                          : x
                                      )
                                    )
                                  )
                                }
                              />
                            </div>
                            <select
                              value={st.correct ? 'B' : 'S'}
                              onChange={(e) =>
                                setBsStatements((prev) =>
                                  prev.map((x, i) =>
                                    i === idx ? { ...x, correct: e.target.value === 'B' } : x
                                  )
                                )
                              }
                              className="min-h-[36px] rounded-lg border border-slate-300 bg-white px-2.5 text-xs font-semibold shrink-0"
                            >
                              <option value="B">Benar</option>
                              <option value="S">Salah</option>
                            </select>
                          </div>
                        </div>
                      ))}
                      <div className="flex items-center justify-between gap-2">
                        {bsStatements.length > (activeQuotas.BENAR_SALAH.minStatements ?? 1) ? (
                          <button
                            type="button"
                            onClick={() => setBsStatements((prev) => prev.slice(0, -1))}
                            className="text-[11px] font-semibold text-rose-600 hover:underline"
                          >
                            - Hapus Pernyataan Terakhir
                          </button>
                        ) : (
                          <span />
                        )}
                        {bsStatements.length < (activeQuotas.BENAR_SALAH.maxStatements ?? 5) && (
                          <button
                            type="button"
                            onClick={() =>
                              setBsStatements((prev) => [
                                ...prev,
                                { id: `S${prev.length + 1}`, text: '', correct: true, imageUrl: null, audioUrl: null },
                              ])
                            }
                            className="text-[11px] font-semibold text-emerald-700 hover:underline"
                          >
                            + Tambah Pernyataan
                          </button>
                        )}
                      </div>
                    </div>
                  )}

                  {qType === 'MENJODOHKAN' && (
                    <div className="space-y-3 p-3.5 rounded-xl bg-slate-50 border border-slate-200">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <p className="text-[11px] font-bold text-slate-700">
                          Pasangan Menjodohkan (Kiri → Kanan) — Mendukung Rich Text, Gambar &amp; Audio
                        </p>
                        <span className="text-[10px] font-semibold text-slate-500">
                          Aturan: {activeQuotas.MENJODOHKAN.minPairs ?? 2}–{activeQuotas.MENJODOHKAN.maxPairs ?? 6}{' '}
                          pasangan · Min. {activeQuotas.MENJODOHKAN.minDistractors ?? 0} pengecoh
                        </span>
                      </div>
                      {jodohPairs.map((pair, idx) => (
                        <div
                          key={pair.id}
                          className="p-3 rounded-xl bg-white border border-slate-200 grid grid-cols-1 lg:grid-cols-2 gap-3"
                        >
                          <div className="space-y-1.5 min-w-0">
                            <span className="text-[10px] font-bold uppercase text-slate-500">
                              Kiri #{idx + 1}
                            </span>
                            <CbtRichTextInput
                              value={pair.left}
                              onChange={(html) =>
                                setJodohPairs((prev) =>
                                  prev.map((x, i) => (i === idx ? { ...x, left: html } : x))
                                )
                              }
                              mode="compact"
                              allowInlineMedia
                              maxMediaCount={3}
                              extraMediaCount={(pair.leftImageUrl ? 1 : 0) + (pair.leftAudioUrl ? 1 : 0)}
                              onPickGalleryMedia={(kind, onSelect) => void openMediaPicker(kind, onSelect)}
                              placeholder={`Pernyataan Kiri ${idx + 1}...`}
                              ariaLabel={`Pernyataan Kiri ${idx + 1}`}
                            />
                            <CbtItemMediaBar
                              labelPrefix="Kiri"
                              imageUrl={pair.leftImageUrl}
                              audioUrl={pair.leftAudioUrl}
                              maxMediaCount={3}
                              currentTotalMedia={
                                countInlineMediaInHtml(pair.left) +
                                (pair.leftImageUrl ? 1 : 0) +
                                (pair.leftAudioUrl ? 1 : 0)
                              }
                              onChangeImage={(url) =>
                                setJodohPairs((prev) =>
                                  prev.map((x, i) => (i === idx ? { ...x, leftImageUrl: url } : x))
                                )
                              }
                              onChangeAudio={(url) =>
                                setJodohPairs((prev) =>
                                  prev.map((x, i) => (i === idx ? { ...x, leftAudioUrl: url } : x))
                                )
                              }
                              onPickGallery={(kind) =>
                                void openMediaPicker(kind, (url) =>
                                  setJodohPairs((prev) =>
                                    prev.map((x, i) =>
                                      i === idx
                                        ? kind === 'IMAGE'
                                          ? { ...x, leftImageUrl: url }
                                          : { ...x, leftAudioUrl: url }
                                        : x
                                    )
                                  )
                                )
                              }
                            />
                          </div>

                          <div className="space-y-1.5 min-w-0">
                            <span className="text-[10px] font-bold uppercase text-emerald-700">
                              Kanan #{idx + 1} (Pasangan Benar)
                            </span>
                            <CbtRichTextInput
                              value={pair.right}
                              onChange={(html) =>
                                setJodohPairs((prev) =>
                                  prev.map((x, i) => (i === idx ? { ...x, right: html } : x))
                                )
                              }
                              mode="compact"
                              allowInlineMedia
                              maxMediaCount={3}
                              extraMediaCount={(pair.rightImageUrl ? 1 : 0) + (pair.rightAudioUrl ? 1 : 0)}
                              onPickGalleryMedia={(kind, onSelect) => void openMediaPicker(kind, onSelect)}
                              placeholder={`Pasangan Kanan ${idx + 1}...`}
                              ariaLabel={`Pasangan Kanan ${idx + 1}`}
                            />
                            <CbtItemMediaBar
                              labelPrefix="Kanan"
                              imageUrl={pair.rightImageUrl}
                              audioUrl={pair.rightAudioUrl}
                              maxMediaCount={3}
                              currentTotalMedia={
                                countInlineMediaInHtml(pair.right) +
                                (pair.rightImageUrl ? 1 : 0) +
                                (pair.rightAudioUrl ? 1 : 0)
                              }
                              onChangeImage={(url) =>
                                setJodohPairs((prev) =>
                                  prev.map((x, i) => (i === idx ? { ...x, rightImageUrl: url } : x))
                                )
                              }
                              onChangeAudio={(url) =>
                                setJodohPairs((prev) =>
                                  prev.map((x, i) => (i === idx ? { ...x, rightAudioUrl: url } : x))
                                )
                              }
                              onPickGallery={(kind) =>
                                void openMediaPicker(kind, (url) =>
                                  setJodohPairs((prev) =>
                                    prev.map((x, i) =>
                                      i === idx
                                        ? kind === 'IMAGE'
                                          ? { ...x, rightImageUrl: url }
                                          : { ...x, rightAudioUrl: url }
                                        : x
                                    )
                                  )
                                )
                              }
                            />
                          </div>
                        </div>
                      ))}
                      <div className="flex items-center justify-between gap-2">
                        {jodohPairs.length > (activeQuotas.MENJODOHKAN.minPairs ?? 2) ? (
                          <button
                            type="button"
                            onClick={() => setJodohPairs((prev) => prev.slice(0, -1))}
                            className="text-[11px] font-semibold text-rose-600 hover:underline"
                          >
                            - Hapus Pasangan Terakhir
                          </button>
                        ) : (
                          <span />
                        )}
                        {jodohPairs.length < (activeQuotas.MENJODOHKAN.maxPairs ?? 6) && (
                          <button
                            type="button"
                            onClick={() =>
                              setJodohPairs((prev) => [
                                ...prev,
                                {
                                  id: `P${prev.length + 1}`,
                                  left: '',
                                  right: '',
                                  leftImageUrl: null,
                                  leftAudioUrl: null,
                                  rightImageUrl: null,
                                  rightAudioUrl: null,
                                },
                              ])
                            }
                            className="text-[11px] font-semibold text-emerald-700 hover:underline"
                          >
                            + Tambah Pasangan
                          </button>
                        )}
                      </div>

                      {/* Pilihan Pengecoh Kanan (Distractor) */}
                      <div className="pt-3 mt-2 border-t border-slate-200 space-y-2.5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <p className="text-[11px] font-bold text-amber-800">
                            Pilihan Pengecoh Kanan (Tanpa Pasangan Kiri)
                          </p>
                          <span className="text-[10px] font-semibold text-amber-700">
                            Minimal {activeQuotas.MENJODOHKAN.minDistractors ?? 0} pengecoh · Terisi{' '}
                            {jodohDistractors.length}
                          </span>
                        </div>
                        {jodohDistractors.map((dist, idx) => (
                          <div
                            key={dist.id}
                            className="p-2.5 rounded-xl bg-amber-50/40 border border-amber-200/80 space-y-1.5"
                          >
                            <div className="flex items-center justify-between">
                              <span className="text-[10px] font-bold uppercase text-amber-800">
                                Pengecoh #{idx + 1}
                              </span>
                              <button
                                type="button"
                                onClick={() =>
                                  setJodohDistractors((prev) => prev.filter((_, i) => i !== idx))
                                }
                                className="text-[10px] font-semibold text-rose-600 hover:underline"
                              >
                                Hapus
                              </button>
                            </div>
                            <CbtRichTextInput
                              value={dist.right}
                              onChange={(html) =>
                                setJodohDistractors((prev) =>
                                  prev.map((x, i) => (i === idx ? { ...x, right: html } : x))
                                )
                              }
                              mode="compact"
                              allowInlineMedia
                              maxMediaCount={3}
                              extraMediaCount={(dist.rightImageUrl ? 1 : 0) + (dist.rightAudioUrl ? 1 : 0)}
                              onPickGalleryMedia={(kind, onSelect) => void openMediaPicker(kind, onSelect)}
                              placeholder={`Pilihan pengecoh kanan ${idx + 1}...`}
                              ariaLabel={`Pengecoh kanan ${idx + 1}`}
                            />
                            <CbtItemMediaBar
                              labelPrefix="Pengecoh"
                              imageUrl={dist.rightImageUrl}
                              audioUrl={dist.rightAudioUrl}
                              maxMediaCount={3}
                              currentTotalMedia={
                                countInlineMediaInHtml(dist.right) +
                                (dist.rightImageUrl ? 1 : 0) +
                                (dist.rightAudioUrl ? 1 : 0)
                              }
                              onChangeImage={(url) =>
                                setJodohDistractors((prev) =>
                                  prev.map((x, i) => (i === idx ? { ...x, rightImageUrl: url } : x))
                                )
                              }
                              onChangeAudio={(url) =>
                                setJodohDistractors((prev) =>
                                  prev.map((x, i) => (i === idx ? { ...x, rightAudioUrl: url } : x))
                                )
                              }
                              onPickGallery={(kind) =>
                                void openMediaPicker(kind, (url) =>
                                  setJodohDistractors((prev) =>
                                    prev.map((x, i) =>
                                      i === idx
                                        ? kind === 'IMAGE'
                                          ? { ...x, rightImageUrl: url }
                                          : { ...x, rightAudioUrl: url }
                                        : x
                                    )
                                  )
                                )
                              }
                            />
                          </div>
                        ))}
                        <button
                          type="button"
                          onClick={() =>
                            setJodohDistractors((prev) => [
                              ...prev,
                              {
                                id: `D${prev.length + 1}`,
                                right: '',
                                rightImageUrl: null,
                                rightAudioUrl: null,
                              },
                            ])
                          }
                          className="text-[11px] font-semibold text-amber-800 hover:underline"
                        >
                          + Tambah Pilihan Pengecoh Kanan
                        </button>
                      </div>
                    </div>
                  )}

                  {qType === 'ISIAN_SINGKAT' && (
                    <div className="space-y-3 p-3.5 rounded-xl bg-slate-50 border border-slate-200">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <p className="text-[11px] font-bold text-slate-800">
                            Kunci Jawaban Isian Singkat / Cloze Test (Multiple Fill-in-the-Blanks)
                          </p>
                          <p className="text-[10px] text-slate-500 mt-0.5">
                            Gunakan penanda <code className="px-1 bg-white rounded border">{'{{1}}'}</code>,{' '}
                            <code className="px-1 bg-white rounded border">{'{{2}}'}</code> di Teks Pertanyaan agar kotak isian tampil inline di dalam kalimat. Pisahkan variasi jawaban tiap kolom dengan tanda <code className="px-1 bg-white rounded border">|</code>.
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            setIsianBlanks((prev) => [
                              ...prev,
                              { id: `B${prev.length + 1}`, label: `Isian ${prev.length + 1}`, keys: '' },
                            ])
                          }
                          className="px-2.5 py-1 rounded-lg bg-emerald-50 border border-emerald-200 hover:bg-emerald-100 text-emerald-800 text-[11px] font-bold shrink-0"
                        >
                          + Tambah Kolom Isian
                        </button>
                      </div>

                      <div className="space-y-2.5">
                        {isianBlanks.map((blank, idx) => (
                          <div
                            key={blank.id}
                            className="p-2.5 rounded-xl bg-white border border-slate-200 space-y-2"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="flex items-center gap-2">
                                <span className="px-2 py-0.5 rounded-md bg-emerald-700 text-white text-[10px] font-bold">
                                  Kolom #{idx + 1} · {`{{${idx + 1}}}`}
                                </span>
                                <button
                                  type="button"
                                  onClick={() => {
                                    const marker = `{{${idx + 1}}}`;
                                    setContentText((prev) => {
                                      const trimmed = prev.trim();
                                      if (!trimmed) return `<p>${marker}</p>`;
                                      if (trimmed.endsWith('</p>')) {
                                        return `${trimmed.slice(0, -4)} ${marker}</p>`;
                                      }
                                      return `${trimmed} ${marker}`;
                                    });
                                  }}
                                  className="px-2 py-0.5 rounded-md border border-indigo-200 bg-indigo-50 hover:bg-indigo-100 text-indigo-800 text-[10px] font-semibold"
                                  title={`Sisipkan penanda {{${idx + 1}}} ke akhir Teks Pertanyaan`}
                                >
                                  + Sisipkan {`{{${idx + 1}}}`} ke Soal
                                </button>
                              </div>
                              {isianBlanks.length > 1 && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setIsianBlanks((prev) => prev.filter((_, i) => i !== idx))
                                  }
                                  className="text-[10px] font-semibold text-rose-600 hover:underline"
                                >
                                  Hapus Kolom
                                </button>
                              )}
                            </div>
                            <CbtRichTextInput
                              value={blank.keys}
                              onChange={(html) =>
                                setIsianBlanks((prev) =>
                                  prev.map((x, i) => (i === idx ? { ...x, keys: html } : x))
                                )
                              }
                              mode="compact"
                              placeholder={
                                idx === 0
                                  ? 'Contoh: Nusantara | IKN'
                                  : 'Contoh: Kalimantan Timur | Kaltim'
                              }
                              ariaLabel={`Kunci Jawaban Kolom ${idx + 1}`}
                            />
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {qType === 'ESAI' && (
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                        Rubrik / Pedoman Penskoran Esai (Opsional, dipakai koreksi manual &amp; AI)
                      </label>
                      <CbtRichTextInput
                        value={essayRubric}
                        onChange={setEssayRubric}
                        mode="full"
                        allowInlineMedia
                        maxMediaCount={3}
                        onPickGalleryMedia={(kind, onSelect) => void openMediaPicker(kind, onSelect)}
                        minHeightClass="min-h-[76px]"
                        placeholder="Tuliskan poin kunci penilaian esai..."
                        ariaLabel="Rubrik Esai"
                      />
                    </div>
                  )}

                  <div className="flex justify-end gap-2">
                    {editingQId && (
                      <button
                        type="button"
                        onClick={resetManualForm}
                        className="px-4 py-2 rounded-xl border border-slate-200 text-xs font-semibold text-slate-600"
                      >
                        Batal Edit
                      </button>
                    )}
                    <button
                      type="submit"
                      disabled={busy}
                      className="px-5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-50"
                    >
                      {busy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                      {editingQId ? 'Simpan Perubahan Soal' : 'Tambah Soal'}
                    </button>
                  </div>
                </form>
              )}

              {/* MODE 2: BATCH MULTI-TIPE */}
              {inputMode === 'BATCH' && (
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-xs text-slate-600">
                      Pisahkan setiap soal dengan baris <code className="px-1 bg-slate-100 rounded">---</code>. Tag didukung:{' '}
                      <code className="text-[11px] font-mono">[PG] [PGK] [BS] [JODOH] [ISIAN] [ESAI]</code>
                    </p>
                    <button
                      type="button"
                      onClick={() => setBatchText(SAMPLE_BATCH_TEMPLATE)}
                      className="px-3 py-1.5 rounded-lg border border-indigo-200 bg-indigo-50 hover:bg-indigo-100 text-indigo-800 text-xs font-semibold inline-flex items-center gap-1"
                    >
                      <Sparkles className="w-3.5 h-3.5" /> Sisipkan Contoh 6 Tipe
                    </button>
                  </div>

                  {/* Copy / Sisipkan Format per Tipe Soal (termasuk ISIAN SINGKAT & PENGECOH JODOH) */}
                  <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-2.5 space-y-2">
                    <p className="text-[11px] font-semibold text-slate-600">
                      Sisipkan atau Salin Format Cepat per Tipe Soal:
                    </p>
                    <div className="flex flex-wrap gap-1.5">
                      {CBT_QUESTION_TYPE_ORDER.map((qt) => {
                        const info = BATCH_SNIPPETS[qt];
                        return (
                          <div
                            key={qt}
                            className="inline-flex items-center rounded-lg border border-slate-200 bg-white overflow-hidden text-[11px]"
                          >
                            <button
                              type="button"
                              onClick={() =>
                                setBatchText((prev) =>
                                  prev.trim() ? `${prev.trim()}\n---\n${info.snippet}` : info.snippet
                                )
                              }
                              className="px-2 py-1 font-semibold text-slate-700 hover:bg-emerald-50 hover:text-emerald-800"
                              title={`Sisipkan template ${CBT_QUESTION_TYPE_LABELS[qt]} ke editor`}
                            >
                              + {info.label} {CBT_QUESTION_TYPE_LABELS[qt]}
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                void navigator.clipboard.writeText(info.snippet);
                                setToast({
                                  type: 'ok',
                                  text: `Format ${info.label} (${CBT_QUESTION_TYPE_LABELS[qt]}) disalin ke clipboard.`,
                                });
                              }}
                              className="px-1.5 py-1 border-l border-slate-200 text-slate-500 hover:bg-slate-100 hover:text-slate-800"
                              title={`Salin format ${CBT_QUESTION_TYPE_LABELS[qt]}`}
                            >
                              <Copy className="w-3 h-3" />
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                  <textarea
                    rows={10}
                    value={batchText}
                    onChange={(e) => setBatchText(e.target.value)}
                    placeholder="Tempel kumpulan soal di sini..."
                    className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs font-mono"
                  />
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div className="flex items-center gap-2">
                      <span className="px-2.5 py-1 rounded-lg bg-emerald-50 text-emerald-800 font-bold">
                        Valid: {batchPreview.valid.length}
                      </span>
                      <span className="px-2.5 py-1 rounded-lg bg-rose-50 text-rose-800 font-bold">
                        Error: {batchPreview.errors.length}
                      </span>
                    </div>
                    <button
                      type="button"
                      disabled={busy || batchPreview.valid.length === 0}
                      onClick={() => void handleSaveBatch()}
                      className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-40"
                    >
                      {busy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                      Simpan {batchPreview.valid.length} Soal Valid
                    </button>
                  </div>
                  {batchPreview.errors.length > 0 && (
                    <div className="rounded-xl border border-rose-200 bg-rose-50 p-3 space-y-1 text-[11px] text-rose-800">
                      {batchPreview.errors.map((err) => (
                        <div key={err.blockIndex}>
                          <strong>Blok #{err.blockIndex}:</strong> {err.message}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {/* MODE 3: IMPORT EXCEL & WORD (.DOCX) */}
              {inputMode === 'EXCEL' && (
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center gap-3 p-4 rounded-xl bg-slate-50 border border-dashed border-slate-300">
                    <button
                      type="button"
                      onClick={handleDownloadExcelTemplate}
                      className="min-h-[38px] inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700"
                    >
                      <Download className="w-3.5 h-3.5" /> Unduh Template Excel (.xlsx)
                    </button>
                    <label className="min-h-[38px] inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold cursor-pointer">
                      <Upload className="w-3.5 h-3.5" /> Unggah File Excel (.xlsx)
                      <input
                        type="file"
                        accept=".xlsx,.xls"
                        onChange={handleImportExcel}
                        disabled={busy}
                        className="hidden"
                      />
                    </label>
                    <label className="min-h-[38px] inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold cursor-pointer">
                      <FileText className="w-3.5 h-3.5" /> Unggah File Word (.docx)
                      <input
                        type="file"
                        accept=".docx"
                        onChange={handleImportDocx}
                        disabled={busy}
                        className="hidden"
                      />
                    </label>
                  </div>
                  <p className="text-[11px] text-slate-500">
                    Tip Impor Word (<code>.docx</code>): Susun soal mengikuti format tag Batch Multi-Tipe (<code>[PG]</code>, <code>[PGK]</code>, <code>[BS]</code>, <code>[JODOH]</code>, <code>[ISIAN]</code>, <code>[ESAI]</code> dipisah baris <code>---</code>). Rumus LaTeX dapat ditulis dengan <code>$x^2 + y^2 = r^2$</code> atau <code>$$\frac&#123;a&#125;&#123;b&#125;$$</code>.
                  </p>
                </div>
              )}

              {/* MODE 4: SALIN SOAL */}
              {inputMode === 'COPY' && (
                <div className="flex flex-wrap items-center gap-2.5">
                  <select
                    value={copySourceExamId}
                    onChange={(e) => setCopySourceExamId(e.target.value)}
                    className="flex-1 min-w-[240px] min-h-[38px] rounded-xl border border-slate-300 px-3 py-1.5 text-xs bg-white"
                  >
                    <option value="">-- Pilih Ujian Sumber --</option>
                    {exams
                      .filter((e) => e.id !== selectedExamId)
                      .map((e) => (
                        <option key={e.id} value={e.id}>
                          {e.title} ({e.question_count ?? 0} soal)
                        </option>
                      ))}
                  </select>
                  <button
                    type="button"
                    disabled={busy || !copySourceExamId}
                    onClick={() => void handleCopyFromExam()}
                    className="min-h-[38px] px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold disabled:opacity-40"
                  >
                    Salin Semua Soal
                  </button>
                </div>
              )}
              {/* MODE 5: BANK SOAL INDUK (MAKS 50% PER TIPE) */}
              {inputMode === 'MASTER' && (
                <div className="space-y-3">
                  <div className="rounded-xl bg-indigo-50/70 border border-indigo-200 p-3 text-xs text-indigo-950 space-y-1.5">
                    <p className="font-bold">
                      Bank Soal Induk Institusional — Kuota Impor Maksimal 50% per Tipe Soal
                    </p>
                    <p className="text-[11px] text-indigo-800">
                      Menampilkan soal milik lembaga pada mapel &amp; tingkat kelas yang sesuai (termasuk kontribusi guru pengampu semester sebelumnya). Minimal 50% soal lainnya wajib dibuat baru agar soal ujian selalu segar.
                    </p>
                    {masterQuotaSummary && (
                      <div className="flex flex-wrap gap-1.5 pt-1">
                        {CBT_QUESTION_TYPE_ORDER.map((qt) => {
                          const s = masterQuotaSummary[qt];
                          if (!s || s.maxImport === null) return null;
                          const full = s.importedCount >= s.maxImport;
                          return (
                            <span
                              key={qt}
                              className={`px-2 py-0.5 rounded-md text-[10px] font-bold ${
                                full
                                  ? 'bg-amber-200 text-amber-950'
                                  : 'bg-white border border-indigo-200 text-indigo-800'
                              }`}
                            >
                              {CBT_QUESTION_TYPE_LABELS[qt]}: {s.importedCount}/{s.maxImport}
                            </span>
                          );
                        })}
                      </div>
                    )}
                  </div>

                  {masterMigrationRequired ? (
                    <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-xs text-amber-900">
                      Tabel <code className="font-mono font-bold">cbt_master_questions</code> belum tersedia di DB-3. Silakan jalankan file migrasi{' '}
                      <code className="font-mono font-bold">supabase-cbt/migrations/0002_cbt_enrichment.sql</code> di SQL Editor Supabase CBT terlebih dahulu.
                    </div>
                  ) : (
                    <>
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2 flex-1">
                          <div className="relative min-w-[200px] flex-1 max-w-xs">
                            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                            <input
                              type="search"
                              value={masterSearch}
                              onChange={(e) => setMasterSearch(e.target.value)}
                              placeholder="Cari soal, KD/TP, atau kontributor..."
                              className="w-full min-h-[36px] rounded-xl border border-slate-300 pl-8 pr-3 py-1 text-xs"
                            />
                          </div>
                          <select
                            value={masterFilterType}
                            onChange={(e) => setMasterFilterType(e.target.value as typeof masterFilterType)}
                            className="min-h-[36px] rounded-xl border border-slate-300 px-3 py-1 text-xs bg-white"
                          >
                            <option value="ALL">Semua Tipe</option>
                            {CBT_QUESTION_TYPE_ORDER.map((qt) => (
                              <option key={qt} value={qt}>
                                {CBT_QUESTION_TYPE_LABELS[qt]}
                              </option>
                            ))}
                          </select>
                        </div>
                        <button
                          type="button"
                          disabled={busy || selectedMasterIds.size === 0}
                          onClick={() => void handleImportFromMaster()}
                          className="min-h-[36px] px-4 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold disabled:opacity-40 inline-flex items-center gap-1.5"
                        >
                          {busy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                          Impor {selectedMasterIds.size} Soal Terpilih
                        </button>
                      </div>

                      {masterLoading ? (
                        <div className="py-10 flex justify-center">
                          <Loader2 className="w-5 h-5 animate-spin text-slate-400" />
                        </div>
                      ) : masterItems.length === 0 ? (
                        <div className="py-10 text-center text-xs text-slate-400 border border-dashed border-slate-200 rounded-xl">
                          Belum ada soal di Bank Soal Induk untuk mapel &amp; tingkat kelas ini. Centang soal pada daftar di bawah lalu klik <strong>Setor ke Bank Induk</strong>.
                        </div>
                      ) : (
                        <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl max-h-80 overflow-y-auto">
                          {masterItems.map((m) => (
                            <label
                              key={m.id}
                              className="p-3 hover:bg-slate-50 flex items-start gap-2.5 cursor-pointer text-xs"
                            >
                              <input
                                type="checkbox"
                                checked={selectedMasterIds.has(m.id)}
                                onChange={() =>
                                  setSelectedMasterIds((prev) => {
                                    const next = new Set(prev);
                                    if (next.has(m.id)) next.delete(m.id);
                                    else next.add(m.id);
                                    return next;
                                  })
                                }
                                className="mt-1 shrink-0"
                              />
                              <div className="min-w-0 flex-1 space-y-1">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 font-bold text-[10px]">
                                    {CBT_QUESTION_TYPE_LABELS[m.question_type]}
                                  </span>
                                  <span className="px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700 font-semibold text-[10px]">
                                    Tingkat {m.grade_level}
                                  </span>
                                  {m.cognitive_level && (
                                    <span className="px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 font-semibold text-[10px]">
                                      {m.cognitive_level}
                                    </span>
                                  )}
                                  <span className="text-[10px] text-slate-400">
                                    Kontributor: {m.created_by_name || 'Guru'} · Dipakai {m.usage_count}x
                                  </span>
                                </div>
                                <p className="text-slate-800 line-clamp-2">{stripHtml(m.content_html)}</p>
                                {m.kd_tp && (
                                  <p className="text-[10px] text-slate-500 truncate">KD/TP: {m.kd_tp}</p>
                                )}
                              </div>
                            </label>
                          ))}
                        </div>
                      )}
                    </>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Saved Questions List */}
          <div className="bg-white rounded-2xl border border-slate-200/80 p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2.5">
              <div className="flex flex-wrap items-center gap-2 flex-1">
                <div className="relative min-w-[200px] flex-1 max-w-sm">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="search"
                    value={searchQ}
                    onChange={(e) => setSearchQ(e.target.value)}
                    placeholder="Cari teks pertanyaan..."
                    className="w-full min-h-[36px] rounded-xl border border-slate-300 pl-9 pr-3 py-1 text-xs"
                  />
                </div>
                <select
                  value={filterType}
                  onChange={(e) => setFilterType(e.target.value as typeof filterType)}
                  className="min-h-[36px] rounded-xl border border-slate-300 px-3 py-1 text-xs bg-white"
                >
                  <option value="ALL">Semua Tipe</option>
                  {(Object.keys(CBT_QUESTION_TYPE_LABELS) as CbtQuestionType[]).map((t) => (
                    <option key={t} value={t}>
                      {CBT_QUESTION_TYPE_LABELS[t]}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  disabled={filteredQuestions.length === 0}
                  onClick={() => setPreviewAllOpen(true)}
                  className="min-h-[36px] px-3 py-1.5 rounded-xl bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 text-emerald-800 text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-40"
                  title="Pratinjau semua soal sesuai jadwal ujian dan filter tipe soal yang aktif"
                >
                  <Eye className="w-3.5 h-3.5" />
                  Pratinjau Semua ({filteredQuestions.length})
                </button>
              </div>
              {selectedQIds.size > 0 && (
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handlePublishSelectedToMaster()}
                    className="px-3 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold inline-flex items-center gap-1"
                  >
                    <Database className="w-3.5 h-3.5" /> Setor {selectedQIds.size} ke Bank Induk
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleDeleteQuestions(Array.from(selectedQIds))}
                    className="px-3 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold inline-flex items-center gap-1"
                  >
                    <Trash2 className="w-3.5 h-3.5" /> Hapus {selectedQIds.size} Terpilih
                  </button>
                </div>
              )}
            </div>

            {!qLoading && filteredQuestions.length > 0 && (
              <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs">
                <label className="inline-flex items-center gap-2 cursor-pointer font-semibold text-slate-700 select-none">
                  <input
                    type="checkbox"
                    checked={allFilteredSelected}
                    onChange={toggleSelectAllFiltered}
                    className="rounded text-emerald-600"
                  />
                  <span>
                    Pilih Semua ({filteredQuestions.length} soal
                    {filterType !== 'ALL' ? ` — ${CBT_QUESTION_TYPE_LABELS[filterType]}` : ''})
                  </span>
                </label>
                {selectedQIds.size > 0 && (
                  <button
                    type="button"
                    onClick={() => setSelectedQIds(new Set())}
                    className="text-[11px] font-bold text-slate-500 hover:text-slate-800"
                  >
                    Batalkan Pilihan ({selectedQIds.size})
                  </button>
                )}
              </div>
            )}

            {qLoading ? (
              <div className="py-12 flex justify-center">
                <Loader2 className="w-5 h-5 animate-spin text-slate-400" />
              </div>
            ) : filteredQuestions.length === 0 ? (
              <div className="py-12 text-center text-xs text-slate-400">
                Belum ada butir soal pada ujian ini.
              </div>
            ) : (
              <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl overflow-hidden">
                {filteredQuestions.map((q, idx) => (
                  <div
                    key={q.id}
                    className="p-3.5 hover:bg-slate-50/70 flex items-start justify-between gap-3"
                  >
                    <div className="flex items-start gap-2.5 min-w-0">
                      <input
                        type="checkbox"
                        checked={selectedQIds.has(q.id)}
                        onChange={() =>
                          setSelectedQIds((prev) => {
                            const next = new Set(prev);
                            if (next.has(q.id)) next.delete(q.id);
                            else next.add(q.id);
                            return next;
                          })
                        }
                        className="mt-1"
                      />
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5 mb-1">
                          <span className="text-xs font-extrabold text-slate-700">#{idx + 1}</span>
                          <span className="px-2 py-0.5 rounded bg-indigo-50 text-indigo-700 text-[10px] font-bold">
                            {CBT_QUESTION_TYPE_LABELS[q.question_type]}
                          </span>
                          <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 text-[10px] font-semibold">
                            Bobot {q.weight}
                          </span>
                          {(q.media_url || /<img\b/i.test(q.content_html || '')) && (
                            <span className="px-1.5 py-0.5 rounded bg-rose-50 text-rose-700 text-[10px] font-semibold">
                              Gambar
                            </span>
                          )}
                          {(q.audio_url || /<audio\b/i.test(q.content_html || '')) && (
                            <span className="px-1.5 py-0.5 rounded bg-violet-50 text-violet-700 text-[10px] font-semibold">
                              Audio
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-slate-800 line-clamp-2">
                          {stripHtml(q.content_html)}
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => setPreviewQuestion(q)}
                        className="p-1.5 rounded-lg border border-slate-200 hover:bg-slate-100 text-slate-700"
                        title="Pratinjau Soal"
                      >
                        <Eye className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => startEditQuestion(q)}
                        className="p-1.5 rounded-lg border border-slate-200 hover:bg-slate-100 text-slate-700"
                        title="Edit Soal"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDeleteQuestions([q.id])}
                        className="p-1.5 rounded-lg border border-rose-200 hover:bg-rose-50 text-rose-700"
                        title="Hapus Soal"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </>
      )}

      {/* Modal Pratinjau Soal */}
      {previewQuestion && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-xl w-full max-w-lg max-h-[85vh] overflow-y-auto p-5 space-y-3">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <span className="text-xs font-bold text-emerald-700">
                Pratinjau — {CBT_QUESTION_TYPE_LABELS[previewQuestion.question_type]} (Bobot {previewQuestion.weight})
              </span>
              <button type="button" onClick={() => setPreviewQuestion(null)}>
                <X className="w-4 h-4 text-slate-400" />
              </button>
            </div>
            <div
              className="prose prose-sm max-w-none text-slate-900 leading-relaxed"
              dangerouslySetInnerHTML={{
                __html: prepareRichTextHtmlForRender(previewQuestion.content_html, 'block', {
                  proxyExternalMedia: true,
                }),
              }}
            />
            {previewQuestion.media_url && (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={resolveCbtMediaUrl(previewQuestion.media_url, 'IMAGE')}
                alt="Ilustrasi soal"
                className="max-h-60 rounded-xl border border-slate-200 object-contain"
              />
            )}
            {previewQuestion.audio_url && (
              <audio
                controls
                preload="metadata"
                src={resolveCbtMediaUrl(previewQuestion.audio_url, 'AUDIO')}
                className="w-full"
              />
            )}

            {/* Pratinjau Opsi / Pernyataan / Pasangan beserta Gambar & Audio */}
            {(previewQuestion.question_type === 'PG' || previewQuestion.question_type === 'PG_KOMPLEKS') &&
              Array.isArray(previewQuestion.options_json) && (
                <div className="space-y-2 pt-1">
                  {(previewQuestion.options_json as PgOptionDraft[]).map((opt) => (
                    <div key={opt.id} className="p-2.5 rounded-xl border border-slate-200 bg-slate-50/70 space-y-1.5">
                      <div className="flex items-start gap-2 text-xs">
                        <span className="font-bold text-slate-800">{opt.id}.</span>
                        <div
                          className="prose prose-xs max-w-none"
                          dangerouslySetInnerHTML={{
                            __html: prepareRichTextHtmlForRender(opt.text, 'inline', {
                              proxyExternalMedia: true,
                            }),
                          }}
                        />
                      </div>
                      {opt.imageUrl && (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={resolveCbtMediaUrl(opt.imageUrl, 'IMAGE')}
                          alt={`Opsi ${opt.id}`}
                          className="max-h-32 rounded-lg border border-slate-200 object-contain"
                        />
                      )}
                      {opt.audioUrl && (
                        <audio
                          controls
                          preload="metadata"
                          src={resolveCbtMediaUrl(opt.audioUrl, 'AUDIO')}
                          className="w-full h-8"
                        />
                      )}
                    </div>
                  ))}
                </div>
              )}

            {previewQuestion.question_type === 'BENAR_SALAH' &&
              Array.isArray(previewQuestion.options_json) && (
                <div className="space-y-2 pt-1">
                  {(previewQuestion.options_json as BsStatementDraft[]).map((st, idx) => (
                    <div key={st.id} className="p-2.5 rounded-xl border border-slate-200 bg-slate-50/70 space-y-1.5 text-xs">
                      <div className="flex items-start gap-2">
                        <span className="font-bold text-slate-600">{idx + 1}.</span>
                        <div
                          className="prose prose-xs max-w-none"
                          dangerouslySetInnerHTML={{
                            __html: prepareRichTextHtmlForRender(st.text, 'inline', {
                              proxyExternalMedia: true,
                            }),
                          }}
                        />
                      </div>
                      {st.imageUrl && (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={resolveCbtMediaUrl(st.imageUrl, 'IMAGE')}
                          alt={`Pernyataan ${idx + 1}`}
                          className="max-h-32 rounded-lg border border-slate-200 object-contain"
                        />
                      )}
                      {st.audioUrl && (
                        <audio
                          controls
                          preload="metadata"
                          src={resolveCbtMediaUrl(st.audioUrl, 'AUDIO')}
                          className="w-full h-8"
                        />
                      )}
                    </div>
                  ))}
                </div>
              )}

            {previewQuestion.question_type === 'MENJODOHKAN' &&
              Array.isArray(previewQuestion.options_json) && (
                <div className="space-y-2 pt-1">
                  {(previewQuestion.options_json as JodohPairDraft[]).map((p, idx) => (
                    <div key={p.id} className="p-2.5 rounded-xl border border-slate-200 bg-slate-50/70 grid grid-cols-2 gap-2 text-xs">
                      <div className="space-y-1">
                        <div
                          className="prose prose-xs max-w-none"
                          dangerouslySetInnerHTML={{
                            __html: prepareRichTextHtmlForRender(p.left, 'inline', {
                              proxyExternalMedia: true,
                            }),
                          }}
                        />
                        {p.leftImageUrl && (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img
                            src={resolveCbtMediaUrl(p.leftImageUrl, 'IMAGE')}
                            alt={`Kiri ${idx + 1}`}
                            className="max-h-24 rounded border object-contain"
                          />
                        )}
                        {p.leftAudioUrl && (
                          <audio
                            controls
                            preload="metadata"
                            src={resolveCbtMediaUrl(p.leftAudioUrl, 'AUDIO')}
                            className="w-full h-7"
                          />
                        )}
                      </div>
                      <div className="space-y-1 border-l border-slate-200 pl-2">
                        <div
                          className="prose prose-xs max-w-none"
                          dangerouslySetInnerHTML={{
                            __html: prepareRichTextHtmlForRender(p.right, 'inline', {
                              proxyExternalMedia: true,
                            }),
                          }}
                        />
                        {p.rightImageUrl && (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img
                            src={resolveCbtMediaUrl(p.rightImageUrl, 'IMAGE')}
                            alt={`Kanan ${idx + 1}`}
                            className="max-h-24 rounded border object-contain"
                          />
                        )}
                        {p.rightAudioUrl && (
                          <audio
                            controls
                            preload="metadata"
                            src={resolveCbtMediaUrl(p.rightAudioUrl, 'AUDIO')}
                            className="w-full h-7"
                          />
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}

            <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-900 space-y-1.5">
              <div>
                <strong className="block mb-1">Kunci Jawaban:</strong>
                {renderCleanAnswerKey(previewQuestion)}
              </div>
              {previewQuestion.question_type !== 'ESAI' && previewQuestion.essay_rubric && (
                <div className="pt-1 border-t border-emerald-200/70">
                  <strong>Catatan / Pembahasan:</strong>
                  <div
                    className="prose prose-xs max-w-none mt-1"
                    dangerouslySetInnerHTML={{
                      __html: prepareRichTextHtmlForRender(previewQuestion.essay_rubric, 'block'),
                    }}
                  />
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Modal Pratinjau Semua Soal (sesuai Jadwal Ujian & Filter Tipe Soal aktif) */}
      {previewAllOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4"
          onClick={() => setPreviewAllOpen(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-3xl max-h-[88vh] flex flex-col overflow-hidden"
          >
            {/* Header Sticky Modal */}
            <div className="px-5 py-3.5 border-b border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-2 shrink-0">
              <div className="min-w-0">
                <h3 className="text-sm font-extrabold text-slate-900 truncate">
                  Pratinjau Semua Soal — {selectedExam?.title || 'Ujian CBT'}
                </h3>
                <p className="text-[11px] text-slate-500">
                  Menampilkan <strong>{filteredQuestions.length}</strong> soal
                  {filterType !== 'ALL'
                    ? ` · Filter Tipe: ${CBT_QUESTION_TYPE_LABELS[filterType]}`
                    : ' · Semua Tipe Soal'}
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => setPreviewAllShowKeys((v) => !v)}
                  className={`px-2.5 py-1.5 rounded-xl text-[11px] font-bold inline-flex items-center gap-1 border transition ${
                    previewAllShowKeys
                      ? 'bg-emerald-700 border-emerald-700 text-white'
                      : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  {previewAllShowKeys ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                  {previewAllShowKeys ? 'Sembunyikan Kunci' : 'Tampilkan Kunci'}
                </button>
                <button
                  type="button"
                  onClick={() => setPreviewAllOpen(false)}
                  className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-200/70"
                  aria-label="Tutup pratinjau"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* Body Scrollable */}
            <div className="p-5 overflow-y-auto space-y-4">
              {filteredQuestions.map((q, qIdx) => (
                <div
                  key={q.id}
                  className="rounded-xl border border-slate-200 p-4 space-y-3 bg-white shadow-2xs"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-100">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="px-2 py-0.5 rounded-md bg-slate-900 text-white text-[11px] font-extrabold">
                        Soal #{qIdx + 1}
                      </span>
                      <span className="px-2 py-0.5 rounded-md bg-indigo-50 text-indigo-700 text-[11px] font-bold">
                        {CBT_QUESTION_TYPE_LABELS[q.question_type]}
                      </span>
                      <span className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-600 text-[10px] font-semibold">
                        Bobot {q.weight}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setPreviewAllOpen(false);
                        startEditQuestion(q);
                      }}
                      className="text-[11px] font-bold text-emerald-700 hover:underline inline-flex items-center gap-1"
                    >
                      <Pencil className="w-3 h-3" /> Edit
                    </button>
                  </div>

                  <div
                    className="prose prose-sm max-w-none text-slate-900 leading-relaxed"
                    dangerouslySetInnerHTML={{
                      __html: prepareRichTextHtmlForRender(q.content_html, 'block', {
                        proxyExternalMedia: true,
                      }),
                    }}
                  />

                  {q.media_url && (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={resolveCbtMediaUrl(q.media_url, 'IMAGE')}
                      alt={`Ilustrasi soal ${qIdx + 1}`}
                      className="max-h-56 rounded-xl border border-slate-200 object-contain"
                    />
                  )}
                  {q.audio_url && (
                    <audio
                      controls
                      preload="metadata"
                      src={resolveCbtMediaUrl(q.audio_url, 'AUDIO')}
                      className="w-full"
                    />
                  )}

                  {(q.question_type === 'PG' || q.question_type === 'PG_KOMPLEKS') &&
                    Array.isArray(q.options_json) && (
                      <div className="space-y-1.5">
                        {(q.options_json as PgOptionDraft[]).map((opt) => (
                          <div
                            key={opt.id}
                            className="p-2 rounded-lg border border-slate-200 bg-slate-50/70 space-y-1"
                          >
                            <div className="flex items-start gap-2 text-xs">
                              <span className="font-bold text-slate-800">{opt.id}.</span>
                              <div
                                className="prose prose-xs max-w-none"
                                dangerouslySetInnerHTML={{
                                  __html: prepareRichTextHtmlForRender(opt.text, 'inline', {
                                    proxyExternalMedia: true,
                                  }),
                                }}
                              />
                            </div>
                            {opt.imageUrl && (
                              // eslint-disable-next-line @next/next/no-img-element
                              <img
                                src={resolveCbtMediaUrl(opt.imageUrl, 'IMAGE')}
                                alt={`Opsi ${opt.id}`}
                                className="max-h-28 rounded border border-slate-200 object-contain"
                              />
                            )}
                            {opt.audioUrl && (
                              <audio
                                controls
                                preload="metadata"
                                src={resolveCbtMediaUrl(opt.audioUrl, 'AUDIO')}
                                className="w-full h-8"
                              />
                            )}
                          </div>
                        ))}
                      </div>
                    )}

                  {q.question_type === 'BENAR_SALAH' && Array.isArray(q.options_json) && (
                    <div className="space-y-1.5">
                      {(q.options_json as BsStatementDraft[]).map((st, sIdx) => (
                        <div
                          key={st.id}
                          className="p-2 rounded-lg border border-slate-200 bg-slate-50/70 space-y-1 text-xs"
                        >
                          <div className="flex items-start gap-2">
                            <span className="font-bold text-slate-600">{sIdx + 1}.</span>
                            <div
                              className="prose prose-xs max-w-none flex-1"
                              dangerouslySetInnerHTML={{
                                __html: prepareRichTextHtmlForRender(st.text, 'inline', {
                                  proxyExternalMedia: true,
                                }),
                              }}
                            />
                          </div>
                          {st.imageUrl && (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img
                              src={resolveCbtMediaUrl(st.imageUrl, 'IMAGE')}
                              alt={`Pernyataan ${sIdx + 1}`}
                              className="max-h-28 rounded border border-slate-200 object-contain"
                            />
                          )}
                          {st.audioUrl && (
                            <audio
                              controls
                              preload="metadata"
                              src={resolveCbtMediaUrl(st.audioUrl, 'AUDIO')}
                              className="w-full h-8"
                            />
                          )}
                        </div>
                      ))}
                    </div>
                  )}

                  {q.question_type === 'MENJODOHKAN' && Array.isArray(q.options_json) && (
                    <div className="space-y-1.5">
                      {(q.options_json as JodohPairDraft[]).map((p, pIdx) => (
                        <div
                          key={p.id}
                          className="p-2 rounded-lg border border-slate-200 bg-slate-50/70 grid grid-cols-2 gap-2 text-xs"
                        >
                          <div className="space-y-1">
                            {p.isDistractor ? (
                              <span className="italic text-slate-400">(Pengecoh kanan)</span>
                            ) : (
                              <div
                                className="prose prose-xs max-w-none"
                                dangerouslySetInnerHTML={{
                                  __html: prepareRichTextHtmlForRender(p.left, 'inline', {
                                    proxyExternalMedia: true,
                                  }),
                                }}
                              />
                            )}
                            {p.leftImageUrl && (
                              // eslint-disable-next-line @next/next/no-img-element
                              <img
                                src={resolveCbtMediaUrl(p.leftImageUrl, 'IMAGE')}
                                alt={`Kiri ${pIdx + 1}`}
                                className="max-h-24 rounded border object-contain"
                              />
                            )}
                            {p.leftAudioUrl && (
                              <audio
                                controls
                                preload="metadata"
                                src={resolveCbtMediaUrl(p.leftAudioUrl, 'AUDIO')}
                                className="w-full h-7"
                              />
                            )}
                          </div>
                          <div className="space-y-1 border-l border-slate-200 pl-2">
                            <div
                              className="prose prose-xs max-w-none"
                              dangerouslySetInnerHTML={{
                                __html: prepareRichTextHtmlForRender(
                                  p.right || `Pilihan ${pIdx + 1}`,
                                  'inline',
                                  { proxyExternalMedia: true }
                                ),
                              }}
                            />
                            {p.rightImageUrl && (
                              // eslint-disable-next-line @next/next/no-img-element
                              <img
                                src={resolveCbtMediaUrl(p.rightImageUrl, 'IMAGE')}
                                alt={`Kanan ${pIdx + 1}`}
                                className="max-h-24 rounded border object-contain"
                              />
                            )}
                            {p.rightAudioUrl && (
                              <audio
                                controls
                                preload="metadata"
                                src={resolveCbtMediaUrl(p.rightAudioUrl, 'AUDIO')}
                                className="w-full h-7"
                              />
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}

                  {previewAllShowKeys && (
                    <div className="p-2.5 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-900">
                      <strong className="block mb-1">Kunci Jawaban:</strong>
                      {renderCleanAnswerKey(q)}
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Modal Picker Media R2 */}
      {mediaPicker && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-xl w-full max-w-2xl max-h-[80vh] overflow-y-auto p-5 space-y-3">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <h3 className="text-sm font-bold text-slate-900">
                Pilih {mediaPicker.kind === 'IMAGE' ? 'Gambar' : 'Audio'} dari Galeri R2
              </h3>
              <button type="button" onClick={() => setMediaPicker(null)}>
                <X className="w-4 h-4 text-slate-400" />
              </button>
            </div>
            {mediaAssets.length === 0 ? (
              <p className="py-10 text-center text-xs text-slate-400">
                Belum ada media di galeri. Unggah terlebih dahulu di menu Galeri Gambar &amp; Audio.
              </p>
            ) : (
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                {mediaAssets.map((a) => (
                  <button
                    key={a.id}
                    type="button"
                    onClick={() => {
                      mediaPicker.onSelect(a.file_url);
                      setMediaPicker(null);
                    }}
                    className="text-left p-2 rounded-xl border border-slate-200 hover:border-emerald-400 hover:bg-emerald-50/40 transition"
                  >
                    {a.asset_type === 'IMAGE' ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={resolveCbtMediaUrl(a.file_url, 'IMAGE')}
                        alt={a.title}
                        className="w-full h-24 object-contain bg-slate-50 rounded-lg mb-1.5"
                      />
                    ) : (
                      <div className="h-12 flex items-center justify-center bg-slate-50 rounded-lg mb-1.5 text-indigo-600">
                        <Music className="w-5 h-5" />
                      </div>
                    )}
                    <p className="text-[11px] font-semibold text-slate-800 truncate">{a.title}</p>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
