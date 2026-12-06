'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import {
  AlertTriangle,
  Bell,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Eraser,
  Flag,
  LayoutGrid,
  Loader2,
  Lock,
  Maximize2,
  PenTool,
  Send,
  ShieldAlert,
  Smartphone,
  SunMedium,
  Wifi,
  WifiOff,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  CBT_QUESTION_TYPE_LABELS,
  type CbtAttemptSectionState,
  type CbtQuestionType,
  type CbtTimingMode,
} from '@/lib/cbt/types';
import { prepareRichTextHtmlForRender } from '@/lib/security/rich-text';
import {
  CbtMobileKeyboardButton,
  CbtMobileKeyboardDrawer,
  useIsMobileViewport,
} from '@/components/cbt/cbt-mobile-keyboard';
import { CbtClozeRenderer } from '@/components/cbt/cbt-cloze-renderer';
import { CbtTrueFalseTable } from '@/components/cbt/cbt-true-false-table';
import { CbtMatchingBoard } from '@/components/cbt/cbt-matching-board';
import { CbtDialogModal } from '@/components/cbt/cbt-dialog-modal';
import { CbtStudentAvatar } from '@/components/cbt/cbt-student-avatar';
import { extractClozeBlanksFromOptions } from '@/lib/domain/cbt';
import { getStudentExamTheme } from '@/lib/cbt/exam-theme';
import {
  validatePgkSelection,
  validateStudentTextQuality,
} from '@/lib/cbt/answer-quality';
import { resolveCbtMediaUrl } from '@/lib/cbt/media-url';

interface ExamQuestion {
  id: string;
  question_type: CbtQuestionType;
  order_no: number;
  content_html: string;
  media_url: string | null;
  audio_url: string | null;
  options_json: unknown;
  right_order?: string[] | null;
  essay_min_chars: number;
  weight: number;
  max_audio_plays?: number;
}

interface BroadcastNotif {
  id: string;
  message: string;
  sender_name: string;
  created_at: string;
}

const MATH_SYMBOLS = [
  '²', '³', '√', 'π', '±', '×', '÷', '≠', '≤', '≥', '≈', '∞', '°', 'α', 'β', 'θ', '∑', '∫', '½', '¼', '¾',
];

const FONT_SIZE_KEY = 'simms_cbt_exam_font_level';
const SEPIA_MODE_KEY = 'simms_cbt_exam_sepia_mode';
const FONT_SIZE_CLASSES = [
  'text-xs sm:text-sm',
  'text-sm sm:text-base',
  'text-base sm:text-lg',
  'text-lg sm:text-xl',
] as const;

type OfflineQueueItem = {
  answer_json: Record<string, unknown>;
  is_flagged: boolean;
  essay_canvas_url: string | null;
  client_answered_at?: string;
};

function readOfflineQueue(attemptId: string): Record<string, OfflineQueueItem> {
  if (typeof window === 'undefined' || !attemptId) return {};
  try {
    const raw = window.localStorage.getItem(`simms_cbt_offline_queue_${attemptId}`);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, OfflineQueueItem>) : {};
  } catch {
    return {};
  }
}

function writeOfflineQueue(attemptId: string, queue: Record<string, OfflineQueueItem>) {
  if (typeof window === 'undefined' || !attemptId) return;
  try {
    const key = `simms_cbt_offline_queue_${attemptId}`;
    if (Object.keys(queue).length === 0) window.localStorage.removeItem(key);
    else window.localStorage.setItem(key, JSON.stringify(queue));
  } catch {
    // ignore storage quota
  }
}

function formatTimer(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const rem = s % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return hrs > 0 ? `${pad(hrs)}:${pad(mins)}:${pad(rem)}` : `${pad(mins)}:${pad(rem)}`;
}

export default function CbtExamRunnerPage() {
  const params = useParams<{ examId: string }>();
  const examId = params.examId;
  const router = useRouter();

  const [loading, setLoading] = useState(true);
  const [fatalError, setFatalError] = useState<string | null>(null);
  const [attemptId, setAttemptId] = useState<string | null>(null);
  const [examTitle, setExamTitle] = useState('Ujian CBT');
  const [examSubjectName, setExamSubjectName] = useState<string | null>(null);
  const [questions, setQuestions] = useState<ExamQuestion[]>([]);
  const [currentIdx, setCurrentIdx] = useState(0);
  const [answers, setAnswers] = useState<Record<string, Record<string, unknown>>>({});
  const [flags, setFlags] = useState<Record<string, boolean>>({});
  const [canvasDataUrls, setCanvasDataUrls] = useState<Record<string, string>>({});
  const [audioPlayCounts, setAudioPlayCounts] = useState<Record<string, number>>({});
  const [remainingSec, setRemainingSec] = useState(3600);
  const [timingMode, setTimingMode] = useState<CbtTimingMode>('GLOBAL');
  const [sectionState, setSectionState] = useState<CbtAttemptSectionState | null>(null);
  const [sectionRemainingSec, setSectionRemainingSec] = useState<number | null>(null);
  const [earlyActionThresholdSec, setEarlyActionThresholdSec] = useState<number>(300);
  const [advancingSection, setAdvancingSection] = useState(false);
  const [savingState, setSavingState] = useState<'IDLE' | 'SAVING' | 'SAVED'>('IDLE');
  const [submitting, setSubmitting] = useState(false);

  // Config & Anti-Cheat
  const [maxViolations, setMaxViolations] = useState(3);
  const [violationCount, setViolationCount] = useState(0);
  const [detectTabSwitch, setDetectTabSwitch] = useState(true);
  const [requireFullscreen, setRequireFullscreen] = useState(false);
  const [blockCopyPaste, setBlockCopyPaste] = useState(true);
  const [enableEssayCanvas, setEnableEssayCanvas] = useState(true);
  const [enablePortraitLock, setEnablePortraitLock] = useState(false);
  const [warningOverlay, setWarningOverlay] = useState<string | null>(null);
  const [lockedOut, setLockedOut] = useState(false);
  const [isPortraitWarning, setIsPortraitWarning] = useState(false);
  const [needsFullscreen, setNeedsFullscreen] = useState(false);
  const [antiCheatNotice, setAntiCheatNotice] = useState<string | null>(null);

  const lastViolationAtRef = useRef(0);
  const hasEnteredFullscreenRef = useRef(false);
  const noticeTimerRef = useRef<number | null>(null);

  // UI Helpers
  const [navOpen, setNavOpen] = useState(false);
  const [zoomImg, setZoomImg] = useState<string | null>(null);
  const [zoomScale, setZoomScale] = useState(1);
  const [notifs, setNotifs] = useState<BroadcastNotif[]>([]);
  const [dismissedNotifs, setDismissedNotifs] = useState<Set<string>>(new Set());
  const [showCanvasFor, setShowCanvasFor] = useState<string | null>(null);
  const isMobileViewport = useIsMobileViewport();
  const [mobileKbdOpen, setMobileKbdOpen] = useState(false);
  const [activeMobileBlank, setActiveMobileBlank] = useState<{ id: string; label: string } | null>(
    null
  );
  const [examDialog, setExamDialog] = useState<
    | null
    | { kind: 'SUBMIT_TOO_EARLY' }
    | { kind: 'ADVANCE_TOO_EARLY' }
    | { kind: 'PGK_INVALID'; items: Array<{ idx: number; no: number; reason: string }> }
    | { kind: 'TEXT_INVALID'; items: Array<{ idx: number; no: number; reason: string }> }
    | {
        kind: 'PARTIAL_ANSWER_CONFIRM';
        items: Array<{ idx: number; no: number; reason: string }>;
        nextAction: 'ADVANCE_SECTION' | 'SUBMIT';
      }
    | {
        kind: 'SHORT_ESSAY_CONFIRM';
        items: Array<{ idx: number; no: number }>;
        nextAction: 'ADVANCE_SECTION' | 'SUBMIT';
      }
    | { kind: 'ADVANCE_SECTION_CONFIRM'; nextSectionType: CbtQuestionType | null }
    | { kind: 'SUBMIT_CONFIRM' }
  >(null);
  const [studentWatermark, setStudentWatermark] = useState<string>('');
  const [studentProfile, setStudentProfile] = useState<{
    studentId?: string | null;
    fullName: string;
    avatarUrl?: string | null;
    participantNumber?: string | null;
  } | null>(null);
  const [screenProtected, setScreenProtected] = useState<boolean>(false);
  const shieldTimerRef = useRef<number | null>(null);

  // Fase A1–A3: Offline Queue, Font Size, Mode Sepia, & Peringatan 5/1 Menit
  const [isOnline, setIsOnline] = useState(true);
  const [offlineQueueCount, setOfflineQueueCount] = useState(0);
  const [syncingQueue, setSyncingQueue] = useState(false);
  const [fontLevel, setFontLevel] = useState<number>(1);
  const [sepiaMode, setSepiaMode] = useState<boolean>(false);
  const [timeWarningBanner, setTimeWarningBanner] = useState<string | null>(null);
  const warned5mRef = useRef(false);
  const warned1mRef = useRef(false);

  // Muat preferensi tampilan (Font & Sepia) dari localStorage
  useEffect(() => {
    const id = window.setTimeout(() => {
      try {
        const savedFont = Number(window.localStorage.getItem(FONT_SIZE_KEY));
        if (Number.isFinite(savedFont) && savedFont >= 0 && savedFont < FONT_SIZE_CLASSES.length) {
          setFontLevel(Math.floor(savedFont));
        }
        setSepiaMode(window.localStorage.getItem(SEPIA_MODE_KEY) === '1');
      } catch {
        // ignore
      }
      setIsOnline(window.navigator.onLine);
    }, 0);
    return () => window.clearTimeout(id);
  }, []);

  function changeFontLevel(delta: number) {
    setFontLevel((prev) => {
      const next = Math.max(0, Math.min(FONT_SIZE_CLASSES.length - 1, prev + delta));
      try {
        window.localStorage.setItem(FONT_SIZE_KEY, String(next));
      } catch {
        // ignore
      }
      return next;
    });
  }

  function toggleSepiaMode() {
    setSepiaMode((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(SEPIA_MODE_KEY, next ? '1' : '0');
      } catch {
        // ignore
      }
      return next;
    });
  }

  // Default: Daftar Soal terbuka di Desktop (>= 1024px), tersembunyi di Mobile
  useEffect(() => {
    const id = window.setTimeout(() => {
      if (window.innerWidth >= 1024) setNavOpen(true);
    }, 0);
    return () => window.clearTimeout(id);
  }, []);

  // Tema warna unik per peserta + ujian (stabil sepanjang sesi attempt)
  const examTheme = useMemo(
    () => getStudentExamTheme(attemptId ? `${attemptId}:${examId}` : examId),
    [attemptId, examId]
  );

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const drawingRef = useRef(false);
  const debounceTimersRef = useRef<Record<string, number>>({});
  const pendingPayloadsRef = useRef<
    Record<
      string,
      {
        answerJson: Record<string, unknown>;
        isFlagged?: boolean;
        canvasUrl?: string | null;
        clientAnsweredAt?: string;
      }
    >
  >({});
  const sectionSyncInFlightRef = useRef(false);
  const activeSectionTypeRef = useRef<CbtQuestionType | null>(null);
  const flagsRef = useRef<Record<string, boolean>>({});
  const canvasDataUrlsRef = useRef<Record<string, string>>({});
  const autoSubmitTriggeredRef = useRef(false);
  const sectionExpiryTriggeredForRef = useRef<string | null>(null);

  useEffect(() => {
    flagsRef.current = flags;
  }, [flags]);

  useEffect(() => {
    canvasDataUrlsRef.current = canvasDataUrls;
  }, [canvasDataUrls]);

  // Init / Resume Attempt
  useEffect(() => {
    let active = true;
    async function initAttempt() {
      setLoading(true);
      try {
        const res = await fetch('/api/cbt/student/attempt', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ exam_id: examId }),
        });
        if (res.status === 401) {
          router.replace('/cbt/login');
          return;
        }
        const json = (await res.json()) as {
          ok?: boolean;
          error?: string;
          locked?: boolean;
          submitted?: boolean;
          attemptId?: string;
          student?: {
            student_id?: string | null;
            full_name?: string | null;
            username?: string | null;
            participant_number?: string | null;
            avatar_url?: string | null;
          };
          attempt?: {
            id: string;
            remaining_seconds: number;
            violation_count: number;
            timing_mode?: CbtTimingMode;
            section_state?: CbtAttemptSectionState | null;
            active_section_type?: CbtQuestionType | null;
            section_remaining_seconds?: number | null;
            early_action_threshold_seconds?: number;
          };
          exam?: {
            title: string;
            subject_name?: string | null;
            timing_mode?: CbtTimingMode;
            anti_cheat_config?: { detectTabSwitch?: boolean };
          };
          config?: {
            max_violations: number;
            enable_essay_canvas: boolean;
            enable_portrait_lock: boolean;
            require_fullscreen?: boolean;
            block_copy_paste?: boolean;
          };
          questions?: ExamQuestion[];
          answers?: Array<{
            question_id: string;
            answer_json: Record<string, unknown>;
            is_flagged: boolean;
            essay_canvas_url: string | null;
            audio_play_count?: number;
          }>;
        };

        if (!active) return;
        if (json.submitted && json.attemptId) {
          router.replace(`/cbt/hasil/${json.attemptId}`);
          return;
        }
        if (json.locked) {
          setLockedOut(true);
          setFatalError(json.error || 'Akses ujian terkunci. Hubungi pengawas.');
          return;
        }
        if (!res.ok || !json.attempt) {
          setFatalError(json.error || 'Tidak dapat memuat sesi ujian.');
          return;
        }

        setAttemptId(json.attempt.id);
        setExamTitle(json.exam?.title || 'Ujian CBT');
        setExamSubjectName(json.exam?.subject_name ?? null);
        if (json.student) {
          const wmParts = [
            json.student.full_name?.trim(),
            json.student.participant_number?.trim() || json.student.username?.trim(),
          ].filter(Boolean);
          setStudentWatermark(wmParts.join(' · '));
          setStudentProfile({
            studentId: json.student.student_id ?? null,
            fullName: json.student.full_name?.trim() || json.student.username?.trim() || 'Peserta CBT',
            avatarUrl: json.student.avatar_url ?? null,
            participantNumber: json.student.participant_number?.trim() || json.student.username?.trim() || null,
          });
        }
        const loadedQuestions = json.questions || [];
        const nextTimingMode: CbtTimingMode =
          json.attempt.timing_mode === 'PER_TYPE' || json.exam?.timing_mode === 'PER_TYPE'
            ? 'PER_TYPE'
            : 'GLOBAL';
        const nextSectionState = json.attempt.section_state ?? null;
        const nextActiveSection =
          nextTimingMode === 'PER_TYPE' && nextSectionState
            ? nextSectionState.sections[nextSectionState.current_index] || null
            : null;
        activeSectionTypeRef.current = nextActiveSection?.type ?? null;

        setQuestions(loadedQuestions);
        setRemainingSec(json.attempt.remaining_seconds);
        setTimingMode(nextTimingMode);
        setSectionState(nextSectionState);
        setSectionRemainingSec(
          typeof json.attempt.section_remaining_seconds === 'number'
            ? json.attempt.section_remaining_seconds
            : null
        );
        if (
          typeof json.attempt.early_action_threshold_seconds === 'number' &&
          json.attempt.early_action_threshold_seconds > 0
        ) {
          setEarlyActionThresholdSec(json.attempt.early_action_threshold_seconds);
        }
        if (nextTimingMode === 'PER_TYPE' && nextActiveSection) {
          const firstIdx = loadedQuestions.findIndex(
            (q) => q.question_type === nextActiveSection.type
          );
          if (firstIdx >= 0) setCurrentIdx(firstIdx);
        }
        setViolationCount(json.attempt.violation_count || 0);
        setMaxViolations(json.config?.max_violations ?? 3);
        setDetectTabSwitch(json.exam?.anti_cheat_config?.detectTabSwitch !== false);
        setRequireFullscreen(Boolean(json.config?.require_fullscreen));
        setBlockCopyPaste(json.config?.block_copy_paste !== false);
        setEnableEssayCanvas(json.config?.enable_essay_canvas ?? true);
        setEnablePortraitLock(Boolean(json.config?.enable_portrait_lock));

        const ansMap: Record<string, Record<string, unknown>> = {};
        const flagMap: Record<string, boolean> = {};
        const canvasMap: Record<string, string> = {};
        const audioMap: Record<string, number> = {};
        for (const a of json.answers || []) {
          ansMap[a.question_id] = a.answer_json || {};
          flagMap[a.question_id] = Boolean(a.is_flagged);
          if (a.essay_canvas_url) canvasMap[a.question_id] = a.essay_canvas_url;
          if (typeof a.audio_play_count === 'number' && a.audio_play_count > 0) {
            audioMap[a.question_id] = a.audio_play_count;
          }
        }
        setAnswers(ansMap);
        setFlags(flagMap);
        setCanvasDataUrls(canvasMap);
        setAudioPlayCounts(audioMap);
      } catch {
        if (active) setFatalError('Gagal terhubung ke server.');
      } finally {
        if (active) setLoading(false);
      }
    }
    void initAttempt();
    return () => {
      active = false;
    };
  }, [examId, router]);

  // Flush debounced + offlineQueue payloads cleanly sebelum section advance / final submit
  const flushPendingAndOfflineAnswers = useCallback(async () => {
    if (!attemptId) return;

    const pendingEntries = Object.entries(pendingPayloadsRef.current);
    for (const [qid, pending] of pendingEntries) {
      if (debounceTimersRef.current[qid]) {
        window.clearTimeout(debounceTimersRef.current[qid]);
        delete debounceTimersRef.current[qid];
      }
      delete pendingPayloadsRef.current[qid];
      await fetch('/api/cbt/student/attempt', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'SAVE_ANSWER',
          attempt_id: attemptId,
          question_id: qid,
          answer_json: pending.answerJson,
          is_flagged: pending.isFlagged ?? Boolean(flagsRef.current[qid]),
          essay_canvas_url: pending.canvasUrl ?? canvasDataUrlsRef.current[qid] ?? null,
          client_answered_at: pending.clientAnsweredAt || new Date().toISOString(),
        }),
      }).catch(() => {});
    }

    const offlineEntries = Object.entries(readOfflineQueue(attemptId));
    if (offlineEntries.length > 0) {
      const remainingQueue: Record<string, OfflineQueueItem> = { ...readOfflineQueue(attemptId) };
      for (const [qid, queued] of offlineEntries) {
        try {
          const r = await fetch('/api/cbt/student/attempt', {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              action: 'SAVE_ANSWER',
              attempt_id: attemptId,
              question_id: qid,
              answer_json: queued.answer_json,
              is_flagged: queued.is_flagged,
              essay_canvas_url: queued.essay_canvas_url,
              client_answered_at: queued.client_answered_at || new Date().toISOString(),
            }),
          });
          if (r.ok || (r.status >= 400 && r.status < 500)) {
            delete remainingQueue[qid];
          }
        } catch {
          // retain in offline queue
        }
      }
      writeOfflineQueue(attemptId, remainingQueue);
      setOfflineQueueCount(Object.keys(remainingQueue).length);
    }
  }, [attemptId]);

  // Sinkronisasi heartbeat langsung (saat pergantian bagian otomatis atau interval 20 detik)
  const syncHeartbeatNow = useCallback(async () => {
    if (!attemptId || lockedOut || sectionSyncInFlightRef.current) return;
    sectionSyncInFlightRef.current = true;
    try {
      await flushPendingAndOfflineAnswers();
      const res = await fetch('/api/cbt/student/attempt', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'HEARTBEAT', attempt_id: attemptId }),
      });
      const json = (await res.json()) as {
        ok?: boolean;
        status?: string;
        remaining_seconds?: number;
        timing_mode?: CbtTimingMode;
        section_state?: CbtAttemptSectionState | null;
        active_section_type?: CbtQuestionType | null;
        section_remaining_seconds?: number | null;
        early_action_threshold_seconds?: number;
        notifications?: BroadcastNotif[];
      };
      if (json.status === 'DISQUALIFIED') {
        setFatalError(
          'Anda telah didiskualifikasi karena melebihi batas maksimal buka kunci (Unlock 3x). Hubungi Pengawas.'
        );
        setLockedOut(true);
        return;
      }
      if (json.status === 'LOCKED') {
        setLockedOut(true);
        return;
      }
      if (json.status === 'SUBMITTED' || json.status === 'GRADED') {
        router.replace(`/cbt/hasil/${attemptId}`);
        return;
      }
      if (typeof json.remaining_seconds === 'number') {
        setRemainingSec(json.remaining_seconds);
      }
      if (json.timing_mode === 'PER_TYPE' && json.section_state) {
        setTimingMode('PER_TYPE');
        setSectionState(json.section_state);
        if (typeof json.section_remaining_seconds === 'number') {
          setSectionRemainingSec(json.section_remaining_seconds);
        }
        if (
          typeof json.early_action_threshold_seconds === 'number' &&
          json.early_action_threshold_seconds > 0
        ) {
          setEarlyActionThresholdSec(json.early_action_threshold_seconds);
        }
        const nextType = json.active_section_type ?? null;
        if (nextType && activeSectionTypeRef.current && nextType !== activeSectionTypeRef.current) {
          activeSectionTypeRef.current = nextType;
          warned5mRef.current = false;
          warned1mRef.current = false;
          setTimeWarningBanner(
            `Waktu bagian sebelumnya berakhir. Anda berpindah otomatis ke tipe soal: ${CBT_QUESTION_TYPE_LABELS[nextType]}.`
          );
          const firstIdx = questions.findIndex((q) => q.question_type === nextType);
          if (firstIdx >= 0) setCurrentIdx(firstIdx);
        } else if (nextType) {
          activeSectionTypeRef.current = nextType;
        }
      } else if (
        typeof json.early_action_threshold_seconds === 'number' &&
        json.early_action_threshold_seconds > 0
      ) {
        setEarlyActionThresholdSec(json.early_action_threshold_seconds);
      }
      if (Array.isArray(json.notifications)) {
        setNotifs(json.notifications);
      }
    } catch {
      // abaikan gangguan jaringan sementara
    } finally {
      sectionSyncInFlightRef.current = false;
    }
  }, [attemptId, lockedOut, router, flushPendingAndOfflineAnswers, questions]);

  // Countdown timer & final submit
  const handleAutoSubmit = useCallback(async () => {
    if (!attemptId || submitting) return;
    setSubmitting(true);
    try {
      await flushPendingAndOfflineAnswers();

      const res = await fetch('/api/cbt/student/attempt', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ attempt_id: attemptId }),
      });
      const json = (await res.json().catch(() => ({}))) as { error?: string };
      if (res.ok) {
        router.replace(`/cbt/hasil/${attemptId}`);
      } else if (json.error) {
        setTimeWarningBanner(json.error);
      }
    } finally {
      setSubmitting(false);
    }
  }, [attemptId, submitting, router, flushPendingAndOfflineAnswers]);

  useEffect(() => {
    if (!attemptId || lockedOut || loading) return;
    const t = window.setInterval(() => {
      setRemainingSec((prev) => (prev <= 1 ? 0 : prev - 1));
      if (timingMode === 'PER_TYPE') {
        setSectionRemainingSec((prev) => {
          if (prev === null) return null;
          return prev <= 1 ? 0 : prev - 1;
        });
      }
    }, 1000);
    return () => window.clearInterval(t);
  }, [attemptId, lockedOut, loading, timingMode]);

  // Auto-submit saat timer GLOBAL mencapai 0
  useEffect(() => {
    if (!attemptId || lockedOut || loading || timingMode === 'PER_TYPE') return;
    if (remainingSec > 0) {
      autoSubmitTriggeredRef.current = false;
      return;
    }
    if (!autoSubmitTriggeredRef.current) {
      autoSubmitTriggeredRef.current = true;
      void handleAutoSubmit();
    }
  }, [attemptId, lockedOut, loading, timingMode, remainingSec, handleAutoSubmit]);

  // Sinkronisasi perpindahan bagian otomatis tepat sekali per bagian saat timer PER_TYPE mencapai 0
  useEffect(() => {
    if (!attemptId || lockedOut || loading || timingMode !== 'PER_TYPE') return;
    const curKey = sectionState
      ? `${sectionState.current_index}:${sectionState.sections[sectionState.current_index]?.type ?? ''}`
      : null;
    if (!curKey || sectionRemainingSec === null || sectionRemainingSec > 0) {
      return;
    }
    if (sectionExpiryTriggeredForRef.current !== curKey) {
      sectionExpiryTriggeredForRef.current = curKey;
      void syncHeartbeatNow();
    }
  }, [attemptId, lockedOut, loading, timingMode, sectionState, sectionRemainingSec, syncHeartbeatNow]);

  // Heartbeat & Broadcast Notifications Polling (20s)
  useEffect(() => {
    if (!attemptId || lockedOut) return;
    const interval = window.setInterval(() => {
      void syncHeartbeatNow();
    }, 20000);
    return () => window.clearInterval(interval);
  }, [attemptId, lockedOut, syncHeartbeatNow]);

  const showAntiCheatNotice = useCallback((msg: string) => {
    setAntiCheatNotice(msg);
    if (noticeTimerRef.current) window.clearTimeout(noticeTimerRef.current);
    noticeTimerRef.current = window.setTimeout(() => {
      setAntiCheatNotice(null);
    }, 3000);
  }, []);

  const reportViolation = useCallback(
    async (
      eventType: 'TAB_SWITCH' | 'FULLSCREEN_EXIT' | 'PORTRAIT_VIOLATION',
      detail: string,
      warningText: string
    ) => {
      if (!attemptId || lockedOut) return;
      const now = Date.now();
      // Cooldown 3 detik agar event simultan (mis. blur + visibilitychange) tidak dihitung ganda
      if (now - lastViolationAtRef.current < 3000) return;
      lastViolationAtRef.current = now;

      try {
        const res = await fetch('/api/cbt/student/attempt', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'LOG_VIOLATION',
            attempt_id: attemptId,
            event_type: eventType,
            detail,
          }),
        });
        const json = (await res.json()) as {
          violation_count?: number;
          max_violations?: number;
          locked?: boolean;
          disqualified?: boolean;
        };
        const count = json.violation_count ?? violationCount + 1;
        setViolationCount(count);
        if (json.disqualified) {
          setFatalError(
            'Anda telah didiskualifikasi karena melebihi batas maksimal buka kunci (Unlock 3x). Hubungi Pengawas.'
          );
          setLockedOut(true);
        } else if (json.locked) {
          setLockedOut(true);
        } else {
          setWarningOverlay(
            `Peringatan Pelanggaran (${count}/${json.max_violations ?? maxViolations}): ${warningText}`
          );
        }
      } catch {
        // ignore network hiccup
      }
    },
    [attemptId, lockedOut, violationCount, maxViolations]
  );

  // Anti-Cheat: Deteksi Pindah Tab (visibilitychange) & Kehilangan Fokus Jendela (window.blur)
  useEffect(() => {
    if (!attemptId || !detectTabSwitch || lockedOut) return;
    const onVisChange = () => {
      if (document.visibilityState !== 'hidden') return;
      void reportViolation(
        'TAB_SWITCH',
        'Siswa berpindah tab atau meminimalkan jendela browser',
        'Dilarang meninggalkan halaman ujian!'
      );
    };
    const onWindowBlur = () => {
      if (document.visibilityState === 'hidden') return;
      void reportViolation(
        'TAB_SWITCH',
        'Jendela ujian kehilangan fokus (split-screen / pindah aplikasi)',
        'Dilarang membuka jendela lain, split-screen, atau beralih aplikasi selama ujian!'
      );
    };
    document.addEventListener('visibilitychange', onVisChange);
    window.addEventListener('blur', onWindowBlur);
    return () => {
      document.removeEventListener('visibilitychange', onVisChange);
      window.removeEventListener('blur', onWindowBlur);
    };
  }, [attemptId, detectTabSwitch, lockedOut, reportViolation]);

  // Anti-Cheat: Wajib Layar Penuh (Fullscreen) & Deteksi Keluar Fullscreen
  useEffect(() => {
    if (!attemptId || !requireFullscreen || lockedOut) return;
    if (typeof document === 'undefined' || !document.fullscreenEnabled) return;

    const syncFullscreen = () => {
      const inFs = Boolean(document.fullscreenElement);
      if (inFs) {
        hasEnteredFullscreenRef.current = true;
        setNeedsFullscreen(false);
      } else {
        setNeedsFullscreen(true);
        if (hasEnteredFullscreenRef.current) {
          void reportViolation(
            'FULLSCREEN_EXIT',
            'Siswa keluar dari mode layar penuh (Fullscreen)',
            'Dilarang keluar dari mode Layar Penuh selama ujian berlangsung!'
          );
        }
      }
    };

    const id = window.setTimeout(syncFullscreen, 0);
    document.addEventListener('fullscreenchange', syncFullscreen);
    return () => {
      window.clearTimeout(id);
      document.removeEventListener('fullscreenchange', syncFullscreen);
    };
  }, [attemptId, requireFullscreen, lockedOut, reportViolation]);

  async function handleEnterFullscreen() {
    try {
      await document.documentElement.requestFullscreen();
      hasEnteredFullscreenRef.current = true;
      setNeedsFullscreen(false);
    } catch {
      showAntiCheatNotice('Perangkat/browser tidak mengizinkan mode layar penuh otomatis.');
      setNeedsFullscreen(false);
    }
  }

  // Anti-Cheat: Blokir Klik Kanan, Copy/Cut/Paste, & Shortcut Keyboard (F12, PrintScreen, Ctrl+C/V/U/P/S/A, DevTools)
  useEffect(() => {
    if (!attemptId || !blockCopyPaste || lockedOut) return;

    const blockContextMenu = (e: MouseEvent) => {
      e.preventDefault();
      showAntiCheatNotice('Klik kanan dinonaktifkan selama ujian berlangsung.');
    };
    const blockClipboard = (e: ClipboardEvent) => {
      e.preventDefault();
      showAntiCheatNotice('Salin / tempel (Copy/Cut/Paste) dinonaktifkan selama ujian.');
    };
    const blockShortcuts = (e: KeyboardEvent) => {
      const key = e.key.toLowerCase();
      const ctrlOrMeta = e.ctrlKey || e.metaKey;
      if (e.key === 'F12' || e.key === 'PrintScreen') {
        e.preventDefault();
        showAntiCheatNotice('Tombol tangkapan layar / inspeksi dinonaktifkan selama ujian.');
        return;
      }
      if (ctrlOrMeta && e.shiftKey && ['i', 'j', 'c'].includes(key)) {
        e.preventDefault();
        showAntiCheatNotice('Developer Tools dinonaktifkan selama ujian.');
        return;
      }
      if (ctrlOrMeta && ['c', 'v', 'x', 'u', 'p', 's', 'a'].includes(key)) {
        e.preventDefault();
        showAntiCheatNotice('Pintasan keyboard tersebut dinonaktifkan selama ujian.');
      }
    };

    document.addEventListener('contextmenu', blockContextMenu);
    document.addEventListener('copy', blockClipboard);
    document.addEventListener('cut', blockClipboard);
    document.addEventListener('paste', blockClipboard);
    window.addEventListener('keydown', blockShortcuts);
    return () => {
      document.removeEventListener('contextmenu', blockContextMenu);
      document.removeEventListener('copy', blockClipboard);
      document.removeEventListener('cut', blockClipboard);
      document.removeEventListener('paste', blockClipboard);
      window.removeEventListener('keydown', blockShortcuts);
    };
  }, [attemptId, blockCopyPaste, lockedOut, showAntiCheatNotice]);

  // Anti-Screenshot Berlapis (Desktop & Mobile):
  // - Blokir PrintScreen, Cmd/Ctrl+Shift+3/4/5/S (macOS/Snipping Tool), & Ctrl/Cmd+P
  // - Tirai privasi blackout otomatis saat kehilangan fokus / tab hidden / beforeprint
  useEffect(() => {
    if (!attemptId || lockedOut) return;

    const triggerTemporaryShield = (detail: string) => {
      setScreenProtected(true);
      showAntiCheatNotice('Tangkapan layar dan pencetakan dilarang selama ujian berlangsung.');
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        void navigator.clipboard.writeText('').catch(() => undefined);
      }
      if (detectTabSwitch) {
        void reportViolation(
          'TAB_SWITCH',
          detail,
          'Dilarang mengambil tangkapan layar (screenshot) selama ujian!'
        );
      }
      if (shieldTimerRef.current) window.clearTimeout(shieldTimerRef.current);
      shieldTimerRef.current = window.setTimeout(() => {
        shieldTimerRef.current = null;
        if (document.visibilityState === 'visible' && document.hasFocus()) {
          setScreenProtected(false);
        }
      }, 2200);
    };

    const onKeyCapture = (e: KeyboardEvent) => {
      const key = e.key.toLowerCase();
      const ctrlOrMeta = e.ctrlKey || e.metaKey;
      if (e.key === 'PrintScreen' || e.code === 'PrintScreen') {
        e.preventDefault();
        triggerTemporaryShield('Percobaan tangkap layar (PrintScreen) terdeteksi');
        return;
      }
      if (ctrlOrMeta && e.shiftKey && ['3', '4', '5', 's'].includes(key)) {
        e.preventDefault();
        triggerTemporaryShield('Percobaan tangkap layar (Shortcut Screenshot/Snipping) terdeteksi');
        return;
      }
      if (ctrlOrMeta && key === 'p') {
        e.preventDefault();
        triggerTemporaryShield('Percobaan cetak/simpan PDF halaman ujian (Ctrl+P) terdeteksi');
      }
    };

    const onHideScreen = () => setScreenProtected(true);
    const onShowScreen = () => {
      if (shieldTimerRef.current) return;
      if (document.visibilityState === 'visible') {
        setScreenProtected(false);
      }
    };
    const onVisChange = () => {
      if (document.visibilityState === 'hidden') {
        setScreenProtected(true);
      } else if (!shieldTimerRef.current) {
        setScreenProtected(false);
      }
    };

    window.addEventListener('keydown', onKeyCapture, true);
    window.addEventListener('keyup', onKeyCapture, true);
    window.addEventListener('blur', onHideScreen);
    window.addEventListener('focus', onShowScreen);
    window.addEventListener('beforeprint', onHideScreen);
    window.addEventListener('afterprint', onShowScreen);
    document.addEventListener('visibilitychange', onVisChange);
    return () => {
      if (shieldTimerRef.current) {
        window.clearTimeout(shieldTimerRef.current);
        shieldTimerRef.current = null;
      }
      window.removeEventListener('keydown', onKeyCapture, true);
      window.removeEventListener('keyup', onKeyCapture, true);
      window.removeEventListener('blur', onHideScreen);
      window.removeEventListener('focus', onShowScreen);
      window.removeEventListener('beforeprint', onHideScreen);
      window.removeEventListener('afterprint', onShowScreen);
      document.removeEventListener('visibilitychange', onVisChange);
    };
  }, [attemptId, detectTabSwitch, lockedOut, reportViolation, showAntiCheatNotice]);

  // Portrait Lock Check (Mobile)
  useEffect(() => {
    if (!enablePortraitLock) return;
    const check = () => {
      const mobilePortrait =
        Math.min(window.innerWidth, window.innerHeight) < 768 &&
        window.innerHeight > window.innerWidth;
      setIsPortraitWarning(mobilePortrait);
    };
    check();
    window.addEventListener('resize', check);
    window.addEventListener('orientationchange', check);
    return () => {
      window.removeEventListener('resize', check);
      window.removeEventListener('orientationchange', check);
    };
  }, [enablePortraitLock]);

  const activeSection =
    timingMode === 'PER_TYPE' && sectionState
      ? sectionState.sections[sectionState.current_index] || null
      : null;
  const isLastSection =
    timingMode !== 'PER_TYPE' ||
    !sectionState ||
    sectionState.current_index >= sectionState.sections.length - 1;
  const effectiveRemainingSec =
    timingMode === 'PER_TYPE' && sectionRemainingSec !== null
      ? sectionRemainingSec
      : remainingSec;

  const activeSectionIndices = useMemo(() => {
    if (timingMode !== 'PER_TYPE' || !activeSection) {
      return questions.map((_, idx) => idx);
    }
    return questions
      .map((q, idx) => (q.question_type === activeSection.type ? idx : -1))
      .filter((idx) => idx >= 0);
  }, [questions, timingMode, activeSection]);

  const posInActiveSection = activeSectionIndices.indexOf(currentIdx);

  // Fase A3: Peringatan otomatis saat sisa waktu 5 menit dan 1 menit terakhir
  useEffect(() => {
    if (!attemptId || lockedOut || loading) return;
    const labelTarget = timingMode === 'PER_TYPE' ? 'bagian tipe soal ini' : 'ujian';
    if (effectiveRemainingSec <= 60 && effectiveRemainingSec > 0 && !warned1mRef.current) {
      warned1mRef.current = true;
      const id = window.setTimeout(() => {
        setTimeWarningBanner(
          `Perhatian: Waktu ${labelTarget} tersisa kurang dari 1 MENIT! Pastikan seluruh jawaban sudah lengkap sebelum waktu berakhir otomatis.`
        );
      }, 0);
      return () => window.clearTimeout(id);
    }
    if (effectiveRemainingSec <= 300 && effectiveRemainingSec > 60 && !warned5mRef.current) {
      const activeBaseSec =
        timingMode === 'PER_TYPE' && activeSection ? activeSection.base_duration_seconds : 3600;
      if (activeBaseSec > 360) {
        warned5mRef.current = true;
        const id = window.setTimeout(() => {
          setTimeWarningBanner(
            `Pengingat: Waktu ${labelTarget} tersisa 5 menit lagi. Periksa kembali jawaban dan soal yang ditandai Ragu-ragu.`
          );
        }, 0);
        return () => window.clearTimeout(id);
      }
    }
  }, [attemptId, lockedOut, loading, timingMode, activeSection, effectiveRemainingSec]);

  // Fase A1: Flush Offline Queue otomatis saat kembali Online
  const flushOfflineQueue = useCallback(async () => {
    if (!attemptId || typeof window === 'undefined' || !window.navigator.onLine) return;
    const queue = readOfflineQueue(attemptId);
    const entries = Object.entries(queue);
    if (entries.length === 0) {
      setOfflineQueueCount(0);
      return;
    }
    setSyncingQueue(true);
    const remaining: Record<string, OfflineQueueItem> = { ...queue };
    for (const [qid, payload] of entries) {
      try {
        const res = await fetch('/api/cbt/student/attempt', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'SAVE_ANSWER',
            attempt_id: attemptId,
            question_id: qid,
            answer_json: payload.answer_json,
            is_flagged: payload.is_flagged,
            essay_canvas_url: payload.essay_canvas_url,
            client_answered_at: payload.client_answered_at || new Date().toISOString(),
          }),
        });
        if (res.ok || (res.status >= 400 && res.status < 500)) {
          delete remaining[qid];
        }
      } catch {
        // tetap simpan di antrean lokal untuk dicoba ulang
      }
    }
    writeOfflineQueue(attemptId, remaining);
    setOfflineQueueCount(Object.keys(remaining).length);
    setSyncingQueue(false);
    if (Object.keys(remaining).length === 0) {
      setSavingState('SAVED');
    }
  }, [attemptId]);

  useEffect(() => {
    if (!attemptId) return;
    const initTimer = window.setTimeout(() => {
      const q = readOfflineQueue(attemptId);
      setOfflineQueueCount(Object.keys(q).length);
      if (window.navigator.onLine && Object.keys(q).length > 0) {
        void flushOfflineQueue();
      }
    }, 0);

    const onOnline = () => {
      setIsOnline(true);
      void flushOfflineQueue();
    };
    const onOffline = () => {
      setIsOnline(false);
    };
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.clearTimeout(initTimer);
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, [attemptId, flushOfflineQueue]);

  // Autosave Helper (immediate atau debounced 500ms untuk input teks, dengan fallback offline queue)
  const saveAnswer = useCallback(
    async (
      questionId: string,
      answerJson: Record<string, unknown>,
      isFlagged?: boolean,
      canvasUrl?: string | null,
      debounceMs = 0
    ) => {
      if (timingMode === 'PER_TYPE' && activeSection) {
        const targetQ = questions.find((item) => item.id === questionId);
        if (targetQ && targetQ.question_type !== activeSection.type) {
          return;
        }
      }
      setAnswers((prev) => ({ ...prev, [questionId]: answerJson }));
      if (typeof isFlagged === 'boolean') {
        setFlags((prev) => ({ ...prev, [questionId]: isFlagged }));
      }
      if (!attemptId) return;

      const clientAnsweredAt = new Date().toISOString();

      const executePatch = async () => {
        delete pendingPayloadsRef.current[questionId];
        const payload: OfflineQueueItem = {
          answer_json: answerJson,
          is_flagged: isFlagged ?? Boolean(flags[questionId]),
          essay_canvas_url:
            canvasUrl !== undefined ? canvasUrl : canvasDataUrls[questionId] ?? null,
          client_answered_at: clientAnsweredAt,
        };

        const enqueueOffline = () => {
          const q = readOfflineQueue(attemptId);
          q[questionId] = payload;
          writeOfflineQueue(attemptId, q);
          setOfflineQueueCount(Object.keys(q).length);
          setSavingState('IDLE');
        };

        if (typeof window !== 'undefined' && !window.navigator.onLine) {
          setIsOnline(false);
          enqueueOffline();
          return;
        }

        setSavingState('SAVING');
        try {
          const res = await fetch('/api/cbt/student/attempt', {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              action: 'SAVE_ANSWER',
              attempt_id: attemptId,
              question_id: questionId,
              answer_json: payload.answer_json,
              is_flagged: payload.is_flagged,
              essay_canvas_url: payload.essay_canvas_url,
              client_answered_at: payload.client_answered_at,
            }),
          });
          if (!res.ok && res.status >= 500) {
            enqueueOffline();
            return;
          }
          // Hapus dari antrean offline jika sebelumnya sempat gagal
          const q = readOfflineQueue(attemptId);
          if (q[questionId]) {
            delete q[questionId];
            writeOfflineQueue(attemptId, q);
            setOfflineQueueCount(Object.keys(q).length);
          }
          setSavingState('SAVED');
        } catch {
          enqueueOffline();
        }
      };

      if (debounceTimersRef.current[questionId]) {
        window.clearTimeout(debounceTimersRef.current[questionId]);
        delete debounceTimersRef.current[questionId];
      }

      if (debounceMs > 0) {
        pendingPayloadsRef.current[questionId] = {
          answerJson,
          isFlagged,
          canvasUrl,
          clientAnsweredAt,
        };
        debounceTimersRef.current[questionId] = window.setTimeout(() => {
          delete debounceTimersRef.current[questionId];
          void executePatch();
        }, debounceMs);
      } else {
        await executePatch();
      }
    },
    [attemptId, flags, canvasDataUrls, timingMode, activeSection, questions]
  );

  const currentQ = questions[currentIdx] || null;
  const currentAns = useMemo(
    () => (currentQ ? answers[currentQ.id] || {} : {}),
    [currentQ, answers]
  );

  function isQuestionAnswered(q: ExamQuestion): boolean {
    const a = answers[q.id];
    if (!a) return false;
    if (q.question_type === 'PG') return Boolean(a.selectedOptionId);
    if (q.question_type === 'PG_KOMPLEKS')
      return Array.isArray(a.selectedOptionIds) && a.selectedOptionIds.length > 0;
    if (q.question_type === 'BENAR_SALAH')
      return Boolean(a.statements && Object.keys(a.statements as Record<string, unknown>).length > 0);
    if (q.question_type === 'MENJODOHKAN')
      return Boolean(a.pairs && Object.keys(a.pairs as Record<string, unknown>).length > 0);
    if (q.question_type === 'ISIAN_SINGKAT') {
      const blanks = extractClozeBlanksFromOptions(q.options_json);
      if (blanks.length > 0) {
        const bMap = (a.blanks || {}) as Record<string, unknown>;
        return Object.values(bMap).some((v) => Boolean(String(v || '').trim()));
      }
      return Boolean(String(a.text || '').trim());
    }
    if (q.question_type === 'ESAI')
      return Boolean(String(a.text || '').trim()) || Boolean(canvasDataUrls[q.id]);
    return false;
  }

  const answeredCount = questions.filter((q) => isQuestionAnswered(q)).length;

  function getQuestionTextQualityIssue(q: ExamQuestion): string | null {
    const a = answers[q.id];
    if (!a) return null;
    if (q.question_type === 'ISIAN_SINGKAT') {
      const blanks = extractClozeBlanksFromOptions(q.options_json);
      if (blanks.length > 0) {
        const bMap = (a.blanks || {}) as Record<string, string>;
        for (let i = 0; i < blanks.length; i += 1) {
          const b = blanks[i];
          const val = String(bMap[b.id] || '').trim();
          if (!val) continue;
          const res = validateStudentTextQuality({
            text: val,
            questionType: 'ISIAN_SINGKAT',
            subjectName: examSubjectName,
          });
          if (!res.valid) {
            return `${b.label || `Isian ${i + 1}`}: ${res.reason}`;
          }
        }
        return null;
      }
      const txt = String(a.text || '').trim();
      if (!txt) return null;
      const res = validateStudentTextQuality({
        text: txt,
        questionType: 'ISIAN_SINGKAT',
        subjectName: examSubjectName,
      });
      return res.valid ? null : res.reason;
    }
    if (q.question_type === 'ESAI') {
      const txt = String(a.text || '').trim();
      if (!txt) return null;
      const res = validateStudentTextQuality({
        text: txt,
        questionType: 'ESAI',
        subjectName: examSubjectName,
      });
      return res.valid ? null : res.reason;
    }
    return null;
  }

  function getQuestionPgkIssue(q: ExamQuestion): string | null {
    if (q.question_type !== 'PG_KOMPLEKS' || !Array.isArray(q.options_json)) return null;
    const a = answers[q.id];
    const selectedIds = Array.isArray(a?.selectedOptionIds)
      ? (a.selectedOptionIds as string[])
      : [];
    const res = validatePgkSelection(selectedIds, q.options_json.length);
    return res.valid ? null : res.reason;
  }

  function getPartialAnswerIssue(q: ExamQuestion): string | null {
    const a = answers[q.id];
    if (!a) return null;

    if (q.question_type === 'BENAR_SALAH' && Array.isArray(q.options_json)) {
      const statements = q.options_json as Array<{ id: string }>;
      const total = statements.length;
      if (total <= 1) return null;
      const stmts = (a.statements || {}) as Record<string, unknown>;
      const filled = statements.filter((s) => typeof stmts[s.id] === 'boolean').length;
      if (filled > 0 && filled < total) {
        return `Baru ${filled} dari ${total} pernyataan diisi.`;
      }
      return null;
    }

    if (q.question_type === 'MENJODOHKAN' && Array.isArray(q.options_json)) {
      const leftItems = (q.options_json as Array<{ id: string; isDistractor?: boolean }>).filter(
        (item) => !item.isDistractor
      );
      const total = leftItems.length;
      if (total <= 1) return null;
      const pairs = (a.pairs || {}) as Record<string, string>;
      const matched = leftItems.filter((item) => Boolean(pairs[item.id])).length;
      if (matched > 0 && matched < total) {
        return `Baru ${matched} dari ${total} pasangan dijodohkan.`;
      }
      return null;
    }

    if (q.question_type === 'ISIAN_SINGKAT') {
      const blanks = extractClozeBlanksFromOptions(q.options_json);
      if (blanks.length > 1) {
        const bMap = (a.blanks || {}) as Record<string, string>;
        const filled = blanks.filter((b) => Boolean(String(bMap[b.id] || '').trim())).length;
        if (filled > 0 && filled < blanks.length) {
          return `Baru ${filled} dari ${blanks.length} kotak isian diisi.`;
        }
      }
    }

    return null;
  }

  function getScopedQuestionsWithIndices() {
    return questions
      .map((q, idx) => ({ q, idx, no: idx + 1 }))
      .filter(({ q }) =>
        timingMode === 'PER_TYPE' && activeSection
          ? q.question_type === activeSection.type
          : true
      );
  }

  function getShortEssaysForScope() {
    return getScopedQuestionsWithIndices()
      .filter(({ q }) => {
        if (q.question_type !== 'ESAI' || q.essay_min_chars <= 0) return false;
        if (canvasDataUrls[q.id]) return false;
        const len = String(answers[q.id]?.text || '').trim().length;
        return len < q.essay_min_chars;
      })
      .map(({ idx, no }) => ({ idx, no }));
  }

  function openFinalStepForAction(action: 'ADVANCE_SECTION' | 'SUBMIT') {
    if (action === 'ADVANCE_SECTION') {
      const nextSec =
        sectionState && sectionState.current_index + 1 < sectionState.sections.length
          ? sectionState.sections[sectionState.current_index + 1]
          : null;
      setExamDialog({
        kind: 'ADVANCE_SECTION_CONFIRM',
        nextSectionType: nextSec?.type ?? null,
      });
    } else {
      setExamDialog({ kind: 'SUBMIT_CONFIRM' });
    }
  }

  function proceedAfterPartialConfirm(action: 'ADVANCE_SECTION' | 'SUBMIT') {
    const shortEssays = getShortEssaysForScope();
    if (shortEssays.length > 0) {
      setExamDialog({ kind: 'SHORT_ESSAY_CONFIRM', items: shortEssays, nextAction: action });
      return;
    }
    openFinalStepForAction(action);
  }

  function runSectionValidation(action: 'ADVANCE_SECTION' | 'SUBMIT') {
    // 0. Enforce aturan sisa waktu < (1 + 10% * durasi) untuk Submit ataupun Lanjut Tipe Soal
    if (effectiveRemainingSec >= earlyActionThresholdSec) {
      setExamDialog({
        kind: action === 'ADVANCE_SECTION' ? 'ADVANCE_TOO_EARLY' : 'SUBMIT_TOO_EARLY',
      });
      return;
    }

    const scoped = getScopedQuestionsWithIndices();

    // 1. Blokir jika ada PGK tidak valid (hanya 1 opsi atau semua opsi dipilih)
    const invalidPgkAnswers = scoped
      .map(({ q, idx, no }) => ({ idx, no, reason: getQuestionPgkIssue(q) }))
      .filter((item): item is { idx: number; no: number; reason: string } => Boolean(item.reason));

    if (invalidPgkAnswers.length > 0) {
      const nums = invalidPgkAnswers.map((x) => `#${x.no}`).join(', ');
      setCurrentIdx(invalidPgkAnswers[0].idx);
      showAntiCheatNotice(
        `Perbaiki pilihan Pilihan Ganda Kompleks pada soal ${nums} sebelum melanjutkan.`
      );
      setExamDialog({ kind: 'PGK_INVALID', items: invalidPgkAnswers });
      return;
    }

    // 2. Blokir jika ada jawaban Isian Singkat / Esai terdeteksi asal-asalan
    const invalidAnswers = scoped
      .map(({ q, idx, no }) => ({ idx, no, reason: getQuestionTextQualityIssue(q) }))
      .filter((item): item is { idx: number; no: number; reason: string } => Boolean(item.reason));

    if (invalidAnswers.length > 0) {
      const nums = invalidAnswers.map((x) => `#${x.no}`).join(', ');
      setCurrentIdx(invalidAnswers[0].idx);
      showAntiCheatNotice(
        `Perbaiki jawaban asal-asalan pada soal ${nums} sebelum melanjutkan.`
      );
      setExamDialog({ kind: 'TEXT_INVALID', items: invalidAnswers });
      return;
    }

    // 3. Soft-confirm jika ada jawaban parsial (BENAR_SALAH, MENJODOHKAN, atau Cloze multi-blank)
    const partialIssues = scoped
      .map(({ q, idx, no }) => ({ idx, no, reason: getPartialAnswerIssue(q) }))
      .filter((item): item is { idx: number; no: number; reason: string } => Boolean(item.reason));

    if (partialIssues.length > 0) {
      setExamDialog({
        kind: 'PARTIAL_ANSWER_CONFIRM',
        items: partialIssues,
        nextAction: action,
      });
      return;
    }

    proceedAfterPartialConfirm(action);
  }

  async function executeAdvanceSection() {
    if (!attemptId || advancingSection) return;
    setAdvancingSection(true);
    try {
      await flushPendingAndOfflineAnswers();
      const res = await fetch('/api/cbt/student/attempt', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'ADVANCE_SECTION', attempt_id: attemptId }),
      });
      const json = (await res.json()) as {
        ok?: boolean;
        error?: string;
        remaining_seconds?: number;
        section_state?: CbtAttemptSectionState;
        active_section_type?: CbtQuestionType | null;
        section_remaining_seconds?: number;
        early_action_threshold_seconds?: number;
      };
      if (!res.ok || !json.section_state) {
        showAntiCheatNotice(json.error || 'Gagal berpindah ke tipe soal berikutnya.');
        return;
      }
      setSectionState(json.section_state);
      if (typeof json.remaining_seconds === 'number') {
        setRemainingSec(json.remaining_seconds);
      }
      if (typeof json.section_remaining_seconds === 'number') {
        setSectionRemainingSec(json.section_remaining_seconds);
      }
      if (
        typeof json.early_action_threshold_seconds === 'number' &&
        json.early_action_threshold_seconds > 0
      ) {
        setEarlyActionThresholdSec(json.early_action_threshold_seconds);
      }
      const nextType = json.active_section_type ?? null;
      activeSectionTypeRef.current = nextType;
      warned5mRef.current = false;
      warned1mRef.current = false;
      setTimeWarningBanner(null);
      if (nextType) {
        const firstIdx = questions.findIndex((q) => q.question_type === nextType);
        if (firstIdx >= 0) setCurrentIdx(firstIdx);
        showAntiCheatNotice(
          `Berpindah ke bagian ${CBT_QUESTION_TYPE_LABELS[nextType]}. Sisa waktu sebelumnya otomatis ditambahkan ke sisa waktu ujian.`
        );
      }
    } catch {
      showAntiCheatNotice('Gagal terhubung ke server saat berpindah tipe soal.');
    } finally {
      setAdvancingSection(false);
    }
  }

  async function handleFinishClick() {
    if (timingMode === 'PER_TYPE' && !isLastSection) {
      runSectionValidation('ADVANCE_SECTION');
      return;
    }
    runSectionValidation('SUBMIT');
  }

  // Essay Canvas drawing handlers
  function startDraw(x: number, y: number) {
    const ctx = canvasRef.current?.getContext('2d');
    if (!ctx) return;
    drawingRef.current = true;
    ctx.strokeStyle = '#0f172a';
    ctx.lineWidth = 2.2;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(x, y);
  }
  function moveDraw(x: number, y: number) {
    if (!drawingRef.current) return;
    const ctx = canvasRef.current?.getContext('2d');
    if (!ctx) return;
    ctx.lineTo(x, y);
    ctx.stroke();
  }
  function endDraw() {
    drawingRef.current = false;
  }
  function saveCanvas(qId: string) {
    if (!canvasRef.current) return;
    const dataUrl = canvasRef.current.toDataURL('image/png');
    setCanvasDataUrls((prev) => ({ ...prev, [qId]: dataUrl }));
    void saveAnswer(qId, answers[qId] || {}, flags[qId], dataUrl);
    setShowCanvasFor(null);
  }
  function clearCanvas() {
    const c = canvasRef.current;
    if (!c) return;
    c.getContext('2d')?.clearRect(0, 0, c.width, c.height);
  }

  if (loading) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center gap-3 text-slate-500">
        <Loader2 className="w-7 h-7 animate-spin text-emerald-600" />
        <p className="text-xs font-semibold">Menyiapkan lembar ujian CBT...</p>
      </div>
    );
  }

  if (lockedOut || fatalError) {
    return (
      <div className="min-h-screen flex items-center justify-center p-6 bg-slate-50">
        <div className="bg-white rounded-3xl border border-rose-200 shadow-sm max-w-md w-full p-6 text-center space-y-4">
          <div className="w-12 h-12 rounded-2xl bg-rose-50 text-rose-600 flex items-center justify-center mx-auto">
            <ShieldAlert className="w-6 h-6" />
          </div>
          <h1 className="text-base font-extrabold text-slate-900">
            {lockedOut ? 'Sesi Ujian Terkunci' : 'Tidak Dapat Membuka Ujian'}
          </h1>
          <p className="text-xs text-slate-600 leading-relaxed">
            {fatalError ||
              'Batas pelanggaran perpindahan tab telah tercapai. Silakan lapor kepada Pengawas Ruang untuk membuka kunci (Unlock).'}
          </p>
          <button
            type="button"
            onClick={() => router.replace('/cbt')}
            className="px-4 py-2 rounded-xl bg-slate-900 text-white text-xs font-bold"
          >
            Kembali ke Dashboard CBT
          </button>
        </div>
      </div>
    );
  }

  const visibleNotifs = notifs.filter((n) => !dismissedNotifs.has(n.id));
  const currentClozeBlanks =
    currentQ?.question_type === 'ISIAN_SINGKAT'
      ? extractClozeBlanksFromOptions(currentQ.options_json)
      : [];
  const currentBlankValues = (currentAns.blanks || {}) as Record<string, string>;
  const currentTargetBlank =
    currentClozeBlanks.length > 0
      ? currentClozeBlanks.find((b) => b.id === activeMobileBlank?.id) || currentClozeBlanks[0]
      : null;
  const currentTextQualityIssue = currentQ ? getQuestionTextQualityIssue(currentQ) : null;
  const currentPgkIssue = currentQ ? getQuestionPgkIssue(currentQ) : null;

  return (
    <>
      {/* Blokir total tampilan soal saat Ctrl+P / Print-to-PDF */}
      <div className="hidden print:flex min-h-screen items-center justify-center p-10 text-center bg-white text-slate-900">
        <div className="max-w-md space-y-2 border border-slate-300 rounded-2xl p-6">
          <p className="text-base font-extrabold">Pencetakan Halaman Ujian Diblokir</p>
          <p className="text-xs text-slate-600">
            Halaman soal CBT dilindungi oleh sistem anti-tangkap layar dan tidak dapat dicetak atau disimpan sebagai PDF.
          </p>
        </div>
      </div>

      <div
        className={`min-h-screen print:hidden ${
          sepiaMode ? 'bg-[#f4ebd4]' : examTheme.pageBg
        } flex flex-col select-none transition-colors relative`}
      >
        {/* Watermark Identitas Peserta Tipis (Anti-Kebocoran Foto/Screenshot) */}
        {studentWatermark && (
          <div
            aria-hidden="true"
            className="pointer-events-none select-none fixed inset-0 z-25 overflow-hidden opacity-[0.055]"
          >
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-x-10 gap-y-16 -rotate-24 scale-125 py-10 px-6">
              {Array.from({ length: 18 }).map((_, wi) => (
                <span
                  key={wi}
                  className="text-[11px] sm:text-xs font-extrabold tracking-wider text-slate-900 uppercase whitespace-nowrap text-center"
                >
                  {studentWatermark}
                </span>
              ))}
            </div>
          </div>
        )}

        {/* Tirai Privasi Blackout Otomatis (Anti-Screenshot / Snipping Tool / Split-Screen) */}
        {screenProtected && (
          <div
            role="alert"
            className="fixed inset-0 z-80 bg-slate-950 text-white flex items-center justify-center p-6 text-center select-none"
          >
            <div className="max-w-sm space-y-3">
              <ShieldAlert className="w-12 h-12 text-amber-400 mx-auto" />
              <h2 className="text-base font-extrabold">Layar Ujian Disembunyikan</h2>
              <p className="text-xs text-slate-300 leading-relaxed">
                Perlindungan anti-tangkap layar aktif. Kembali fokus ke layar ujian untuk melanjutkan pengerjaan soal.
              </p>
            </div>
          </div>
        )}
      {/* Sticky Exam Header */}
      <header className={`sticky top-0 z-30 ${examTheme.headerBg} text-white px-3 sm:px-4 py-2.5 sm:py-3 shadow-sm`}>
        <div className="max-w-6xl mx-auto flex flex-wrap items-center justify-between gap-2 sm:gap-3">
          <div className="min-w-0 flex-1 flex items-center gap-2.5">
            {studentProfile && (
              <CbtStudentAvatar
                fullName={studentProfile.fullName}
                seed={studentProfile.studentId || studentProfile.fullName}
                avatarUrl={studentProfile.avatarUrl}
                size="xs"
                className="ring-1 ring-white/30"
                title={
                  studentProfile.participantNumber
                    ? `${studentProfile.fullName} (${studentProfile.participantNumber})`
                    : studentProfile.fullName
                }
              />
            )}
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2 min-w-0">
                <p className="text-sm font-extrabold truncate">{examTitle}</p>
              <span
                className={`hidden sm:inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold shrink-0 ${
                  !isOnline
                    ? 'bg-rose-600 text-white'
                    : offlineQueueCount > 0 || syncingQueue
                    ? 'bg-amber-400 text-slate-950'
                    : 'bg-white/15 text-white'
                }`}
                title={
                  !isOnline
                    ? 'Koneksi terputus — jawaban disimpan sementara di perangkat'
                    : offlineQueueCount > 0
                    ? `${offlineQueueCount} jawaban menunggu sinkronisasi`
                    : 'Terhubung ke server'
                }
              >
                {!isOnline ? <WifiOff className="w-3 h-3" /> : <Wifi className="w-3 h-3" />}
                {!isOnline
                  ? `Offline${offlineQueueCount > 0 ? ` (${offlineQueueCount})` : ''}`
                  : syncingQueue
                  ? 'Sinkronisasi...'
                  : offlineQueueCount > 0
                  ? `Antrean (${offlineQueueCount})`
                  : 'Online'}
              </span>
            </div>
              <p className={`text-[11px] ${examTheme.headerSubText}`}>
                Soal {currentIdx + 1} dari {questions.length} · Dijawab {answeredCount}/{questions.length}
                {!isOnline && ' · Tersimpan di Perangkat'}
                {isOnline && savingState === 'SAVING' && ' · Menyimpan...'}
                {isOnline && savingState === 'SAVED' && ' · Tersimpan'}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0 flex-wrap justify-end">
            {/* Kontrol Aksesibilitas: Ukuran Font A- / A+ & Mode Sepia */}
            <div className="inline-flex items-center rounded-xl bg-white/15 border border-white/20 overflow-hidden">
              <button
                type="button"
                disabled={fontLevel <= 0}
                onClick={() => changeFontLevel(-1)}
                className="px-2 py-1.5 text-[11px] font-extrabold text-white hover:bg-white/15 disabled:opacity-35 transition"
                title="Perkecil ukuran huruf"
              >
                A-
              </button>
              <button
                type="button"
                disabled={fontLevel >= FONT_SIZE_CLASSES.length - 1}
                onClick={() => changeFontLevel(1)}
                className="px-2 py-1.5 text-[11px] font-extrabold text-white hover:bg-white/15 border-l border-white/20 disabled:opacity-35 transition"
                title="Perbesar ukuran huruf"
              >
                A+
              </button>
            </div>
            <button
              type="button"
              onClick={toggleSepiaMode}
              className={`px-2.5 py-1.5 rounded-xl text-[11px] font-bold inline-flex items-center gap-1 border transition ${
                sepiaMode
                  ? 'bg-amber-300 border-amber-200 text-amber-950'
                  : 'bg-white/15 border-white/20 text-white hover:bg-white/25'
              }`}
              title="Mode nyaman mata (Sepia)"
            >
              <SunMedium className="w-3.5 h-3.5" />
              <span className="hidden md:inline">Sepia</span>
            </button>
            <div
              className={`px-3 py-1.5 rounded-xl font-mono text-sm font-extrabold inline-flex items-center gap-1.5 ${
                effectiveRemainingSec < Math.min(300, earlyActionThresholdSec)
                  ? 'bg-rose-600 animate-pulse'
                  : 'bg-white/15'
              }`}
              title={
                timingMode === 'PER_TYPE' && activeSection
                  ? `Sisa waktu bagian ${CBT_QUESTION_TYPE_LABELS[activeSection.type]}`
                  : 'Sisa waktu ujian'
              }
            >
              <Clock className="w-4 h-4" />
              {timingMode === 'PER_TYPE' && activeSection && (
                <span className="hidden sm:inline font-sans text-[11px] font-bold opacity-90">
                  Bagian {sectionState ? sectionState.current_index + 1 : 1}/
                  {sectionState ? sectionState.sections.length : 1}:
                </span>
              )}
              {formatTimer(effectiveRemainingSec)}
            </div>
            <button
              type="button"
              onClick={() => setNavOpen((v) => !v)}
              aria-expanded={navOpen}
              className={`px-2.5 py-1.5 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 transition ${
                navOpen ? 'bg-white text-slate-900' : 'bg-white/15 hover:bg-white/25 text-white'
              }`}
              title="Tampilkan / Sembunyikan Daftar Soal"
            >
              <LayoutGrid className="w-4 h-4" />
              <span className="hidden sm:inline">Daftar Soal</span>
            </button>
            <button
              type="button"
              disabled={submitting || advancingSection}
              onClick={() => void handleFinishClick()}
              className="px-3.5 py-1.5 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 text-xs font-extrabold inline-flex items-center gap-1.5 disabled:opacity-50"
            >
              {submitting || advancingSection ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : timingMode === 'PER_TYPE' && !isLastSection ? (
                <ChevronRight className="w-3.5 h-3.5" />
              ) : (
                <Send className="w-3.5 h-3.5" />
              )}
              {timingMode === 'PER_TYPE' && !isLastSection ? 'Lanjut Bagian' : 'Selesai'}
            </button>
          </div>
        </div>
      </header>

      {/* Strip Progres Bagian Tipe Soal (Mode Durasi Per Tipe) */}
      {timingMode === 'PER_TYPE' && sectionState && (
        <div className="bg-indigo-950 text-indigo-100 border-b border-indigo-800/80 px-3 sm:px-4 py-2">
          <div className="max-w-6xl mx-auto flex flex-wrap items-center justify-between gap-2 text-[11px]">
            <div className="flex items-center gap-1.5 flex-wrap">
              {sectionState.sections.map((sec, sIdx) => {
                const isActive = sIdx === sectionState.current_index;
                const isDone = sIdx < sectionState.current_index;
                return (
                  <span
                    key={sec.type}
                    className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full font-semibold ${
                      isActive
                        ? 'bg-amber-400 text-slate-950 font-bold'
                        : isDone
                        ? 'bg-indigo-900/70 text-indigo-300 line-through'
                        : 'bg-indigo-900/40 text-indigo-300'
                    }`}
                  >
                    {!isActive && <Lock className="w-3 h-3" />}
                    {sIdx + 1}. {CBT_QUESTION_TYPE_LABELS[sec.type]}
                  </span>
                );
              })}
            </div>
            <span className="text-indigo-200 font-medium">
              Total sisa waktu sesi: <strong className="font-mono">{formatTimer(remainingSec)}</strong>
            </span>
          </div>
        </div>
      )}

      {/* Banner Peringatan Waktu 5 Menit & 1 Menit Terakhir */}
      {timeWarningBanner && (
        <div className="max-w-6xl w-full mx-auto px-4 pt-3">
          <div
            className={`rounded-xl border px-3.5 py-2.5 text-xs flex items-center justify-between gap-2 shadow-xs ${
              effectiveRemainingSec <= 60
                ? 'border-rose-300 bg-rose-50 text-rose-900 font-semibold'
                : 'border-amber-300 bg-amber-50 text-amber-950 font-medium'
            }`}
          >
            <div className="flex items-center gap-2">
              <Clock className={`w-4 h-4 shrink-0 ${effectiveRemainingSec <= 60 ? 'text-rose-600 animate-pulse' : 'text-amber-600'}`} />
              <span>{timeWarningBanner}</span>
            </div>
            <button
              type="button"
              onClick={() => setTimeWarningBanner(null)}
              className="text-slate-500 hover:text-slate-800 shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {/* Broadcast Notifications from Pengawas */}
      {visibleNotifs.length > 0 && (
        <div className="max-w-6xl w-full mx-auto px-4 pt-3 space-y-2">
          {visibleNotifs.map((n) => (
            <div
              key={n.id}
              className="rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-950 flex items-center justify-between gap-2 shadow-xs"
            >
              <div className="flex items-center gap-2">
                <Bell className="w-4 h-4 text-amber-600 shrink-0" />
                <span>
                  <strong>Pesan dari {n.sender_name}:</strong> {n.message}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setDismissedNotifs((prev) => new Set(prev).add(n.id))}
                className="text-amber-700 hover:text-amber-900"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          ))}
        </div>
      )}

      {/* Main Content */}
      <main className="max-w-6xl w-full mx-auto p-3 sm:p-4 grid grid-cols-1 lg:grid-cols-12 gap-4 flex-1 min-w-0">
        {/* Question Card */}
        <div
          className={`${
            navOpen ? 'lg:col-span-9' : 'lg:col-span-12 max-w-4xl mx-auto w-full'
          } ${
            sepiaMode ? 'bg-[#fbf6ea] border-[#e4d7ba]' : 'bg-white border-slate-200'
          } min-w-0 rounded-2xl border ${examTheme.cardTopBorder} p-4 sm:p-6 flex flex-col justify-between gap-6 shadow-xs transition-colors`}
        >
          {currentQ && (
            <div className="space-y-4 min-w-0">
              <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-200/70">
                <div className="flex items-center gap-2">
                  <span className={`px-2.5 py-1 rounded-lg ${examTheme.badgeBg} text-xs font-extrabold`}>
                    Nomor {currentIdx + 1}
                  </span>
                  <span className="px-2.5 py-1 rounded-lg bg-slate-100 text-slate-700 text-[11px] font-bold">
                    {CBT_QUESTION_TYPE_LABELS[currentQ.question_type]}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      const nextFlag = !flags[currentQ.id];
                      setFlags((prev) => ({ ...prev, [currentQ.id]: nextFlag }));
                      void saveAnswer(currentQ.id, currentAns, nextFlag);
                    }}
                    className={`px-3 py-1.5 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 transition ${
                      flags[currentQ.id]
                        ? 'bg-amber-400 text-slate-950'
                        : 'bg-white border border-slate-200 text-slate-600 hover:bg-slate-50'
                    }`}
                  >
                    <Flag className="w-3.5 h-3.5" />
                    Ragu-ragu
                  </button>
                </div>
              </div>

              {/* Stem (untuk Cloze Test multi-isian, stem dirender bersama kotak isian inline oleh CbtClozeRenderer) */}
              {!(
                currentQ.question_type === 'ISIAN_SINGKAT' &&
                extractClozeBlanksFromOptions(currentQ.options_json).length > 0
              ) && (
                <div
                  className={`${FONT_SIZE_CLASSES[fontLevel]} text-slate-900 leading-relaxed`}
                  dangerouslySetInnerHTML={{
                    __html: prepareRichTextHtmlForRender(currentQ.content_html, 'block', {
                      proxyExternalMedia: true,
                    }),
                  }}
                />
              )}

              {/* Media Image + Zoom */}
              {currentQ.media_url && (
                <div>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={resolveCbtMediaUrl(currentQ.media_url, 'IMAGE')}
                    alt="Gambar soal"
                    onClick={() => {
                      setZoomImg(resolveCbtMediaUrl(currentQ.media_url, 'IMAGE'));
                      setZoomScale(1);
                    }}
                    className="max-h-72 rounded-xl border border-slate-200 object-contain cursor-zoom-in"
                  />
                  <p className="text-[10px] text-slate-400 mt-1">Klik gambar untuk memperbesar</p>
                </div>
              )}

              {/* Audio Player (dengan batas pemutaran Listening Comprehension jika diatur) */}
              {currentQ.audio_url && (
                <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-2">
                  {Number(currentQ.max_audio_plays ?? 0) > 0 && (
                    <div className="flex items-center justify-between text-[11px] font-semibold">
                      <span className="text-slate-600">Audio Listening</span>
                      <span
                        className={`px-2 py-0.5 rounded-full ${
                          (audioPlayCounts[currentQ.id] || 0) >= Number(currentQ.max_audio_plays)
                            ? 'bg-rose-100 text-rose-700'
                            : 'bg-amber-100 text-amber-800'
                        }`}
                      >
                        Diputar {audioPlayCounts[currentQ.id] || 0}/{currentQ.max_audio_plays}x
                      </span>
                    </div>
                  )}
                  {Number(currentQ.max_audio_plays ?? 0) > 0 &&
                  (audioPlayCounts[currentQ.id] || 0) >= Number(currentQ.max_audio_plays) ? (
                    <p className="text-xs font-semibold text-rose-700 py-1">
                      Kuota pemutaran audio untuk soal ini sudah habis ({currentQ.max_audio_plays}x).
                    </p>
                  ) : (
                    <audio
                      controls
                      preload="metadata"
                      controlsList="nodownload"
                      src={resolveCbtMediaUrl(currentQ.audio_url, 'AUDIO')}
                      className="w-full"
                      onEnded={() => {
                        if (Number(currentQ.max_audio_plays ?? 0) <= 0 || !attemptId) return;
                        const nextCount = (audioPlayCounts[currentQ.id] || 0) + 1;
                        setAudioPlayCounts((prev) => ({ ...prev, [currentQ.id]: nextCount }));
                        void fetch('/api/cbt/student/attempt', {
                          method: 'PATCH',
                          headers: { 'Content-Type': 'application/json' },
                          body: JSON.stringify({
                            action: 'SAVE_ANSWER',
                            attempt_id: attemptId,
                            question_id: currentQ.id,
                            answer_json: currentAns,
                            is_flagged: Boolean(flags[currentQ.id]),
                            essay_canvas_url: canvasDataUrls[currentQ.id] ?? null,
                            audio_play_count: nextCount,
                          }),
                        }).catch(() => {});
                      }}
                    />
                  )}
                </div>
              )}

              {/* Answer Input per Type */}
              {currentQ.question_type === 'PG' && Array.isArray(currentQ.options_json) && (
                <div className="space-y-2.5 pt-2">
                  {(
                    currentQ.options_json as Array<{
                      id: string;
                      text: string;
                      imageUrl?: string | null;
                      audioUrl?: string | null;
                    }>
                  ).map((opt, oi) => {
                    const selected = currentAns.selectedOptionId === opt.id;
                    const displayLetter = String.fromCharCode(65 + oi);
                    return (
                      <div
                        key={opt.id}
                        role="button"
                        tabIndex={0}
                        onClick={() => void saveAnswer(currentQ.id, { selectedOptionId: opt.id })}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            void saveAnswer(currentQ.id, { selectedOptionId: opt.id });
                          }
                        }}
                        className={`w-full text-left p-3.5 rounded-xl border ${FONT_SIZE_CLASSES[fontLevel]} transition flex items-start gap-3 cursor-pointer ${
                          selected
                            ? examTheme.optionSelected
                            : sepiaMode
                            ? `bg-[#f7f0dc] border-[#dfd0b0] ${examTheme.optionHoverBorder} text-slate-800`
                            : `border-slate-200 ${examTheme.optionHoverBorder} text-slate-800`
                        }`}
                      >
                        <span
                          className={`w-6 h-6 rounded-full text-xs font-extrabold flex items-center justify-center shrink-0 mt-0.5 ${
                            selected ? examTheme.optionBadgeSelected : 'bg-slate-100 text-slate-600'
                          }`}
                        >
                          {displayLetter}
                        </span>
                        <div className="flex-1 min-w-0 space-y-2">
                          {opt.text && (
                            <div
                              className={`prose max-w-none ${FONT_SIZE_CLASSES[fontLevel]}`}
                              dangerouslySetInnerHTML={{
                                __html: prepareRichTextHtmlForRender(opt.text, 'inline', {
                                  proxyExternalMedia: true,
                                }),
                              }}
                            />
                          )}
                          {opt.imageUrl && (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img
                              src={resolveCbtMediaUrl(opt.imageUrl, 'IMAGE')}
                              alt={`Gambar opsi ${displayLetter}`}
                              onClick={(e) => {
                                e.stopPropagation();
                                setZoomImg(resolveCbtMediaUrl(opt.imageUrl, 'IMAGE') || null);
                                setZoomScale(1);
                              }}
                              className="max-h-40 rounded-lg border border-slate-200 object-contain cursor-zoom-in"
                            />
                          )}
                          {opt.audioUrl && (
                            <div onClick={(e) => e.stopPropagation()}>
                              <audio
                                controls
                                preload="metadata"
                                src={resolveCbtMediaUrl(opt.audioUrl, 'AUDIO')}
                                className="w-full max-w-sm h-8"
                              />
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              {currentQ.question_type === 'PG_KOMPLEKS' && Array.isArray(currentQ.options_json) && (
                <div className="space-y-2.5 pt-2">
                  <p className="text-xs text-slate-600">
                    Pilih <strong>minimal 2 jawaban</strong> yang benar (tidak diperbolehkan memilih hanya 1 opsi atau semua opsi):
                  </p>
                  {currentPgkIssue && (
                    <div className="flex items-start gap-2 rounded-xl border border-rose-300 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-800">
                      <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                      <span>{currentPgkIssue}</span>
                    </div>
                  )}
                  {(
                    currentQ.options_json as Array<{
                      id: string;
                      text: string;
                      imageUrl?: string | null;
                      audioUrl?: string | null;
                    }>
                  ).map((opt) => {
                    const chosenList = Array.isArray(currentAns.selectedOptionIds)
                      ? (currentAns.selectedOptionIds as string[])
                      : [];
                    const checked = chosenList.includes(opt.id);
                    return (
                      <label
                        key={opt.id}
                        className={`flex items-start gap-3 p-3.5 rounded-xl border ${FONT_SIZE_CLASSES[fontLevel]} cursor-pointer transition ${
                          checked
                            ? examTheme.optionSelected
                            : sepiaMode
                            ? `bg-[#f7f0dc] border-[#dfd0b0] ${examTheme.optionHoverBorder}`
                            : `border-slate-200 ${examTheme.optionHoverBorder}`
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={(e) => {
                            const next = e.target.checked
                              ? [...chosenList, opt.id]
                              : chosenList.filter((x) => x !== opt.id);
                            void saveAnswer(currentQ.id, { selectedOptionIds: next });
                          }}
                          className="mt-1 rounded text-emerald-600 shrink-0"
                        />
                        <div className="flex-1 min-w-0 space-y-2">
                          {opt.text && (
                            <div
                              className={`prose max-w-none ${FONT_SIZE_CLASSES[fontLevel]}`}
                              dangerouslySetInnerHTML={{
                                __html: prepareRichTextHtmlForRender(opt.text, 'inline', {
                                  proxyExternalMedia: true,
                                }),
                              }}
                            />
                          )}
                          {opt.imageUrl && (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img
                              src={resolveCbtMediaUrl(opt.imageUrl, 'IMAGE')}
                              alt={`Gambar opsi ${opt.id}`}
                              onClick={(e) => {
                                e.preventDefault();
                                setZoomImg(resolveCbtMediaUrl(opt.imageUrl, 'IMAGE') || null);
                                setZoomScale(1);
                              }}
                              className="max-h-40 rounded-lg border border-slate-200 object-contain cursor-zoom-in"
                            />
                          )}
                          {opt.audioUrl && (
                            <div onClick={(e) => e.preventDefault()}>
                              <audio
                                controls
                                preload="metadata"
                                src={resolveCbtMediaUrl(opt.audioUrl, 'AUDIO')}
                                className="w-full max-w-sm h-8"
                              />
                            </div>
                          )}
                        </div>
                      </label>
                    );
                  })}
                </div>
              )}

              {currentQ.question_type === 'BENAR_SALAH' && Array.isArray(currentQ.options_json) && (
                <div className="pt-2">
                  <CbtTrueFalseTable
                    statements={
                      currentQ.options_json as Array<{
                        id: string;
                        text: string;
                        imageUrl?: string | null;
                        audioUrl?: string | null;
                      }>
                    }
                    values={(currentAns.statements || {}) as Record<string, boolean>}
                    onChange={(nextStatements) =>
                      void saveAnswer(currentQ.id, { statements: nextStatements })
                    }
                    onZoomImage={(url) => {
                      setZoomImg(url || null);
                      setZoomScale(1);
                    }}
                    fontClass={FONT_SIZE_CLASSES[fontLevel]}
                    sepiaMode={sepiaMode}
                  />
                </div>
              )}

              {currentQ.question_type === 'MENJODOHKAN' && Array.isArray(currentQ.options_json) && (
                <div className="pt-2">
                  <CbtMatchingBoard
                    items={
                      currentQ.options_json as Array<{
                        id: string;
                        left: string;
                        right: string;
                        isDistractor?: boolean;
                        leftImageUrl?: string | null;
                        leftAudioUrl?: string | null;
                        rightImageUrl?: string | null;
                        rightAudioUrl?: string | null;
                      }>
                    }
                    pairs={(currentAns.pairs || {}) as Record<string, string>}
                    onChange={(nextPairs) =>
                      void saveAnswer(currentQ.id, { pairs: nextPairs })
                    }
                    onZoomImage={(url) => {
                      setZoomImg(url || null);
                      setZoomScale(1);
                    }}
                    fontClass={FONT_SIZE_CLASSES[fontLevel]}
                    sepiaMode={sepiaMode}
                    rightOrder={currentQ.right_order ?? null}
                  />
                </div>
              )}

              {currentQ.question_type === 'ISIAN_SINGKAT' &&
                (currentClozeBlanks.length > 0 ? (
                  <div className="pt-1 space-y-3">
                    <CbtClozeRenderer
                      contentHtml={currentQ.content_html}
                      blanks={currentClozeBlanks}
                      values={currentBlankValues}
                      isMobileViewport={isMobileViewport}
                      activeMobileBlankId={
                        mobileKbdOpen ? activeMobileBlank?.id ?? currentClozeBlanks[0]?.id : null
                      }
                      onChangeBlank={(bid, nextVal) =>
                        void saveAnswer(
                          currentQ.id,
                          { blanks: { ...currentBlankValues, [bid]: nextVal } },
                          undefined,
                          undefined,
                          500
                        )
                      }
                      onFocusMobileBlank={(bid, lbl) => {
                        setActiveMobileBlank({ id: bid, label: lbl });
                        setMobileKbdOpen(true);
                      }}
                    />
                      <CbtMobileKeyboardButton
                        active={mobileKbdOpen}
                        onClick={() => {
                          if (!activeMobileBlank && currentClozeBlanks[0]) {
                            setActiveMobileBlank(currentClozeBlanks[0]);
                          }
                          setMobileKbdOpen((v) => !v);
                        }}
                      />
                      {currentTextQualityIssue && (
                        <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800 flex items-start gap-2">
                          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
                          <span>{currentTextQualityIssue}</span>
                        </div>
                      )}
                    </div>
                  ) : (
                    <div className="pt-2 space-y-2">
                      <input
                        type="text"
                        readOnly={isMobileViewport}
                        inputMode={isMobileViewport ? 'none' : 'text'}
                        value={String(currentAns.text || '')}
                        onFocus={(e) => {
                          if (isMobileViewport) {
                            e.currentTarget.blur();
                            setActiveMobileBlank(null);
                            setMobileKbdOpen(true);
                          }
                        }}
                        onClick={() => {
                          if (isMobileViewport) {
                            setActiveMobileBlank(null);
                            setMobileKbdOpen(true);
                          }
                        }}
                        onChange={(e) =>
                          void saveAnswer(currentQ.id, { text: e.target.value }, undefined, undefined, 500)
                        }
                        placeholder={
                          isMobileViewport
                            ? 'Ketuk di sini untuk membuka Keyboard Custom...'
                            : 'Ketik jawaban singkat Anda...'
                        }
                        className={`w-full min-h-[44px] rounded-xl border px-3.5 py-2 text-sm select-text ${
                          currentTextQualityIssue
                            ? 'border-rose-400 bg-rose-50/40'
                            : isMobileViewport
                            ? 'border-slate-300 cursor-pointer bg-slate-50/60'
                            : 'border-slate-300'
                        }`}
                      />
                      <CbtMobileKeyboardButton
                        active={mobileKbdOpen}
                        onClick={() => {
                          setActiveMobileBlank(null);
                          setMobileKbdOpen((v) => !v);
                        }}
                      />
                      {currentTextQualityIssue && (
                        <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800 flex items-start gap-2">
                          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
                          <span>{currentTextQualityIssue}</span>
                        </div>
                      )}
                    </div>
                  ))}

              {currentQ.question_type === 'ESAI' && (
                <div className="space-y-2.5 pt-2">
                  {/* Keyboard Simbol Matematika (Desktop) */}
                  <div className="hidden md:flex flex-wrap gap-1 p-2 rounded-xl bg-slate-50 border border-slate-200">
                    {MATH_SYMBOLS.map((sym) => (
                      <button
                        key={sym}
                        type="button"
                        onClick={() => {
                          const nextText = `${String(currentAns.text || '')}${sym}`;
                          void saveAnswer(currentQ.id, { text: nextText });
                        }}
                        className="w-7 h-7 rounded-lg bg-white border border-slate-200 hover:border-emerald-400 text-xs font-bold text-slate-700"
                      >
                        {sym}
                      </button>
                    ))}
                  </div>
                  <textarea
                    rows={5}
                    readOnly={isMobileViewport}
                    inputMode={isMobileViewport ? 'none' : 'text'}
                    value={String(currentAns.text || '')}
                    onFocus={(e) => {
                      if (isMobileViewport) {
                        e.currentTarget.blur();
                        setMobileKbdOpen(true);
                      }
                    }}
                    onClick={() => {
                      if (isMobileViewport) setMobileKbdOpen(true);
                    }}
                    onChange={(e) => void saveAnswer(currentQ.id, { text: e.target.value }, undefined, undefined, 500)}
                    placeholder={
                      isMobileViewport
                        ? 'Ketuk di sini untuk membuka Keyboard Custom...'
                        : 'Tulis jawaban uraian Anda secara lengkap...'
                    }
                    className={`w-full rounded-xl border px-3.5 py-2.5 text-sm select-text ${
                      currentTextQualityIssue
                        ? 'border-rose-400 bg-rose-50/40'
                        : isMobileViewport
                        ? 'border-slate-300 cursor-pointer bg-slate-50/60'
                        : 'border-slate-300'
                    }`}
                  />
                  {currentTextQualityIssue && (
                    <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800 flex items-start gap-2">
                      <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
                      <span>{currentTextQualityIssue}</span>
                    </div>
                  )}
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500">
                    <span>
                      Panjang karakter: <strong>{String(currentAns.text || '').length}</strong>
                      {currentQ.essay_min_chars > 0 && ` (Minimal ${currentQ.essay_min_chars} karakter)`}
                    </span>
                    <div className="flex flex-wrap items-center gap-2">
                      <CbtMobileKeyboardButton
                        active={mobileKbdOpen}
                        onClick={() => setMobileKbdOpen((v) => !v)}
                      />
                      {enableEssayCanvas && (
                        <button
                          type="button"
                          onClick={() => setShowCanvasFor(currentQ.id)}
                          className="px-3 py-1.5 rounded-lg border border-indigo-200 bg-indigo-50 text-indigo-800 font-semibold inline-flex items-center gap-1"
                        >
                          <PenTool className="w-3.5 h-3.5" />
                          {canvasDataUrls[currentQ.id] ? 'Ubah Corek-corek Kanvas' : 'Buka Kanvas Tulisan Tangan'}
                        </button>
                      )}
                    </div>
                  </div>
                  {canvasDataUrls[currentQ.id] && (
                    <div className="p-2 rounded-xl border border-slate-200 bg-slate-50 inline-block">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={canvasDataUrls[currentQ.id]}
                        alt="Jawaban kanvas"
                        className="max-h-36 object-contain"
                      />
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Footer Navigation */}
          <div className="pt-4 border-t border-slate-100 flex items-center justify-between gap-2">
            <button
              type="button"
              disabled={posInActiveSection <= 0}
              onClick={() => {
                if (posInActiveSection > 0) {
                  setCurrentIdx(activeSectionIndices[posInActiveSection - 1]);
                }
              }}
              className="min-h-[40px] px-4 py-2 rounded-xl border border-slate-200 hover:bg-slate-50 text-xs font-bold text-slate-700 inline-flex items-center gap-1.5 disabled:opacity-40"
            >
              <ChevronLeft className="w-4 h-4" /> Sebelumnya
            </button>
            {posInActiveSection >= 0 && posInActiveSection < activeSectionIndices.length - 1 ? (
              <button
                type="button"
                onClick={() => setCurrentIdx(activeSectionIndices[posInActiveSection + 1])}
                className={`min-h-[40px] px-4 py-2 rounded-xl ${examTheme.primaryBtn} text-xs font-bold inline-flex items-center gap-1.5`}
              >
                Berikutnya <ChevronRight className="w-4 h-4" />
              </button>
            ) : timingMode === 'PER_TYPE' && !isLastSection ? (
              <button
                type="button"
                disabled={advancingSection || submitting}
                onClick={() => void handleFinishClick()}
                className="min-h-[40px] px-5 py-2 rounded-xl bg-indigo-700 hover:bg-indigo-800 text-white text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-50"
              >
                {advancingSection ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <ChevronRight className="w-4 h-4" />
                )}
                Lanjut ke Tipe Berikutnya
              </button>
            ) : (
              <button
                type="button"
                disabled={submitting}
                onClick={() => void handleFinishClick()}
                className="min-h-[40px] px-5 py-2 rounded-xl bg-amber-500 hover:bg-amber-600 text-white text-xs font-bold inline-flex items-center gap-1.5"
              >
                <CheckCircle2 className="w-4 h-4" /> Kumpulkan Ujian
              </button>
            )}
          </div>
        </div>

        {/* Question Number Navigator (Toggleable di Desktop & Mobile) */}
        {navOpen && (
          <aside className="fixed inset-0 z-40 bg-slate-900/50 p-4 flex justify-end lg:static lg:bg-transparent lg:p-0 lg:col-span-3">
            <div
              className={`bg-white rounded-2xl border border-slate-200 ${examTheme.cardTopBorder} p-4 w-72 lg:w-full max-h-[85vh] overflow-y-auto space-y-3 shadow-xs`}
            >
              <div className="flex items-center justify-between">
                <h2 className="text-xs font-extrabold text-slate-900">Daftar Nomor Soal</h2>
                <button
                  type="button"
                  onClick={() => setNavOpen(false)}
                  className="p-1 rounded-lg hover:bg-slate-100 text-slate-400 hover:text-slate-700"
                  title="Tutup Daftar Soal"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              {timingMode === 'PER_TYPE' && sectionState ? (
                <div className="space-y-3">
                  {sectionState.sections.map((sec, sIdx) => {
                    const isSecActive = sIdx === sectionState.current_index;
                    const isSecDone = sIdx < sectionState.current_index;
                    const secItems = questions
                      .map((q, idx) => ({ q, idx }))
                      .filter(({ q }) => q.question_type === sec.type);

                    return (
                      <div
                        key={sec.type}
                        className={`rounded-xl border p-2.5 space-y-2 ${
                          isSecActive
                            ? 'border-indigo-300 bg-indigo-50/40'
                            : 'border-slate-200 bg-slate-50/70 opacity-75'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-1.5">
                          <span className="text-[11px] font-bold text-slate-800 truncate">
                            {sIdx + 1}. {CBT_QUESTION_TYPE_LABELS[sec.type]}
                          </span>
                          {isSecActive ? (
                            <span className="px-1.5 py-0.5 rounded bg-indigo-700 text-white text-[9px] font-bold shrink-0">
                              Aktif
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-0.5 text-[10px] font-semibold text-slate-500 shrink-0">
                              <Lock className="w-3 h-3" />
                              {isSecDone ? 'Selesai' : 'Terkunci'}
                            </span>
                          )}
                        </div>
                        <div className="grid grid-cols-5 gap-1.5">
                          {secItems.map(({ q, idx }) => {
                            const isCur = idx === currentIdx;
                            const answered = isQuestionAnswered(q);
                            const flagged = Boolean(flags[q.id]);
                            return (
                              <button
                                key={q.id}
                                type="button"
                                disabled={!isSecActive}
                                onClick={() => {
                                  if (!isSecActive) return;
                                  setCurrentIdx(idx);
                                  if (window.innerWidth < 1024) setNavOpen(false);
                                }}
                                className={`h-9 rounded-lg text-xs font-bold transition border ${
                                  !isSecActive
                                    ? 'bg-slate-100 border-slate-200 text-slate-400 cursor-not-allowed'
                                    : isCur
                                    ? 'bg-blue-600 border-blue-700 text-white ring-2 ring-blue-300'
                                    : flagged
                                    ? 'bg-amber-400 border-amber-500 text-slate-950'
                                    : answered
                                    ? 'bg-emerald-500 border-emerald-600 text-white'
                                    : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                                }`}
                              >
                                {idx + 1}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className="grid grid-cols-5 gap-1.5">
                  {questions.map((q, idx) => {
                    const isCur = idx === currentIdx;
                    const answered = isQuestionAnswered(q);
                    const flagged = Boolean(flags[q.id]);
                    return (
                      <button
                        key={q.id}
                        type="button"
                        onClick={() => {
                          setCurrentIdx(idx);
                          if (window.innerWidth < 1024) setNavOpen(false);
                        }}
                        className={`h-9 rounded-lg text-xs font-bold transition border ${
                          isCur
                            ? 'bg-blue-600 border-blue-700 text-white ring-2 ring-blue-300'
                            : flagged
                            ? 'bg-amber-400 border-amber-500 text-slate-950'
                            : answered
                            ? 'bg-emerald-500 border-emerald-600 text-white'
                            : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                        }`}
                      >
                        {idx + 1}
                      </button>
                    );
                  })}
                </div>
              )}
              <div className="pt-2 border-t border-slate-100 text-[10px] text-slate-600 space-y-1.5">
                <div className="flex items-center gap-2">
                  <span className="w-3 h-3 rounded bg-blue-600 ring-1 ring-blue-300 shrink-0" /> Sedang dibuka
                </div>
                <div className="flex items-center gap-2">
                  <span className="w-3 h-3 rounded bg-emerald-500 shrink-0" /> Sudah diisi
                </div>
                <div className="flex items-center gap-2">
                  <span className="w-3 h-3 rounded bg-amber-400 shrink-0" /> Ragu-ragu
                </div>
                <div className="flex items-center gap-2">
                  <span className="w-3 h-3 rounded bg-white border border-slate-300 shrink-0" /> Belum diisi
                </div>
              </div>
            </div>
          </aside>
        )}
      </main>

      {/* Notice Toast Anti-Curang (Klik Kanan / Copy-Paste / Shortcut) */}
      {antiCheatNotice && (
        <div className="fixed bottom-4 left-1/2 -translate-x-1/2 z-50 px-4 py-2 rounded-xl bg-slate-900 text-white text-xs font-semibold shadow-lg flex items-center gap-2 max-w-[92vw]">
          <ShieldAlert className="w-4 h-4 text-amber-400 shrink-0" />
          <span>{antiCheatNotice}</span>
        </div>
      )}

      {/* Overlay Wajib Layar Penuh (Fullscreen) */}
      {needsFullscreen && !lockedOut && (
        <div className="fixed inset-0 z-50 bg-slate-950/95 text-white flex items-center justify-center p-6">
          <div className="bg-white text-slate-900 rounded-3xl max-w-md w-full p-6 text-center space-y-4 shadow-2xl">
            <div className="w-12 h-12 rounded-2xl bg-indigo-50 text-indigo-700 flex items-center justify-center mx-auto">
              <Maximize2 className="w-6 h-6" />
            </div>
            <h2 className="text-base font-extrabold">Mode Layar Penuh Wajib Aktif</h2>
            <p className="text-xs text-slate-600 leading-relaxed">
              Ujian ini mensyaratkan tampilan layar penuh (Fullscreen). Klik tombol di bawah untuk masuk ke mode layar penuh dan melanjutkan pengerjaan soal.
            </p>
            <button
              type="button"
              onClick={() => void handleEnterFullscreen()}
              className="w-full py-2.5 px-4 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5"
            >
              <Maximize2 className="w-4 h-4" /> Aktifkan Layar Penuh &amp; Lanjutkan
            </button>
          </div>
        </div>
      )}

      {/* Overlay Peringatan Pelanggaran */}
      {warningOverlay && (
        <div className="fixed inset-0 z-50 bg-rose-950/90 flex items-center justify-center p-6">
          <div className="bg-white rounded-3xl max-w-md w-full p-6 text-center space-y-4">
            <AlertTriangle className="w-12 h-12 text-rose-600 mx-auto" />
            <h2 className="text-base font-extrabold text-rose-900">Peringatan Pelanggaran!</h2>
            <p className="text-xs text-slate-700 leading-relaxed">{warningOverlay}</p>
            <button
              type="button"
              onClick={() => setWarningOverlay(null)}
              className="px-5 py-2.5 rounded-xl bg-rose-600 text-white text-xs font-bold"
            >
              Saya Mengerti &amp; Kembali ke Ujian
            </button>
          </div>
        </div>
      )}

      {/* Overlay Kunci Orientasi Portrait */}
      {isPortraitWarning && (
        <div className="fixed inset-0 z-50 bg-slate-950/95 text-white flex flex-col items-center justify-center p-6 text-center space-y-3">
          <Smartphone className="w-12 h-12 text-amber-400 rotate-90" />
          <h2 className="text-base font-extrabold">Putar Perangkat ke Mode Landscape</h2>
          <p className="text-xs text-slate-300 max-w-xs">
            Ujian ini mensyaratkan tampilan mendatar (landscape). Putar layar ponsel Anda untuk melanjutkan.
          </p>
        </div>
      )}

      {/* Modal Zoom Gambar */}
      {zoomImg && (
        <div className="fixed inset-0 z-50 bg-slate-950/85 flex flex-col items-center justify-center p-4 gap-3">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setZoomScale((s) => Math.max(0.5, s - 0.25))}
              className="p-2 rounded-xl bg-white/15 text-white hover:bg-white/25"
            >
              <ZoomOut className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => setZoomScale((s) => Math.min(3, s + 0.25))}
              className="p-2 rounded-xl bg-white/15 text-white hover:bg-white/25"
            >
              <ZoomIn className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => setZoomImg(null)}
              className="p-2 rounded-xl bg-rose-600 text-white"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          <div className="overflow-auto max-w-full max-h-[80vh] rounded-xl bg-white p-2">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={zoomImg}
              alt="Zoom soal"
              style={{ transform: `scale(${zoomScale})`, transformOrigin: 'top left' }}
            />
          </div>
        </div>
      )}

      {/* Modal Kanvas Esai */}
      {showCanvasFor && (
        <div className="fixed inset-0 z-50 bg-slate-900/70 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-xl w-full p-4 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900">Kanvas Tulisan Tangan / Rumus</h3>
              <button type="button" onClick={() => setShowCanvasFor(null)}>
                <X className="w-4 h-4 text-slate-400" />
              </button>
            </div>
            <canvas
              ref={canvasRef}
              width={520}
              height={260}
              onMouseDown={(e) => {
                const r = e.currentTarget.getBoundingClientRect();
                startDraw(e.clientX - r.left, e.clientY - r.top);
              }}
              onMouseMove={(e) => {
                const r = e.currentTarget.getBoundingClientRect();
                moveDraw(e.clientX - r.left, e.clientY - r.top);
              }}
              onMouseUp={endDraw}
              onMouseLeave={endDraw}
              onTouchStart={(e) => {
                const t = e.touches[0];
                const r = e.currentTarget.getBoundingClientRect();
                startDraw(t.clientX - r.left, t.clientY - r.top);
              }}
              onTouchMove={(e) => {
                const t = e.touches[0];
                const r = e.currentTarget.getBoundingClientRect();
                moveDraw(t.clientX - r.left, t.clientY - r.top);
              }}
              onTouchEnd={endDraw}
              className="w-full border border-slate-300 rounded-xl bg-white touch-none cursor-crosshair"
            />
            <div className="flex justify-between">
              <button
                type="button"
                onClick={clearCanvas}
                className="px-3 py-1.5 rounded-xl border border-slate-200 text-xs font-semibold text-slate-700 inline-flex items-center gap-1"
              >
                <Eraser className="w-3.5 h-3.5" /> Bersihkan
              </button>
              <button
                type="button"
                onClick={() => saveCanvas(showCanvasFor)}
                className="px-4 py-1.5 rounded-xl bg-emerald-600 text-white text-xs font-bold"
              >
                Simpan Kanvas
              </button>
            </div>
          </div>
        </div>
      )}
      {/* Keyboard Custom Mobile (React Portal Draggable) */}
      {currentQ &&
        (currentQ.question_type === 'ISIAN_SINGKAT' || currentQ.question_type === 'ESAI') && (
          <CbtMobileKeyboardDrawer
            open={isMobileViewport && mobileKbdOpen}
            title={
              currentTargetBlank
                ? `${currentTargetBlank.label} — Soal #${currentIdx + 1}`
                : `${currentQ.question_type === 'ESAI' ? 'Esai' : 'Isian Singkat'} — Soal #${
                    currentIdx + 1
                  }`
            }
            value={
              currentTargetBlank
                ? currentBlankValues[currentTargetBlank.id] || ''
                : String(currentAns.text || '')
            }
            multiline={currentQ.question_type === 'ESAI'}
            headerBgClass={examTheme.kbdHeaderBg}
            onChange={(nextText) => {
              if (currentTargetBlank) {
                void saveAnswer(
                  currentQ.id,
                  { blanks: { ...currentBlankValues, [currentTargetBlank.id]: nextText } },
                  undefined,
                  undefined,
                  400
                );
              } else {
                void saveAnswer(currentQ.id, { text: nextText }, undefined, undefined, 400);
              }
            }}
            onClose={() => setMobileKbdOpen(false)}
          />
        )}

      {/* Modal Modern Pengganti Native Alert/Confirm */}
      {(examDialog?.kind === 'SUBMIT_TOO_EARLY' || examDialog?.kind === 'ADVANCE_TOO_EARLY') && (
        <CbtDialogModal
          open
          variant="info"
          title={
            examDialog.kind === 'ADVANCE_TOO_EARLY'
              ? 'Belum Dapat Berpindah Bagian Soal'
              : 'Belum Dapat Mengumpulkan Ujian'
          }
          description={`Sesuai ketentuan ujian, aksi ${
            examDialog.kind === 'ADVANCE_TOO_EARLY'
              ? 'berpindah ke tipe soal berikutnya'
              : 'pengumpulan jawaban'
          } hanya dapat dilakukan ketika sisa waktu kurang dari ${formatTimer(
            earlyActionThresholdSec
          )}. Manfaatkan waktu yang tersedia untuk memeriksa kembali jawaban Anda.`}
          stats={[
            {
              label: timingMode === 'PER_TYPE' ? 'Sisa Waktu Bagian Ini' : 'Sisa Waktu Ujian',
              value: formatTimer(effectiveRemainingSec),
              tone: 'slate',
            },
            {
              label: 'Dapat Dilakukan Dalam',
              value: formatTimer(
                Math.max(0, effectiveRemainingSec - earlyActionThresholdSec + 1)
              ),
              tone: 'amber',
            },
          ]}
          detailText={
            effectiveRemainingSec < earlyActionThresholdSec
              ? 'Ambang batas waktu sudah terpenuhi. Anda sekarang dapat melanjutkan.'
              : `Tombol akan aktif begitu sisa waktu berada di bawah ${formatTimer(
                  earlyActionThresholdSec
                )}.`
          }
          confirmLabel={
            effectiveRemainingSec < earlyActionThresholdSec
              ? examDialog.kind === 'ADVANCE_TOO_EARLY'
                ? 'Lanjut ke Bagian Berikutnya'
                : 'Lanjut Kumpulkan Ujian'
              : 'Mengerti, Lanjutkan Ujian'
          }
          onConfirm={() => {
            setExamDialog(null);
            if (effectiveRemainingSec < earlyActionThresholdSec) {
              void handleFinishClick();
            }
          }}
          onClose={() => setExamDialog(null)}
        />
      )}

      {examDialog?.kind === 'PARTIAL_ANSWER_CONFIRM' && (
        <CbtDialogModal
          open
          variant="warning"
          title="Ada Jawaban Belum Lengkap"
          description="Beberapa soal Benar/Salah, Menjodohkan, atau Isian Multi-Kosong baru terisi sebagian. Pastikan semua sub-poin sudah diisi, atau tetap lanjutkan jika sudah yakin."
          detailText={`Soal #${examDialog.items[0].no}: ${examDialog.items[0].reason}`}
          issueItems={examDialog.items}
          onSelectIssue={(idx) => setCurrentIdx(idx)}
          cancelLabel="Periksa & Lengkapi"
          confirmLabel="Tetap Lanjutkan"
          onConfirm={() => proceedAfterPartialConfirm(examDialog.nextAction)}
          onClose={() => setExamDialog(null)}
        />
      )}

      {examDialog?.kind === 'PGK_INVALID' && (
        <CbtDialogModal
          open
          variant="danger"
          title="Pilihan Ganda Kompleks Belum Valid"
          description="Beberapa soal Pilihan Ganda Kompleks hanya memilih 1 opsi atau memilih semua opsi. Pilih minimal 2 opsi dan tidak boleh semua opsi sebelum mengumpulkan ujian."
          detailText={`Soal #${examDialog.items[0].no}: ${examDialog.items[0].reason}`}
          issueItems={examDialog.items}
          onSelectIssue={(idx) => setCurrentIdx(idx)}
          confirmLabel={`Perbaiki Soal #${examDialog.items[0].no}`}
          onConfirm={() => {
            setCurrentIdx(examDialog.items[0].idx);
            setExamDialog(null);
          }}
          onClose={() => setExamDialog(null)}
        />
      )}

      {examDialog?.kind === 'TEXT_INVALID' && (
        <CbtDialogModal
          open
          variant="danger"
          title="Jawaban Teks Perlu Diperbaiki"
          description="Sistem mendeteksi jawaban Isian Singkat atau Esai yang terlihat asal-asalan atau tanpa makna. Mohon perbaiki terlebih dahulu sebelum mengumpulkan ujian."
          detailText={`Soal #${examDialog.items[0].no}: ${examDialog.items[0].reason}`}
          issueItems={examDialog.items}
          onSelectIssue={(idx) => setCurrentIdx(idx)}
          confirmLabel={`Perbaiki Soal #${examDialog.items[0].no}`}
          onConfirm={() => {
            setCurrentIdx(examDialog.items[0].idx);
            setExamDialog(null);
          }}
          onClose={() => setExamDialog(null)}
        />
      )}

      {examDialog?.kind === 'SHORT_ESSAY_CONFIRM' && (
        <CbtDialogModal
          open
          variant="warning"
          title="Jawaban Esai Masih Terlalu Singkat"
          description="Beberapa soal esai belum memenuhi batas minimal karakter yang disarankan. Anda dapat melengkapi jawaban terlebih dahulu atau tetap melanjutkan ke konfirmasi."
          issueItems={examDialog.items}
          onSelectIssue={(idx) => setCurrentIdx(idx)}
          cancelLabel="Periksa Kembali"
          confirmLabel="Lanjut ke Konfirmasi"
          onConfirm={() => openFinalStepForAction(examDialog.nextAction)}
          onClose={() => setExamDialog(null)}
        />
      )}

      {examDialog?.kind === 'ADVANCE_SECTION_CONFIRM' && (() => {
        const secQuestions = activeSectionIndices
          .map((idx) => questions[idx])
          .filter((q): q is ExamQuestion => Boolean(q));
        const secAnswered = secQuestions.filter((q) => isQuestionAnswered(q)).length;
        const secUnanswered = Math.max(0, secQuestions.length - secAnswered);
        const secFlagged = secQuestions.filter((q) => Boolean(flags[q.id])).length;
        return (
          <CbtDialogModal
            open
            variant="warning"
            title="Pindah ke Tipe Soal Berikutnya?"
            description={`Setelah pindah${
              examDialog.nextSectionType
                ? ` ke bagian ${CBT_QUESTION_TYPE_LABELS[examDialog.nextSectionType]}`
                : ' ke bagian berikutnya'
            }, Anda TIDAK dapat kembali ke bagian soal ini. Sisa waktu bagian ini (${formatTimer(
              effectiveRemainingSec
            )}) akan ditambahkan ke bagian berikutnya.`}
            stats={[
              { label: 'Total Bagian Ini', value: secQuestions.length, tone: 'slate' },
              { label: 'Dijawab', value: secAnswered, tone: 'emerald' },
              {
                label: 'Belum Dijawab',
                value: secUnanswered,
                tone: secUnanswered > 0 ? 'rose' : 'slate',
              },
              {
                label: 'Ragu-ragu',
                value: secFlagged,
                tone: secFlagged > 0 ? 'amber' : 'slate',
              },
            ]}
            cancelLabel="Periksa Kembali"
            confirmLabel="Ya, Pindah Sekarang"
            loading={advancingSection}
            onConfirm={() => {
              setExamDialog(null);
              void executeAdvanceSection();
            }}
            onClose={() => setExamDialog(null)}
          />
        );
      })()}

      {examDialog?.kind === 'SUBMIT_CONFIRM' && (
        <CbtDialogModal
          open
          variant={questions.length - answeredCount > 0 ? 'warning' : 'confirm'}
          title="Konfirmasi Pengumpulan Ujian"
          description={
            questions.length - answeredCount > 0
              ? `Masih ada ${questions.length - answeredCount} soal yang belum dijawab. Setelah dikumpulkan, jawaban tidak dapat diubah lagi.`
              : 'Seluruh soal sudah dijawab. Pastikan Anda sudah yakin sebelum mengumpulkan ujian.'
          }
          stats={[
            { label: 'Total Soal', value: questions.length, tone: 'slate' },
            { label: 'Dijawab', value: answeredCount, tone: 'emerald' },
            {
              label: 'Belum Dijawab',
              value: Math.max(0, questions.length - answeredCount),
              tone: questions.length - answeredCount > 0 ? 'rose' : 'slate',
            },
            {
              label: 'Ragu-ragu',
              value: Object.values(flags).filter(Boolean).length,
              tone: Object.values(flags).some(Boolean) ? 'amber' : 'slate',
            },
          ]}
          cancelLabel="Periksa Kembali"
          confirmLabel="Ya, Kumpulkan Sekarang"
          loading={submitting}
          onConfirm={() => {
            setExamDialog(null);
            void handleAutoSubmit();
          }}
          onClose={() => setExamDialog(null)}
        />
      )}
      </div>
    </>
  );
}
