import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import type { SupabaseClient } from '@supabase/supabase-js';
import { apiErrorResponse } from '@/lib/security/api-error';
import { createCbtSupabaseAdminClient } from '@/lib/supabase/cbt-admin';
import { createSupabaseAdminClient, isSupabaseAdminConfigured } from '@/lib/supabase/admin';
import {
  CBT_EXAM_GATE_COOKIE,
  CBT_SESSION_COOKIE,
  clearCbtExamGateCookie,
  getCurrentCbtStudent,
  setCbtExamGateCookie,
  verifyCbtExamGateToken,
  type AuthenticatedCbtStudent,
} from '@/lib/cbt/session';
import { isEqualTokenTimingSafe } from '@/lib/cbt/crypto';
import {
  clearRateLimit,
  getRateLimitState,
  incrementRateLimit,
} from '@/lib/security/rate-limit';
import {
  advanceSectionEarly,
  buildAttemptSnapshot,
  buildInitialSectionState,
  canPerformEarlyAction,
  CBT_MAX_UNLOCK_COUNT,
  computeResumeTrimMs,
  getEarlyActionThresholdSeconds,
  shiftSectionStateDeadlines,
  syncSectionStateWithWallClock,
} from '@/lib/domain/cbt';
import { finalizeAndGradeAttempt } from '@/lib/cbt/grading';
import {
  buildExamAppBlockedPayload,
  CBT_EXAM_APP_GATE_COOKIE,
  evaluateExamAppAccess,
  isMissingExamAppColumnError,
  normalizeExamAppDownloadUrl,
  normalizeExamAppMinVersion,
  normalizeExamAppPolicy,
  resolveExamAppDownloadHref,
  type CbtExamAppEvaluation,
} from '@/lib/cbt/exam-app-guard';
import type {
  CbtAttemptSectionState,
  CbtQuestionType,
  CbtShuffleConfig,
} from '@/lib/cbt/types';

const StartSchema = z.object({
  exam_id: z.string().uuid(),
  pin: z.string().trim().max(16).optional(),
  source: z.enum(['dashboard', 'direct_url']).optional(),
});

const MAX_ESSAY_CANVAS_URL_LENGTH = 2_000_000;

function isSafeEssayCanvasUrl(raw: string | null | undefined): boolean {
  if (raw === null || raw === undefined) return true;
  const trimmed = raw.trim();
  if (!trimmed) return true;
  if (trimmed.length > MAX_ESSAY_CANVAS_URL_LENGTH) return false;
  if (/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/i.test(trimmed)) {
    return true;
  }
  if (trimmed.startsWith('/api/cbt/media/proxy?')) {
    return true;
  }
  if (trimmed.startsWith('cbt-images/') && !trimmed.includes('..')) {
    return true;
  }
  return false;
}

const PatchSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('SAVE_ANSWER'),
    attempt_id: z.string().uuid(),
    question_id: z.string().uuid(),
    answer_json: z.record(z.string(), z.unknown()),
    is_flagged: z.boolean().optional(),
    essay_canvas_url: z
      .string()
      .max(MAX_ESSAY_CANVAS_URL_LENGTH)
      .refine((val) => isSafeEssayCanvasUrl(val), {
        message: 'Format URL kanvas esai tidak valid.',
      })
      .nullable()
      .optional(),
    audio_play_count: z.number().int().min(0).max(50).optional(),
    client_answered_at: z.string().optional(),
  }),
  z.object({
    action: z.literal('ADVANCE_SECTION'),
    attempt_id: z.string().uuid(),
  }),
  z.object({
    action: z.literal('LOG_VIOLATION'),
    attempt_id: z.string().uuid(),
    event_type: z.enum(['TAB_SWITCH', 'FULLSCREEN_EXIT', 'PORTRAIT_VIOLATION']),
    detail: z.string().max(200).optional(),
  }),
  z.object({
    action: z.literal('HEARTBEAT'),
    attempt_id: z.string().uuid(),
  }),
]);

const SubmitSchema = z.object({
  attempt_id: z.string().uuid(),
});

async function checkAttemptExamAppGuard(
  request: NextRequest,
  configRow: Record<string, unknown> | null | undefined,
  examRow: Record<string, unknown> | null | undefined
): Promise<{ evalResult: CbtExamAppEvaluation; blockedResponse: NextResponse | null }> {
  const evalResult = await evaluateExamAppAccess({
    headers: request.headers,
    gateCookieValue: request.cookies.get(CBT_EXAM_APP_GATE_COOKIE)?.value ?? null,
    config: {
      requireExamApp: Boolean(configRow?.require_exam_app),
      minVersion: normalizeExamAppMinVersion(configRow?.exam_app_min_version),
      downloadUrl: resolveExamAppDownloadHref(
        configRow?.exam_app_download_url,
        configRow?.exam_app_download_object_key
      ),
      mirrorUrl: normalizeExamAppDownloadUrl(configRow?.exam_app_mirror_url),
    },
    examPolicy: normalizeExamAppPolicy(examRow?.exam_app_policy),
  });

  if (!evalResult.allowed) {
    return {
      evalResult,
      blockedResponse: NextResponse.json(buildExamAppBlockedPayload(evalResult), {
        status: 403,
        headers: { 'Cache-Control': 'no-store, private', Pragma: 'no-cache' },
      }),
    };
  }

  return { evalResult, blockedResponse: null };
}

async function persistAttemptClientApp(
  cbtDb: SupabaseClient,
  attemptId: string,
  evalResult: CbtExamAppEvaluation
): Promise<void> {
  const { error } = await cbtDb
    .from('cbt_attempts')
    .update({
      client_app_name: evalResult.clientAppName,
      client_app_version: evalResult.clientAppVersion,
    })
    .eq('id', attemptId);
  if (error && !isMissingExamAppColumnError(error)) {
    console.warn('[CBT Attempt] Gagal memperbarui metadata perangkat siswa:', error.message);
  }
}

async function applyPendingUnlockResumeIfNeeded(
  cbtDb: SupabaseClient,
  attempt: Record<string, unknown>,
  nowMs: number
): Promise<Record<string, unknown>> {
  if (!attempt.unlocked_at || attempt.resumed_at) return attempt;

  const trimMs = computeResumeTrimMs({
    unlockedAtIso: String(attempt.unlocked_at),
    resumedAtMs: nowMs,
  });
  const nextEndsAt = new Date(
    new Date(String(attempt.ends_at)).getTime() - trimMs
  ).toISOString();
  const nextSectionState = attempt.section_state_json
    ? shiftSectionStateDeadlines(
        attempt.section_state_json as CbtAttemptSectionState,
        -trimMs
      )
    : null;
  const trimSec = Math.round(trimMs / 1000);
  const nextPausedTotal = Math.max(
    0,
    Number(attempt.paused_total_seconds || 0) - trimSec
  );
  const resumedIso = new Date(nowMs).toISOString();

  await cbtDb
    .from('cbt_attempts')
    .update({
      ends_at: nextEndsAt,
      resumed_at: resumedIso,
      paused_total_seconds: nextPausedTotal,
      ...(nextSectionState ? { section_state_json: nextSectionState } : {}),
    })
    .eq('id', attempt.id as string);

  return {
    ...attempt,
    ends_at: nextEndsAt,
    resumed_at: resumedIso,
    paused_total_seconds: nextPausedTotal,
    ...(nextSectionState ? { section_state_json: nextSectionState } : {}),
  };
}

function buildTimingMetadata(
  exam: Record<string, unknown>,
  attempt: Record<string, unknown>,
  nowMs: number
) {
  const timingMode = exam.timing_mode === 'PER_TYPE' ? 'PER_TYPE' : 'GLOBAL';
  const sectionState = (attempt.section_state_json as CbtAttemptSectionState | null) ?? null;

  if (timingMode === 'PER_TYPE' && sectionState && sectionState.sections.length > 0) {
    const cur = sectionState.sections[sectionState.current_index] || null;
    const secEndsMs = cur?.ends_at ? new Date(cur.ends_at).getTime() : nowMs;
    const secRem = cur ? Math.max(0, Math.floor((secEndsMs - nowMs) / 1000)) : 0;
    const baseMins = cur
      ? cur.base_duration_seconds / 60
      : Number(exam.duration_minutes || 60);

    return {
      timing_mode: timingMode as 'PER_TYPE',
      section_state: sectionState,
      active_section_type: cur?.type ?? null,
      section_remaining_seconds: secRem,
      section_base_duration_minutes: baseMins,
      early_action_threshold_seconds: getEarlyActionThresholdSeconds(baseMins),
    };
  }

  const baseMins = Number(exam.duration_minutes || 60);
  return {
    timing_mode: 'GLOBAL' as const,
    section_state: null,
    active_section_type: null,
    section_remaining_seconds: null,
    section_base_duration_minutes: baseMins,
    early_action_threshold_seconds: getEarlyActionThresholdSeconds(baseMins),
  };
}

const NO_STORE_HEADERS = {
  'Cache-Control': 'no-store, private',
  Pragma: 'no-cache',
};

function jsonNoStore(
  body: unknown,
  init?: { status?: number; headers?: Record<string, string> }
): NextResponse {
  return NextResponse.json(body, {
    status: init?.status ?? 200,
    headers: {
      ...NO_STORE_HEADERS,
      ...(init?.headers || {}),
    },
  });
}

function hasValidExamGateCookie(
  request: NextRequest,
  student: AuthenticatedCbtStudent,
  examId: string,
  attemptId: string
): boolean {
  const raw = request.cookies.get(CBT_EXAM_GATE_COOKIE)?.value;
  const parsed = verifyCbtExamGateToken(raw);
  if (!parsed) return false;
  return (
    parsed.studentId === student.studentId &&
    parsed.examId === examId &&
    parsed.attemptId === attemptId &&
    isEqualTokenTimingSafe(parsed.sessionToken, student.sessionToken)
  );
}

async function verifyExamPinWithRateLimit(params: {
  exam: Record<string, unknown>;
  examId: string;
  studentId: string;
  providedPin: string | undefined;
  nowMs: number;
}): Promise<NextResponse | null> {
  const { exam, examId, studentId, providedPin, nowMs } = params;
  const expectedPin = typeof exam.exam_pin === 'string' ? exam.exam_pin.trim() : '';
  if (!/^\d{6}$/.test(expectedPin)) {
    return jsonNoStore(
      { error: 'PIN sesi ujian belum tersedia. Hubungi Pengawas atau Panitia Ujian.' },
      { status: 403 }
    );
  }

  const pinRateKey = `cbt_exam_pin:${studentId}:${examId}`;
  const pinRate = await getRateLimitState(pinRateKey);
  if (pinRate.lockedUntil && pinRate.lockedUntil > nowMs) {
    const retryAfter = Math.max(1, Math.ceil((pinRate.lockedUntil - nowMs) / 1000));
    const waitMin = Math.max(1, Math.ceil(retryAfter / 60));
    return jsonNoStore(
      {
        error: `Terlalu banyak percobaan PIN salah. Silakan tunggu ${waitMin} menit atau konfirmasi PIN ke Pengawas.`,
      },
      { status: 429, headers: { 'Retry-After': String(retryAfter) } }
    );
  }

  const cleanPin = (providedPin ?? '').trim();
  if (!/^\d{6}$/.test(cleanPin)) {
    return jsonNoStore(
      { error: 'PIN sesi ujian harus berupa tepat 6 digit angka.' },
      { status: 400 }
    );
  }

  if (!isEqualTokenTimingSafe(cleanPin, expectedPin)) {
    const nextPinRate = await incrementRateLimit(pinRateKey, {
      ttlSeconds: 300,
      lockoutThreshold: 5,
      lockoutDurationMs: 300_000,
    });
    if (nextPinRate.lockedUntil && nextPinRate.lockedUntil > nowMs) {
      const retryAfter = Math.max(1, Math.ceil((nextPinRate.lockedUntil - nowMs) / 1000));
      return jsonNoStore(
        {
          error:
            'Terlalu banyak percobaan PIN salah. Akses verifikasi PIN ditangguhkan sementara selama 5 menit.',
        },
        { status: 429, headers: { 'Retry-After': String(retryAfter) } }
      );
    }
    const remainingAttempts = Math.max(1, 5 - nextPinRate.count);
    return jsonNoStore(
      { error: `PIN sesi ujian tidak sesuai. Sisa percobaan: ${remainingAttempts} kali.` },
      { status: 403 }
    );
  }

  await clearRateLimit(pinRateKey);
  return null;
}

function withNoStoreCookieClearOn401(res: NextResponse, clearCookie = false): NextResponse {
  res.headers.set('Cache-Control', 'no-store, private');
  res.headers.set('Pragma', 'no-cache');
  if (clearCookie) {
    res.cookies.set(CBT_SESSION_COOKIE, '', {
      httpOnly: true,
      sameSite: 'lax',
      secure: process.env.NODE_ENV === 'production',
      path: '/',
      maxAge: 0,
    });
    clearCbtExamGateCookie(res);
  }
  return res;
}

/**
 * POST /api/cbt/student/attempt — Mulai atau lanjutkan sesi ujian siswa
 */
export async function POST(request: NextRequest) {
  const student = await getCurrentCbtStudent();
  if (!student) {
    return withNoStoreCookieClearOn401(
      NextResponse.json(
        { error: 'Sesi CBT siswa tidak valid. Silakan login ulang.' },
        { status: 401 }
      ),
      true
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return withNoStoreCookieClearOn401(
      NextResponse.json({ error: 'Payload permintaan tidak valid.' }, { status: 400 })
    );
  }

  try {
    const parsed = StartSchema.safeParse(body);
    if (!parsed.success) {
      return withNoStoreCookieClearOn401(
        NextResponse.json({ error: 'ID ujian tidak valid.' }, { status: 400 })
      );
    }

    const { exam_id, pin, source } = parsed.data;
    const cbtDb = createCbtSupabaseAdminClient();

    const [{ data: exam }, { data: config }, { data: existingAttemptRaw }] = await Promise.all([
      cbtDb.from('cbt_exams').select('*').eq('id', exam_id).maybeSingle(),
      cbtDb.from('cbt_config').select('*').eq('id', 'default').maybeSingle(),
      cbtDb
        .from('cbt_attempts')
        .select('*')
        .eq('exam_id', exam_id)
        .eq('student_id', student.studentId)
        .maybeSingle(),
    ]);

    if (!exam) {
      return jsonNoStore({ error: 'Ujian tidak ditemukan.' }, { status: 404 });
    }

    const { evalResult: postAppEval, blockedResponse: postAppBlocked } =
      await checkAttemptExamAppGuard(
        request,
        config as Record<string, unknown> | null,
        exam as Record<string, unknown>
      );
    if (postAppBlocked) {
      return clearCbtExamGateCookie(postAppBlocked);
    }

    const clsIds = Array.isArray(exam.classroom_ids) ? (exam.classroom_ids as string[]) : [];
    const targetStudentIds = Array.isArray((exam as Record<string, unknown>).target_student_ids)
      ? ((exam as Record<string, unknown>).target_student_ids as string[])
      : [];
    if (
      !student.classroomId ||
      !clsIds.includes(student.classroomId) ||
      (targetStudentIds.length > 0 && !targetStudentIds.includes(student.studentId))
    ) {
      return jsonNoStore(
        { error: 'Anda tidak terdaftar sebagai peserta ujian ini.' },
        { status: 403 }
      );
    }

    if (existingAttemptRaw?.status === 'DISQUALIFIED') {
      return clearCbtExamGateCookie(
        jsonNoStore(
          {
            error:
              'Anda telah didiskualifikasi karena melebihi batas maksimal buka kunci (Unlock 3x). Hubungi Pengawas.',
            locked: true,
            disqualified: true,
          },
          { status: 403 }
        )
      );
    }

    if (existingAttemptRaw?.status === 'LOCKED') {
      return clearCbtExamGateCookie(
        jsonNoStore(
          {
            error:
              'Akses ujian Anda terkunci karena pelanggaran. Timer dijeda hingga Pengawas membuka kunci (Unlock).',
            locked: true,
          },
          { status: 403 }
        )
      );
    }

    if (existingAttemptRaw?.status === 'SUBMITTED' || existingAttemptRaw?.status === 'GRADED') {
      return clearCbtExamGateCookie(
        jsonNoStore(
          { error: 'Anda sudah menyelesaikan ujian ini.', submitted: true, attemptId: existingAttemptRaw.id },
          { status: 409 }
        )
      );
    }

    const nowMs = Date.now();
    let existingAttempt = existingAttemptRaw as Record<string, unknown> | null;
    let shouldLogResumePin = false;

    if (existingAttempt && existingAttempt.status === 'IN_PROGRESS') {
      if (exam.require_pin) {
        const hasProvidedPin = typeof pin === 'string' && pin.trim().length > 0;
        if (hasProvidedPin) {
          const pinErrRes = await verifyExamPinWithRateLimit({
            exam: exam as Record<string, unknown>,
            examId: exam_id,
            studentId: student.studentId,
            providedPin: pin,
            nowMs,
          });
          if (pinErrRes) return pinErrRes;
          shouldLogResumePin = true;
        } else if (
          !hasValidExamGateCookie(request, student, exam_id, String(existingAttempt.id))
        ) {
          let subjectName: string | null = null;
          if (exam.subject_id && isSupabaseAdminConfigured()) {
            const mainDb = createSupabaseAdminClient();
            const { data: subj } = await mainDb
              .from('subjects')
              .select('name')
              .eq('id', exam.subject_id)
              .maybeSingle();
            subjectName = (subj?.name as string | undefined) || null;
          }
          return clearCbtExamGateCookie(
            jsonNoStore(
              {
                error: 'Masukkan PIN sesi ujian untuk melanjutkan ujian.',
                requirePin: true,
                isResume: true,
                exam: {
                  id: exam.id,
                  title: exam.title,
                  subject_name: subjectName,
                },
              },
              { status: 403 }
            )
          );
        }
      }

      existingAttempt = await applyPendingUnlockResumeIfNeeded(cbtDb, existingAttempt, nowMs);

      if (exam.timing_mode === 'PER_TYPE' && existingAttempt.section_state_json) {
        const synced = syncSectionStateWithWallClock(
          existingAttempt.section_state_json as CbtAttemptSectionState,
          nowMs
        );
        if (synced.advanced) {
          await cbtDb
            .from('cbt_attempts')
            .update({ section_state_json: synced.state })
            .eq('id', existingAttempt.id as string);
          existingAttempt = { ...existingAttempt, section_state_json: synced.state };
        }
        if (synced.allFinished) {
          await finalizeAndGradeAttempt(cbtDb, existingAttempt.id as string, 'SUBMIT');
          return clearCbtExamGateCookie(
            jsonNoStore(
              {
                error: 'Waktu pengerjaan seluruh bagian ujian telah habis dan jawaban sudah dikumpulkan otomatis.',
                submitted: true,
                attemptId: existingAttempt.id,
              },
              { status: 409 }
            )
          );
        }
      } else if (nowMs > new Date(existingAttempt.ends_at as string).getTime()) {
        await finalizeAndGradeAttempt(cbtDb, existingAttempt.id as string, 'SUBMIT');
        return clearCbtExamGateCookie(
          jsonNoStore(
            {
              error: 'Waktu pengerjaan ujian Anda telah habis dan jawaban sudah dikumpulkan otomatis.',
              submitted: true,
              attemptId: existingAttempt.id,
            },
            { status: 409 }
          )
        );
      }

      if (shouldLogResumePin) {
        try {
          const { error: resumeLogErr } = await cbtDb.from('cbt_proctoring_logs').insert({
            attempt_id: existingAttempt.id,
            exam_id,
            student_id: student.studentId,
            event_type: 'RESUME',
            detail_json: {
              pin_verified: true,
              source: source ?? 'dashboard',
              resumed_at: new Date(nowMs).toISOString(),
            },
          });
          // Non-blocking: jangan menghambat siswa jika migrasi 0005 belum dijalankan di DB-3
          void resumeLogErr;
        } catch {
          // Non-blocking
        }
      }
    }

    if (!existingAttempt) {
      if (exam.status !== 'ACTIVE') {
        return jsonNoStore({ error: 'Ujian belum diaktifkan oleh guru/panitia.' }, { status: 403 });
      }
      if (nowMs < new Date(exam.start_at as string).getTime()) {
        return jsonNoStore({ error: 'Waktu ujian belum dimulai.' }, { status: 403 });
      }
      if (nowMs > new Date(exam.end_at as string).getTime()) {
        return jsonNoStore({ error: 'Waktu masuk ujian telah berakhir.' }, { status: 403 });
      }
      if (exam.require_pin) {
        if (pin === undefined) {
          return clearCbtExamGateCookie(
            jsonNoStore(
              {
                error: 'Silakan mulai ujian ber-PIN melalui halaman daftar ujian CBT.',
                requireStartFromDashboard: true,
              },
              { status: 403 }
            )
          );
        }
        const pinErrRes = await verifyExamPinWithRateLimit({
          exam: exam as Record<string, unknown>,
          examId: exam_id,
          studentId: student.studentId,
          providedPin: pin,
          nowMs,
        });
        if (pinErrRes) return pinErrRes;
      }
    }

    const { data: questions, error: qErr } = await cbtDb
      .from('cbt_questions')
      .select('*')
      .eq('exam_id', exam_id)
      .order('order_no', { ascending: true });

    if (qErr || !questions || questions.length === 0) {
      return jsonNoStore({ error: 'Soal ujian belum tersedia.' }, { status: 400 });
    }

    let attempt = existingAttempt;
    if (!attempt) {
      const snapshot = buildAttemptSnapshot(
        questions.map((q) => ({
          id: q.id as string,
          question_type: q.question_type as CbtQuestionType,
          options_json: q.options_json,
        })),
        (exam.shuffle_config || { shuffleQuestions: true, shuffleOptions: true }) as CbtShuffleConfig
      );

      let endsAt = new Date(nowMs + Number(exam.duration_minutes) * 60 * 1000).toISOString();
      let sectionStateJson: CbtAttemptSectionState | null = null;
      if (exam.timing_mode === 'PER_TYPE') {
        const initSec = buildInitialSectionState({
          questions: questions.map((q) => ({
            question_type: q.question_type as CbtQuestionType,
          })),
          typeQuotas: exam.type_quotas,
          startedAtMs: nowMs,
        });
        sectionStateJson = initSec.state;
        endsAt = initSec.examEndsAtIso;
      }

      const maxPossible = questions.reduce((sum, q) => sum + (Number(q.weight) || 1), 0);

      let examRoomId: string | null = null;
      if (exam.exam_period_id && isSupabaseAdminConfigured()) {
        const mainDb = createSupabaseAdminClient();
        const { data: roomAssign } = await mainDb
          .from('exam_room_students')
          .select('exam_room_id')
          .eq('exam_period_id', exam.exam_period_id)
          .eq('student_id', student.studentId)
          .maybeSingle();
        examRoomId = (roomAssign?.exam_room_id as string | undefined) ?? null;
      }

      const { data: created, error: createErr } = await cbtDb
        .from('cbt_attempts')
        .insert({
          exam_id,
          student_id: student.studentId,
          classroom_id: student.classroomId,
          exam_room_id: examRoomId,
          status: 'IN_PROGRESS',
          question_order_json: snapshot.questionOrder,
          option_orders_json: snapshot.optionOrders,
          section_state_json: sectionStateJson,
          started_at: new Date(nowMs).toISOString(),
          ends_at: endsAt,
          max_possible_score: maxPossible,
        })
        .select('*')
        .single();

      if (createErr || !created) {
        return withNoStoreCookieClearOn401(
          apiErrorResponse(createErr, 'Gagal memulai sesi ujian.', 500, 'POST /api/cbt/student/attempt')
        );
      }
      const createdRow = created as Record<string, unknown>;
      attempt = createdRow;

      await cbtDb.from('cbt_proctoring_logs').insert({
        attempt_id: createdRow.id,
        exam_id,
        student_id: student.studentId,
        event_type: 'START',
        detail_json: {
          started_at: createdRow.started_at,
          timing_mode: exam.timing_mode || 'GLOBAL',
        },
      });
    }

    if (!attempt) {
      return jsonNoStore({ error: 'Gagal memuat sesi ujian.' }, { status: 500 });
    }

    await persistAttemptClientApp(cbtDb, attempt.id as string, postAppEval);

    const { data: savedAnswers } = await cbtDb
      .from('cbt_attempt_answers')
      .select('question_id, answer_json, is_flagged, essay_canvas_url, audio_play_count')
      .eq('attempt_id', attempt.id);

    const questionMap = new Map(questions.map((q) => [q.id as string, q]));
    const orderIds = Array.isArray(attempt.question_order_json)
      ? (attempt.question_order_json as string[])
      : questions.map((q) => q.id as string);

    const optionOrders = (attempt.option_orders_json || {}) as Record<string, string[]>;
    const orderedQuestions = orderIds
      .map((id) => questionMap.get(id))
      .filter((q): q is NonNullable<typeof q> => Boolean(q))
      .map((q) => {
        let opts = q.options_json;
        const customOrder = optionOrders[q.id as string];
        if (customOrder && Array.isArray(opts)) {
          const byId = new Map((opts as Array<{ id: string }>).map((o) => [o.id, o]));
          const reordered = customOrder.map((oid) => byId.get(oid)).filter(Boolean);
          if (reordered.length === opts.length) opts = reordered;
        }
        return {
          id: q.id,
          question_type: q.question_type,
          order_no: q.order_no,
          content_html: q.content_html,
          media_url: q.media_url,
          audio_url: q.audio_url,
          options_json: opts,
          right_order: optionOrders[`${q.id as string}__right`] || null,
          essay_min_chars: q.essay_min_chars,
          weight: q.weight,
          is_required: q.is_required,
          max_audio_plays: Number((q as Record<string, unknown>).max_audio_plays ?? 0),
        };
      });

    const endsMs = new Date(attempt.ends_at as string).getTime();
    const remainingSeconds = Math.max(0, Math.floor((endsMs - nowMs) / 1000));
    const timingMeta = buildTimingMetadata(exam, attempt, nowMs);

    let subjectName: string | null = null;
    if (exam.subject_id && isSupabaseAdminConfigured()) {
      const mainDb = createSupabaseAdminClient();
      const { data: subj } = await mainDb
        .from('subjects')
        .select('name')
        .eq('id', exam.subject_id)
        .maybeSingle();
      subjectName = (subj?.name as string | undefined) || null;
    }

    const response = NextResponse.json(
      {
        ok: true,
        student: {
          student_id: student.studentId,
          full_name: student.fullName,
          username: student.username,
          participant_number: student.participantNumber,
          avatar_url: student.avatarUrl,
        },
        attempt: {
          id: attempt.id,
          exam_id: attempt.exam_id,
          status: attempt.status,
          started_at: attempt.started_at,
          ends_at: attempt.ends_at,
          violation_count: attempt.violation_count,
          unlock_count: Number(attempt.unlock_count || 0),
          remaining_seconds: remainingSeconds,
          ...timingMeta,
        },
        exam: {
          id: exam.id,
          title: exam.title,
          subject_name: subjectName,
          theme_color: exam.theme_color,
          timing_mode: timingMeta.timing_mode,
          duration_minutes: exam.duration_minutes,
          anti_cheat_config: exam.anti_cheat_config,
        },
        config: {
          max_violations:
            Number(exam.anti_cheat_config?.maxViolations) || Number(config?.max_violations) || 3,
          enable_essay_canvas: config?.enable_essay_canvas ?? true,
          enable_portrait_lock:
            Boolean(exam.anti_cheat_config?.enablePortraitLock) ||
            Boolean(config?.enable_portrait_lock),
          require_fullscreen: Boolean(exam.anti_cheat_config?.requireFullscreen),
          block_copy_paste: exam.anti_cheat_config?.blockCopyPaste !== false,
          portrait_grace_seconds: Number(config?.portrait_grace_seconds) || 20,
        },
        questions: orderedQuestions,
        answers: savedAnswers || [],
      },
      { headers: NO_STORE_HEADERS }
    );

    if (exam.require_pin) {
      setCbtExamGateCookie(response, {
        studentId: student.studentId,
        sessionToken: student.sessionToken,
        examId: String(exam.id),
        attemptId: String(attempt.id),
      });
    }

    return response;
  } catch (err) {
    return withNoStoreCookieClearOn401(
      apiErrorResponse(err, 'Gagal membuka sesi ujian CBT.', 500, 'POST /api/cbt/student/attempt')
    );
  }
}

/**
 * PATCH /api/cbt/student/attempt — Autosave jawaban, transisi bagian, log pelanggaran, & heartbeat
 */
export async function PATCH(request: NextRequest) {
  const student = await getCurrentCbtStudent();
  if (!student) {
    return withNoStoreCookieClearOn401(
      NextResponse.json(
        { error: 'Sesi CBT siswa tidak valid atau telah berakhir. Silakan login ulang.' },
        { status: 401 }
      ),
      true
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonNoStore({ error: 'Payload permintaan tidak valid.' }, { status: 400 });
  }

  try {
    const parsed = PatchSchema.safeParse(body);
    if (!parsed.success) {
      return jsonNoStore({ error: 'Payload tidak valid.' }, { status: 400 });
    }

    const cbtDb = createCbtSupabaseAdminClient();
    const v = parsed.data;
    const nowMs = Date.now();

    const { data: attemptRaw } = await cbtDb
      .from('cbt_attempts')
      .select(
        'id, exam_id, student_id, status, ends_at, violation_count, question_order_json, section_state_json, locked_at, unlocked_at, resumed_at, unlock_count, paused_total_seconds'
      )
      .eq('id', v.attempt_id)
      .eq('student_id', student.studentId)
      .maybeSingle();

    if (!attemptRaw) {
      return jsonNoStore({ error: 'Sesi ujian tidak ditemukan.' }, { status: 404 });
    }

    if (attemptRaw.status !== 'IN_PROGRESS') {
      return jsonNoStore({
        ok: false,
        status: attemptRaw.status,
        error: 'Sesi ujian tidak lagi aktif.',
      });
    }

    const [{ data: exam }, { data: patchConfig }] = await Promise.all([
      cbtDb
        .from('cbt_exams')
        .select('*')
        .eq('id', attemptRaw.exam_id)
        .maybeSingle(),
      cbtDb.from('cbt_config').select('*').eq('id', 'default').maybeSingle(),
    ]);

    const { evalResult: patchAppEval, blockedResponse: patchAppBlocked } =
      await checkAttemptExamAppGuard(
        request,
        patchConfig as Record<string, unknown> | null,
        exam as Record<string, unknown> | null
      );
    if (patchAppBlocked) {
      return patchAppBlocked;
    }

    const attempt = await applyPendingUnlockResumeIfNeeded(cbtDb, attemptRaw, nowMs);
    const endsMs = new Date(attempt.ends_at as string).getTime();

    if (v.action === 'SAVE_ANSWER') {
      const allowedQIds = Array.isArray(attempt.question_order_json)
        ? (attempt.question_order_json as string[])
        : [];
      if (allowedQIds.length > 0 && !allowedQIds.includes(v.question_id)) {
        return jsonNoStore(
          { error: 'Soal tidak terdaftar pada sesi ujian ini.' },
          { status: 400 }
        );
      }

      const clientAnsMs = v.client_answered_at
        ? new Date(v.client_answered_at).getTime()
        : NaN;
      const hasValidClientTs = Number.isFinite(clientAnsMs) && clientAnsMs <= nowMs + 60_000;

      if (exam?.timing_mode === 'PER_TYPE' && attempt.section_state_json) {
        const synced = syncSectionStateWithWallClock(
          attempt.section_state_json as CbtAttemptSectionState,
          nowMs
        );
        if (synced.advanced) {
          await cbtDb
            .from('cbt_attempts')
            .update({ section_state_json: synced.state })
            .eq('id', attempt.id as string);
        }

        const { data: qRow } = await cbtDb
          .from('cbt_questions')
          .select('question_type')
          .eq('id', v.question_id)
          .maybeSingle();

        const secIdx = synced.state.sections.findIndex(
          (s) => s.type === (qRow?.question_type as CbtQuestionType)
        );
        if (secIdx === -1) {
          return jsonNoStore({ error: 'Tipe soal tidak ditemukan pada sesi ini.' }, { status: 400 });
        }

        const targetSec = synced.state.sections[secIdx];
        if (secIdx > synced.state.current_index) {
          return jsonNoStore(
            { error: 'Bagian soal ini belum dibuka.' },
            { status: 403 }
          );
        }

        const secEndsMs = targetSec.ends_at ? new Date(targetSec.ends_at).getTime() : endsMs;
        if (secIdx < synced.state.current_index) {
          // Bagian sudah terkunci -> hanya terima jika dari offlineQueue yang diisi sebelum batas waktu bagian (+30s toleransi)
          if (!hasValidClientTs || clientAnsMs > secEndsMs + 30_000) {
            return jsonNoStore(
              { error: 'Bagian soal ini sudah terkunci dan melewati batas waktu.' },
              { status: 409 }
            );
          }
          const { data: existingAns } = await cbtDb
            .from('cbt_attempt_answers')
            .select('updated_at')
            .eq('attempt_id', v.attempt_id)
            .eq('question_id', v.question_id)
            .maybeSingle();
          if (
            existingAns?.updated_at &&
            new Date(existingAns.updated_at as string).getTime() > clientAnsMs
          ) {
            return jsonNoStore({ ok: true, skippedStale: true, savedAt: new Date(nowMs).toISOString() });
          }
        }
      } else {
        const withinLive = nowMs <= endsMs + 15_000;
        const withinOffline = hasValidClientTs && clientAnsMs <= endsMs + 30_000;
        if (!withinLive && !withinOffline) {
          await finalizeAndGradeAttempt(cbtDb, attempt.id as string, 'SUBMIT');
          return jsonNoStore(
            { ok: false, status: 'SUBMITTED', error: 'Waktu ujian telah habis.' },
            { status: 409 }
          );
        }
      }

      const normalizedCanvasUrl =
        typeof v.essay_canvas_url === 'string' && v.essay_canvas_url.trim()
          ? v.essay_canvas_url.trim()
          : null;

      const [{ error: upsertErr }] = await Promise.all([
        cbtDb.from('cbt_attempt_answers').upsert(
          {
            attempt_id: v.attempt_id,
            question_id: v.question_id,
            answer_json: v.answer_json,
            is_flagged: v.is_flagged ?? false,
            essay_canvas_url: normalizedCanvasUrl,
            ...(v.audio_play_count !== undefined ? { audio_play_count: v.audio_play_count } : {}),
          },
          { onConflict: 'attempt_id,question_id' }
        ),
        cbtDb
          .from('cbt_attempts')
          .update({ last_heartbeat_at: new Date(nowMs).toISOString() })
          .eq('id', v.attempt_id),
      ]);

      if (upsertErr) {
        return withNoStoreCookieClearOn401(
          apiErrorResponse(
            upsertErr,
            'Gagal menyimpan jawaban ke server.',
            500,
            'PATCH /api/cbt/student/attempt SAVE_ANSWER'
          )
        );
      }

      return jsonNoStore({ ok: true, savedAt: new Date(nowMs).toISOString() });
    }

    if (v.action === 'ADVANCE_SECTION') {
      if (exam?.timing_mode !== 'PER_TYPE' || !attempt.section_state_json) {
        return jsonNoStore(
          { error: 'Ujian ini tidak menggunakan mode durasi per tipe soal.' },
          { status: 400 }
        );
      }

      const res = advanceSectionEarly(
        attempt.section_state_json as CbtAttemptSectionState,
        nowMs
      );
      if (!res.ok) {
        return jsonNoStore({ error: res.error }, { status: 400 });
      }

      await cbtDb
        .from('cbt_attempts')
        .update({
          section_state_json: res.state,
          ends_at: res.examEndsAtIso,
          last_heartbeat_at: new Date(nowMs).toISOString(),
        })
        .eq('id', attempt.id as string);

      const updatedAttempt = {
        ...attempt,
        section_state_json: res.state,
        ends_at: res.examEndsAtIso,
      };
      const timingMeta = buildTimingMetadata(exam || {}, updatedAttempt, nowMs);
      const remainingSeconds = Math.max(
        0,
        Math.floor((new Date(res.examEndsAtIso).getTime() - nowMs) / 1000)
      );

      return jsonNoStore({
        ok: true,
        carry_over_seconds: res.carryOverSeconds,
        ends_at: res.examEndsAtIso,
        remaining_seconds: remainingSeconds,
        ...timingMeta,
      });
    }

    if (v.action === 'LOG_VIOLATION') {
      const { data: config } = await cbtDb
        .from('cbt_config')
        .select('max_violations')
        .eq('id', 'default')
        .maybeSingle();

      const maxViol =
        Number(exam?.anti_cheat_config?.maxViolations) || Number(config?.max_violations) || 3;
      const nextCount = Number(attempt.violation_count || 0) + 1;
      const shouldLock = nextCount >= maxViol;
      const currentUnlocks = Number(attempt.unlock_count || 0);
      const shouldDisqualify = shouldLock && currentUnlocks >= CBT_MAX_UNLOCK_COUNT;
      const nextStatus = shouldDisqualify
        ? 'DISQUALIFIED'
        : shouldLock
        ? 'LOCKED'
        : 'IN_PROGRESS';
      const nowIso = new Date(nowMs).toISOString();

      await Promise.all([
        cbtDb
          .from('cbt_attempts')
          .update({
            violation_count: nextCount,
            status: nextStatus,
            last_heartbeat_at: nowIso,
            ...(shouldLock
              ? { locked_at: nowIso, unlocked_at: null, resumed_at: null }
              : {}),
          })
          .eq('id', attempt.id as string),
        cbtDb.from('cbt_proctoring_logs').insert({
          attempt_id: attempt.id,
          exam_id: attempt.exam_id,
          student_id: student.studentId,
          event_type: shouldDisqualify ? 'DISQUALIFIED' : v.event_type,
          detail_json: {
            detail: v.detail || null,
            violation_count: nextCount,
            locked: shouldLock && !shouldDisqualify,
            disqualified: shouldDisqualify,
            unlock_count: currentUnlocks,
          },
        }),
      ]);

      return jsonNoStore({
        ok: true,
        violation_count: nextCount,
        max_violations: maxViol,
        locked: shouldLock && !shouldDisqualify,
        disqualified: shouldDisqualify,
        unlock_count: currentUnlocks,
      });
    }

    // HEARTBEAT: sinkronisasi sisa waktu, auto-advance bagian (jika PER_TYPE), & ambil pesan siaran
    let activeAttempt = attempt;
    if (exam?.timing_mode === 'PER_TYPE' && attempt.section_state_json) {
      const synced = syncSectionStateWithWallClock(
        attempt.section_state_json as CbtAttemptSectionState,
        nowMs
      );
      if (synced.allFinished) {
        const finalized = await finalizeAndGradeAttempt(cbtDb, attempt.id as string, 'SUBMIT');
        return jsonNoStore({
          ok: true,
          status: finalized?.status || 'SUBMITTED',
          remaining_seconds: 0,
          section_remaining_seconds: 0,
          notifications: [],
        });
      }
      if (synced.advanced) {
        await cbtDb
          .from('cbt_attempts')
          .update({
            section_state_json: synced.state,
            last_heartbeat_at: new Date(nowMs).toISOString(),
          })
          .eq('id', attempt.id as string);
        activeAttempt = { ...attempt, section_state_json: synced.state };
      } else {
        await cbtDb
          .from('cbt_attempts')
          .update({ last_heartbeat_at: new Date(nowMs).toISOString() })
          .eq('id', attempt.id as string);
      }
    } else {
      await cbtDb
        .from('cbt_attempts')
        .update({ last_heartbeat_at: new Date(nowMs).toISOString() })
        .eq('id', attempt.id as string);
    }

    await persistAttemptClientApp(cbtDb, attempt.id as string, patchAppEval);

    const { data: notifs } = await cbtDb
      .from('cbt_notifications')
      .select('id, message, sender_name, target_scope, target_student_ids, created_at')
      .gt('expires_at', new Date(nowMs).toISOString())
      .or(`exam_id.is.null,exam_id.eq.${attempt.exam_id}`)
      .order('created_at', { ascending: false })
      .limit(10);

    const relevantNotifs = (notifs || []).filter((n) => {
      if (n.target_scope === 'ALL' || n.target_scope === 'EXAM') return true;
      const ids = Array.isArray(n.target_student_ids) ? (n.target_student_ids as string[]) : [];
      return ids.includes(student.studentId);
    });

    const remainingSeconds = Math.max(0, Math.floor((endsMs - nowMs) / 1000));
    if (remainingSeconds <= 0 && exam?.timing_mode !== 'PER_TYPE') {
      const finalized = await finalizeAndGradeAttempt(cbtDb, attempt.id as string, 'SUBMIT');
      return jsonNoStore({
        ok: true,
        status: finalized?.status || 'SUBMITTED',
        remaining_seconds: 0,
        notifications: relevantNotifs,
      });
    }

    const timingMeta = buildTimingMetadata(exam || {}, activeAttempt, nowMs);

    return jsonNoStore({
      ok: true,
      status: activeAttempt.status,
      remaining_seconds: remainingSeconds,
      ...timingMeta,
      notifications: relevantNotifs,
    });
  } catch (err) {
    return withNoStoreCookieClearOn401(
      apiErrorResponse(err, 'Gagal memperbarui sesi ujian.', 500, 'PATCH /api/cbt/student/attempt')
    );
  }
}

/**
 * PUT /api/cbt/student/attempt — Kumpulkan ujian & koreksi otomatis soal objektif
 */
export async function PUT(request: NextRequest) {
  const student = await getCurrentCbtStudent();
  if (!student) {
    return withNoStoreCookieClearOn401(
      NextResponse.json(
        { error: 'Sesi CBT siswa tidak valid atau telah berakhir. Silakan login ulang.' },
        { status: 401 }
      ),
      true
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonNoStore({ error: 'Payload permintaan tidak valid.' }, { status: 400 });
  }

  try {
    const parsed = SubmitSchema.safeParse(body);
    if (!parsed.success) {
      return jsonNoStore({ error: 'attempt_id tidak valid.' }, { status: 400 });
    }

    const cbtDb = createCbtSupabaseAdminClient();
    const { data: attemptRaw } = await cbtDb
      .from('cbt_attempts')
      .select(
        'id, exam_id, student_id, status, ends_at, section_state_json, unlocked_at, resumed_at, paused_total_seconds'
      )
      .eq('id', parsed.data.attempt_id)
      .eq('student_id', student.studentId)
      .maybeSingle();

    if (!attemptRaw) {
      return jsonNoStore({ error: 'Sesi ujian tidak ditemukan.' }, { status: 404 });
    }

    if (attemptRaw.status === 'DISQUALIFIED') {
      return jsonNoStore(
        {
          error:
            'Anda telah didiskualifikasi karena melebihi batas maksimal buka kunci (Unlock 3x). Jawaban tidak dapat dikumpulkan.',
          locked: true,
          disqualified: true,
        },
        { status: 403 }
      );
    }

    if (attemptRaw.status === 'LOCKED') {
      return jsonNoStore(
        {
          error:
            'Sesi ujian Anda sedang terkunci. Hubungi Pengawas Ruang untuk membuka kunci (Unlock) terlebih dahulu.',
          locked: true,
        },
        { status: 403 }
      );
    }

    const [{ data: exam }, { data: putConfig }] = await Promise.all([
      cbtDb
        .from('cbt_exams')
        .select('*')
        .eq('id', attemptRaw.exam_id)
        .maybeSingle(),
      cbtDb.from('cbt_config').select('*').eq('id', 'default').maybeSingle(),
    ]);

    const { evalResult: putAppEval, blockedResponse: putAppBlocked } =
      await checkAttemptExamAppGuard(
        request,
        putConfig as Record<string, unknown> | null,
        exam as Record<string, unknown> | null
      );
    if (putAppBlocked) {
      return putAppBlocked;
    }

    await persistAttemptClientApp(cbtDb, attemptRaw.id as string, putAppEval);

    const nowMs = Date.now();
    const attempt =
      attemptRaw.status === 'IN_PROGRESS'
        ? await applyPendingUnlockResumeIfNeeded(cbtDb, attemptRaw, nowMs)
        : attemptRaw;

    if (attempt.status === 'IN_PROGRESS') {
      if (exam?.timing_mode === 'PER_TYPE' && attempt.section_state_json) {
        const synced = syncSectionStateWithWallClock(
          attempt.section_state_json as CbtAttemptSectionState,
          nowMs
        );
        if (!synced.allFinished) {
          if (synced.state.current_index < synced.state.sections.length - 1) {
            return jsonNoStore(
              {
                error:
                  'Anda harus menyelesaikan seluruh bagian soal hingga bagian terakhir sebelum mengumpulkan ujian.',
                code: 'SUBMIT_TOO_EARLY',
              },
              { status: 400 }
            );
          }
          const lastSec = synced.state.sections[synced.state.current_index];
          const secEndsMs = lastSec?.ends_at ? new Date(lastSec.ends_at).getTime() : nowMs;
          const secRem = Math.max(0, Math.floor((secEndsMs - nowMs) / 1000));
          const baseMins = lastSec.base_duration_seconds / 60;
          if (!canPerformEarlyAction(secRem, baseMins)) {
            const threshSec = getEarlyActionThresholdSeconds(baseMins);
            const minStr = (threshSec / 60).toFixed(1).replace(/\.0$/, '');
            return jsonNoStore(
              {
                error: `Pengumpulan ujian baru dapat dilakukan ketika sisa waktu bagian terakhir kurang dari ${minStr} menit.`,
                code: 'SUBMIT_TOO_EARLY',
                remainingSeconds: secRem,
                thresholdSeconds: threshSec,
              },
              { status: 400 }
            );
          }
        }
      } else if (attempt.ends_at) {
        const remainingSeconds = Math.max(
          0,
          Math.floor((new Date(attempt.ends_at as string).getTime() - nowMs) / 1000)
        );
        const baseMins = Number(exam?.duration_minutes || 60);
        if (!canPerformEarlyAction(remainingSeconds, baseMins)) {
          const threshSec = getEarlyActionThresholdSeconds(baseMins);
          const minStr = (threshSec / 60).toFixed(1).replace(/\.0$/, '');
          return jsonNoStore(
            {
              error: `Pengumpulan ujian baru dapat dilakukan ketika sisa waktu pengerjaan kurang dari ${minStr} menit.`,
              code: 'SUBMIT_TOO_EARLY',
              remainingSeconds,
              thresholdSeconds: threshSec,
            },
            { status: 400 }
          );
        }
      }
    }

    const result = await finalizeAndGradeAttempt(cbtDb, attempt.id as string, 'SUBMIT');
    if (!result) {
      return jsonNoStore({ error: 'Gagal memproses pengumpulan ujian.' }, { status: 500 });
    }

    return clearCbtExamGateCookie(
      jsonNoStore({
        ok: true,
        attemptId: result.attemptId,
        status: result.status,
        hasEssay: result.hasEssay,
        alreadySubmitted: result.alreadyFinalized,
      })
    );
  } catch (err) {
    return withNoStoreCookieClearOn401(
      apiErrorResponse(err, 'Gagal mengumpulkan jawaban ujian.', 500, 'PUT /api/cbt/student/attempt')
    );
  }
}
