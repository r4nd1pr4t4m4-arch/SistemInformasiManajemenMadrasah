'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import {
  AlertTriangle,
  Bell,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Flag,
  LayoutGrid,
  Loader2,
  Lock,
  PenTool,
  RefreshCw,
  Send,
  ShieldAlert,
  SunMedium,
  Trash2,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import {
  CBT_QUESTION_TYPE_LABELS,
  type CbtAttemptSectionState,
  type CbtQuestionType,
  type CbtTimingMode,
} from '@/lib/cbt/types';
import type { PublicCbtStudentProfile } from '@/lib/cbt/crypto';
import { prepareRichTextHtmlForRender } from '@/lib/security/rich-text';
import { ARABIC_TEXT_CLASS, hasArabicText } from '@/lib/text/arabic';
import { useToast } from '@/components/providers/toast-provider';
import {
  CbtMobileKeyboardButton,
  CbtMobileKeyboardDrawer,
  useIsMobileViewport,
} from '@/components/cbt/cbt-mobile-keyboard';
import { CbtClozeRenderer } from '@/components/cbt/cbt-cloze-renderer';
import { CbtTrueFalseTable } from '@/components/cbt/cbt-true-false-table';
import { CbtMatchingBoard } from '@/components/cbt/cbt-matching-board';
import { CbtStudentAvatar } from '@/components/cbt/cbt-student-avatar';
import {
  CbtExamAppBlockedScreen,
  extractExamAppBlockInfo,
  type ExamAppBlockInfo,
} from '@/components/cbt/cbt-exam-app-blocked-view';
import { validateExamPinInput } from '@/lib/cbt/student-dashboard-helpers';
import {
  CbtExamCanvasModal,
  CbtExamDialogs,
  CbtExamNavigatorDrawer,
  CbtExamSecurityOverlays,
  CbtExamZoomModal,
  CbtRunnerResumePinGate,
} from '@/components/cbt/cbt-exam-modals';
import { extractClozeBlanksFromOptions } from '@/lib/domain/cbt';
import { getStudentExamTheme } from '@/lib/cbt/exam-theme';
import { resolveCbtMediaUrl } from '@/lib/cbt/media-url';
import { isValidUuid } from '@/lib/cbt/dashboard-helpers';
import {
  buildExamLoginRedirectUrl,
  computeExamProgress,
  FONT_SIZE_CLASSES,
  formatTimer,
  getPartialAnswerIssue,
  getQuestionPgkIssue,
  getQuestionTextQualityIssue,
  getScopedQuestionsWithIndices,
  getShortEssaysInScope,
  MATH_SYMBOLS,
  readExamDisplayPrefs,
  readOfflineQueue,
  resolveActiveSectionEntry,
  resolveAttemptApiError,
  RICH_TEXT_SAFE_CLASSES,
  shouldDropOfflineQueueItem,
  shouldTriggerFiveMinuteWarning,
  writeExamFontLevel,
  writeExamSepiaMode,
  writeOfflineQueue,
  type BroadcastNotif,
  type ExamDialogState,
  type ExamQuestion,
  type OfflineQueueItem,
} from '@/lib/cbt/exam-runner-helpers';

interface CbtExamRunnerClientProps {
  examId: string;
  initialStudent: PublicCbtStudentProfile;
}

export function CbtExamRunnerClient({
  examId,
  initialStudent,
}: CbtExamRunnerClientProps) {
  const router = useRouter();
  const isValidExamId = isValidUuid(examId);

  const [loading, setLoading] = useState(isValidExamId);
  const [reloadNonce, setReloadNonce] = useState(0);
  const [fatalError, setFatalError] = useState<string | null>(
    isValidExamId ? null : 'ID ujian tidak valid.'
  );
  const [retryableFatalError, setRetryableFatalError] = useState(false);
  const [examAppBlocked, setExamAppBlocked] = useState<ExamAppBlockInfo | null>(null);

  // Gerbang verifikasi ulang PIN saat akses langsung /cbt/ujian/[examId] tanpa cookie gate
  const [resumePinGate, setResumePinGate] = useState<{
    examTitle: string;
    subjectName: string | null;
  } | null>(null);
  const [resumePinInput, setResumePinInput] = useState('');
  const [resumePinError, setResumePinError] = useState<string | null>(null);
  const [resumePinErrorNonce, setResumePinErrorNonce] = useState(0);
  const [verifyingResumePin, setVerifyingResumePin] = useState(false);
  const verifyingResumePinRef = useRef(false);

  const [attemptId, setAttemptId] = useState<string | null>(null);
  const [examTitle, setExamTitle] = useState('Ujian CBT');
  const [examSubjectName, setExamSubjectName] = useState<string | null>(null);
  const [examDurationMinutes, setExamDurationMinutes] = useState<number>(60);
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
  const [savingState, setSavingState] = useState<'IDLE' | 'SAVING' | 'SAVED' | 'ERROR'>('IDLE');
  const [submitting, setSubmitting] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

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
  const toast = useToast();

  // UI & Modals
  const [isDesktop, setIsDesktop] = useState(false);
  const [navOpen, setNavOpen] = useState(false);
  const [zoomImg, setZoomImg] = useState<string | null>(null);
  const [notifs, setNotifs] = useState<BroadcastNotif[]>([]);
  const [dismissedNotifs, setDismissedNotifs] = useState<Set<string>>(new Set());
  const [showCanvasFor, setShowCanvasFor] = useState<string | null>(null);
  const isMobileViewport = useIsMobileViewport();
  const [mobileKbdOpen, setMobileKbdOpen] = useState(false);
  const [activeMobileBlank, setActiveMobileBlank] = useState<{ id: string; label: string } | null>(
    null
  );
  const [examDialog, setExamDialog] = useState<ExamDialogState>(null);

  // Profil & Watermark langsung terisi dari Server Gate
  const [studentProfile, setStudentProfile] = useState<{
    studentId?: string | null;
    fullName: string;
    avatarUrl?: string | null;
    participantNumber?: string | null;
  }>(() => ({
    studentId: initialStudent.studentId,
    fullName: initialStudent.fullName || initialStudent.username || 'Peserta CBT',
    avatarUrl: initialStudent.avatarUrl,
    participantNumber: initialStudent.participantNumber || initialStudent.username || null,
  }));
  const [studentWatermark, setStudentWatermark] = useState<string>(() =>
    [
      initialStudent.fullName?.trim(),
      initialStudent.participantNumber?.trim() || initialStudent.username?.trim(),
    ]
      .filter(Boolean)
      .join(' · ')
  );
  const [screenProtected, setScreenProtected] = useState<boolean>(false);

  // Offline Queue, Font Size, Sepia, & Time Warning Banner
  const [isOnline, setIsOnline] = useState(true);
  const [offlineQueueCount, setOfflineQueueCount] = useState(0);
  const [syncingQueue, setSyncingQueue] = useState(false);
  const [fontLevel, setFontLevel] = useState<number>(1);
  const [sepiaMode, setSepiaMode] = useState<boolean>(false);
  const [timeWarningBanner, setTimeWarningBanner] = useState<string | null>(null);

  // Refs agar callback async/event listener selalu mengakses state terbaru tanpa stale closure
  const mountedRef = useRef(true);
  const attemptIdRef = useRef<string | null>(null);
  const answersRef = useRef<Record<string, Record<string, unknown>>>({});
  const flagsRef = useRef<Record<string, boolean>>({});
  const canvasDataUrlsRef = useRef<Record<string, string>>({});
  const questionsRef = useRef<ExamQuestion[]>([]);
  const violationCountRef = useRef(0);
  const maxViolationsRef = useRef(3);
  const lockedOutRef = useRef(false);
  const submittingRef = useRef(false);
  const advancingSectionRef = useRef(false);
  const flushingQueueRef = useRef(false);
  const sectionSyncInFlightRef = useRef(false);
  const sessionRedirectingRef = useRef(false);
  const activeSectionTypeRef = useRef<CbtQuestionType | null>(null);
  const timingModeRef = useRef<CbtTimingMode>('GLOBAL');
  const effectiveRemainingSecRef = useRef(3600);
  const autoSubmitTriggeredRef = useRef(false);
  const sectionExpiryTriggeredForRef = useRef<string | null>(null);
  const lastViolationAtRef = useRef(0);
  const hasEnteredFullscreenRef = useRef(false);
  const shieldTimerRef = useRef<number | null>(null);
  const warned5mRef = useRef(false);
  const warned1mRef = useRef(false);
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

  useEffect(() => {
    mountedRef.current = true;
    const timersRef = debounceTimersRef;
    return () => {
      mountedRef.current = false;
      for (const tid of Object.values(timersRef.current)) {
        window.clearTimeout(tid);
      }
      timersRef.current = {};
      if (shieldTimerRef.current) {
        window.clearTimeout(shieldTimerRef.current);
        shieldTimerRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    attemptIdRef.current = attemptId;
  }, [attemptId]);
  useEffect(() => {
    answersRef.current = answers;
  }, [answers]);
  useEffect(() => {
    flagsRef.current = flags;
  }, [flags]);
  useEffect(() => {
    canvasDataUrlsRef.current = canvasDataUrls;
  }, [canvasDataUrls]);
  useEffect(() => {
    questionsRef.current = questions;
  }, [questions]);
  useEffect(() => {
    violationCountRef.current = violationCount;
  }, [violationCount]);
  useEffect(() => {
    maxViolationsRef.current = maxViolations;
  }, [maxViolations]);
  useEffect(() => {
    lockedOutRef.current = lockedOut;
  }, [lockedOut]);
  useEffect(() => {
    submittingRef.current = submitting;
  }, [submitting]);
  useEffect(() => {
    advancingSectionRef.current = advancingSection;
  }, [advancingSection]);
  useEffect(() => {
    timingModeRef.current = timingMode;
  }, [timingMode]);

  const activeSection = useMemo(
    () => resolveActiveSectionEntry(timingMode, sectionState),
    [timingMode, sectionState]
  );
  const isLastSection =
    timingMode !== 'PER_TYPE' ||
    !sectionState ||
    sectionState.current_index >= sectionState.sections.length - 1;
  const effectiveRemainingSec =
    timingMode === 'PER_TYPE' && sectionRemainingSec !== null
      ? sectionRemainingSec
      : remainingSec;

  useEffect(() => {
    effectiveRemainingSecRef.current = effectiveRemainingSec;
  }, [effectiveRemainingSec]);

  const closeAllTransientOverlays = useCallback(() => {
    setZoomImg(null);
    setShowCanvasFor(null);
    setExamDialog(null);
    setMobileKbdOpen(false);
    setActiveMobileBlank(null);
    if (typeof window !== 'undefined' && window.innerWidth < 1024) {
      setNavOpen(false);
    }
  }, []);

  const persistPendingIntoOfflineQueue = useCallback((targetAttemptId: string | null) => {
    if (!targetAttemptId) return;
    const entries = Object.entries(pendingPayloadsRef.current);
    if (entries.length === 0) return;

    const currentQueue = readOfflineQueue(targetAttemptId);
    for (const [qid, pending] of entries) {
      if (debounceTimersRef.current[qid]) {
        window.clearTimeout(debounceTimersRef.current[qid]);
        delete debounceTimersRef.current[qid];
      }
      delete pendingPayloadsRef.current[qid];
      currentQueue[qid] = {
        answer_json: pending.answerJson,
        is_flagged: pending.isFlagged ?? Boolean(flagsRef.current[qid]),
        essay_canvas_url:
          pending.canvasUrl !== undefined
            ? pending.canvasUrl
            : canvasDataUrlsRef.current[qid] ?? null,
        client_answered_at: pending.clientAnsweredAt || new Date().toISOString(),
      };
    }
    writeOfflineQueue(targetAttemptId, currentQueue);
    if (mountedRef.current) {
      setOfflineQueueCount(Object.keys(currentQueue).length);
    }
  }, []);

  const redirectToExpiredLogin = useCallback(() => {
    if (sessionRedirectingRef.current) return;
    sessionRedirectingRef.current = true;
    persistPendingIntoOfflineQueue(attemptIdRef.current);
    closeAllTransientOverlays();
    const safeNext = isValidUuid(examId) ? `/cbt/ujian/${examId}` : '/cbt';
    router.replace(buildExamLoginRedirectUrl(safeNext, true));
  }, [closeAllTransientOverlays, examId, persistPendingIntoOfflineQueue, router]);

  const handleTerminalAttemptState = useCallback(
    (
      status: number,
      payload?: {
        code?: string;
        error?: string;
        detectedVersion?: string | null;
        minVersion?: string;
        downloadUrl?: string | null;
        mirrorUrl?: string | null;
        locked?: boolean;
        disqualified?: boolean;
        submitted?: boolean;
        attemptId?: string;
        status?: string;
      } | null
    ): boolean => {
      const appBlock = extractExamAppBlockInfo(status, payload, { midExam: true });
      if (appBlock) {
        closeAllTransientOverlays();
        setExamAppBlocked(appBlock);
        lockedOutRef.current = true;
        return true;
      }
      const resolution = resolveAttemptApiError(status, payload);
      if (resolution.kind === 'UNAUTHORIZED') {
        redirectToExpiredLogin();
        return true;
      }
      if (resolution.kind === 'DISQUALIFIED' || resolution.kind === 'LOCKED') {
        closeAllTransientOverlays();
        setFatalError(resolution.message);
        setRetryableFatalError(false);
        setLockedOut(true);
        lockedOutRef.current = true;
        return true;
      }
      if (resolution.kind === 'SUBMITTED') {
        closeAllTransientOverlays();
        const targetId = resolution.attemptId || attemptIdRef.current;
        if (targetId) {
          router.replace(`/cbt/hasil/${targetId}`);
        } else {
          router.replace('/cbt');
        }
        return true;
      }
      return false;
    },
    [closeAllTransientOverlays, redirectToExpiredLogin, router]
  );

  // Muat preferensi tampilan & deteksi breakpoint desktop (lg >= 1024px)
  useEffect(() => {
    const id = window.setTimeout(() => {
      const prefs = readExamDisplayPrefs();
      setFontLevel(prefs.fontLevel);
      setSepiaMode(prefs.sepiaMode);
      setIsOnline(window.navigator.onLine);
      const desktopMatch = window.matchMedia('(min-width: 1024px)').matches;
      setIsDesktop(desktopMatch);
      if (desktopMatch) setNavOpen(true);
    }, 0);

    const mqDesktop = window.matchMedia('(min-width: 1024px)');
    const onMqChange = (e: MediaQueryListEvent) => {
      setIsDesktop(e.matches);
      if (!e.matches) {
        // Saat resize dari desktop ke mobile, tutup sidebar agar tidak mendadak memblokir layar
        setNavOpen(false);
      }
    };
    const onBaseOnline = () => setIsOnline(true);
    const onBaseOffline = () => setIsOnline(false);
    mqDesktop.addEventListener('change', onMqChange);
    window.addEventListener('online', onBaseOnline);
    window.addEventListener('offline', onBaseOffline);
    return () => {
      window.clearTimeout(id);
      mqDesktop.removeEventListener('change', onMqChange);
      window.removeEventListener('online', onBaseOnline);
      window.removeEventListener('offline', onBaseOffline);
    };
  }, []);

  function changeFontLevel(delta: number) {
    setFontLevel((prev) => {
      const next = Math.max(0, Math.min(FONT_SIZE_CLASSES.length - 1, prev + delta));
      writeExamFontLevel(next);
      return next;
    });
  }

  function toggleSepiaMode() {
    setSepiaMode((prev) => {
      const next = !prev;
      writeExamSepiaMode(next);
      return next;
    });
  }

  const examTheme = useMemo(
    () => getStudentExamTheme(attemptId ? `${attemptId}:${examId}` : examId),
    [attemptId, examId]
  );

  const showAntiCheatNotice = useCallback(
    (msg: string) => {
      toast.warning(msg);
    },
    [toast]
  );

  type AttemptInitPayload = {
    ok?: boolean;
    error?: string;
    locked?: boolean;
    disqualified?: boolean;
    submitted?: boolean;
    attemptId?: string;
    requirePin?: boolean;
    isResume?: boolean;
    requireStartFromDashboard?: boolean;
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
      duration_minutes?: number;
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

  const applyLoadedAttemptPayload = useCallback((json: AttemptInitPayload) => {
    if (!json.attempt) return;

    setResumePinGate(null);
    setResumePinInput('');
    setResumePinError(null);
    setAttemptId(json.attempt.id);
    setExamTitle(json.exam?.title || 'Ujian CBT');
    setExamSubjectName(json.exam?.subject_name ?? null);
    if (typeof json.exam?.duration_minutes === 'number' && json.exam.duration_minutes > 0) {
      setExamDurationMinutes(json.exam.duration_minutes);
    }

    if (json.student) {
      const wmParts = [
        json.student.full_name?.trim(),
        json.student.participant_number?.trim() || json.student.username?.trim(),
      ].filter(Boolean);
      setStudentWatermark(wmParts.join(' · '));
      setStudentProfile({
        studentId: json.student.student_id ?? null,
        fullName:
          json.student.full_name?.trim() || json.student.username?.trim() || 'Peserta CBT',
        avatarUrl: json.student.avatar_url ?? null,
        participantNumber:
          json.student.participant_number?.trim() || json.student.username?.trim() || null,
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
    } else if (loadedQuestions.length > 0) {
      setCurrentIdx(0);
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
  }, []);

  // Init / Resume Attempt
  useEffect(() => {
    if (!isValidExamId) return;
    let active = true;
    const controller = new AbortController();

    async function initAttempt() {
      setLoading(true);
      setFatalError(null);
      setRetryableFatalError(false);
      setResumePinGate(null);
      try {
        const res = await fetch('/api/cbt/student/attempt', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ exam_id: examId, source: 'direct_url' }),
          signal: controller.signal,
        });

        const json = (await res.json().catch(() => null)) as AttemptInitPayload | null;

        if (!active || controller.signal.aborted) return;

        if (res.status === 401) {
          redirectToExpiredLogin();
          return;
        }
        const initialAppBlock = extractExamAppBlockInfo(res.status, json, { midExam: false });
        if (initialAppBlock) {
          setExamAppBlocked(initialAppBlock);
          lockedOutRef.current = true;
          return;
        }
        if (json?.submitted && json?.attemptId) {
          router.replace(`/cbt/hasil/${json.attemptId}`);
          return;
        }
        if (json?.requireStartFromDashboard) {
          router.replace('/cbt');
          return;
        }
        if (json?.requirePin) {
          setExamTitle(json.exam?.title || 'Ujian CBT');
          setExamSubjectName(json.exam?.subject_name ?? null);
          setResumePinGate({
            examTitle: json.exam?.title || 'Ujian CBT',
            subjectName: json.exam?.subject_name ?? null,
          });
          setResumePinInput('');
          setResumePinError(null);
          return;
        }
        if (json?.locked || json?.disqualified) {
          setLockedOut(true);
          setFatalError(
            json.error ||
              'Akses ujian terkunci. Silakan hubungi Pengawas Ruang.'
          );
          return;
        }
        if (!res.ok || !json?.attempt) {
          const resolved = resolveAttemptApiError(
            res.status,
            json,
            'Tidak dapat memuat sesi ujian.'
          );
          setFatalError(resolved.message);
          setRetryableFatalError(resolved.kind === 'RETRYABLE');
          return;
        }

        applyLoadedAttemptPayload(json);
      } catch (err) {
        if (!active || (err instanceof Error && err.name === 'AbortError')) return;
        setFatalError('Gagal terhubung ke server. Periksa koneksi jaringan Anda lalu coba ulang.');
        setRetryableFatalError(true);
      } finally {
        if (active && !controller.signal.aborted) {
          setLoading(false);
        }
      }
    }

    void initAttempt();
    return () => {
      active = false;
      controller.abort();
    };
  }, [applyLoadedAttemptPayload, examId, isValidExamId, redirectToExpiredLogin, reloadNonce, router]);

  const submitResumePin = useCallback(
    async (rawPin: string) => {
      if (!resumePinGate || verifyingResumePinRef.current) return;
      const validation = validateExamPinInput(rawPin);
      if (!validation.valid) {
        setResumePinError(validation.error);
        setResumePinErrorNonce((n) => n + 1);
        return;
      }

      verifyingResumePinRef.current = true;
      setVerifyingResumePin(true);
      setResumePinError(null);

      try {
        const res = await fetch('/api/cbt/student/attempt', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            exam_id: examId,
            pin: validation.normalizedPin,
            source: 'direct_url',
          }),
        });

        const json = (await res.json().catch(() => null)) as AttemptInitPayload | null;
        if (!mountedRef.current) return;

        if (res.status === 401) {
          redirectToExpiredLogin();
          return;
        }
        const resumeAppBlock = extractExamAppBlockInfo(res.status, json, { midExam: false });
        if (resumeAppBlock) {
          setResumePinGate(null);
          setExamAppBlocked(resumeAppBlock);
          lockedOutRef.current = true;
          return;
        }
        if (json?.submitted && json?.attemptId) {
          router.replace(`/cbt/hasil/${json.attemptId}`);
          return;
        }
        if (json?.requireStartFromDashboard) {
          router.replace('/cbt');
          return;
        }
        if (json?.locked || json?.disqualified) {
          setResumePinGate(null);
          setLockedOut(true);
          setFatalError(
            json.error ||
              'Akses ujian terkunci. Silakan hubungi Pengawas Ruang.'
          );
          return;
        }
        if (!res.ok || !json?.attempt) {
          setResumePinError(json?.error || 'PIN sesi ujian tidak sesuai. Silakan coba lagi.');
          setResumePinErrorNonce((n) => n + 1);
          return;
        }

        applyLoadedAttemptPayload(json);
      } catch {
        if (!mountedRef.current) return;
        setResumePinError('Gagal terhubung ke server. Periksa koneksi internet Anda lalu coba lagi.');
        setResumePinErrorNonce((n) => n + 1);
      } finally {
        verifyingResumePinRef.current = false;
        if (mountedRef.current) {
          setVerifyingResumePin(false);
        }
      }
    },
    [applyLoadedAttemptPayload, examId, redirectToExpiredLogin, resumePinGate, router]
  );

  const handleSubmitResumePin = useCallback(
    (e: FormEvent) => {
      e.preventDefault();
      void submitResumePin(resumePinInput);
    },
    [resumePinInput, submitResumePin]
  );

  // Unified Mutex Flush: menguras pending debounced payload + localStorage offlineQueue tanpa kehilangan data
  const flushPendingAndOfflineAnswers = useCallback(async () => {
    const activeAttemptId = attemptIdRef.current;
    if (
      !activeAttemptId ||
      lockedOutRef.current ||
      sessionRedirectingRef.current ||
      flushingQueueRef.current
    ) {
      return;
    }
    if (typeof window !== 'undefined' && !window.navigator.onLine) {
      setIsOnline(false);
      persistPendingIntoOfflineQueue(activeAttemptId);
      return;
    }

    flushingQueueRef.current = true;
    setSyncingQueue(true);

    try {
      // Pindahkan seluruh payload tertunda ke antrean lokal terlebih dahulu agar aman bila gagal di tengah jalan
      persistPendingIntoOfflineQueue(activeAttemptId);

      const snapshotQueue = readOfflineQueue(activeAttemptId);
      const entries = Object.entries(snapshotQueue);
      if (entries.length === 0) {
        if (mountedRef.current) setOfflineQueueCount(0);
        return;
      }

      const processedToDrop = new Set<string>();
      for (const [qid, queued] of entries) {
        if (lockedOutRef.current || sessionRedirectingRef.current) break;
        try {
          const r = await fetch('/api/cbt/student/attempt', {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              action: 'SAVE_ANSWER',
              attempt_id: activeAttemptId,
              question_id: qid,
              answer_json: queued.answer_json,
              is_flagged: queued.is_flagged,
              essay_canvas_url: queued.essay_canvas_url,
              client_answered_at: queued.client_answered_at || new Date().toISOString(),
            }),
          });
          const json = (await r.json().catch(() => null)) as {
            ok?: boolean;
            status?: string;
            error?: string;
            locked?: boolean;
            disqualified?: boolean;
            submitted?: boolean;
            attemptId?: string;
          } | null;

          if (r.status === 401) {
            redirectToExpiredLogin();
            break;
          }
          if (handleTerminalAttemptState(r.status, json)) {
            break;
          }
          if (shouldDropOfflineQueueItem(r.status, json)) {
            processedToDrop.add(qid);
          }
        } catch {
          // Pertahankan dalam antrean offline
        }
      }

      // Re-read antrean terbaru agar write selama network await tidak tertimpa
      const latestQueue = readOfflineQueue(activeAttemptId);
      for (const qid of processedToDrop) {
        if (
          latestQueue[qid]?.client_answered_at === snapshotQueue[qid]?.client_answered_at
        ) {
          delete latestQueue[qid];
        }
      }
      writeOfflineQueue(activeAttemptId, latestQueue);
      if (mountedRef.current) {
        const remCount = Object.keys(latestQueue).length;
        setOfflineQueueCount(remCount);
        if (remCount === 0 && !sessionRedirectingRef.current && !lockedOutRef.current) {
          setSavingState('SAVED');
        }
      }
    } finally {
      flushingQueueRef.current = false;
      if (mountedRef.current) setSyncingQueue(false);
    }
  }, [handleTerminalAttemptState, persistPendingIntoOfflineQueue, redirectToExpiredLogin]);

  // Sinkronisasi heartbeat langsung (saat pergantian bagian otomatis atau interval 20 detik)
  const syncHeartbeatNow = useCallback(async () => {
    const activeAttemptId = attemptIdRef.current;
    if (
      !activeAttemptId ||
      lockedOutRef.current ||
      sessionRedirectingRef.current ||
      sectionSyncInFlightRef.current
    ) {
      return;
    }
    sectionSyncInFlightRef.current = true;
    try {
      await flushPendingAndOfflineAnswers();
      if (lockedOutRef.current || sessionRedirectingRef.current) return;

      const res = await fetch('/api/cbt/student/attempt', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'HEARTBEAT', attempt_id: activeAttemptId }),
      });
      const json = (await res.json().catch(() => null)) as {
        ok?: boolean;
        error?: string;
        locked?: boolean;
        disqualified?: boolean;
        submitted?: boolean;
        attemptId?: string;
        status?: string;
        remaining_seconds?: number;
        timing_mode?: CbtTimingMode;
        section_state?: CbtAttemptSectionState | null;
        active_section_type?: CbtQuestionType | null;
        section_remaining_seconds?: number | null;
        early_action_threshold_seconds?: number;
        notifications?: BroadcastNotif[];
      } | null;

      if (!mountedRef.current) return;
      if (handleTerminalAttemptState(res.status, json)) return;
      if (!res.ok || !json) return;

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
          setActiveMobileBlank(null);
          setMobileKbdOpen(false);
          setTimeWarningBanner(
            `Waktu bagian sebelumnya berakhir. Anda berpindah otomatis ke tipe soal: ${CBT_QUESTION_TYPE_LABELS[nextType]}.`
          );
          const firstIdx = questionsRef.current.findIndex((q) => q.question_type === nextType);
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
      // Abaikan gangguan jaringan sementara
    } finally {
      sectionSyncInFlightRef.current = false;
    }
  }, [flushPendingAndOfflineAnswers, handleTerminalAttemptState]);

  // Final Submit (otomatis maupun manual)
  const handleAutoSubmit = useCallback(async () => {
    const activeAttemptId = attemptIdRef.current;
    if (
      !activeAttemptId ||
      submittingRef.current ||
      lockedOutRef.current ||
      sessionRedirectingRef.current
    ) {
      return;
    }
    submittingRef.current = true;
    setSubmitting(true);
    setActionError(null);
    try {
      await flushPendingAndOfflineAnswers();
      if (lockedOutRef.current || sessionRedirectingRef.current) return;

      const res = await fetch('/api/cbt/student/attempt', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ attempt_id: activeAttemptId }),
      });
      const json = (await res.json().catch(() => null)) as {
        ok?: boolean;
        error?: string;
        locked?: boolean;
        disqualified?: boolean;
        submitted?: boolean;
        attemptId?: string;
      } | null;

      if (!mountedRef.current) return;
      if (handleTerminalAttemptState(res.status, json)) return;

      if (res.ok) {
        closeAllTransientOverlays();
        router.replace(`/cbt/hasil/${activeAttemptId}`);
        return;
      }

      setExamDialog(null);
      setActionError(
        json?.error || 'Gagal mengumpulkan jawaban ujian. Periksa koneksi lalu coba kembali.'
      );
    } catch {
      if (mountedRef.current) {
        setExamDialog(null);
        setActionError('Gagal terhubung ke server saat mengumpulkan ujian. Coba beberapa saat lagi.');
      }
    } finally {
      submittingRef.current = false;
      if (mountedRef.current) setSubmitting(false);
    }
  }, [closeAllTransientOverlays, flushPendingAndOfflineAnswers, handleTerminalAttemptState, router]);

  // Timer Countdown 1s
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

  // Anti-Cheat Violation Reporter (menggunakan ref agar listener tidak re-attach setiap pelanggaran)
  const reportViolation = useCallback(
    async (
      eventType: 'TAB_SWITCH' | 'FULLSCREEN_EXIT' | 'PORTRAIT_VIOLATION',
      detail: string,
      warningText: string
    ) => {
      const activeAttemptId = attemptIdRef.current;
      if (!activeAttemptId || lockedOutRef.current || sessionRedirectingRef.current) return;
      const now = Date.now();
      if (now - lastViolationAtRef.current < 3000) return;
      lastViolationAtRef.current = now;

      try {
        const res = await fetch('/api/cbt/student/attempt', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'LOG_VIOLATION',
            attempt_id: activeAttemptId,
            event_type: eventType,
            detail,
          }),
        });
        const json = (await res.json().catch(() => null)) as {
          violation_count?: number;
          max_violations?: number;
          locked?: boolean;
          disqualified?: boolean;
          submitted?: boolean;
          attemptId?: string;
          status?: string;
          error?: string;
        } | null;

        if (!mountedRef.current) return;
        if (res.status === 401) {
          redirectToExpiredLogin();
          return;
        }
        if (json?.status === 'SUBMITTED' || json?.status === 'GRADED') {
          handleTerminalAttemptState(res.status, json);
          return;
        }

        const count = json?.violation_count ?? violationCountRef.current + 1;
        setViolationCount(count);
        if (json?.disqualified) {
          closeAllTransientOverlays();
          setFatalError(
            'Anda telah didiskualifikasi karena melebihi batas maksimal buka kunci (Unlock 3x). Hubungi Pengawas.'
          );
          setRetryableFatalError(false);
          setLockedOut(true);
        } else if (json?.locked) {
          closeAllTransientOverlays();
          setFatalError(
            'Akses ujian Anda terkunci karena batas pelanggaran tercapai. Silakan lapor kepada Pengawas Ruang untuk membuka kunci (Unlock).'
          );
          setRetryableFatalError(false);
          setLockedOut(true);
        } else {
          setMobileKbdOpen(false);
          setWarningOverlay(
            `Peringatan Pelanggaran (${count}/${
              json?.max_violations ?? maxViolationsRef.current
            }): ${warningText}`
          );
        }
      } catch {
        // ignore network hiccup
      }
    },
    [closeAllTransientOverlays, handleTerminalAttemptState, redirectToExpiredLogin]
  );

  // Anti-Cheat: Deteksi Pindah Tab & Kehilangan Fokus Jendela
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

  // Anti-Cheat: Wajib Layar Penuh (Fullscreen)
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
        setMobileKbdOpen(false);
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

  // Anti-Cheat: Blokir Klik Kanan, Copy/Cut/Paste, & Shortcut DevTools/Copy (tanpa duplikasi PrintScreen/Ctrl+P)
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
      if (e.key === 'F12') {
        e.preventDefault();
        showAntiCheatNotice('Developer Tools dinonaktifkan selama ujian.');
        return;
      }
      if (ctrlOrMeta && e.shiftKey && ['i', 'j', 'c'].includes(key)) {
        e.preventDefault();
        showAntiCheatNotice('Developer Tools dinonaktifkan selama ujian.');
        return;
      }
      if (ctrlOrMeta && ['c', 'v', 'x', 'u', 's', 'a'].includes(key)) {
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

  // Anti-Screenshot Berlapis (keydown capture tunggal tanpa duplikasi keyup)
  useEffect(() => {
    if (!attemptId || lockedOut) return;

    const triggerTemporaryShield = (detail: string) => {
      setScreenProtected(true);
      setMobileKbdOpen(false);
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
      if (mobilePortrait) setMobileKbdOpen(false);
    };
    check();
    window.addEventListener('resize', check);
    window.addEventListener('orientationchange', check);
    const screenOri = window.screen?.orientation;
    screenOri?.addEventListener?.('change', check);
    return () => {
      window.removeEventListener('resize', check);
      window.removeEventListener('orientationchange', check);
      screenOri?.removeEventListener?.('change', check);
    };
  }, [enablePortraitLock]);

  const activeSectionIndices = useMemo(() => {
    if (timingMode !== 'PER_TYPE' || !activeSection) {
      return questions.map((_, idx) => idx);
    }
    return questions
      .map((q, idx) => (q.question_type === activeSection.type ? idx : -1))
      .filter((idx) => idx >= 0);
  }, [questions, timingMode, activeSection]);

  const posInActiveSection = activeSectionIndices.indexOf(currentIdx);

  // Peringatan otomatis sisa waktu 5 menit & 1 menit terakhir (menggunakan durasi aktual ujian)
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
    if (
      shouldTriggerFiveMinuteWarning({
        effectiveRemainingSec,
        timingMode,
        activeSectionBaseSec: activeSection?.base_duration_seconds,
        examDurationMinutes,
        alreadyWarned5m: warned5mRef.current,
      })
    ) {
      warned5mRef.current = true;
      const id = window.setTimeout(() => {
        setTimeWarningBanner(
          `Pengingat: Waktu ${labelTarget} tersisa 5 menit lagi. Periksa kembali jawaban dan soal yang ditandai Ragu-ragu.`
        );
      }, 0);
      return () => window.clearTimeout(id);
    }
  }, [
    attemptId,
    lockedOut,
    loading,
    timingMode,
    activeSection,
    examDurationMinutes,
    effectiveRemainingSec,
  ]);

  // Online/Offline listener + Retry Auto-submit/Sync saat koneksi pulih
  useEffect(() => {
    if (!attemptId) return;
    const initTimer = window.setTimeout(() => {
      const q = readOfflineQueue(attemptId);
      setOfflineQueueCount(Object.keys(q).length);
      if (window.navigator.onLine && Object.keys(q).length > 0) {
        void flushPendingAndOfflineAnswers();
      }
    }, 0);

    const onOnline = () => {
      setIsOnline(true);
      setActionError(null);
      void (async () => {
        await flushPendingAndOfflineAnswers();
        if (lockedOutRef.current || sessionRedirectingRef.current) return;
        if (effectiveRemainingSecRef.current <= 0) {
          if (timingModeRef.current === 'PER_TYPE') {
            await syncHeartbeatNow();
          } else {
            await handleAutoSubmit();
          }
        }
      })();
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
  }, [attemptId, flushPendingAndOfflineAnswers, handleAutoSubmit, syncHeartbeatNow]);

  // Peringatan beforeunload bila ada jawaban lokal belum tersinkron ke server
  useEffect(() => {
    if (!attemptId) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (
        submittingRef.current ||
        lockedOutRef.current ||
        sessionRedirectingRef.current
      ) {
        return;
      }
      const hasPending =
        offlineQueueCount > 0 || Object.keys(pendingPayloadsRef.current).length > 0;
      if (hasPending) {
        persistPendingIntoOfflineQueue(attemptId);
        e.preventDefault();
        e.returnValue = '';
      }
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [attemptId, offlineQueueCount, persistPendingIntoOfflineQueue]);

  // Autosave Helper (immediate atau debounced, membaca latest refs untuk flags/canvas)
  const saveAnswer = useCallback(
    async (
      questionId: string,
      answerJson: Record<string, unknown>,
      isFlagged?: boolean,
      canvasUrl?: string | null,
      debounceMs = 0
    ) => {
      const activeAttemptId = attemptIdRef.current;
      if (lockedOutRef.current || submittingRef.current || sessionRedirectingRef.current) {
        return;
      }
      if (timingModeRef.current === 'PER_TYPE' && activeSectionTypeRef.current) {
        const targetQ = questionsRef.current.find((item) => item.id === questionId);
        if (targetQ && targetQ.question_type !== activeSectionTypeRef.current) {
          return;
        }
      }

      setAnswers((prev) => ({ ...prev, [questionId]: answerJson }));
      answersRef.current = { ...answersRef.current, [questionId]: answerJson };

      if (typeof isFlagged === 'boolean') {
        setFlags((prev) => ({ ...prev, [questionId]: isFlagged }));
        flagsRef.current = { ...flagsRef.current, [questionId]: isFlagged };
      }

      if (canvasUrl !== undefined) {
        setCanvasDataUrls((prev) => {
          const next = { ...prev };
          if (canvasUrl) next[questionId] = canvasUrl;
          else delete next[questionId];
          canvasDataUrlsRef.current = next;
          return next;
        });
      }

      if (!activeAttemptId) return;

      const clientAnsweredAt = new Date().toISOString();

      const executePatch = async () => {
        delete pendingPayloadsRef.current[questionId];
        if (lockedOutRef.current || sessionRedirectingRef.current) return;

        const payload: OfflineQueueItem = {
          answer_json: answerJson,
          is_flagged:
            typeof isFlagged === 'boolean'
              ? isFlagged
              : Boolean(flagsRef.current[questionId]),
          essay_canvas_url:
            canvasUrl !== undefined
              ? canvasUrl
              : canvasDataUrlsRef.current[questionId] ?? null,
          client_answered_at: clientAnsweredAt,
        };

        const enqueueOffline = () => {
          const q = readOfflineQueue(activeAttemptId);
          q[questionId] = payload;
          writeOfflineQueue(activeAttemptId, q);
          if (mountedRef.current) {
            setOfflineQueueCount(Object.keys(q).length);
            setSavingState('IDLE');
          }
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
              attempt_id: activeAttemptId,
              question_id: questionId,
              answer_json: payload.answer_json,
              is_flagged: payload.is_flagged,
              essay_canvas_url: payload.essay_canvas_url,
              client_answered_at: payload.client_answered_at,
            }),
          });
          const json = (await res.json().catch(() => null)) as {
            ok?: boolean;
            error?: string;
            locked?: boolean;
            disqualified?: boolean;
            submitted?: boolean;
            attemptId?: string;
            status?: string;
          } | null;

          if (!mountedRef.current) return;

          if (res.status === 401) {
            enqueueOffline();
            redirectToExpiredLogin();
            return;
          }
          if (handleTerminalAttemptState(res.status, json)) {
            return;
          }
          if (res.status === 429 || res.status >= 500) {
            enqueueOffline();
            return;
          }
          if (!res.ok || json?.ok === false) {
            setSavingState('ERROR');
            setActionError(json?.error || 'Jawaban belum tersimpan. Periksa status bagian soal.');
            if (res.status === 409) {
              void syncHeartbeatNow();
            }
            return;
          }

          setActionError(null);
          const q = readOfflineQueue(activeAttemptId);
          if (q[questionId]) {
            delete q[questionId];
            writeOfflineQueue(activeAttemptId, q);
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
    [handleTerminalAttemptState, redirectToExpiredLogin, syncHeartbeatNow]
  );

  const currentQ = questions[currentIdx] || null;
  const currentAns = useMemo(
    () => (currentQ ? answers[currentQ.id] || {} : {}),
    [currentQ, answers]
  );

  // Navigasi soal terpusat (menjaga konsistensi mobile keyboard, active blank, dan mobile drawer)
  const goToQuestion = useCallback(
    (nextIdx: number) => {
      if (questionsRef.current.length === 0) return;
      const clamped = Math.max(0, Math.min(questionsRef.current.length - 1, nextIdx));
      const targetQ = questionsRef.current[clamped];
      if (!targetQ) return;
      if (
        timingModeRef.current === 'PER_TYPE' &&
        activeSectionTypeRef.current &&
        targetQ.question_type !== activeSectionTypeRef.current
      ) {
        return;
      }

      setCurrentIdx(clamped);
      setActiveMobileBlank(null);
      if (targetQ.question_type !== 'ISIAN_SINGKAT' && targetQ.question_type !== 'ESAI') {
        setMobileKbdOpen(false);
      }
      if (!isDesktop) {
        setNavOpen(false);
      }
    },
    [isDesktop]
  );

  const progressStats = useMemo(
    () => computeExamProgress(questions, answers, flags, canvasDataUrls),
    [questions, answers, flags, canvasDataUrls]
  );

  const renderedStemHtml = useMemo(() => {
    if (!currentQ) return '';
    return prepareRichTextHtmlForRender(currentQ.content_html, 'block', {
      proxyExternalMedia: true,
    });
  }, [currentQ]);

  const renderedOptionsHtml = useMemo(() => {
    const map: Record<string, string> = {};
    if (
      !currentQ ||
      (currentQ.question_type !== 'PG' && currentQ.question_type !== 'PG_KOMPLEKS') ||
      !Array.isArray(currentQ.options_json)
    ) {
      return map;
    }
    for (const opt of currentQ.options_json as Array<{ id: string; text?: string }>) {
      if (opt?.id && opt.text) {
        map[opt.id] = prepareRichTextHtmlForRender(opt.text, 'inline', {
          proxyExternalMedia: true,
        });
      }
    }
    return map;
  }, [currentQ]);

  const currentClozeBlanks = useMemo(
    () =>
      currentQ?.question_type === 'ISIAN_SINGKAT'
        ? extractClozeBlanksFromOptions(currentQ.options_json)
        : [],
    [currentQ]
  );

  const currentBlankValues = (currentAns.blanks || {}) as Record<string, string>;
  const currentTargetBlank =
    currentClozeBlanks.length > 0
      ? currentClozeBlanks.find((b) => b.id === activeMobileBlank?.id) || currentClozeBlanks[0]
      : null;

  const currentTextQualityIssue = useMemo(
    () => (currentQ ? getQuestionTextQualityIssue(currentQ, answers, examSubjectName) : null),
    [currentQ, answers, examSubjectName]
  );
  const currentPgkIssue = useMemo(
    () => (currentQ ? getQuestionPgkIssue(currentQ, answers) : null),
    [currentQ, answers]
  );

  function openFinalStepForAction(action: 'ADVANCE_SECTION' | 'SUBMIT') {
    setMobileKbdOpen(false);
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
    const scoped = getScopedQuestionsWithIndices(
      questions,
      timingMode,
      activeSection?.type ?? null
    );
    const shortEssays = getShortEssaysInScope(scoped, answers, canvasDataUrls);
    if (shortEssays.length > 0) {
      setMobileKbdOpen(false);
      setExamDialog({ kind: 'SHORT_ESSAY_CONFIRM', items: shortEssays, nextAction: action });
      return;
    }
    openFinalStepForAction(action);
  }

  function runSectionValidation(action: 'ADVANCE_SECTION' | 'SUBMIT') {
    setMobileKbdOpen(false);
    if (effectiveRemainingSec >= earlyActionThresholdSec) {
      setExamDialog({
        kind: action === 'ADVANCE_SECTION' ? 'ADVANCE_TOO_EARLY' : 'SUBMIT_TOO_EARLY',
      });
      return;
    }

    const scoped = getScopedQuestionsWithIndices(
      questions,
      timingMode,
      activeSection?.type ?? null
    );

    const invalidPgkAnswers = scoped
      .map(({ q, idx, no }) => ({ idx, no, reason: getQuestionPgkIssue(q, answers) }))
      .filter((item): item is { idx: number; no: number; reason: string } => Boolean(item.reason));

    if (invalidPgkAnswers.length > 0) {
      const nums = invalidPgkAnswers.map((x) => `#${x.no}`).join(', ');
      goToQuestion(invalidPgkAnswers[0].idx);
      showAntiCheatNotice(
        `Perbaiki pilihan Pilihan Ganda Kompleks pada soal ${nums} sebelum melanjutkan.`
      );
      setExamDialog({ kind: 'PGK_INVALID', items: invalidPgkAnswers });
      return;
    }

    const invalidAnswers = scoped
      .map(({ q, idx, no }) => ({
        idx,
        no,
        reason: getQuestionTextQualityIssue(q, answers, examSubjectName),
      }))
      .filter((item): item is { idx: number; no: number; reason: string } => Boolean(item.reason));

    if (invalidAnswers.length > 0) {
      const nums = invalidAnswers.map((x) => `#${x.no}`).join(', ');
      goToQuestion(invalidAnswers[0].idx);
      showAntiCheatNotice(
        `Perbaiki jawaban asal-asalan pada soal ${nums} sebelum melanjutkan.`
      );
      setExamDialog({ kind: 'TEXT_INVALID', items: invalidAnswers });
      return;
    }

    const partialIssues = scoped
      .map(({ q, idx, no }) => ({ idx, no, reason: getPartialAnswerIssue(q, answers) }))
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
    const activeAttemptId = attemptIdRef.current;
    if (
      !activeAttemptId ||
      advancingSectionRef.current ||
      lockedOutRef.current ||
      sessionRedirectingRef.current
    ) {
      return;
    }
    advancingSectionRef.current = true;
    setAdvancingSection(true);
    setActionError(null);
    try {
      await flushPendingAndOfflineAnswers();
      if (lockedOutRef.current || sessionRedirectingRef.current) return;

      const res = await fetch('/api/cbt/student/attempt', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'ADVANCE_SECTION', attempt_id: activeAttemptId }),
      });
      const json = (await res.json().catch(() => null)) as {
        ok?: boolean;
        error?: string;
        locked?: boolean;
        disqualified?: boolean;
        submitted?: boolean;
        attemptId?: string;
        remaining_seconds?: number;
        section_state?: CbtAttemptSectionState;
        active_section_type?: CbtQuestionType | null;
        section_remaining_seconds?: number;
        early_action_threshold_seconds?: number;
      } | null;

      if (!mountedRef.current) return;
      if (handleTerminalAttemptState(res.status, json)) return;

      if (!res.ok || !json?.section_state) {
        setExamDialog(null);
        setActionError(json?.error || 'Gagal berpindah ke tipe soal berikutnya.');
        return;
      }

      setExamDialog(null);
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
      setActiveMobileBlank(null);
      setMobileKbdOpen(false);

      if (nextType) {
        const firstIdx = questionsRef.current.findIndex((q) => q.question_type === nextType);
        if (firstIdx >= 0) setCurrentIdx(firstIdx);
        showAntiCheatNotice(
          `Berpindah ke bagian ${CBT_QUESTION_TYPE_LABELS[nextType]}. Sisa waktu sebelumnya otomatis ditambahkan ke sisa waktu ujian.`
        );
      }
    } catch {
      if (mountedRef.current) {
        setExamDialog(null);
        setActionError('Gagal terhubung ke server saat berpindah tipe soal.');
      }
    } finally {
      advancingSectionRef.current = false;
      if (mountedRef.current) setAdvancingSection(false);
    }
  }

  function handleFinishClick() {
    if (submittingRef.current || advancingSectionRef.current || lockedOutRef.current) return;
    if (timingMode === 'PER_TYPE' && !isLastSection) {
      runSectionValidation('ADVANCE_SECTION');
      return;
    }
    runSectionValidation('SUBMIT');
  }

  if (loading) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center gap-3 p-6 text-slate-500">
        <Loader2 className="w-7 h-7 animate-spin text-emerald-600" />
        <p className="text-xs font-semibold">Menyiapkan lembar ujian CBT...</p>
      </div>
    );
  }

  if (examAppBlocked) {
    return <CbtExamAppBlockedScreen info={examAppBlocked} />;
  }

  if (lockedOut || fatalError) {
    return (
      <div className="min-h-screen flex items-center justify-center p-4 sm:p-6 bg-slate-50">
        <div
          className={`bg-white rounded-3xl border shadow-sm max-w-md w-full p-6 text-center space-y-4 ${
            lockedOut ? 'border-rose-200' : 'border-amber-200'
          }`}
        >
          <div
            className={`w-12 h-12 rounded-2xl flex items-center justify-center mx-auto ${
              lockedOut ? 'bg-rose-50 text-rose-600' : 'bg-amber-50 text-amber-600'
            }`}
          >
            {lockedOut ? <ShieldAlert className="w-6 h-6" /> : <AlertTriangle className="w-6 h-6" />}
          </div>
          <h1 className="text-base font-extrabold text-slate-900">
            {lockedOut ? 'Sesi Ujian Terkunci' : 'Tidak Dapat Membuka Ujian'}
          </h1>
          <p className="text-xs text-slate-600 leading-relaxed">
            {fatalError ||
              'Batas pelanggaran perpindahan tab telah tercapai. Silakan lapor kepada Pengawas Ruang untuk membuka kunci (Unlock).'}
          </p>
          <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
            {retryableFatalError && isValidExamId && !lockedOut && (
              <button
                type="button"
                onClick={() => setReloadNonce((n) => n + 1)}
                className="min-h-[40px] px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold inline-flex items-center gap-1.5"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                Coba Muat Ulang
              </button>
            )}
            <button
              type="button"
              onClick={() => router.replace('/cbt')}
              className="min-h-[40px] px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold"
            >
              Kembali ke Dashboard CBT
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (resumePinGate) {
    return (
      <CbtRunnerResumePinGate
        examTitle={resumePinGate.examTitle}
        subjectName={resumePinGate.subjectName}
        headerBgClass={examTheme.headerBg}
        headerSubTextClass={examTheme.headerSubText}
        studentProfile={studentProfile}
        pinInput={resumePinInput}
        pinError={resumePinError}
        pinErrorNonce={resumePinErrorNonce}
        verifying={verifyingResumePin}
        isOnline={isOnline}
        onPinInputChange={(value) => {
          setResumePinInput(value);
          if (value.length > 0 && resumePinError) setResumePinError(null);
        }}
        onCompletePin={(code) => void submitResumePin(code)}
        onAutoResetPin={() => setResumePinInput('')}
        onSubmit={handleSubmitResumePin}
        onBackToDashboard={() => router.replace('/cbt')}
      />
    );
  }

  const visibleNotifs = notifs.filter((n) => !dismissedNotifs.has(n.id));
  const isOverlayBlockingKeyboard = Boolean(
    zoomImg ||
      showCanvasFor ||
      examDialog ||
      needsFullscreen ||
      warningOverlay ||
      isPortraitWarning ||
      screenProtected
  );

  return (
    <>
      {/* Blokir total tampilan soal saat Ctrl+P / Print-to-PDF */}
      <div className="hidden print:flex min-h-screen items-center justify-center p-10 text-center bg-white text-slate-900">
        <div className="max-w-md space-y-2 border border-slate-300 rounded-2xl p-6">
          <p className="text-base font-extrabold">Pencetakan Halaman Ujian Diblokir</p>
          <p className="text-xs text-slate-600">
            Halaman soal CBT dilindungi oleh sistem anti-tangkap layar dan tidak dapat dicetak atau
            disimpan sebagai PDF.
          </p>
        </div>
      </div>

      <div
        className={`min-h-screen print:hidden overflow-x-clip ${
          sepiaMode ? 'bg-[#f4ebd4]' : examTheme.pageBg
        } flex flex-col select-none transition-colors relative`}
      >
        {/* Watermark Identitas Peserta Tipis */}
        {studentWatermark && (
          <div
            aria-hidden="true"
            className="pointer-events-none select-none fixed inset-0 z-20 overflow-hidden opacity-[0.055]"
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

        {/* Sticky Exam Header */}
        <header
          className={`sticky top-0 z-30 ${examTheme.headerBg} text-white px-3 sm:px-4 py-2.5 sm:py-3 shadow-sm`}
        >
          <div className="max-w-6xl mx-auto flex flex-wrap items-center justify-between gap-2 sm:gap-3">
            <div className="min-w-0 flex-1 flex items-center gap-2.5">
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
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2 min-w-0">
                  <p className="text-sm font-extrabold truncate">{examTitle}</p>
                  <span
                    className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold shrink-0 ${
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
                    <span className="hidden sm:inline">
                      {!isOnline
                        ? `Offline${offlineQueueCount > 0 ? ` (${offlineQueueCount})` : ''}`
                        : syncingQueue
                        ? 'Sinkronisasi...'
                        : offlineQueueCount > 0
                        ? `Antrean (${offlineQueueCount})`
                        : 'Online'}
                    </span>
                    <span className="sm:hidden">
                      {!isOnline
                        ? offlineQueueCount > 0
                          ? `Off (${offlineQueueCount})`
                          : 'Off'
                        : offlineQueueCount > 0
                        ? `${offlineQueueCount}`
                        : 'On'}
                    </span>
                  </span>
                </div>
                <p aria-live="polite" className={`text-[11px] truncate ${examTheme.headerSubText}`}>
                  Soal {questions.length > 0 ? currentIdx + 1 : 0}/{questions.length} · Dijawab{' '}
                  {progressStats.answered}/{progressStats.total}
                  {!isOnline && ' · Tersimpan Lokal'}
                  {isOnline && savingState === 'SAVING' && ' · Menyimpan...'}
                  {isOnline && savingState === 'SAVED' && ' · Tersimpan'}
                  {isOnline && savingState === 'ERROR' && ' · Gagal Simpan'}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-1.5 sm:gap-2 shrink-0 flex-wrap justify-end">
              {/* Kontrol Ukuran Font */}
              <div className="inline-flex items-center rounded-xl bg-white/15 border border-white/20 overflow-hidden">
                <button
                  type="button"
                  disabled={fontLevel <= 0}
                  onClick={() => changeFontLevel(-1)}
                  aria-label="Perkecil ukuran huruf"
                  className="min-h-[36px] px-2.5 text-[11px] font-extrabold text-white hover:bg-white/15 disabled:opacity-35 transition"
                  title="Perkecil ukuran huruf"
                >
                  A-
                </button>
                <button
                  type="button"
                  disabled={fontLevel >= FONT_SIZE_CLASSES.length - 1}
                  onClick={() => changeFontLevel(1)}
                  aria-label="Perbesar ukuran huruf"
                  className="min-h-[36px] px-2.5 text-[11px] font-extrabold text-white hover:bg-white/15 border-l border-white/20 disabled:opacity-35 transition"
                  title="Perbesar ukuran huruf"
                >
                  A+
                </button>
              </div>

              {/* Mode Sepia */}
              <button
                type="button"
                onClick={toggleSepiaMode}
                aria-pressed={sepiaMode}
                aria-label="Mode nyaman mata Sepia"
                className={`min-h-[36px] px-2.5 py-1.5 rounded-xl text-[11px] font-bold inline-flex items-center gap-1 border transition ${
                  sepiaMode
                    ? 'bg-amber-300 border-amber-200 text-amber-950'
                    : 'bg-white/15 border-white/20 text-white hover:bg-white/25'
                }`}
                title="Mode nyaman mata (Sepia)"
              >
                <SunMedium className="w-3.5 h-3.5" />
                <span className="hidden md:inline">Sepia</span>
              </button>

              {/* Timer */}
              <div
                className={`min-h-[36px] px-3 py-1.5 rounded-xl font-mono tabular-nums text-xs sm:text-sm font-extrabold inline-flex items-center gap-1.5 ${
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
                <Clock className="w-4 h-4 shrink-0" />
                {timingMode === 'PER_TYPE' && activeSection && (
                  <span className="hidden sm:inline font-sans text-[11px] font-bold opacity-90">
                    Bagian {sectionState ? sectionState.current_index + 1 : 1}/
                    {sectionState ? sectionState.sections.length : 1}:
                  </span>
                )}
                {formatTimer(effectiveRemainingSec)}
              </div>

              {/* Toggle Navigator Soal */}
              <button
                type="button"
                onClick={() => setNavOpen((v) => !v)}
                aria-expanded={navOpen}
                aria-label="Tampilkan atau sembunyikan daftar soal"
                className={`min-h-[36px] px-2.5 py-1.5 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 transition ${
                  navOpen ? 'bg-white text-slate-900' : 'bg-white/15 hover:bg-white/25 text-white'
                }`}
                title="Tampilkan / Sembunyikan Daftar Soal"
              >
                <LayoutGrid className="w-4 h-4" />
                <span className="hidden sm:inline">Daftar Soal</span>
              </button>

              {/* Tombol Lanjut / Selesai */}
              <button
                type="button"
                disabled={submitting || advancingSection || questions.length === 0}
                onClick={handleFinishClick}
                className="min-h-[36px] px-3.5 py-1.5 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 text-xs font-extrabold inline-flex items-center gap-1.5 disabled:opacity-50"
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

        {/* Strip Progres Bagian Tipe Soal (Mode PER_TYPE) */}
        {timingMode === 'PER_TYPE' && sectionState && (
          <div className="bg-indigo-950 text-indigo-100 border-b border-indigo-800/80 px-3 sm:px-4 py-2">
            <div className="max-w-6xl mx-auto flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 text-[11px]">
              <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar sm:flex-wrap pb-0.5 sm:pb-0">
                {sectionState.sections.map((sec, sIdx) => {
                  const isActive = sIdx === sectionState.current_index;
                  const isDone = sIdx < sectionState.current_index;
                  return (
                    <span
                      key={sec.type}
                      className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full font-semibold shrink-0 ${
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
              <span className="text-indigo-200 font-medium shrink-0">
                Total sisa waktu sesi:{' '}
                <strong className="font-mono tabular-nums">{formatTimer(remainingSec)}</strong>
              </span>
            </div>
          </div>
        )}

        {/* Action Error Banner (terpisah dari Time Warning) */}
        {actionError && (
          <div className="max-w-6xl w-full mx-auto px-3 sm:px-4 pt-3">
            <div
              role="alert"
              className="rounded-xl border border-rose-300 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-900 font-medium flex items-center justify-between gap-2 shadow-xs"
            >
              <div className="flex items-center gap-2 min-w-0">
                <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
                <span className="break-words">{actionError}</span>
              </div>
              <button
                type="button"
                aria-label="Tutup pesan galat"
                onClick={() => setActionError(null)}
                className="min-h-[32px] min-w-[32px] inline-flex items-center justify-center rounded-lg text-rose-700 hover:bg-rose-100 shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>
        )}

        {/* Banner Peringatan Waktu 5 Menit & 1 Menit Terakhir */}
        {timeWarningBanner && (
          <div className="max-w-6xl w-full mx-auto px-3 sm:px-4 pt-3">
            <div
              role="status"
              className={`rounded-xl border px-3.5 py-2.5 text-xs flex items-center justify-between gap-2 shadow-xs ${
                effectiveRemainingSec <= 60
                  ? 'border-rose-300 bg-rose-50 text-rose-900 font-semibold'
                  : 'border-amber-300 bg-amber-50 text-amber-950 font-medium'
              }`}
            >
              <div className="flex items-center gap-2 min-w-0">
                <Clock
                  className={`w-4 h-4 shrink-0 ${
                    effectiveRemainingSec <= 60 ? 'text-rose-600 animate-pulse' : 'text-amber-600'
                  }`}
                />
                <span>{timeWarningBanner}</span>
              </div>
              <button
                type="button"
                aria-label="Tutup pengingat waktu"
                onClick={() => setTimeWarningBanner(null)}
                className="min-h-[32px] min-w-[32px] inline-flex items-center justify-center rounded-lg text-slate-500 hover:bg-black/5 shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>
        )}

        {/* Broadcast Notifications from Pengawas */}
        {visibleNotifs.length > 0 && (
          <div className="max-w-6xl w-full mx-auto px-3 sm:px-4 pt-3 space-y-2">
            {visibleNotifs.map((n) => (
              <div
                key={n.id}
                role="status"
                className="rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-950 flex items-center justify-between gap-2 shadow-xs"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <Bell className="w-4 h-4 text-amber-600 shrink-0" />
                  <span className="break-words">
                    <strong>Pesan dari {n.sender_name}:</strong> {n.message}
                  </span>
                </div>
                <button
                  type="button"
                  aria-label="Tutup pesan pengawas"
                  onClick={() => setDismissedNotifs((prev) => new Set(prev).add(n.id))}
                  className="min-h-[32px] min-w-[32px] inline-flex items-center justify-center rounded-lg text-amber-700 hover:bg-amber-100 shrink-0"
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
              navOpen && isDesktop ? 'lg:col-span-9' : 'lg:col-span-12 max-w-4xl mx-auto w-full'
            } ${
              sepiaMode ? 'bg-[#fbf6ea] border-[#e4d7ba]' : 'bg-white border-slate-200'
            } min-w-0 rounded-2xl border ${
              examTheme.cardTopBorder
            } p-4 sm:p-6 flex flex-col justify-between gap-6 shadow-xs transition-colors`}
          >
            {questions.length === 0 ? (
              <div className="py-12 text-center space-y-3">
                <AlertTriangle className="w-10 h-10 text-amber-500 mx-auto" />
                <p className="text-sm font-bold text-slate-800">
                  Belum ada soal yang tersedia pada ujian ini.
                </p>
                <button
                  type="button"
                  onClick={() => router.replace('/cbt')}
                  className="min-h-[40px] px-4 py-2 rounded-xl bg-slate-900 text-white text-xs font-bold"
                >
                  Kembali ke Dashboard CBT
                </button>
              </div>
            ) : currentQ ? (
              <div className="space-y-4 min-w-0">
                <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-200/70">
                  <div className="flex items-center gap-2">
                    <span
                      className={`px-2.5 py-1 rounded-lg ${examTheme.badgeBg} text-xs font-extrabold tabular-nums`}
                    >
                      Nomor {currentIdx + 1}
                    </span>
                    <span className="px-2.5 py-1 rounded-lg bg-slate-100 text-slate-700 text-[11px] font-bold">
                      {CBT_QUESTION_TYPE_LABELS[currentQ.question_type]}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      aria-pressed={Boolean(flags[currentQ.id])}
                      onClick={() => {
                        const nextFlag = !flags[currentQ.id];
                        void saveAnswer(currentQ.id, currentAns, nextFlag);
                      }}
                      className={`min-h-[36px] px-3 py-1.5 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 transition ${
                        flags[currentQ.id]
                          ? 'bg-amber-400 text-slate-950 shadow-2xs'
                          : 'bg-white border border-slate-200 text-slate-600 hover:bg-slate-50'
                      }`}
                    >
                      <Flag className="w-3.5 h-3.5" />
                      Ragu-ragu
                    </button>
                  </div>
                </div>

                {/* Stem */}
                {!(currentQ.question_type === 'ISIAN_SINGKAT' && currentClozeBlanks.length > 0) && (
                  <div
                    className={`${FONT_SIZE_CLASSES[fontLevel]} ${RICH_TEXT_SAFE_CLASSES} text-slate-900 leading-relaxed`}
                    dangerouslySetInnerHTML={{ __html: renderedStemHtml }}
                  />
                )}

                {/* Media Image + Zoom */}
                {currentQ.media_url && (
                  <div>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={resolveCbtMediaUrl(currentQ.media_url, 'IMAGE')}
                      alt={`Gambar soal nomor ${currentIdx + 1}`}
                      onClick={() => {
                        setMobileKbdOpen(false);
                        setZoomImg(resolveCbtMediaUrl(currentQ.media_url, 'IMAGE'));
                      }}
                      className="max-h-72 max-w-full rounded-xl border border-slate-200 object-contain cursor-zoom-in"
                    />
                    <p className="text-[10px] text-slate-400 mt-1">
                      Ketuk gambar untuk memperbesar
                    </p>
                  </div>
                )}

                {/* Audio Player */}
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
                        Kuota pemutaran audio untuk soal ini sudah habis ({currentQ.max_audio_plays}
                        x).
                      </p>
                    ) : (
                      <audio
                        key={currentQ.id}
                        controls
                        preload="metadata"
                        controlsList="nodownload"
                        src={resolveCbtMediaUrl(currentQ.audio_url, 'AUDIO')}
                        className="w-full"
                        onEnded={() => {
                          const activeAttemptId = attemptIdRef.current;
                          if (
                            Number(currentQ.max_audio_plays ?? 0) <= 0 ||
                            !activeAttemptId ||
                            lockedOutRef.current ||
                            sessionRedirectingRef.current
                          ) {
                            return;
                          }
                          const nextCount = (audioPlayCounts[currentQ.id] || 0) + 1;
                          setAudioPlayCounts((prev) => ({ ...prev, [currentQ.id]: nextCount }));
                          void fetch('/api/cbt/student/attempt', {
                            method: 'PATCH',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({
                              action: 'SAVE_ANSWER',
                              attempt_id: activeAttemptId,
                              question_id: currentQ.id,
                              answer_json: answersRef.current[currentQ.id] || {},
                              is_flagged: Boolean(flagsRef.current[currentQ.id]),
                              essay_canvas_url: canvasDataUrlsRef.current[currentQ.id] ?? null,
                              audio_play_count: nextCount,
                            }),
                          })
                            .then(async (res) => {
                              if (res.status === 401) {
                                redirectToExpiredLogin();
                                return;
                              }
                              const json = (await res.json().catch(() => null)) as {
                                locked?: boolean;
                                disqualified?: boolean;
                                submitted?: boolean;
                                attemptId?: string;
                                status?: string;
                                error?: string;
                              } | null;
                              if (json) handleTerminalAttemptState(res.status, json);
                            })
                            .catch(() => {});
                        }}
                      />
                    )}
                  </div>
                )}

                {/* PG */}
                {currentQ.question_type === 'PG' && Array.isArray(currentQ.options_json) && (
                  <div className="space-y-2.5 pt-2" role="radiogroup" aria-label="Pilihan jawaban">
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
                          role="radio"
                          aria-checked={selected}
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
                            className={`w-7 h-7 rounded-full text-xs font-extrabold flex items-center justify-center shrink-0 mt-0.5 ${
                              selected ? examTheme.optionBadgeSelected : 'bg-slate-100 text-slate-600'
                            }`}
                          >
                            {displayLetter}
                          </span>
                          <div className="flex-1 min-w-0 space-y-2">
                            {opt.text && (
                              <div
                                className={`prose max-w-none ${RICH_TEXT_SAFE_CLASSES} ${FONT_SIZE_CLASSES[fontLevel]}`}
                                dangerouslySetInnerHTML={{
                                  __html: renderedOptionsHtml[opt.id] || '',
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
                                  setMobileKbdOpen(false);
                                  setZoomImg(resolveCbtMediaUrl(opt.imageUrl, 'IMAGE') || null);
                                }}
                                className="max-h-40 max-w-full rounded-lg border border-slate-200 object-contain cursor-zoom-in"
                              />
                            )}
                            {opt.audioUrl && (
                              <div onClick={(e) => e.stopPropagation()}>
                                <audio
                                  controls
                                  preload="metadata"
                                  controlsList="nodownload"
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

                {/* PG_KOMPLEKS */}
                {currentQ.question_type === 'PG_KOMPLEKS' && Array.isArray(currentQ.options_json) && (
                  <div className="space-y-2.5 pt-2">
                    {(() => {
                      const opts = currentQ.options_json as Array<{
                        id: string;
                        text: string;
                        imageUrl?: string | null;
                        audioUrl?: string | null;
                      }>;
                      const chosenList = Array.isArray(currentAns.selectedOptionIds)
                        ? (currentAns.selectedOptionIds as string[])
                        : [];
                      return (
                        <>
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <p className="text-xs text-slate-600">
                              Pilih <strong>minimal 2 jawaban</strong> yang benar (tidak diperbolehkan
                              memilih hanya 1 opsi atau semua opsi):
                            </p>
                            <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 text-[11px] font-bold tabular-nums shrink-0">
                              Dipilih: {chosenList.length} dari {opts.length} opsi
                            </span>
                          </div>
                          {currentPgkIssue && (
                            <div className="flex items-start gap-2 rounded-xl border border-rose-300 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-800">
                              <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                              <span>{currentPgkIssue}</span>
                            </div>
                          )}
                          {opts.map((opt) => {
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
                                      ? Array.from(new Set([...chosenList, opt.id]))
                                      : chosenList.filter((x) => x !== opt.id);
                                    void saveAnswer(currentQ.id, { selectedOptionIds: next });
                                  }}
                                  className="mt-1 w-4 h-4 rounded text-emerald-600 shrink-0"
                                />
                                <div className="flex-1 min-w-0 space-y-2">
                                  {opt.text && (
                                    <div
                                      className={`prose max-w-none ${RICH_TEXT_SAFE_CLASSES} ${FONT_SIZE_CLASSES[fontLevel]}`}
                                      dangerouslySetInnerHTML={{
                                        __html: renderedOptionsHtml[opt.id] || '',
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
                                        setMobileKbdOpen(false);
                                        setZoomImg(resolveCbtMediaUrl(opt.imageUrl, 'IMAGE') || null);
                                      }}
                                      className="max-h-40 max-w-full rounded-lg border border-slate-200 object-contain cursor-zoom-in"
                                    />
                                  )}
                                  {opt.audioUrl && (
                                    <div onClick={(e) => e.preventDefault()}>
                                      <audio
                                        controls
                                        preload="metadata"
                                        controlsList="nodownload"
                                        src={resolveCbtMediaUrl(opt.audioUrl, 'AUDIO')}
                                        className="w-full max-w-sm h-8"
                                      />
                                    </div>
                                  )}
                                </div>
                              </label>
                            );
                          })}
                        </>
                      );
                    })()}
                  </div>
                )}

                {/* BENAR_SALAH */}
                {currentQ.question_type === 'BENAR_SALAH' && Array.isArray(currentQ.options_json) && (
                  <div className="pt-2">
                    <CbtTrueFalseTable
                      key={currentQ.id}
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
                        setMobileKbdOpen(false);
                        setZoomImg(url || null);
                      }}
                      fontClass={FONT_SIZE_CLASSES[fontLevel]}
                      sepiaMode={sepiaMode}
                    />
                  </div>
                )}

                {/* MENJODOHKAN */}
                {currentQ.question_type === 'MENJODOHKAN' && Array.isArray(currentQ.options_json) && (
                  <div className="pt-2">
                    <CbtMatchingBoard
                      key={currentQ.id}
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
                        setMobileKbdOpen(false);
                        setZoomImg(url || null);
                      }}
                      fontClass={FONT_SIZE_CLASSES[fontLevel]}
                      sepiaMode={sepiaMode}
                      rightOrder={currentQ.right_order ?? null}
                    />
                  </div>
                )}

                {/* ISIAN_SINGKAT */}
                {currentQ.question_type === 'ISIAN_SINGKAT' &&
                  (currentClozeBlanks.length > 0 ? (
                    <div className="pt-1 space-y-3">
                      <CbtClozeRenderer
                        key={currentQ.id}
                        contentHtml={currentQ.content_html}
                        blanks={currentClozeBlanks}
                        values={currentBlankValues}
                        fontClass={FONT_SIZE_CLASSES[fontLevel]}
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
                        aria-invalid={Boolean(currentTextQualityIssue)}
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
                          void saveAnswer(
                            currentQ.id,
                            { text: e.target.value },
                            undefined,
                            undefined,
                            500
                          )
                        }
                        placeholder={
                          isMobileViewport
                            ? 'Ketuk di sini untuk membuka Keyboard Custom...'
                            : 'Ketik jawaban singkat Anda...'
                        }
                        dir={hasArabicText(String(currentAns.text || '')) ? 'rtl' : undefined}
                        lang={hasArabicText(String(currentAns.text || '')) ? 'ar' : undefined}
                        className={`w-full min-h-[44px] rounded-xl border px-3.5 py-2 select-text ${
                          hasArabicText(String(currentAns.text || '')) ? ARABIC_TEXT_CLASS : 'text-sm'
                        } ${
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

                {/* ESAI */}
                {currentQ.question_type === 'ESAI' && (
                  <div className="space-y-2.5 pt-2">
                    <div className="hidden md:flex flex-wrap gap-1 p-2 rounded-xl bg-slate-50 border border-slate-200">
                      {MATH_SYMBOLS.map((sym) => (
                        <button
                          key={sym}
                          type="button"
                          onClick={() => {
                            const nextText = `${String(currentAns.text || '')}${sym}`;
                            void saveAnswer(currentQ.id, { text: nextText });
                          }}
                          className="w-8 h-8 rounded-lg bg-white border border-slate-200 hover:border-emerald-400 text-xs font-bold text-slate-700"
                        >
                          {sym}
                        </button>
                      ))}
                    </div>
                    <textarea
                      rows={5}
                      readOnly={isMobileViewport}
                      inputMode={isMobileViewport ? 'none' : 'text'}
                      aria-invalid={Boolean(currentTextQualityIssue)}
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
                      onChange={(e) =>
                        void saveAnswer(
                          currentQ.id,
                          { text: e.target.value },
                          undefined,
                          undefined,
                          500
                        )
                      }
                      placeholder={
                        isMobileViewport
                          ? 'Ketuk di sini untuk membuka Keyboard Custom...'
                          : 'Tulis jawaban uraian Anda secara lengkap...'
                      }
                      dir={hasArabicText(String(currentAns.text || '')) ? 'rtl' : undefined}
                      lang={hasArabicText(String(currentAns.text || '')) ? 'ar' : undefined}
                      className={`w-full rounded-xl border px-3.5 py-2.5 select-text ${
                        hasArabicText(String(currentAns.text || '')) ? ARABIC_TEXT_CLASS : 'text-sm'
                      } ${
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
                      {(() => {
                        const charLen = String(currentAns.text || '').trim().length;
                        const minChars = currentQ.essay_min_chars;
                        const metMin = minChars > 0 && charLen >= minChars;
                        return (
                          <span className="inline-flex items-center gap-1.5">
                            <span>
                              Panjang karakter:{' '}
                              <strong className={metMin ? 'text-emerald-700' : 'text-slate-700'}>
                                {String(currentAns.text || '').length}
                              </strong>
                              {minChars > 0 && ` (Minimal ${minChars} karakter)`}
                            </span>
                            {metMin && <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />}
                          </span>
                        );
                      })()}
                      <div className="flex flex-wrap items-center gap-2">
                        <CbtMobileKeyboardButton
                          active={mobileKbdOpen}
                          onClick={() => setMobileKbdOpen((v) => !v)}
                        />
                        {enableEssayCanvas && (
                          <button
                            type="button"
                            onClick={() => {
                              setMobileKbdOpen(false);
                              setShowCanvasFor(currentQ.id);
                            }}
                            className="min-h-[36px] px-3 py-1.5 rounded-lg border border-indigo-200 bg-indigo-50 hover:bg-indigo-100 text-indigo-800 font-semibold inline-flex items-center gap-1.5"
                          >
                            <PenTool className="w-3.5 h-3.5" />
                            {canvasDataUrls[currentQ.id]
                              ? 'Ubah Corek-corek Kanvas'
                              : 'Buka Kanvas Tulisan Tangan'}
                          </button>
                        )}
                      </div>
                    </div>
                    {canvasDataUrls[currentQ.id] && (
                      <div className="p-2.5 rounded-xl border border-slate-200 bg-slate-50 inline-flex flex-col sm:flex-row items-start sm:items-center gap-2.5">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={canvasDataUrls[currentQ.id]}
                          alt="Jawaban kanvas"
                          onClick={() => setZoomImg(canvasDataUrls[currentQ.id])}
                          className="max-h-36 max-w-full rounded-lg border border-slate-200 bg-white object-contain cursor-zoom-in"
                        />
                        <button
                          type="button"
                          onClick={() => void saveAnswer(currentQ.id, currentAns, undefined, null)}
                          className="min-h-[34px] px-2.5 py-1 rounded-lg border border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-700 text-[11px] font-bold inline-flex items-center gap-1"
                        >
                          <Trash2 className="w-3.5 h-3.5" /> Hapus Kanvas
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </div>
            ) : null}

            {/* Footer Navigation */}
            {questions.length > 0 && (
              <div className="pt-4 border-t border-slate-100 flex items-center justify-between gap-2">
                <button
                  type="button"
                  disabled={posInActiveSection <= 0}
                  onClick={() => {
                    if (posInActiveSection > 0) {
                      goToQuestion(activeSectionIndices[posInActiveSection - 1]);
                    }
                  }}
                  className="min-h-[40px] px-4 py-2 rounded-xl border border-slate-200 hover:bg-slate-50 text-xs font-bold text-slate-700 inline-flex items-center gap-1.5 disabled:opacity-40"
                >
                  <ChevronLeft className="w-4 h-4" /> Sebelumnya
                </button>
                {posInActiveSection >= 0 && posInActiveSection < activeSectionIndices.length - 1 ? (
                  <button
                    type="button"
                    onClick={() => goToQuestion(activeSectionIndices[posInActiveSection + 1])}
                    className={`min-h-[40px] px-4 py-2 rounded-xl ${examTheme.primaryBtn} text-xs font-bold inline-flex items-center gap-1.5`}
                  >
                    Berikutnya <ChevronRight className="w-4 h-4" />
                  </button>
                ) : timingMode === 'PER_TYPE' && !isLastSection ? (
                  <button
                    type="button"
                    disabled={advancingSection || submitting}
                    onClick={handleFinishClick}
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
                    onClick={handleFinishClick}
                    className="min-h-[40px] px-5 py-2 rounded-xl bg-amber-500 hover:bg-amber-600 text-white text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-50"
                  >
                    {submitting ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <CheckCircle2 className="w-4 h-4" />
                    )}
                    Kumpulkan Ujian
                  </button>
                )}
              </div>
            )}
          </div>

          {/* Navigator Soal (Sticky di Desktop / Drawer Modal di Mobile) */}
          <CbtExamNavigatorDrawer
            open={navOpen}
            isDesktop={isDesktop}
            questions={questions}
            currentIdx={currentIdx}
            timingMode={timingMode}
            sectionState={sectionState}
            answers={answers}
            flags={flags}
            canvasDataUrls={canvasDataUrls}
            themeCardTopBorder={examTheme.cardTopBorder}
            onSelectQuestion={goToQuestion}
            onClose={() => setNavOpen(false)}
          />
        </main>

        {/* Security Overlays */}
        <CbtExamSecurityOverlays
          screenProtected={screenProtected}
          needsFullscreen={needsFullscreen}
          lockedOut={lockedOut}
          warningOverlay={warningOverlay}
          isPortraitWarning={isPortraitWarning}
          onEnterFullscreen={() => void handleEnterFullscreen()}
          onDismissWarning={() => setWarningOverlay(null)}
        />

        {/* Modal Zoom Gambar */}
        <CbtExamZoomModal imageUrl={zoomImg} onClose={() => setZoomImg(null)} />

        {/* Modal Kanvas Esai */}
        <CbtExamCanvasModal
          questionId={showCanvasFor}
          initialDataUrl={showCanvasFor ? canvasDataUrls[showCanvasFor] ?? null : null}
          saving={savingState === 'SAVING'}
          onSave={(qId, dataUrl) => {
            void saveAnswer(qId, answersRef.current[qId] || {}, undefined, dataUrl);
          }}
          onClose={() => setShowCanvasFor(null)}
        />

        {/* Keyboard Custom Mobile */}
        {currentQ &&
          (currentQ.question_type === 'ISIAN_SINGKAT' || currentQ.question_type === 'ESAI') && (
            <CbtMobileKeyboardDrawer
              open={isMobileViewport && mobileKbdOpen && !isOverlayBlockingKeyboard}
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

        {/* Modal Validasi & Konfirmasi */}
        <CbtExamDialogs
          examDialog={examDialog}
          timingMode={timingMode}
          effectiveRemainingSec={effectiveRemainingSec}
          earlyActionThresholdSec={earlyActionThresholdSec}
          activeSectionIndices={activeSectionIndices}
          questions={questions}
          answers={answers}
          flags={flags}
          canvasDataUrls={canvasDataUrls}
          answeredCount={progressStats.answered}
          flaggedCount={progressStats.flagged}
          advancingSection={advancingSection}
          submitting={submitting}
          onSelectQuestion={goToQuestion}
          onRetryFinish={handleFinishClick}
          onProceedAfterPartial={proceedAfterPartialConfirm}
          onOpenFinalStep={openFinalStepForAction}
          onConfirmAdvanceSection={() => void executeAdvanceSection()}
          onConfirmSubmit={() => void handleAutoSubmit()}
          onClose={() => setExamDialog(null)}
        />
      </div>
    </>
  );
}
