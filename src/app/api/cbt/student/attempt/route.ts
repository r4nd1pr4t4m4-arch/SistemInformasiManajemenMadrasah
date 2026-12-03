import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { apiErrorResponse } from '@/lib/security/api-error';
import { createCbtSupabaseAdminClient } from '@/lib/supabase/cbt-admin';
import { createSupabaseAdminClient, isSupabaseAdminConfigured } from '@/lib/supabase/admin';
import { getCurrentCbtStudent } from '@/lib/cbt/session';
import { buildAttemptSnapshot } from '@/lib/domain/cbt';
import { finalizeAndGradeAttempt } from '@/lib/cbt/grading';
import type { CbtQuestionType, CbtShuffleConfig } from '@/lib/cbt/types';

const StartSchema = z.object({
  exam_id: z.string().uuid(),
  pin: z.string().trim().optional(),
});

const PatchSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('SAVE_ANSWER'),
    attempt_id: z.string().uuid(),
    question_id: z.string().uuid(),
    answer_json: z.record(z.string(), z.unknown()),
    is_flagged: z.boolean().optional(),
    essay_canvas_url: z.string().nullable().optional(),
    audio_play_count: z.number().int().min(0).max(50).optional(),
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

/**
 * POST /api/cbt/student/attempt — Mulai atau lanjutkan sesi ujian siswa
 */
export async function POST(request: NextRequest) {
  const student = await getCurrentCbtStudent();
  if (!student) {
    return NextResponse.json({ error: 'Sesi CBT siswa tidak valid. Silakan login ulang.' }, { status: 401 });
  }

  try {
    const body = await request.json();
    const parsed = StartSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: 'ID ujian tidak valid.' }, { status: 400 });
    }

    const { exam_id, pin } = parsed.data;
    const cbtDb = createCbtSupabaseAdminClient();

    const [{ data: exam }, { data: config }, { data: existingAttempt }] = await Promise.all([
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
      return NextResponse.json({ error: 'Ujian tidak ditemukan.' }, { status: 404 });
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
      return NextResponse.json({ error: 'Anda tidak terdaftar sebagai peserta ujian ini.' }, { status: 403 });
    }

    if (existingAttempt?.status === 'LOCKED' || existingAttempt?.status === 'DISQUALIFIED') {
      return NextResponse.json(
        {
          error:
            'Akses ujian Anda terkunci karena pelanggaran. Hubungi Pengawas untuk membuka kunci (Unlock).',
          locked: true,
        },
        { status: 403 }
      );
    }

    if (existingAttempt?.status === 'SUBMITTED' || existingAttempt?.status === 'GRADED') {
      return NextResponse.json(
        { error: 'Anda sudah menyelesaikan ujian ini.', submitted: true, attemptId: existingAttempt.id },
        { status: 409 }
      );
    }

    const nowMs = Date.now();
    // Jika sesi IN_PROGRESS sudah melewati batas ends_at, langsung selesaikan & koreksi otomatis
    if (
      existingAttempt &&
      existingAttempt.status === 'IN_PROGRESS' &&
      nowMs > new Date(existingAttempt.ends_at as string).getTime()
    ) {
      await finalizeAndGradeAttempt(cbtDb, existingAttempt.id as string, 'SUBMIT');
      return NextResponse.json(
        {
          error: 'Waktu pengerjaan ujian Anda telah habis dan jawaban sudah dikumpulkan otomatis.',
          submitted: true,
          attemptId: existingAttempt.id,
        },
        { status: 409 }
      );
    }
    if (!existingAttempt) {
      if (exam.status !== 'ACTIVE') {
        return NextResponse.json({ error: 'Ujian belum diaktifkan oleh guru/panitia.' }, { status: 403 });
      }
      if (nowMs < new Date(exam.start_at as string).getTime()) {
        return NextResponse.json({ error: 'Waktu ujian belum dimulai.' }, { status: 403 });
      }
      if (nowMs > new Date(exam.end_at as string).getTime()) {
        return NextResponse.json({ error: 'Waktu ujian telah berakhir.' }, { status: 403 });
      }
      if (exam.require_pin && exam.exam_pin) {
        if (!pin || pin.trim().toUpperCase() !== String(exam.exam_pin).trim().toUpperCase()) {
          return NextResponse.json({ error: 'PIN sesi ujian tidak sesuai.' }, { status: 403 });
        }
      }
    }

    const { data: questions, error: qErr } = await cbtDb
      .from('cbt_questions')
      .select('*')
      .eq('exam_id', exam_id)
      .order('order_no', { ascending: true });

    if (qErr || !questions || questions.length === 0) {
      return NextResponse.json({ error: 'Soal ujian belum tersedia.' }, { status: 400 });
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

      const endsAt = new Date(nowMs + Number(exam.duration_minutes) * 60 * 1000).toISOString();
      const maxPossible = questions.reduce((sum, q) => sum + (Number(q.weight) || 1), 0);

      // Otomatis ambil exam_room_id dari penempatan ruang ujian DB-1 jika ujian terkait periode ujian resmi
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
          started_at: new Date(nowMs).toISOString(),
          ends_at: endsAt,
          max_possible_score: maxPossible,
        })
        .select('*')
        .single();

      if (createErr || !created) {
        return apiErrorResponse(createErr, 'Gagal memulai sesi ujian.', 500, 'POST /api/cbt/student/attempt');
      }
      attempt = created;

      await cbtDb.from('cbt_proctoring_logs').insert({
        attempt_id: attempt.id,
        exam_id,
        student_id: student.studentId,
        event_type: 'START',
        detail_json: { started_at: attempt.started_at },
      });
    }

    const { data: savedAnswers } = await cbtDb
      .from('cbt_attempt_answers')
      .select('question_id, answer_json, is_flagged, essay_canvas_url')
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
    const remainingSeconds = Math.max(0, Math.floor((endsMs - Date.now()) / 1000));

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

    return NextResponse.json({
      ok: true,
      student: {
        full_name: student.fullName,
        username: student.username,
        participant_number: student.participantNumber,
      },
      attempt: {
        id: attempt.id,
        exam_id: attempt.exam_id,
        status: attempt.status,
        started_at: attempt.started_at,
        ends_at: attempt.ends_at,
        violation_count: attempt.violation_count,
        remaining_seconds: remainingSeconds,
      },
      exam: {
        id: exam.id,
        title: exam.title,
        subject_name: subjectName,
        theme_color: exam.theme_color,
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
    });
  } catch (err) {
    return apiErrorResponse(err, 'Gagal membuka sesi ujian CBT.', 500, 'POST /api/cbt/student/attempt');
  }
}

/**
 * PATCH /api/cbt/student/attempt — Autosave jawaban, log pelanggaran, & heartbeat + notifikasi
 */
export async function PATCH(request: NextRequest) {
  const student = await getCurrentCbtStudent();
  if (!student) {
    return NextResponse.json({ error: 'Sesi tidak valid.' }, { status: 401 });
  }

  try {
    const body = await request.json();
    const parsed = PatchSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: 'Payload tidak valid.' }, { status: 400 });
    }

    const cbtDb = createCbtSupabaseAdminClient();
    const v = parsed.data;

    const { data: attempt } = await cbtDb
      .from('cbt_attempts')
      .select('id, exam_id, student_id, status, ends_at, violation_count, question_order_json')
      .eq('id', v.attempt_id)
      .eq('student_id', student.studentId)
      .maybeSingle();

    if (!attempt) {
      return NextResponse.json({ error: 'Sesi ujian tidak ditemukan.' }, { status: 404 });
    }

    if (attempt.status !== 'IN_PROGRESS') {
      return NextResponse.json({
        ok: false,
        status: attempt.status,
        error: 'Sesi ujian tidak lagi aktif.',
      });
    }

    const endsMs = new Date(attempt.ends_at as string).getTime();

    if (v.action === 'SAVE_ANSWER') {
      // Tolak penyimpanan jika melewati batas waktu (toleransi jaringan 15 detik)
      if (Date.now() > endsMs + 15_000) {
        await finalizeAndGradeAttempt(cbtDb, attempt.id as string, 'SUBMIT');
        return NextResponse.json(
          { ok: false, status: 'SUBMITTED', error: 'Waktu ujian telah habis.' },
          { status: 409 }
        );
      }

      // Pastikan question_id memang termasuk soal ujian ini
      const allowedQIds = Array.isArray(attempt.question_order_json)
        ? (attempt.question_order_json as string[])
        : [];
      if (allowedQIds.length > 0 && !allowedQIds.includes(v.question_id)) {
        return NextResponse.json(
          { error: 'Soal tidak terdaftar pada sesi ujian ini.' },
          { status: 400 }
        );
      }

      await Promise.all([
        cbtDb.from('cbt_attempt_answers').upsert(
          {
            attempt_id: v.attempt_id,
            question_id: v.question_id,
            answer_json: v.answer_json,
            is_flagged: v.is_flagged ?? false,
            essay_canvas_url: v.essay_canvas_url ?? null,
            ...(v.audio_play_count !== undefined ? { audio_play_count: v.audio_play_count } : {}),
          },
          { onConflict: 'attempt_id,question_id' }
        ),
        cbtDb
          .from('cbt_attempts')
          .update({ last_heartbeat_at: new Date().toISOString() })
          .eq('id', v.attempt_id),
      ]);

      return NextResponse.json({ ok: true, savedAt: new Date().toISOString() });
    }

    if (v.action === 'LOG_VIOLATION') {
      const [{ data: exam }, { data: config }] = await Promise.all([
        cbtDb.from('cbt_exams').select('anti_cheat_config').eq('id', attempt.exam_id).maybeSingle(),
        cbtDb.from('cbt_config').select('max_violations').eq('id', 'default').maybeSingle(),
      ]);

      const maxViol =
        Number(exam?.anti_cheat_config?.maxViolations) || Number(config?.max_violations) || 3;
      const nextCount = Number(attempt.violation_count || 0) + 1;
      const shouldLock = nextCount >= maxViol;

      await Promise.all([
        cbtDb
          .from('cbt_attempts')
          .update({
            violation_count: nextCount,
            status: shouldLock ? 'LOCKED' : 'IN_PROGRESS',
            last_heartbeat_at: new Date().toISOString(),
          })
          .eq('id', attempt.id),
        cbtDb.from('cbt_proctoring_logs').insert({
          attempt_id: attempt.id,
          exam_id: attempt.exam_id,
          student_id: student.studentId,
          event_type: v.event_type,
          detail_json: { detail: v.detail || null, violation_count: nextCount, locked: shouldLock },
        }),
      ]);

      return NextResponse.json({
        ok: true,
        violation_count: nextCount,
        max_violations: maxViol,
        locked: shouldLock,
      });
    }

    // HEARTBEAT: sinkronisasi sisa waktu & ambil pesan siaran aktif dari pengawas
    await cbtDb
      .from('cbt_attempts')
      .update({ last_heartbeat_at: new Date().toISOString() })
      .eq('id', attempt.id);

    const { data: notifs } = await cbtDb
      .from('cbt_notifications')
      .select('id, message, sender_name, target_scope, target_student_ids, created_at')
      .gt('expires_at', new Date().toISOString())
      .or(`exam_id.is.null,exam_id.eq.${attempt.exam_id}`)
      .order('created_at', { ascending: false })
      .limit(10);

    const relevantNotifs = (notifs || []).filter((n) => {
      if (n.target_scope === 'ALL' || n.target_scope === 'EXAM') return true;
      const ids = Array.isArray(n.target_student_ids) ? (n.target_student_ids as string[]) : [];
      return ids.includes(student.studentId);
    });

    const remainingSeconds = Math.max(0, Math.floor((endsMs - Date.now()) / 1000));
    if (remainingSeconds <= 0) {
      const finalized = await finalizeAndGradeAttempt(cbtDb, attempt.id as string, 'SUBMIT');
      return NextResponse.json({
        ok: true,
        status: finalized?.status || 'SUBMITTED',
        remaining_seconds: 0,
        notifications: relevantNotifs,
      });
    }

    return NextResponse.json({
      ok: true,
      status: attempt.status,
      remaining_seconds: remainingSeconds,
      notifications: relevantNotifs,
    });
  } catch (err) {
    return apiErrorResponse(err, 'Gagal memperbarui sesi ujian.', 500, 'PATCH /api/cbt/student/attempt');
  }
}

/**
 * PUT /api/cbt/student/attempt — Kumpulkan ujian & koreksi otomatis soal objektif
 */
export async function PUT(request: NextRequest) {
  const student = await getCurrentCbtStudent();
  if (!student) {
    return NextResponse.json({ error: 'Sesi tidak valid.' }, { status: 401 });
  }

  try {
    const body = await request.json();
    const parsed = SubmitSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: 'attempt_id tidak valid.' }, { status: 400 });
    }

    const cbtDb = createCbtSupabaseAdminClient();
    const { data: attempt } = await cbtDb
      .from('cbt_attempts')
      .select('id, student_id, status, ends_at')
      .eq('id', parsed.data.attempt_id)
      .eq('student_id', student.studentId)
      .maybeSingle();

    if (!attempt) {
      return NextResponse.json({ error: 'Sesi ujian tidak ditemukan.' }, { status: 404 });
    }

    // Validasi ketat server: pengumpulan manual hanya diizinkan saat sisa waktu <= 5 menit (300 detik)
    if (attempt.status === 'IN_PROGRESS' && attempt.ends_at) {
      const remainingSeconds = Math.floor(
        (new Date(attempt.ends_at as string).getTime() - Date.now()) / 1000
      );
      if (remainingSeconds > 300) {
        return NextResponse.json(
          {
            error:
              'Pengumpulan ujian baru dapat dilakukan ketika sisa waktu pengerjaan 5 menit terakhir atau kurang.',
            code: 'SUBMIT_TOO_EARLY',
            remainingSeconds,
          },
          { status: 400 }
        );
      }
    }

    const result = await finalizeAndGradeAttempt(cbtDb, attempt.id as string, 'SUBMIT');
    if (!result) {
      return NextResponse.json({ error: 'Gagal memproses pengumpulan ujian.' }, { status: 500 });
    }

    return NextResponse.json({
      ok: true,
      attemptId: result.attemptId,
      status: result.status,
      hasEssay: result.hasEssay,
      alreadySubmitted: result.alreadyFinalized,
    });
  } catch (err) {
    return apiErrorResponse(err, 'Gagal mengumpulkan jawaban ujian.', 500, 'PUT /api/cbt/student/attempt');
  }
}
