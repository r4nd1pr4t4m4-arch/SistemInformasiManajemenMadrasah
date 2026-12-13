'use client';

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
} from 'react';
import Link from 'next/link';
import * as XLSX from 'xlsx';
import {
  AlertTriangle,
  ArrowLeft,
  BookOpenCheck,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Copy,
  Database,
  Download,
  Eye,
  FileCheck2,
  FileSpreadsheet,
  FileText,
  Layers,
  Loader2,
  LogIn,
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
} from '@/lib/cbt/types';
import {
  formatClozePlainTextForDisplay,
  normalizeCbtTypeQuotas,
  parseBatchQuestionsText,
  validateQuestionAgainstQuotas,
} from '@/lib/domain/cbt';
import { generateCbtBlueprintPdf } from '@/lib/cbt/question-blueprint-pdf';
import { generateCbtExamPaperPdf } from '@/lib/cbt/exam-paper-pdf';
import { fetchInstitutionSettings } from '@/lib/hooks/use-institution-settings';
import {
  clearPortalSessionCache,
  usePortalSession,
} from '@/lib/hooks/use-portal-session';
import { PERMISSIONS } from '@/lib/auth/rbac';
import {
  CbtItemMediaBar,
  CbtRichTextInput,
} from '@/components/portal/cbt/cbt-rich-text-input';
import {
  sanitizeRichTextHtml,
  stripHtmlToPlainText,
} from '@/lib/security/rich-text';
import {
  countInlineMediaInHtml,
  resolveCbtMediaUrl,
  validateMediaUrlLive,
} from '@/lib/cbt/media-url';
import { groupExamsBySchedule } from '@/lib/cbt/exam-grouping';
import {
  filterBankSoalQuestions,
  paginateItems,
  parseExcelQuestionRows,
  sanitizePgKeysAfterOptionRemoval,
  validateManualQuestionPayload,
  type BankSoalQuestionRow,
  type BsStatementDraft,
  type ExamOption,
  type IsianBlankDraft,
  type JodohDistractorDraft,
  type JodohPairDraft,
  type MasterQuestionRow,
  type MasterQuotaSummary,
  type MediaAssetRow,
  type PgOptionDraft,
} from '@/lib/cbt/bank-soal-helpers';
import {
  ConfirmDeleteQuestionsModal,
  MediaPickerModal,
  PreviewAllQuestionsModal,
  QuestionPreviewModal,
} from '@/components/portal/cbt/bank-soal-modals';
import {
  NoSearchResultState,
  PermissionDeniedState,
} from '@/components/ui/state-views';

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

function isAbortError(err: unknown): boolean {
  return err instanceof DOMException && err.name === 'AbortError';
}

export default function CbtBankSoalPage() {
  const { user, loading: sessionLoading, hasPermission } = usePortalSession();
  const canManageBankSoal = hasPermission(PERMISSIONS.CBT_TEACHER_MANAGE);

  const [authState, setAuthState] = useState<'OK' | 'UNAUTHENTICATED' | 'FORBIDDEN'>('OK');
  const [mainTab, setMainTab] = useState<'BANK' | 'PROGRESS'>('BANK');
  const [inputMode, setInputMode] = useState<'MANUAL' | 'BATCH' | 'EXCEL' | 'COPY' | 'MASTER'>(
    'MANUAL'
  );
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [pdfBusy, setPdfBusy] = useState(false);
  const [toast, setToast] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const [exams, setExams] = useState<ExamOption[]>([]);
  const [selectedExamId, setSelectedExamId] = useState('');
  const [questions, setQuestions] = useState<BankSoalQuestionRow[]>([]);
  const [qLoading, setQLoading] = useState(false);
  const [qError, setQError] = useState<string | null>(null);
  const [filterType, setFilterType] = useState<'ALL' | CbtQuestionType>('ALL');
  const [searchQ, setSearchQ] = useState('');
  const [qPage, setQPage] = useState(1);
  const [qPageSize, setQPageSize] = useState(10);
  const [selectedQIds, setSelectedQIds] = useState<Set<string>>(new Set());

  // Progress Tab search & pagination
  const [progressSearch, setProgressSearch] = useState('');
  const [progressPage, setProgressPage] = useState(1);
  const [progressPageSize, setProgressPageSize] = useState(10);

  // Manual Form state
  const [editingQId, setEditingQId] = useState<string | null>(null);
  const [qType, setQType] = useState<CbtQuestionType>('PG');
  const [contentText, setContentText] = useState('');
  const [mediaUrl, setMediaUrl] = useState('');
  const [audioUrl, setAudioUrl] = useState('');
  const [weight, setWeight] = useState(2);
  const [pgOptions, setPgOptions] = useState<PgOptionDraft[]>([
    { id: 'A', label: 'A', text: '', imageUrl: null, audioUrl: null },
    { id: 'B', label: 'B', text: '', imageUrl: null, audioUrl: null },
    { id: 'C', label: 'C', text: '', imageUrl: null, audioUrl: null },
    { id: 'D', label: 'D', text: '', imageUrl: null, audioUrl: null },
  ]);
  const [pgCorrect, setPgCorrect] = useState('A');
  const [pgkCorrect, setPgkCorrect] = useState<string[]>(['A']);
  const [bsStatements, setBsStatements] = useState<BsStatementDraft[]>([
    { id: 'S1', text: '', correct: true, imageUrl: null, audioUrl: null },
    { id: 'S2', text: '', correct: false, imageUrl: null, audioUrl: null },
  ]);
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
  const [isianBlanks, setIsianBlanks] = useState<IsianBlankDraft[]>([
    { id: 'B1', label: 'Isian 1', keys: '' },
  ]);
  const [essayRubric, setEssayRubric] = useState('');
  const [essayMinChars, setEssayMinChars] = useState(0);
  const [kdTp, setKdTp] = useState('');
  const [cognitiveLevel, setCognitiveLevel] = useState<'' | CbtCognitiveLevel>('');
  const [maxAudioPlays, setMaxAudioPlays] = useState(0);

  // Bank Soal Induk state
  const [masterLoading, setMasterLoading] = useState(false);
  const [masterError, setMasterError] = useState<string | null>(null);
  const [masterMigrationRequired, setMasterMigrationRequired] = useState(false);
  const [masterItems, setMasterItems] = useState<MasterQuestionRow[]>([]);
  const [masterQuotaSummary, setMasterQuotaSummary] = useState<MasterQuotaSummary | null>(null);
  const [masterSearch, setMasterSearch] = useState('');
  const [debouncedMasterSearch, setDebouncedMasterSearch] = useState('');
  const [masterFilterType, setMasterFilterType] = useState<'ALL' | CbtQuestionType>('ALL');
  const [selectedMasterIds, setSelectedMasterIds] = useState<Set<string>>(new Set());

  // Batch & Copy state
  const [batchText, setBatchText] = useState('');
  const [copySourceExamId, setCopySourceExamId] = useState('');

  // Modals state
  const [previewQuestion, setPreviewQuestion] = useState<BankSoalQuestionRow | null>(null);
  const [previewAllOpen, setPreviewAllOpen] = useState(false);
  const [previewAllShowKeys, setPreviewAllShowKeys] = useState(true);
  const [deleteTargetIds, setDeleteTargetIds] = useState<string[] | null>(null);
  const [mediaPicker, setMediaPicker] = useState<{
    kind: 'IMAGE' | 'AUDIO';
    onSelect: (url: string) => void;
  } | null>(null);
  const [mediaAssets, setMediaAssets] = useState<MediaAssetRow[]>([]);
  const [mediaLoading, setMediaLoading] = useState(false);
  const [mediaError, setMediaError] = useState<string | null>(null);

  const questionStemRef = useRef<HTMLDivElement | null>(null);
  const submittingRef = useRef(false);
  const consumedUrlExamIdRef = useRef(false);
  const lastSyncedExamTypeRef = useRef('');

  const examsAbortRef = useRef<AbortController | null>(null);
  const questionsAbortRef = useRef<AbortController | null>(null);
  const masterAbortRef = useRef<AbortController | null>(null);
  const mediaAbortRef = useRef<AbortController | null>(null);

  const examsReqIdRef = useRef(0);
  const questionsReqIdRef = useRef(0);
  const masterReqIdRef = useRef(0);
  const mediaReqIdRef = useRef(0);

  const handleApiAuthError = useCallback((status: number): boolean => {
    if (status === 401) {
      clearPortalSessionCache();
      setAuthState('UNAUTHENTICATED');
      setExams([]);
      setQuestions([]);
      setMasterItems([]);
      setMediaAssets([]);
      setSelectedQIds(new Set());
      setSelectedMasterIds(new Set());
      setPreviewQuestion(null);
      setPreviewAllOpen(false);
      setMediaPicker(null);
      setDeleteTargetIds(null);
      return true;
    }
    if (status === 403) {
      setAuthState('FORBIDDEN');
      setExams([]);
      setQuestions([]);
      setMasterItems([]);
      setMediaAssets([]);
      setPreviewQuestion(null);
      setPreviewAllOpen(false);
      setMediaPicker(null);
      setDeleteTargetIds(null);
      return true;
    }
    return false;
  }, []);

  const loadExams = useCallback(async () => {
    if (!canManageBankSoal) return;
    examsAbortRef.current?.abort();
    const controller = new AbortController();
    examsAbortRef.current = controller;
    const reqId = ++examsReqIdRef.current;

    setLoading(true);
    setLoadError(null);
    try {
      const res = await fetch('/api/cbt/exams', {
        cache: 'no-store',
        signal: controller.signal,
      });
      if (handleApiAuthError(res.status)) return;
      const json = (await res.json().catch(() => ({}))) as {
        exams?: ExamOption[];
        configured?: boolean;
        message?: string;
        error?: string;
      };
      if (reqId !== examsReqIdRef.current) return;

      if (!res.ok) {
        setLoadError(json.error || json.message || 'Gagal memuat daftar jadwal ujian.');
        return;
      }
      if (json.configured === false) {
        setLoadError(json.message || 'DB-3 CBT belum dikonfigurasi.');
      }

      const list = json.exams || [];
      setExams(list);
      const urlExamId = !consumedUrlExamIdRef.current
        ? new URLSearchParams(window.location.search).get('exam_id')
        : null;
      consumedUrlExamIdRef.current = true;

      setSelectedExamId((prev) => {
        if (urlExamId && list.some((e) => e.id === urlExamId)) return urlExamId;
        if (prev && list.some((e) => e.id === prev)) return prev;
        return list[0]?.id || '';
      });
    } catch (err) {
      if (isAbortError(err)) return;
      if (reqId === examsReqIdRef.current) {
        setLoadError('Koneksi jaringan bermasalah saat memuat daftar jadwal ujian.');
      }
    } finally {
      if (reqId === examsReqIdRef.current) {
        setLoading(false);
      }
    }
  }, [canManageBankSoal, handleApiAuthError]);

  const loadQuestions = useCallback(
    async (examId: string) => {
      if (!canManageBankSoal) return;
      if (!examId) {
        setQuestions([]);
        setSelectedQIds(new Set());
        setQError(null);
        return;
      }

      questionsAbortRef.current?.abort();
      const controller = new AbortController();
      questionsAbortRef.current = controller;
      const reqId = ++questionsReqIdRef.current;

      setQLoading(true);
      setQError(null);
      try {
        const res = await fetch(`/api/cbt/questions?exam_id=${encodeURIComponent(examId)}`, {
          cache: 'no-store',
          signal: controller.signal,
        });
        if (handleApiAuthError(res.status)) return;
        const json = (await res.json().catch(() => ({}))) as {
          questions?: BankSoalQuestionRow[];
          error?: string;
        };
        if (reqId !== questionsReqIdRef.current) return;

        if (!res.ok) {
          setQError(json.error || 'Gagal memuat daftar butir soal.');
          setQuestions([]);
          return;
        }

        const nextQuestions = json.questions || [];
        const validIds = new Set(nextQuestions.map((q) => q.id));
        setQuestions(nextQuestions);
        setSelectedQIds((prev) => {
          const next = new Set<string>();
          for (const id of prev) {
            if (validIds.has(id)) next.add(id);
          }
          return next;
        });
      } catch (err) {
        if (isAbortError(err)) return;
        if (reqId === questionsReqIdRef.current) {
          setQError('Terjadi kesalahan jaringan saat memuat butir soal.');
        }
      } finally {
        if (reqId === questionsReqIdRef.current) {
          setQLoading(false);
        }
      }
    },
    [canManageBankSoal, handleApiAuthError]
  );

  const loadMasterBank = useCallback(async () => {
    if (!canManageBankSoal || !selectedExamId) return;

    masterAbortRef.current?.abort();
    const controller = new AbortController();
    masterAbortRef.current = controller;
    const reqId = ++masterReqIdRef.current;

    setMasterLoading(true);
    setMasterError(null);
    try {
      const qs = new URLSearchParams({ exam_id: selectedExamId });
      if (masterFilterType !== 'ALL') qs.set('question_type', masterFilterType);
      if (debouncedMasterSearch.trim()) qs.set('q', debouncedMasterSearch.trim());

      const res = await fetch(`/api/cbt/master-bank?${qs.toString()}`, {
        cache: 'no-store',
        signal: controller.signal,
      });
      if (handleApiAuthError(res.status)) return;
      const json = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        migrationRequired?: boolean;
        items?: MasterQuestionRow[];
        quotaSummary?: MasterQuotaSummary | null;
        error?: string;
        message?: string;
      };
      if (reqId !== masterReqIdRef.current) return;

      if (!res.ok && !json.migrationRequired) {
        setMasterError(json.error || json.message || 'Gagal memuat Bank Soal Induk.');
        setMasterItems([]);
        return;
      }

      setMasterMigrationRequired(Boolean(json.migrationRequired));
      setMasterItems(json.items || []);
      setMasterQuotaSummary(json.quotaSummary ?? null);
      setSelectedMasterIds(new Set());
    } catch (err) {
      if (isAbortError(err)) return;
      if (reqId === masterReqIdRef.current) {
        setMasterError('Terjadi kesalahan jaringan saat memuat Bank Soal Induk.');
      }
    } finally {
      if (reqId === masterReqIdRef.current) {
        setMasterLoading(false);
      }
    }
  }, [
    canManageBankSoal,
    selectedExamId,
    masterFilterType,
    debouncedMasterSearch,
    handleApiAuthError,
  ]);

  useEffect(() => {
    return () => {
      examsAbortRef.current?.abort();
      questionsAbortRef.current?.abort();
      masterAbortRef.current?.abort();
      mediaAbortRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    if (sessionLoading) return;
    if (!user) return;
    if (!canManageBankSoal) return;
    const id = window.setTimeout(() => {
      void loadExams();
    }, 0);
    return () => window.clearTimeout(id);
  }, [sessionLoading, user, canManageBankSoal, loadExams]);

  useEffect(() => {
    if (!selectedExamId || !canManageBankSoal) return;
    const id = window.setTimeout(() => {
      void loadQuestions(selectedExamId);
    }, 0);
    return () => window.clearTimeout(id);
  }, [selectedExamId, canManageBankSoal, loadQuestions]);

  useEffect(() => {
    const id = window.setTimeout(() => {
      setDebouncedMasterSearch(masterSearch);
    }, 300);
    return () => window.clearTimeout(id);
  }, [masterSearch]);

  useEffect(() => {
    if (inputMode !== 'MASTER' || !selectedExamId || !canManageBankSoal) return;
    const id = window.setTimeout(() => {
      void loadMasterBank();
    }, 0);
    return () => window.clearTimeout(id);
  }, [inputMode, selectedExamId, canManageBankSoal, loadMasterBank]);

  const selectedExam = useMemo(
    () => exams.find((e) => e.id === selectedExamId) || null,
    [exams, selectedExamId]
  );

  const rawTypeQuotas = selectedExam?.type_quotas;
  const activeQuotas = useMemo(() => normalizeCbtTypeQuotas(rawTypeQuotas), [rawTypeQuotas]);

  const batchPreview = useMemo(() => parseBatchQuestionsText(batchText), [batchText]);

  const filteredQuestions = useMemo(
    () => filterBankSoalQuestions(questions, filterType, searchQ),
    [questions, filterType, searchQ]
  );

  const paginatedQuestions = useMemo(
    () => paginateItems(filteredQuestions, qPage, qPageSize),
    [filteredQuestions, qPage, qPageSize]
  );

  const filteredProgressExams = useMemo(() => {
    const q = progressSearch.trim().toLowerCase();
    if (!q) return exams;
    return exams.filter((ex) => {
      const hay = `${ex.title} ${ex.subject_name || ''} ${ex.schedule_name || ''}`.toLowerCase();
      return hay.includes(q);
    });
  }, [exams, progressSearch]);

  const paginatedProgressExams = useMemo(
    () => paginateItems(filteredProgressExams, progressPage, progressPageSize),
    [filteredProgressExams, progressPage, progressPageSize]
  );

  const countsByType = useMemo(() => {
    const map: Record<string, number> = {};
    for (const q of questions) {
      map[q.question_type] = (map[q.question_type] || 0) + 1;
    }
    return map;
  }, [questions]);

  const resetManualForm = useCallback(
    (overrideType?: CbtQuestionType) => {
      const targetType = overrideType ?? qType;
      setEditingQId(null);
      setContentText('');
      setMediaUrl('');
      setAudioUrl('');
      setWeight(activeQuotas[targetType]?.defaultWeight ?? (targetType === 'ESAI' ? 5 : 2));
      const maxPgOpts =
        activeQuotas[targetType === 'PG_KOMPLEKS' ? 'PG_KOMPLEKS' : 'PG'].optionCount ?? 4;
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
    },
    [qType, activeQuotas]
  );

  // Sinkronkan tipe soal aktif & bobot default hanya saat berpindah ujian atau tipe soal baru
  useEffect(() => {
    if (editingQId || !selectedExamId) return;
    const syncKey = `${selectedExamId}:${qType}`;
    const id = window.setTimeout(() => {
      if (activeQuotas[qType]?.enabled === false) {
        const firstEnabled = CBT_QUESTION_TYPE_ORDER.find(
          (t) => activeQuotas[t]?.enabled !== false
        );
        if (firstEnabled) {
          lastSyncedExamTypeRef.current = `${selectedExamId}:${firstEnabled}`;
          setQType(firstEnabled);
          setWeight(activeQuotas[firstEnabled]?.defaultWeight ?? 2);
          return;
        }
      }
      if (lastSyncedExamTypeRef.current !== syncKey) {
        lastSyncedExamTypeRef.current = syncKey;
        if (activeQuotas[qType]?.defaultWeight) {
          setWeight(activeQuotas[qType].defaultWeight);
        }
      }
    }, 0);
    return () => window.clearTimeout(id);
  }, [selectedExamId, activeQuotas, qType, editingQId]);

  function handleSelectExam(nextExamId: string) {
    setSelectedExamId(nextExamId);
    setFilterType('ALL');
    setSearchQ('');
    setQPage(1);
    setSelectedQIds(new Set());
    setSelectedMasterIds(new Set());
    setPreviewQuestion(null);
    setPreviewAllOpen(false);
    setDeleteTargetIds(null);
    setCopySourceExamId((prev) => (prev === nextExamId ? '' : prev));
    resetManualForm();
  }

  function startEditQuestion(row: BankSoalQuestionRow) {
    if (!canManageBankSoal) return;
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

    if (
      (row.question_type === 'PG' || row.question_type === 'PG_KOMPLEKS') &&
      Array.isArray(row.options_json)
    ) {
      const opts = (row.options_json as PgOptionDraft[]).map((o) => ({
        id: o.id,
        label: o.label || o.id,
        text: o.text || '',
        imageUrl: o.imageUrl ?? null,
        audioUrl: o.audioUrl ?? null,
      }));
      if (opts.length >= 2) setPgOptions(opts);
      if (row.question_type === 'PG') {
        setPgCorrect(String(row.answer_key_json?.correctOptionId || opts[0]?.id || 'A'));
      } else {
        setPgkCorrect(
          Array.isArray(row.answer_key_json?.correctOptionIds)
            ? (row.answer_key_json.correctOptionIds as string[])
            : [opts[0]?.id || 'A']
        );
      }
    } else if (row.question_type === 'BENAR_SALAH' && Array.isArray(row.options_json)) {
      const keyMap = (row.answer_key_json?.statements || {}) as Record<string, boolean>;
      setBsStatements(
        (
          row.options_json as Array<{
            id: string;
            text: string;
            imageUrl?: string | null;
            audioUrl?: string | null;
          }>
        ).map((s) => ({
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

    window.setTimeout(() => {
      questionStemRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }, 80);
  }

  async function handleSaveManual(e: FormEvent) {
    e.preventDefault();
    if (!canManageBankSoal || !selectedExamId || submittingRef.current) return;

    const cleanStemHtml = sanitizeRichTextHtml(contentText, 'block');
    const hasInlineStemMedia = countInlineMediaInHtml(cleanStemHtml) > 0;
    if (
      !stripHtmlToPlainText(cleanStemHtml) &&
      !hasInlineStemMedia &&
      !mediaUrl.trim() &&
      !audioUrl.trim()
    ) {
      setToast({
        type: 'err',
        text: 'Teks pertanyaan (atau sisipan gambar/audio) wajib diisi.',
      });
      return;
    }

    const validated = validateManualQuestionPayload({
      qType,
      weight,
      essayMinChars,
      maxAudioPlays,
      pgOptions,
      pgCorrect,
      pgkCorrect,
      bsStatements,
      jodohPairs,
      jodohDistractors,
      isianBlanks,
      cleanStemHtml,
    });
    if (!validated.ok) {
      setToast({ type: 'err', text: validated.error });
      return;
    }

    const existingSameType = questions.filter(
      (row) => row.question_type === qType && row.id !== editingQId
    ).length;
    const quotaErr = validateQuestionAgainstQuotas({
      questionType: qType,
      optionsJson: validated.optionsJson,
      typeQuotas: activeQuotas,
      existingCountForType: existingSameType,
      addingCount: 1,
    });
    if (quotaErr) {
      setToast({ type: 'err', text: quotaErr });
      return;
    }

    submittingRef.current = true;
    setBusy(true);
    setToast(null);
    try {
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
          options_json: validated.optionsJson,
          answer_key_json: validated.answerKeyJson,
          essay_rubric: cleanRubric,
          essay_min_chars: validated.essayMinChars,
          weight: validated.weight,
          is_required: true,
          kd_tp: kdTp.trim() || null,
          cognitive_level: cognitiveLevel || null,
          max_audio_plays: validated.maxAudioPlays,
        }),
      });
      if (handleApiAuthError(res.status)) return;
      const json = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (!res.ok) {
        setToast({ type: 'err', text: json.error || 'Gagal menyimpan soal.' });
        return;
      }

      setToast({
        type: 'ok',
        text: editingQId
          ? 'Butir soal berhasil diperbarui.'
          : 'Butir soal berhasil ditambahkan.',
      });
      resetManualForm();
      await Promise.all([loadQuestions(selectedExamId), loadExams()]);
    } catch {
      setToast({ type: 'err', text: 'Terjadi kesalahan jaringan saat menyimpan butir soal.' });
    } finally {
      submittingRef.current = false;
      setBusy(false);
    }
  }

  async function handleSaveBatch() {
    if (
      !canManageBankSoal ||
      !selectedExamId ||
      batchPreview.valid.length === 0 ||
      submittingRef.current
    ) {
      return;
    }
    submittingRef.current = true;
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
      if (handleApiAuthError(res.status)) return;
      const json = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        insertedCount?: number;
        error?: string;
      };
      if (!res.ok) {
        setToast({ type: 'err', text: json.error || 'Gagal menyimpan soal batch.' });
        return;
      }

      setBatchText('');
      setToast({
        type: 'ok',
        text: `${json.insertedCount ?? batchPreview.valid.length} soal batch berhasil disimpan.`,
      });
      await Promise.all([loadQuestions(selectedExamId), loadExams()]);
    } catch {
      setToast({ type: 'err', text: 'Terjadi kesalahan jaringan saat menyimpan soal batch.' });
    } finally {
      submittingRef.current = false;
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
    e.target.value = '';
    if (!canManageBankSoal || !file || !selectedExamId || submittingRef.current) return;

    submittingRef.current = true;
    setBusy(true);
    setToast(null);
    try {
      const buf = await file.arrayBuffer();
      const wb = XLSX.read(buf);
      const firstSheet = wb.SheetNames[0];
      const sheet = firstSheet ? wb.Sheets[firstSheet] : undefined;
      if (!sheet) {
        setToast({ type: 'err', text: 'File Excel tidak memiliki worksheet yang dapat dibaca.' });
        return;
      }
      const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet);
      const parsed = parseExcelQuestionRows(rows);

      if (parsed.valid.length === 0) {
        setToast({
          type: 'err',
          text: 'Tidak ada baris soal valid pada file Excel tersebut (periksa kolom PERTANYAAN, OPSI, dan KUNCI).',
        });
        return;
      }

      const res = await fetch('/api/cbt/questions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'BULK_INSERT',
          exam_id: selectedExamId,
          questions: parsed.valid,
        }),
      });
      if (handleApiAuthError(res.status)) return;
      const json = (await res.json().catch(() => ({}))) as {
        insertedCount?: number;
        error?: string;
      };
      if (!res.ok) {
        setToast({ type: 'err', text: json.error || 'Gagal mengimpor soal Excel.' });
        return;
      }

      setToast({
        type: 'ok',
        text: `${json.insertedCount ?? parsed.valid.length} soal dari Excel berhasil diimpor${
          parsed.skippedCount > 0 ? ` (${parsed.skippedCount} baris dilewati karena tidak valid)` : ''
        }.`,
      });
      await Promise.all([loadQuestions(selectedExamId), loadExams()]);
    } catch {
      setToast({
        type: 'err',
        text: 'File Excel rusak atau gagal diproses. Pastikan menggunakan template .xlsx yang valid.',
      });
    } finally {
      submittingRef.current = false;
      setBusy(false);
    }
  }

  async function handleImportDocx(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!canManageBankSoal || !file || !selectedExamId || submittingRef.current) return;

    submittingRef.current = true;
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
      if (handleApiAuthError(res.status)) return;
      const json = (await res.json().catch(() => ({}))) as {
        insertedCount?: number;
        skippedErrors?: number;
        error?: string;
      };
      if (!res.ok) {
        setToast({ type: 'err', text: json.error || 'Gagal mengimpor file Word (.docx).' });
        return;
      }

      setToast({
        type: 'ok',
        text: `${json.insertedCount ?? 0} soal berhasil diimpor dari Word (.docx)${
          json.skippedErrors ? ` (${json.skippedErrors} blok dilewati karena format tidak valid)` : ''
        }.`,
      });
      await Promise.all([loadQuestions(selectedExamId), loadExams()]);
    } catch {
      setToast({ type: 'err', text: 'Terjadi kesalahan jaringan saat mengimpor file Word (.docx).' });
    } finally {
      submittingRef.current = false;
      setBusy(false);
    }
  }

  async function handleCopyFromExam() {
    if (
      !canManageBankSoal ||
      !selectedExamId ||
      !copySourceExamId ||
      selectedExamId === copySourceExamId ||
      submittingRef.current
    ) {
      return;
    }

    submittingRef.current = true;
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
      if (handleApiAuthError(res.status)) return;
      const json = (await res.json().catch(() => ({}))) as {
        insertedCount?: number;
        error?: string;
      };
      if (!res.ok) {
        setToast({ type: 'err', text: json.error || 'Gagal menyalin soal.' });
        return;
      }

      setToast({
        type: 'ok',
        text: `${json.insertedCount ?? 0} soal berhasil disalin ke ujian ini.`,
      });
      await Promise.all([loadQuestions(selectedExamId), loadExams()]);
    } catch {
      setToast({ type: 'err', text: 'Terjadi kesalahan jaringan saat menyalin soal.' });
    } finally {
      submittingRef.current = false;
      setBusy(false);
    }
  }

  function requestDeleteQuestions(ids: string[]) {
    if (!canManageBankSoal || ids.length === 0) return;
    setDeleteTargetIds(ids);
  }

  async function handleConfirmDelete() {
    if (
      !canManageBankSoal ||
      !deleteTargetIds ||
      deleteTargetIds.length === 0 ||
      submittingRef.current
    ) {
      return;
    }

    submittingRef.current = true;
    setBusy(true);
    setToast(null);
    try {
      const res = await fetch(
        `/api/cbt/questions?ids=${encodeURIComponent(deleteTargetIds.join(','))}`,
        { method: 'DELETE' }
      );
      if (handleApiAuthError(res.status)) return;
      const json = (await res.json().catch(() => ({}))) as {
        deletedCount?: number;
        error?: string;
      };
      if (!res.ok) {
        setToast({ type: 'err', text: json.error || 'Gagal menghapus soal.' });
        return;
      }

      const deletedSet = new Set(deleteTargetIds);
      if (editingQId && deletedSet.has(editingQId)) {
        resetManualForm();
      }
      if (previewQuestion && deletedSet.has(previewQuestion.id)) {
        setPreviewQuestion(null);
      }
      setDeleteTargetIds(null);
      setToast({
        type: 'ok',
        text: `${json.deletedCount ?? deleteTargetIds.length} soal dihapus.`,
      });
      await Promise.all([loadQuestions(selectedExamId), loadExams()]);
    } catch {
      setToast({ type: 'err', text: 'Terjadi kesalahan jaringan saat menghapus soal.' });
    } finally {
      submittingRef.current = false;
      setBusy(false);
    }
  }

  const fetchMediaAssetsForPicker = useCallback(
    async (kind: 'IMAGE' | 'AUDIO') => {
      if (!canManageBankSoal) return;
      mediaAbortRef.current?.abort();
      const controller = new AbortController();
      mediaAbortRef.current = controller;
      const reqId = ++mediaReqIdRef.current;

      setMediaLoading(true);
      setMediaError(null);
      try {
        const res = await fetch(`/api/cbt/media?type=${kind}`, {
          cache: 'no-store',
          signal: controller.signal,
        });
        if (handleApiAuthError(res.status)) return;
        const json = (await res.json().catch(() => ({}))) as {
          assets?: MediaAssetRow[];
          error?: string;
          message?: string;
        };
        if (reqId !== mediaReqIdRef.current) return;

        if (!res.ok) {
          setMediaError(json.error || json.message || 'Gagal memuat galeri media.');
          setMediaAssets([]);
          return;
        }
        setMediaAssets(json.assets || []);
      } catch (err) {
        if (isAbortError(err)) return;
        if (reqId === mediaReqIdRef.current) {
          setMediaError('Terjadi kesalahan jaringan saat memuat galeri media.');
        }
      } finally {
        if (reqId === mediaReqIdRef.current) {
          setMediaLoading(false);
        }
      }
    },
    [canManageBankSoal, handleApiAuthError]
  );

  function openMediaPicker(kind: 'IMAGE' | 'AUDIO', onSelect: (url: string) => void) {
    if (!canManageBankSoal) return;
    setMediaAssets([]);
    setMediaPicker({ kind, onSelect });
    void fetchMediaAssetsForPicker(kind);
  }

  async function handleImportFromMaster() {
    if (
      !canManageBankSoal ||
      !selectedExamId ||
      selectedMasterIds.size === 0 ||
      submittingRef.current
    ) {
      return;
    }

    submittingRef.current = true;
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
      if (handleApiAuthError(res.status)) return;
      const json = (await res.json().catch(() => ({}))) as {
        importedCount?: number;
        error?: string;
      };
      if (!res.ok) {
        setToast({
          type: 'err',
          text: json.error || 'Gagal mengimpor dari Bank Soal Induk.',
        });
        return;
      }

      setToast({
        type: 'ok',
        text: `${json.importedCount ?? 0} soal berhasil diimpor dari Bank Soal Induk.`,
      });
      setSelectedMasterIds(new Set());
      await Promise.all([loadQuestions(selectedExamId), loadExams(), loadMasterBank()]);
    } catch {
      setToast({
        type: 'err',
        text: 'Terjadi kesalahan jaringan saat mengimpor dari Bank Soal Induk.',
      });
    } finally {
      submittingRef.current = false;
      setBusy(false);
    }
  }

  async function handlePublishSelectedToMaster() {
    if (
      !canManageBankSoal ||
      !selectedExamId ||
      selectedQIds.size === 0 ||
      submittingRef.current
    ) {
      return;
    }

    submittingRef.current = true;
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
      if (handleApiAuthError(res.status)) return;
      const json = (await res.json().catch(() => ({}))) as {
        publishedCount?: number;
        error?: string;
      };
      if (!res.ok) {
        setToast({ type: 'err', text: json.error || 'Gagal menyetor soal ke Bank Induk.' });
        return;
      }

      setToast({
        type: 'ok',
        text: `${json.publishedCount ?? 0} soal berhasil disetor ke Bank Soal Induk institusional.`,
      });
      setSelectedQIds(new Set());
    } catch {
      setToast({
        type: 'err',
        text: 'Terjadi kesalahan jaringan saat menyetor soal ke Bank Induk.',
      });
    } finally {
      submittingRef.current = false;
      setBusy(false);
    }
  }

  async function loadExamPdfMeta(exam: ExamOption) {
    const instSettings = await fetchInstitutionSettings().catch(() => null);
    const instRecord = instSettings as
      | (typeof instSettings & {
          head_title_label?: string | null;
          headmaster_nip?: string | null;
        })
      | null;

    return {
      examTitle: exam.title,
      subjectName: exam.subject_name || null,
      classroomsLabel: (exam.classroom_names || []).join(', ') || null,
      academicYear: exam.academic_year_name || null,
      semester: exam.semester || null,
      durationMinutes: exam.duration_minutes ?? null,
      startAt: exam.start_at || null,
      authorName: exam.author_name || user?.fullName || null,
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
    if (!exam || questions.length === 0 || pdfBusy) return;
    setPdfBusy(true);
    try {
      const meta = await loadExamPdfMeta(exam);
      await generateCbtBlueprintPdf(questions, meta);
    } catch {
      setToast({ type: 'err', text: 'Gagal membuat file PDF Kisi-Kisi & Kartu Soal.' });
    } finally {
      setPdfBusy(false);
    }
  }

  async function handleDownloadExamPaperPdf() {
    const exam = exams.find((e) => e.id === selectedExamId);
    if (!exam || questions.length === 0 || pdfBusy) return;
    setPdfBusy(true);
    try {
      const meta = await loadExamPdfMeta(exam);
      await generateCbtExamPaperPdf(questions, meta);
    } catch {
      setToast({ type: 'err', text: 'Gagal membuat file PDF Lembar Soal.' });
    } finally {
      setPdfBusy(false);
    }
  }

  function handleExportProgressExcel() {
    if (filteredProgressExams.length === 0) return;
    const rows = filteredProgressExams.map((e, i) => ({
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

  async function handleCopySnippet(label: string, qt: CbtQuestionType, snippet: string) {
    try {
      await navigator.clipboard.writeText(snippet);
      setToast({
        type: 'ok',
        text: `Format ${label} (${CBT_QUESTION_TYPE_LABELS[qt]}) disalin ke clipboard.`,
      });
    } catch {
      setToast({
        type: 'err',
        text: 'Browser tidak mengizinkan akses clipboard otomatis. Gunakan tombol "+ Sisipkan" saja.',
      });
    }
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

  if (sessionLoading) {
    return (
      <div className="space-y-4">
        <div className="h-24 rounded-2xl bg-white border border-slate-200 animate-pulse" />
        <div className="h-44 rounded-2xl bg-white border border-slate-200 animate-pulse" />
      </div>
    );
  }

  if (authState === 'UNAUTHENTICATED' || !user) {
    return (
      <div className="max-w-lg mx-auto my-8 bg-white rounded-2xl border border-amber-200 p-6 sm:p-8 text-center space-y-4 shadow-xs">
        <div className="w-12 h-12 rounded-2xl bg-amber-50 border border-amber-200 text-amber-700 flex items-center justify-center mx-auto">
          <LogIn className="w-6 h-6" />
        </div>
        <div className="space-y-1">
          <h1 className="text-base font-bold text-slate-900">Sesi Login Diperlukan</h1>
          <p className="text-xs text-slate-600">
            Sesi akun Anda telah berakhir atau belum terautentikasi. Silakan masuk kembali untuk
            mengelola Bank Soal CBT.
          </p>
        </div>
        <Link
          href="/login?next=/portal/cbt/bank-soal"
          className="min-h-[40px] inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold"
        >
          <LogIn className="w-4 h-4" />
          Masuk ke Portal
        </Link>
      </div>
    );
  }

  if (authState === 'FORBIDDEN' || !canManageBankSoal) {
    return (
      <PermissionDeniedState
        title="Akses Bank Soal Dibatasi"
        description="Hanya Guru pengampu, Wali Kelas, Waka Kurikulum, Operator, atau Superadmin yang memiliki akses untuk mengelola Bank Soal CBT."
        currentRoles={user.roles}
        backHref="/portal/cbt"
        backLabel="Kembali ke Dashboard CBT"
      />
    );
  }

  return (
    <div className="space-y-5 max-w-full overflow-x-hidden">
      {/* Header & Main Sub-tabs */}
      <div className="bg-white rounded-2xl border border-slate-200/80 p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div className="flex items-start gap-3 min-w-0">
          <div className="w-10 h-10 rounded-2xl bg-indigo-50 border border-indigo-100 text-indigo-700 flex items-center justify-center shrink-0">
            <BookOpenCheck className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-base sm:text-lg font-extrabold text-slate-900">
                Bank Soal Multi-Tipe &amp; Progress Soal
              </h1>
            </div>
            <p className="text-xs text-slate-500 mt-0.5">
              Input soal secara Manual, Batch Multi-Tipe, Import Excel/Word, Salin, atau Bank Induk.
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <Link
            href="/portal/cbt"
            className="min-h-[40px] inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 hover:bg-slate-50 text-xs font-semibold text-slate-600"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            CBT
          </Link>
          <button
            type="button"
            onClick={() => setMainTab('BANK')}
            className={`min-h-[40px] px-3.5 py-2 rounded-xl text-xs font-semibold transition ${
              mainTab === 'BANK'
                ? 'bg-emerald-700 text-white'
                : 'bg-white border border-slate-200 text-slate-600 hover:bg-slate-50'
            }`}
          >
            Kelola Bank Soal
          </button>
          <button
            type="button"
            onClick={() => setMainTab('PROGRESS')}
            className={`min-h-[40px] px-3.5 py-2 rounded-xl text-xs font-semibold transition ${
              mainTab === 'PROGRESS'
                ? 'bg-emerald-700 text-white'
                : 'bg-white border border-slate-200 text-slate-600 hover:bg-slate-50'
            }`}
          >
            Progress Pembuatan Soal
          </button>
        </div>
      </div>

      {toast && (
        <div
          role={toast.type === 'err' ? 'alert' : 'status'}
          className={`rounded-2xl border p-3.5 text-xs flex items-start justify-between gap-2.5 ${
            toast.type === 'ok'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
              : 'border-rose-200 bg-rose-50 text-rose-800'
          }`}
        >
          <div className="flex items-start gap-2 min-w-0 flex-1">
            {toast.type === 'ok' ? (
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
            ) : (
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            )}
            <span className="break-words">{toast.text}</span>
          </div>
          <button
            type="button"
            onClick={() => setToast(null)}
            aria-label="Tutup notifikasi"
            className="min-h-[28px] min-w-[28px] inline-flex items-center justify-center rounded-lg hover:bg-black/5 shrink-0"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {loadError && (
        <div
          role="alert"
          className="rounded-2xl border border-rose-200 bg-rose-50 p-4 flex flex-wrap items-center justify-between gap-3 text-xs text-rose-800"
        >
          <div className="flex items-center gap-2 min-w-0">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>{loadError}</span>
          </div>
          <button
            type="button"
            onClick={() => void loadExams()}
            className="min-h-[36px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-rose-700 hover:bg-rose-800 text-white font-semibold shrink-0"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Muat Ulang Jadwal
          </button>
        </div>
      )}

      {mainTab === 'PROGRESS' ? (
        <div className="bg-white rounded-2xl border border-slate-200/80 p-4 sm:p-5 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-bold text-slate-900">
                Rekap Progress Pembuatan Soal ({exams.length} Ujian)
              </h2>
              <p className="text-[11px] text-slate-500 mt-0.5">
                Pantau jumlah butir soal per tipe di setiap jadwal ujian CBT.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative flex-1 sm:flex-initial min-w-[200px]">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="search"
                  value={progressSearch}
                  onChange={(e) => {
                    setProgressSearch(e.target.value);
                    setProgressPage(1);
                  }}
                  placeholder="Cari judul ujian / mapel..."
                  className="w-full min-h-[38px] rounded-xl border border-slate-300 pl-8 pr-3 py-1.5 text-xs"
                />
              </div>
              <button
                type="button"
                onClick={handleExportProgressExcel}
                disabled={filteredProgressExams.length === 0}
                className="min-h-[38px] inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold disabled:opacity-40"
              >
                <FileSpreadsheet className="w-3.5 h-3.5" />
                Export Excel
              </button>
            </div>
          </div>

          {loading ? (
            <div className="py-12 flex justify-center">
              <Loader2 className="w-5 h-5 animate-spin text-slate-400" />
            </div>
          ) : exams.length === 0 ? (
            <div className="py-10 text-center text-xs text-slate-500 border border-dashed border-slate-200 rounded-xl">
              Belum ada jadwal ujian CBT yang dapat Anda kelola.
            </div>
          ) : filteredProgressExams.length === 0 ? (
            <NoSearchResultState
              compact
              query={progressSearch}
              onReset={() => {
                setProgressSearch('');
                setProgressPage(1);
              }}
            />
          ) : (
            <>
              {/* Desktop Table */}
              <div className="hidden md:block overflow-x-auto rounded-xl border border-slate-200">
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
                    {paginatedProgressExams.items.map((ex) => (
                      <tr key={ex.id} className="hover:bg-slate-50/70">
                        <td className="px-3 py-2.5">
                          <div className="font-bold text-slate-900">{ex.title}</div>
                          <div className="text-[11px] text-slate-500">{ex.subject_name || '—'}</div>
                        </td>
                        <td className="px-3 py-2.5 text-center font-extrabold text-emerald-700">
                          {ex.question_count ?? 0}
                        </td>
                        <td className="px-3 py-2.5 text-center">{ex.question_counts_by_type?.PG ?? 0}</td>
                        <td className="px-3 py-2.5 text-center">
                          {ex.question_counts_by_type?.PG_KOMPLEKS ?? 0}
                        </td>
                        <td className="px-3 py-2.5 text-center">
                          {ex.question_counts_by_type?.BENAR_SALAH ?? 0}
                        </td>
                        <td className="px-3 py-2.5 text-center">
                          {ex.question_counts_by_type?.MENJODOHKAN ?? 0}
                        </td>
                        <td className="px-3 py-2.5 text-center">
                          {ex.question_counts_by_type?.ISIAN_SINGKAT ?? 0}
                        </td>
                        <td className="px-3 py-2.5 text-center">{ex.question_counts_by_type?.ESAI ?? 0}</td>
                        <td className="px-3 py-2.5 text-right">
                          <button
                            type="button"
                            onClick={() => {
                              handleSelectExam(ex.id);
                              setMainTab('BANK');
                            }}
                            className="min-h-[34px] px-3 py-1.5 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-emerald-800 font-semibold text-[11px]"
                          >
                            Kelola Soal →
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {/* Mobile Cards */}
              <div className="md:hidden space-y-2.5">
                {paginatedProgressExams.items.map((ex) => (
                  <div
                    key={ex.id}
                    className="p-3.5 rounded-xl border border-slate-200 bg-slate-50/40 space-y-2.5"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-xs font-bold text-slate-900 break-words">
                          {ex.title}
                        </div>
                        <div className="text-[11px] text-slate-500">
                          {ex.subject_name || '—'}
                        </div>
                      </div>
                      <span className="px-2 py-0.5 rounded-lg bg-emerald-100 text-emerald-800 font-extrabold text-[11px] shrink-0">
                        {ex.question_count ?? 0} soal
                      </span>
                    </div>
                    <div className="grid grid-cols-3 gap-1.5 text-[10px] text-slate-600">
                      <span className="px-2 py-1 rounded bg-white border border-slate-200">
                        PG: <strong>{ex.question_counts_by_type?.PG ?? 0}</strong>
                      </span>
                      <span className="px-2 py-1 rounded bg-white border border-slate-200">
                        PGK: <strong>{ex.question_counts_by_type?.PG_KOMPLEKS ?? 0}</strong>
                      </span>
                      <span className="px-2 py-1 rounded bg-white border border-slate-200">
                        B/S: <strong>{ex.question_counts_by_type?.BENAR_SALAH ?? 0}</strong>
                      </span>
                      <span className="px-2 py-1 rounded bg-white border border-slate-200">
                        Jodoh: <strong>{ex.question_counts_by_type?.MENJODOHKAN ?? 0}</strong>
                      </span>
                      <span className="px-2 py-1 rounded bg-white border border-slate-200">
                        Isian: <strong>{ex.question_counts_by_type?.ISIAN_SINGKAT ?? 0}</strong>
                      </span>
                      <span className="px-2 py-1 rounded bg-white border border-slate-200">
                        Esai: <strong>{ex.question_counts_by_type?.ESAI ?? 0}</strong>
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        handleSelectExam(ex.id);
                        setMainTab('BANK');
                      }}
                      className="w-full min-h-[38px] px-3 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold"
                    >
                      Kelola Soal →
                    </button>
                  </div>
                ))}
              </div>

              {/* Pagination Progress */}
              {paginatedProgressExams.totalItems > progressPageSize && (
                <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100 text-xs text-slate-600">
                  <span>
                    Menampilkan {paginatedProgressExams.startIndex + 1}–{paginatedProgressExams.endIndex} dari{' '}
                    {paginatedProgressExams.totalItems} ujian
                  </span>
                  <div className="flex items-center gap-2">
                    <select
                      aria-label="Jumlah ujian per halaman"
                      value={progressPageSize}
                      onChange={(e) => {
                        setProgressPageSize(Number(e.target.value) || 10);
                        setProgressPage(1);
                      }}
                      className="min-h-[34px] rounded-lg border border-slate-300 bg-white px-2 text-xs"
                    >
                      <option value={10}>10 / hal</option>
                      <option value={20}>20 / hal</option>
                      <option value={50}>50 / hal</option>
                    </select>
                    <button
                      type="button"
                      disabled={paginatedProgressExams.currentPage <= 1}
                      onClick={() =>
                        setProgressPage(Math.max(1, paginatedProgressExams.currentPage - 1))
                      }
                      aria-label="Halaman sebelumnya"
                      className="min-h-[34px] min-w-[34px] inline-flex items-center justify-center rounded-lg border border-slate-300 disabled:opacity-40"
                    >
                      <ChevronLeft className="w-4 h-4" />
                    </button>
                    <span className="font-semibold">
                      {paginatedProgressExams.currentPage}/{paginatedProgressExams.totalPages}
                    </span>
                    <button
                      type="button"
                      disabled={
                        paginatedProgressExams.currentPage >= paginatedProgressExams.totalPages
                      }
                      onClick={() =>
                        setProgressPage(
                          Math.min(
                            paginatedProgressExams.totalPages,
                            paginatedProgressExams.currentPage + 1
                          )
                        )
                      }
                      aria-label="Halaman berikutnya"
                      className="min-h-[34px] min-w-[34px] inline-flex items-center justify-center rounded-lg border border-slate-300 disabled:opacity-40"
                    >
                      <ChevronRight className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      ) : (
        <>
          {/* Exam Selector + Quota Chips */}
          <div className="bg-white rounded-2xl border border-slate-200/80 p-4 space-y-3">
            <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-3">
              <div className="flex-1 max-w-xl min-w-0">
                <label
                  htmlFor="cbt-bank-exam-select"
                  className="block text-[11px] font-semibold text-slate-600 mb-1"
                >
                  Pilih Jadwal Ujian / Kuis
                </label>
                <select
                  id="cbt-bank-exam-select"
                  value={selectedExamId}
                  onChange={(e) => handleSelectExam(e.target.value)}
                  disabled={loading}
                  className="w-full min-h-[40px] rounded-xl border border-slate-300 px-3 py-1.5 text-xs font-semibold bg-white"
                >
                  {exams.length === 0 && <option value="">Belum ada jadwal ujian</option>}
                  {groupExamsBySchedule(exams).map((grp) => (
                    <optgroup key={grp.groupLabel} label={grp.groupLabel}>
                      {grp.items.map((ex) => (
                        <option key={ex.id} value={ex.id}>
                          {ex.title} ({ex.subject_name || 'Mapel'}) — {ex.question_count ?? 0} soal
                        </option>
                      ))}
                    </optgroup>
                  ))}
                </select>
              </div>
              <div className="flex flex-wrap items-center gap-2 max-w-full">
                {selectedExamId && questions.length > 0 ? (
                  <Link
                    href={`/cbt/preview/${selectedExamId}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="min-h-[38px] max-w-full inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold shadow-xs"
                  >
                    <Eye className="w-3.5 h-3.5 shrink-0" />
                    Preview Tampilan Siswa
                  </Link>
                ) : (
                  <button
                    type="button"
                    disabled
                    className="min-h-[38px] max-w-full inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-700 text-white text-xs font-bold opacity-40"
                  >
                    <Eye className="w-3.5 h-3.5 shrink-0" />
                    Preview Tampilan Siswa
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => void handleDownloadExamPaperPdf()}
                  disabled={questions.length === 0 || pdfBusy}
                  className="min-h-[38px] max-w-full inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-200 hover:bg-slate-50 text-xs font-semibold text-slate-700 disabled:opacity-40"
                >
                  <FileText className="w-3.5 h-3.5 shrink-0" />
                  Lembar Soal PDF
                </button>
                <button
                  type="button"
                  onClick={() => void handleDownloadBlueprintPdf()}
                  disabled={questions.length === 0 || pdfBusy}
                  className="min-h-[38px] max-w-full inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-indigo-200 bg-indigo-50 hover:bg-indigo-100 text-xs font-semibold text-indigo-800 disabled:opacity-40"
                >
                  <FileCheck2 className="w-3.5 h-3.5 shrink-0" />
                  Kisi-Kisi &amp; Kartu Soal PDF
                </button>
                <button
                  type="button"
                  onClick={() => selectedExamId && void loadQuestions(selectedExamId)}
                  aria-label="Muat ulang daftar soal"
                  className="min-h-[38px] min-w-[38px] inline-flex items-center justify-center px-3 py-1.5 rounded-xl border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${qLoading ? 'animate-spin' : ''}`} />
                </button>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
              <span className="px-2.5 py-1 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-800 font-bold">
                Total: {questions.length} soal
              </span>
              {selectedExam?.status && (
                <span
                  className={`px-2.5 py-1 rounded-lg font-bold border ${
                    selectedExam.status === 'ACTIVE'
                      ? 'bg-emerald-100 border-emerald-300 text-emerald-900'
                      : 'bg-slate-100 border-slate-200 text-slate-700'
                  }`}
                >
                  Status: {selectedExam.status}
                </span>
              )}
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

          {/* 5 Mode Input Panel */}
          {selectedExamId && (
            <div className="bg-white rounded-2xl border border-slate-200/80 p-4 sm:p-5 space-y-4">
              <div className="flex flex-wrap items-center gap-2 border-b border-slate-100 pb-3">
                {(
                  [
                    {
                      id: 'MANUAL',
                      label: editingQId ? 'Edit Soal Manual' : 'Input Manual',
                      icon: Plus,
                    },
                    { id: 'BATCH', label: 'Batch Multi-Tipe', icon: Layers },
                    { id: 'EXCEL', label: 'Import Excel & Word', icon: FileSpreadsheet },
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
                      className={`min-h-[38px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold transition ${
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
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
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
                        min={0.1}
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
                          onChange={(e) => setEssayMinChars(Math.max(0, Number(e.target.value) || 0))}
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
                        onChange={(e) =>
                          setCognitiveLevel(e.target.value as '' | CbtCognitiveLevel)
                        }
                        className="w-full min-h-[38px] rounded-xl border border-slate-300 px-3 py-1.5 text-xs bg-white"
                      >
                        <option value="">-- Opsional --</option>
                        {(Object.keys(CBT_COGNITIVE_LEVEL_LABELS) as CbtCognitiveLevel[]).map(
                          (lv) => (
                            <option key={lv} value={lv}>
                              {CBT_COGNITIVE_LEVEL_LABELS[lv]}
                            </option>
                          )
                        )}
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
                        onChange={(e) =>
                          setMaxAudioPlays(Math.max(0, Math.min(20, Number(e.target.value) || 0)))
                        }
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
                      className="w-full min-h-[38px] rounded-xl border border-slate-300 px-3 py-1.5 text-xs"
                    />
                  </div>

                  <div ref={questionStemRef} className="scroll-mt-24 space-y-2">
                    <label className="block text-[11px] font-semibold text-slate-700">
                      Teks Pertanyaan <span className="text-rose-600">*</span> (Rich Text Editor +
                      Simbol Matematika + Sisip Gambar/Audio)
                    </label>
                    <CbtRichTextInput
                      value={contentText}
                      onChange={setContentText}
                      mode="full"
                      stickyToolbar
                      allowInlineMedia
                      maxMediaCount={5}
                      extraMediaCount={(mediaUrl.trim() ? 1 : 0) + (audioUrl.trim() ? 1 : 0)}
                      onPickGalleryMedia={(kind, onSelect) => openMediaPicker(kind, onSelect)}
                      placeholder="Tulis pertanyaan di sini... Gunakan tombol Gambar / Audio di toolbar untuk menyisipkan hingga 5 media langsung."
                      ariaLabel="Teks Pertanyaan"
                    />

                    {(mediaUrl.trim() || audioUrl.trim()) && (
                      <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200 flex flex-wrap items-center gap-3 text-xs">
                        <span className="text-[11px] font-semibold text-slate-600">
                          Lampiran Utama Soal:
                        </span>
                        {mediaUrl.trim() && (
                          <div className="inline-flex items-center gap-1.5 bg-white border border-slate-200 rounded-lg p-1">
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img
                              src={resolveCbtMediaUrl(mediaUrl, 'IMAGE')}
                              alt="Lampiran gambar soal"
                              className="h-10 w-14 object-contain rounded"
                            />
                            <button
                              type="button"
                              onClick={() => setMediaUrl('')}
                              aria-label="Hapus gambar utama soal"
                              className="p-1 rounded-full bg-rose-50 hover:bg-rose-100 text-rose-700"
                            >
                              <X className="w-3 h-3" />
                            </button>
                          </div>
                        )}
                        {audioUrl.trim() && (
                          <div className="inline-flex items-center gap-1.5 bg-white border border-slate-200 rounded-lg p-1 max-w-full">
                            <audio
                              controls
                              src={resolveCbtMediaUrl(audioUrl, 'AUDIO')}
                              className="h-7 max-w-[220px] max-w-full"
                            />
                            <button
                              type="button"
                              onClick={() => setAudioUrl('')}
                              aria-label="Hapus audio utama soal"
                              className="p-1 rounded-full bg-rose-50 hover:bg-rose-100 text-rose-700 shrink-0"
                            >
                              <X className="w-3 h-3" />
                            </button>
                          </div>
                        )}
                      </div>
                    )}
                  </div>

                  {/* Dynamic Option Editor per Type */}
                  {(qType === 'PG' || qType === 'PG_KOMPLEKS') && (
                    <div className="space-y-3 p-3.5 rounded-xl bg-slate-50 border border-slate-200">
                      <p className="text-[11px] font-bold text-slate-700">
                        Opsi Jawaban &amp; Kunci (
                        {qType === 'PG' ? 'Pilih 1 benar' : 'Centang semua yang benar'}) —
                        Mendukung Rich Text, Gambar &amp; Audio
                      </p>
                      {pgOptions.map((opt, idx) => (
                        <div
                          key={opt.id}
                          className="p-2.5 rounded-xl bg-white border border-slate-200 space-y-2"
                        >
                          <div className="flex items-start gap-2">
                            <div className="pt-2 flex items-center gap-1.5 shrink-0">
                              {qType === 'PG' ? (
                                <input
                                  type="radio"
                                  name="pg_key"
                                  aria-label={`Pilih opsi ${opt.id} sebagai kunci jawaban`}
                                  checked={pgCorrect === opt.id}
                                  onChange={() => setPgCorrect(opt.id)}
                                />
                              ) : (
                                <input
                                  type="checkbox"
                                  aria-label={`Tandai opsi ${opt.id} sebagai kunci jawaban`}
                                  checked={pgkCorrect.includes(opt.id)}
                                  onChange={(ev) =>
                                    setPgkCorrect((prev) =>
                                      ev.target.checked
                                        ? prev.includes(opt.id)
                                          ? prev
                                          : [...prev, opt.id]
                                        : prev.filter((x) => x !== opt.id)
                                    )
                                  }
                                />
                              )}
                              <span className="w-5 text-xs font-extrabold text-slate-800">
                                {opt.id}.
                              </span>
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
                                onPickGalleryMedia={(kind, onSelect) =>
                                  openMediaPicker(kind, onSelect)
                                }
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
                                    prev.map((item, i) =>
                                      i === idx ? { ...item, imageUrl: url } : item
                                    )
                                  )
                                }
                                onChangeAudio={(url) =>
                                  setPgOptions((prev) =>
                                    prev.map((item, i) =>
                                      i === idx ? { ...item, audioUrl: url } : item
                                    )
                                  )
                                }
                                onPickGallery={(kind) =>
                                  openMediaPicker(kind, (url) =>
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
                            {activeQuotas[qType === 'PG_KOMPLEKS' ? 'PG_KOMPLEKS' : 'PG']
                              .optionCount ?? 5}{' '}
                            opsi
                          </strong>
                        </span>
                        <div className="flex items-center gap-3">
                          {pgOptions.length > 2 && (
                            <button
                              type="button"
                              onClick={() => {
                                const nextOpts = pgOptions.slice(0, -1);
                                const reconciled = sanitizePgKeysAfterOptionRemoval(
                                  nextOpts.map((o) => o.id),
                                  pgCorrect,
                                  pgkCorrect
                                );
                                setPgOptions(nextOpts);
                                setPgCorrect(reconciled.pgCorrect);
                                setPgkCorrect(reconciled.pgkCorrect);
                              }}
                              className="min-h-[32px] text-[11px] font-semibold text-rose-600 hover:underline"
                            >
                              - Hapus Opsi Terakhir
                            </button>
                          )}
                          {pgOptions.length <
                            (activeQuotas[qType === 'PG_KOMPLEKS' ? 'PG_KOMPLEKS' : 'PG']
                              .optionCount ?? 5) && (
                            <button
                              type="button"
                              onClick={() => {
                                const nextChar = String.fromCharCode(65 + pgOptions.length);
                                setPgOptions((prev) => [
                                  ...prev,
                                  {
                                    id: nextChar,
                                    label: nextChar,
                                    text: '',
                                    imageUrl: null,
                                    audioUrl: null,
                                  },
                                ]);
                              }}
                              className="min-h-[32px] text-[11px] font-semibold text-emerald-700 hover:underline"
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
                        <div
                          key={st.id}
                          className="p-2.5 rounded-xl bg-white border border-slate-200 space-y-2"
                        >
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
                                onPickGalleryMedia={(kind, onSelect) =>
                                  openMediaPicker(kind, onSelect)
                                }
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
                                  openMediaPicker(kind, (url) =>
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
                              aria-label={`Kunci pernyataan ${idx + 1}`}
                              value={st.correct ? 'B' : 'S'}
                              onChange={(ev) =>
                                setBsStatements((prev) =>
                                  prev.map((x, i) =>
                                    i === idx ? { ...x, correct: ev.target.value === 'B' } : x
                                  )
                                )
                              }
                              className="min-h-[38px] rounded-lg border border-slate-300 bg-white px-2.5 text-xs font-semibold shrink-0"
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
                            className="min-h-[32px] text-[11px] font-semibold text-rose-600 hover:underline"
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
                                {
                                  id: `S${prev.length + 1}`,
                                  text: '',
                                  correct: true,
                                  imageUrl: null,
                                  audioUrl: null,
                                },
                              ])
                            }
                            className="min-h-[32px] text-[11px] font-semibold text-emerald-700 hover:underline"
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
                          Pasangan Menjodohkan (Kiri → Kanan) — Mendukung Rich Text, Gambar &amp;
                          Audio
                        </p>
                        <span className="text-[10px] font-semibold text-slate-500">
                          Aturan: {activeQuotas.MENJODOHKAN.minPairs ?? 2}–
                          {activeQuotas.MENJODOHKAN.maxPairs ?? 6} pasangan · Min.{' '}
                          {activeQuotas.MENJODOHKAN.minDistractors ?? 0} pengecoh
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
                              extraMediaCount={
                                (pair.leftImageUrl ? 1 : 0) + (pair.leftAudioUrl ? 1 : 0)
                              }
                              onPickGalleryMedia={(kind, onSelect) =>
                                openMediaPicker(kind, onSelect)
                              }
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
                                openMediaPicker(kind, (url) =>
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
                              extraMediaCount={
                                (pair.rightImageUrl ? 1 : 0) + (pair.rightAudioUrl ? 1 : 0)
                              }
                              onPickGalleryMedia={(kind, onSelect) =>
                                openMediaPicker(kind, onSelect)
                              }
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
                                openMediaPicker(kind, (url) =>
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
                            className="min-h-[32px] text-[11px] font-semibold text-rose-600 hover:underline"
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
                            className="min-h-[32px] text-[11px] font-semibold text-emerald-700 hover:underline"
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
                            Minimal {activeQuotas.MENJODOHKAN.minDistractors ?? 0} pengecoh ·
                            Terisi {jodohDistractors.length}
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
                                className="min-h-[28px] text-[10px] font-semibold text-rose-600 hover:underline"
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
                              extraMediaCount={
                                (dist.rightImageUrl ? 1 : 0) + (dist.rightAudioUrl ? 1 : 0)
                              }
                              onPickGalleryMedia={(kind, onSelect) =>
                                openMediaPicker(kind, onSelect)
                              }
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
                                  prev.map((x, i) =>
                                    i === idx ? { ...x, rightImageUrl: url } : x
                                  )
                                )
                              }
                              onChangeAudio={(url) =>
                                setJodohDistractors((prev) =>
                                  prev.map((x, i) =>
                                    i === idx ? { ...x, rightAudioUrl: url } : x
                                  )
                                )
                              }
                              onPickGallery={(kind) =>
                                openMediaPicker(kind, (url) =>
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
                          className="min-h-[32px] text-[11px] font-semibold text-amber-800 hover:underline"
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
                            Gunakan penanda{' '}
                            <code className="px-1 bg-white rounded border">{'{{1}}'}</code>,{' '}
                            <code className="px-1 bg-white rounded border">{'{{2}}'}</code> di Teks
                            Pertanyaan agar kotak isian tampil inline di dalam kalimat. Pisahkan
                            variasi jawaban tiap kolom dengan tanda{' '}
                            <code className="px-1 bg-white rounded border">|</code>.
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            setIsianBlanks((prev) => [
                              ...prev,
                              {
                                id: `B${prev.length + 1}`,
                                label: `Isian ${prev.length + 1}`,
                                keys: '',
                              },
                            ])
                          }
                          className="min-h-[34px] px-2.5 py-1 rounded-lg bg-emerald-50 border border-emerald-200 hover:bg-emerald-100 text-emerald-800 text-[11px] font-bold shrink-0"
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
                              <div className="flex flex-wrap items-center gap-2">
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
                                  className="min-h-[28px] px-2 py-0.5 rounded-md border border-indigo-200 bg-indigo-50 hover:bg-indigo-100 text-indigo-800 text-[10px] font-semibold"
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
                                  className="min-h-[28px] text-[10px] font-semibold text-rose-600 hover:underline"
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
                        onPickGalleryMedia={(kind, onSelect) => openMediaPicker(kind, onSelect)}
                        minHeightClass="min-h-[76px]"
                        placeholder="Tuliskan poin kunci penilaian esai..."
                        ariaLabel="Rubrik Esai"
                      />
                    </div>
                  )}

                  <div className="flex flex-wrap justify-end gap-2">
                    {editingQId && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => resetManualForm()}
                        className="min-h-[40px] px-4 py-2 rounded-xl border border-slate-200 hover:bg-slate-50 text-xs font-semibold text-slate-600 disabled:opacity-50"
                      >
                        Batal Edit
                      </button>
                    )}
                    <button
                      type="submit"
                      disabled={busy}
                      className="min-h-[40px] px-5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-50"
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
                      Pisahkan setiap soal dengan baris{' '}
                      <code className="px-1 bg-slate-100 rounded">---</code>. Tag didukung:{' '}
                      <code className="text-[11px] font-mono">
                        [PG] [PGK] [BS] [JODOH] [ISIAN] [ESAI]
                      </code>
                    </p>
                    <button
                      type="button"
                      onClick={() => setBatchText(SAMPLE_BATCH_TEMPLATE)}
                      className="min-h-[36px] px-3 py-1.5 rounded-lg border border-indigo-200 bg-indigo-50 hover:bg-indigo-100 text-indigo-800 text-xs font-semibold inline-flex items-center gap-1"
                    >
                      <Sparkles className="w-3.5 h-3.5" /> Sisipkan Contoh 6 Tipe
                    </button>
                  </div>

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
                                  prev.trim()
                                    ? `${prev.trim()}\n---\n${info.snippet}`
                                    : info.snippet
                                )
                              }
                              className="min-h-[32px] px-2.5 py-1 font-semibold text-slate-700 hover:bg-emerald-50 hover:text-emerald-800"
                              title={`Sisipkan template ${CBT_QUESTION_TYPE_LABELS[qt]} ke editor`}
                            >
                              + {info.label} {CBT_QUESTION_TYPE_LABELS[qt]}
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleCopySnippet(info.label, qt, info.snippet)}
                              className="min-h-[32px] min-w-[32px] inline-flex items-center justify-center px-1.5 py-1 border-l border-slate-200 text-slate-500 hover:bg-slate-100 hover:text-slate-800"
                              title={`Salin format ${CBT_QUESTION_TYPE_LABELS[qt]}`}
                              aria-label={`Salin format ${CBT_QUESTION_TYPE_LABELS[qt]}`}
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
                    aria-label="Editor batch soal multi-tipe"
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
                      className="min-h-[40px] px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-40"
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
                      className="min-h-[40px] inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700"
                    >
                      <Download className="w-3.5 h-3.5" /> Unduh Template Excel (.xlsx)
                    </button>
                    <label className="min-h-[40px] inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold cursor-pointer">
                      <Upload className="w-3.5 h-3.5" /> Unggah File Excel (.xlsx)
                      <input
                        type="file"
                        accept=".xlsx,.xls"
                        onChange={handleImportExcel}
                        disabled={busy}
                        className="hidden"
                      />
                    </label>
                    <label className="min-h-[40px] inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold cursor-pointer">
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
                    Tip Impor Word (<code>.docx</code>): Susun soal mengikuti format tag Batch
                    Multi-Tipe (<code>[PG]</code>, <code>[PGK]</code>, <code>[BS]</code>,{' '}
                    <code>[JODOH]</code>, <code>[ISIAN]</code>, <code>[ESAI]</code> dipisah baris{' '}
                    <code>---</code>). Rumus LaTeX dapat ditulis dengan{' '}
                    <code>$x^2 + y^2 = r^2$</code> atau{' '}
                    <code>{'$$\\frac{a}{b}$$'}</code>.
                  </p>
                </div>
              )}

              {/* MODE 4: SALIN SOAL */}
              {inputMode === 'COPY' && (
                <div className="flex flex-col sm:flex-row sm:items-center gap-2.5">
                  <select
                    aria-label="Pilih ujian sumber untuk salin soal"
                    value={copySourceExamId}
                    onChange={(e) => setCopySourceExamId(e.target.value)}
                    className="w-full sm:flex-1 sm:min-w-[240px] min-h-[40px] rounded-xl border border-slate-300 px-3 py-1.5 text-xs bg-white"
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
                    className="min-h-[40px] px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold disabled:opacity-40 inline-flex items-center justify-center gap-1.5 shrink-0"
                  >
                    {busy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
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
                      Menampilkan soal milik lembaga pada mapel &amp; tingkat kelas yang sesuai
                      (termasuk kontribusi guru pengampu semester sebelumnya). Minimal 50% soal
                      lainnya wajib dibuat baru agar soal ujian selalu segar.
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
                      Tabel <code className="font-mono font-bold">cbt_master_questions</code> belum
                      tersedia di DB-3. Silakan jalankan file migrasi{' '}
                      <code className="font-mono font-bold">
                        supabase-cbt/migrations/0002_cbt_enrichment.sql
                      </code>{' '}
                      di SQL Editor Supabase CBT terlebih dahulu.
                    </div>
                  ) : (
                    <>
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2 flex-1 min-w-0">
                          <div className="relative min-w-[200px] flex-1 max-w-xs">
                            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                            <input
                              type="search"
                              value={masterSearch}
                              onChange={(e) => setMasterSearch(e.target.value)}
                              placeholder="Cari soal, KD/TP, atau kontributor..."
                              className="w-full min-h-[38px] rounded-xl border border-slate-300 pl-8 pr-3 py-1 text-xs"
                            />
                          </div>
                          <select
                            aria-label="Filter tipe soal Bank Induk"
                            value={masterFilterType}
                            onChange={(e) =>
                              setMasterFilterType(e.target.value as typeof masterFilterType)
                            }
                            className="min-h-[38px] rounded-xl border border-slate-300 px-3 py-1 text-xs bg-white"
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
                          className="min-h-[38px] px-4 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold disabled:opacity-40 inline-flex items-center gap-1.5"
                        >
                          {busy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                          Impor {selectedMasterIds.size} Soal Terpilih
                        </button>
                      </div>

                      {masterLoading ? (
                        <div className="py-10 flex justify-center">
                          <Loader2 className="w-5 h-5 animate-spin text-slate-400" />
                        </div>
                      ) : masterError ? (
                        <div className="py-8 text-center space-y-2.5 border border-rose-200 bg-rose-50/60 rounded-xl px-4">
                          <p className="text-xs text-rose-700 font-medium">{masterError}</p>
                          <button
                            type="button"
                            onClick={() => void loadMasterBank()}
                            className="min-h-[36px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-rose-700 text-white text-xs font-semibold"
                          >
                            <RefreshCw className="w-3.5 h-3.5" />
                            Muat Ulang Bank Induk
                          </button>
                        </div>
                      ) : masterItems.length === 0 ? (
                        <div className="py-10 text-center text-xs text-slate-500 border border-dashed border-slate-200 rounded-xl px-4">
                          Belum ada soal di Bank Soal Induk untuk mapel &amp; tingkat kelas ini.
                          Centang soal pada daftar di bawah lalu klik{' '}
                          <strong>Setor ke Bank Induk</strong>.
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
                                    Kontributor: {m.created_by_name || 'Guru'} · Dipakai{' '}
                                    {m.usage_count}x
                                  </span>
                                </div>
                                <p className="text-slate-800 line-clamp-2 break-words [overflow-wrap:anywhere]">
                                  {formatClozePlainTextForDisplay(
                                    stripHtmlToPlainText(m.content_html),
                                    m.question_type,
                                    m.options_json
                                  )}
                                </p>
                                {m.kd_tp && (
                                  <p className="text-[10px] text-slate-500 truncate">
                                    KD/TP: {m.kd_tp}
                                  </p>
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
              <div className="flex flex-wrap items-center gap-2 flex-1 min-w-0">
                <div className="relative min-w-[200px] flex-1 max-w-sm">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="search"
                    value={searchQ}
                    onChange={(e) => {
                      setSearchQ(e.target.value);
                      setQPage(1);
                    }}
                    placeholder="Cari teks pertanyaan atau KD/TP..."
                    className="w-full min-h-[38px] rounded-xl border border-slate-300 pl-9 pr-3 py-1 text-xs"
                  />
                </div>
                <select
                  aria-label="Filter tipe butir soal"
                  value={filterType}
                  onChange={(e) => {
                    setFilterType(e.target.value as typeof filterType);
                    setQPage(1);
                  }}
                  className="min-h-[38px] rounded-xl border border-slate-300 px-3 py-1 text-xs bg-white"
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
                  className="min-h-[38px] px-3 py-1.5 rounded-xl bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 text-emerald-800 text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-40"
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
                    className="min-h-[36px] px-3 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold inline-flex items-center gap-1 disabled:opacity-40"
                  >
                    <Database className="w-3.5 h-3.5" /> Setor {selectedQIds.size} ke Bank Induk
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => requestDeleteQuestions(Array.from(selectedQIds))}
                    className="min-h-[36px] px-3 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold inline-flex items-center gap-1 disabled:opacity-40"
                  >
                    <Trash2 className="w-3.5 h-3.5" /> Hapus {selectedQIds.size} Terpilih
                  </button>
                </div>
              )}
            </div>

            {!qLoading && filteredQuestions.length > 0 && (
              <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs">
                <label className="inline-flex items-center gap-2 cursor-pointer font-semibold text-slate-700 select-none min-h-[28px]">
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
            ) : qError ? (
              <div className="py-10 text-center space-y-3 border border-rose-200 bg-rose-50/60 rounded-xl px-4">
                <p className="text-xs text-rose-700 font-medium">{qError}</p>
                {selectedExamId && (
                  <button
                    type="button"
                    onClick={() => void loadQuestions(selectedExamId)}
                    className="min-h-[36px] inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-rose-700 text-white text-xs font-semibold"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    Coba Lagi
                  </button>
                )}
              </div>
            ) : questions.length === 0 ? (
              <div className="py-12 text-center text-xs text-slate-500 border border-dashed border-slate-200 rounded-xl">
                Belum ada butir soal pada ujian ini.
              </div>
            ) : filteredQuestions.length === 0 ? (
              <NoSearchResultState
                compact
                query={searchQ}
                onReset={() => {
                  setSearchQ('');
                  setFilterType('ALL');
                  setQPage(1);
                }}
              />
            ) : (
              <>
                <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl overflow-hidden">
                  {paginatedQuestions.items.map((q, idx) => {
                    const displayNo = paginatedQuestions.startIndex + idx + 1;
                    return (
                      <div
                        key={q.id}
                        className="p-3.5 hover:bg-slate-50/70 flex flex-col sm:flex-row sm:items-start justify-between gap-3"
                      >
                        <div className="flex items-start gap-2.5 min-w-0 flex-1">
                          <input
                            type="checkbox"
                            aria-label={`Pilih soal nomor ${displayNo}`}
                            checked={selectedQIds.has(q.id)}
                            onChange={() =>
                              setSelectedQIds((prev) => {
                                const next = new Set(prev);
                                if (next.has(q.id)) next.delete(q.id);
                                else next.add(q.id);
                                return next;
                              })
                            }
                            className="mt-1 shrink-0"
                          />
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-1.5 mb-1">
                              <span className="text-xs font-extrabold text-slate-700">
                                #{displayNo}
                              </span>
                              <span className="px-2 py-0.5 rounded bg-indigo-50 text-indigo-700 text-[10px] font-bold">
                                {CBT_QUESTION_TYPE_LABELS[q.question_type]}
                              </span>
                              <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 text-[10px] font-semibold">
                                Bobot {q.weight}
                              </span>
                              {q.cognitive_level && (
                                <span className="px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 text-[10px] font-semibold">
                                  {q.cognitive_level}
                                </span>
                              )}
                              {q.is_imported_bank && (
                                <span className="px-1.5 py-0.5 rounded bg-amber-50 text-amber-800 text-[10px] font-semibold">
                                  Bank Induk
                                </span>
                              )}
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
                            <p className="text-xs text-slate-800 line-clamp-2 break-words [overflow-wrap:anywhere]">
                              {formatClozePlainTextForDisplay(
                                stripHtmlToPlainText(q.content_html),
                                q.question_type,
                                q.options_json
                              )}
                            </p>
                            {q.kd_tp && (
                              <p className="text-[10px] text-slate-500 truncate mt-0.5">
                                KD/TP: {q.kd_tp}
                              </p>
                            )}
                          </div>
                        </div>
                        <div className="flex items-center justify-end gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => setPreviewQuestion(q)}
                            className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center p-1.5 rounded-lg border border-slate-200 hover:bg-slate-100 text-slate-700"
                            title="Pratinjau Soal"
                            aria-label={`Pratinjau soal nomor ${displayNo}`}
                          >
                            <Eye className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => startEditQuestion(q)}
                            className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center p-1.5 rounded-lg border border-slate-200 hover:bg-slate-100 text-slate-700"
                            title="Edit Soal"
                            aria-label={`Edit soal nomor ${displayNo}`}
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => requestDeleteQuestions([q.id])}
                            className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center p-1.5 rounded-lg border border-rose-200 hover:bg-rose-50 text-rose-700 disabled:opacity-40"
                            title="Hapus Soal"
                            aria-label={`Hapus soal nomor ${displayNo}`}
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>

                {/* Pagination Questions */}
                {paginatedQuestions.totalItems > qPageSize && (
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100 text-xs text-slate-600">
                    <span>
                      Menampilkan {paginatedQuestions.startIndex + 1}–{paginatedQuestions.endIndex}{' '}
                      dari {paginatedQuestions.totalItems} soal
                    </span>
                    <div className="flex items-center gap-2">
                      <select
                        aria-label="Jumlah soal per halaman"
                        value={qPageSize}
                        onChange={(e) => {
                          setQPageSize(Number(e.target.value) || 10);
                          setQPage(1);
                        }}
                        className="min-h-[34px] rounded-lg border border-slate-300 bg-white px-2 text-xs"
                      >
                        <option value={10}>10 / hal</option>
                        <option value={20}>20 / hal</option>
                        <option value={50}>50 / hal</option>
                      </select>
                      <button
                        type="button"
                        disabled={paginatedQuestions.currentPage <= 1}
                        onClick={() => setQPage(Math.max(1, paginatedQuestions.currentPage - 1))}
                        aria-label="Halaman soal sebelumnya"
                        className="min-h-[34px] min-w-[34px] inline-flex items-center justify-center rounded-lg border border-slate-300 disabled:opacity-40"
                      >
                        <ChevronLeft className="w-4 h-4" />
                      </button>
                      <span className="font-semibold">
                        {paginatedQuestions.currentPage}/{paginatedQuestions.totalPages}
                      </span>
                      <button
                        type="button"
                        disabled={
                          paginatedQuestions.currentPage >= paginatedQuestions.totalPages
                        }
                        onClick={() =>
                          setQPage(
                            Math.min(
                              paginatedQuestions.totalPages,
                              paginatedQuestions.currentPage + 1
                            )
                          )
                        }
                        aria-label="Halaman soal berikutnya"
                        className="min-h-[34px] min-w-[34px] inline-flex items-center justify-center rounded-lg border border-slate-300 disabled:opacity-40"
                      >
                        <ChevronRight className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                )}
              </>
            )}
          </div>
        </>
      )}

      {/* Modals */}
      <QuestionPreviewModal
        question={previewQuestion}
        onClose={() => setPreviewQuestion(null)}
        onEdit={startEditQuestion}
      />

      <PreviewAllQuestionsModal
        open={previewAllOpen}
        examTitle={selectedExam?.title || 'Ujian CBT'}
        filterLabel={
          filterType !== 'ALL'
            ? `Filter Tipe: ${CBT_QUESTION_TYPE_LABELS[filterType]}`
            : 'Semua Tipe Soal'
        }
        questions={filteredQuestions}
        showKeys={previewAllShowKeys}
        onToggleKeys={() => setPreviewAllShowKeys((v) => !v)}
        onClose={() => setPreviewAllOpen(false)}
        onEditQuestion={startEditQuestion}
      />

      {mediaPicker && (
        <MediaPickerModal
          key={mediaPicker.kind}
          open={true}
          kind={mediaPicker.kind}
          assets={mediaAssets}
          loading={mediaLoading}
          error={mediaError}
          onRetry={() => void fetchMediaAssetsForPicker(mediaPicker.kind)}
          onSelect={mediaPicker.onSelect}
          onClose={() => setMediaPicker(null)}
        />
      )}

      <ConfirmDeleteQuestionsModal
        open={Boolean(deleteTargetIds && deleteTargetIds.length > 0)}
        count={deleteTargetIds?.length ?? 0}
        examTitle={selectedExam?.title || 'Ujian CBT'}
        isActiveExam={selectedExam?.status === 'ACTIVE'}
        busy={busy}
        onConfirm={() => void handleConfirmDelete()}
        onClose={() => setDeleteTargetIds(null)}
      />
    </div>
  );
}
