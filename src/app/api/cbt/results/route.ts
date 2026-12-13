import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireApiRoles, PERMISSIONS } from '@/lib/auth/api-guard';
import { hasAnyRole } from '@/lib/auth/session';
import { apiErrorResponse } from '@/lib/security/api-error';
import { createSupabaseAdminClient } from '@/lib/supabase/admin';
import {
  createCbtSupabaseAdminClient,
  diagnoseCbtSupabaseKey,
} from '@/lib/supabase/cbt-admin';
import { logCbtAdminActivity } from '@/lib/cbt/audit';
import { assertCanAccessCbtExam } from '@/lib/cbt/access';
import { loadCbtKkmContext, resolveKkmFromContext } from '@/lib/cbt/kkm';
import { isValidUuid } from '@/lib/cbt/dashboard-helpers';
import { areAllEssayQuestionsGraded } from '@/lib/cbt/nilai-helpers';

const NO_STORE_HEADERS = { 'Cache-Control': 'no-store, private' };

function jsonNoStore(data: unknown, init?: ResponseInit) {
  return NextResponse.json(data, {
    ...init,
    headers: {
      ...NO_STORE_HEADERS,
      ...(init?.headers || {}),
    },
  });
}

const GradeEssaySchema = z.object({
  action: z.literal('GRADE_ESSAY'),
  attempt_id: z.string().uuid(),
  scores: z
    .array(
      z.object({
        question_id: z.string().uuid(),
        score_awarded: z.number().min(0).max(100),
        grader_note: z.string().max(500).nullable().optional(),
      })
    )
    .min(1)
    .max(100),
});

const SyncPenilaianSchema = z.object({
  action: z.literal('SYNC_TO_PENILAIAN'),
  exam_id: z.string().uuid(),
  target_type: z.enum(['STS', 'SAS', 'SUMATIF']),
  column_label: z.string().trim().max(80).optional(),
});

const PostSchema = z.discriminatedUnion('action', [GradeEssaySchema, SyncPenilaianSchema]);

export async function GET(request: NextRequest) {
  const { session, errorResponse } = await requireApiRoles(PERMISSIONS.CBT_TEACHER_MANAGE);
  if (errorResponse || !session) return errorResponse!;

  const diag = diagnoseCbtSupabaseKey();
  if (!diag.ok) {
    const canViewDiag = hasAnyRole(session, PERMISSIONS.CBT_CONFIG_MANAGE);
    return jsonNoStore({
      ok: false,
      configured: false,
      message: canViewDiag
        ? diag.message
        : 'Database CBT belum siap digunakan. Hubungi admin atau operator sekolah.',
      attempts: [],
      exam: null,
    });
  }

  try {
    const { searchParams } = new URL(request.url);
    const examId = (searchParams.get('exam_id') || '').trim();
    const attemptId = (searchParams.get('attempt_id') || '').trim();
    const mode = searchParams.get('mode') || '';

    if (attemptId && !isValidUuid(attemptId)) {
      return jsonNoStore({ error: 'Format parameter attempt_id tidak valid.' }, { status: 400 });
    }
    if (examId && !isValidUuid(examId)) {
      return jsonNoStore({ error: 'Format parameter exam_id tidak valid.' }, { status: 400 });
    }

    const cbtDb = createCbtSupabaseAdminClient();
    const mainDb = createSupabaseAdminClient();

    // Detail jawaban 1 attempt (untuk Modal Koreksi Esai / Lihat Jawaban)
    if (attemptId) {
      const { data: attempt } = await cbtDb
        .from('cbt_attempts')
        .select('*')
        .eq('id', attemptId)
        .maybeSingle();

      if (!attempt) {
        return jsonNoStore({ error: 'Sesi ujian tidak ditemukan.' }, { status: 404 });
      }
      const attAccess = await assertCanAccessCbtExam(
        cbtDb,
        session,
        attempt.exam_id as string,
        'MANAGE'
      );
      if (!attAccess.allowed) {
        return jsonNoStore(
          { error: attAccess.reason },
          { status: attAccess.exam === null ? 404 : 403 }
        );
      }

      const [{ data: questions }, { data: answers }] = await Promise.all([
        cbtDb.from('cbt_questions').select('*').eq('exam_id', attempt.exam_id).order('order_no'),
        cbtDb.from('cbt_attempt_answers').select('*').eq('attempt_id', attemptId),
      ]);

      const ansMap = new Map((answers || []).map((a) => [a.question_id as string, a]));
      const details = (questions || []).map((q, idx) => {
        const a = ansMap.get(q.id as string);
        return {
          no: idx + 1,
          question_id: q.id,
          question_type: q.question_type,
          content_html: q.content_html,
          options_json: q.options_json ?? null,
          weight: Number(q.weight) || 1,
          essay_rubric: q.essay_rubric,
          answer_key_json: q.answer_key_json,
          answer_id: a?.id ?? null,
          answer_json: a?.answer_json ?? null,
          essay_canvas_url: a?.essay_canvas_url ?? null,
          is_correct: a?.is_correct ?? null,
          score_awarded: Number(a?.score_awarded ?? 0),
          ai_suggested_score: a?.ai_suggested_score ?? null,
          ai_feedback: a?.ai_feedback ?? null,
          grader_note: a?.grader_note ?? null,
        };
      });

      return jsonNoStore({ ok: true, attempt, details });
    }

    if (!examId) {
      return jsonNoStore({ ok: true, configured: true, exam: null, attempts: [] });
    }

    const examAccess = await assertCanAccessCbtExam(cbtDb, session, examId, 'MANAGE');
    if (!examAccess.allowed) {
      return jsonNoStore(
        { error: examAccess.reason },
        { status: examAccess.exam === null ? 404 : 403 }
      );
    }

    // Mode Koreksi Esai per Nomor Soal (untuk Blind Grading / koreksi cepat lintas siswa)
    if (mode === 'essay_by_question') {
      const [{ data: essayQuestions }, { data: submittedAttempts }] = await Promise.all([
        cbtDb
          .from('cbt_questions')
          .select('id, order_no, content_html, weight, essay_rubric')
          .eq('exam_id', examId)
          .eq('question_type', 'ESAI')
          .order('order_no', { ascending: true }),
        cbtDb
          .from('cbt_attempts')
          .select('id, student_id, classroom_id, status, final_score')
          .eq('exam_id', examId)
          .in('status', ['SUBMITTED', 'GRADED'])
          .order('submitted_at', { ascending: true }),
      ]);

      const attemptIds = (submittedAttempts || []).map((a) => a.id as string);
      const studentIds = Array.from(
        new Set((submittedAttempts || []).map((a) => a.student_id as string))
      );
      const qIds = (essayQuestions || []).map((q) => q.id as string);

      const [{ data: ansRows }, { data: students }, { data: classrooms }] = await Promise.all([
        attemptIds.length > 0 && qIds.length > 0
          ? cbtDb
              .from('cbt_attempt_answers')
              .select('attempt_id, question_id, answer_json, essay_canvas_url, score_awarded, grader_note')
              .in('attempt_id', attemptIds)
              .in('question_id', qIds)
          : Promise.resolve({ data: [] }),
        studentIds.length > 0
          ? mainDb.from('students').select('id, full_name, nis').in('id', studentIds)
          : Promise.resolve({ data: [] }),
        mainDb.from('classrooms').select('id, name'),
      ]);

      const studentMap = new Map(
        (students || []).map((s) => [
          s.id as string,
          { name: s.full_name as string, nis: s.nis as string | null },
        ])
      );
      const clsMap = new Map((classrooms || []).map((c) => [c.id as string, c.name as string]));
      const ansLookup = new Map(
        (ansRows || []).map((a) => [`${a.attempt_id as string}:${a.question_id as string}`, a])
      );

      const grouped = (essayQuestions || []).map((q, qIdx) => ({
        no: qIdx + 1,
        question_id: q.id as string,
        order_no: Number(q.order_no) || qIdx + 1,
        content_html: q.content_html as string,
        weight: Number(q.weight) || 5,
        essay_rubric: (q.essay_rubric as string | null) ?? null,
        responses: (submittedAttempts || []).map((att, sIdx) => {
          const st = studentMap.get(att.student_id as string);
          const ans = ansLookup.get(`${att.id as string}:${q.id as string}`);
          return {
            attempt_id: att.id as string,
            blind_code: `Peserta #${String(sIdx + 1).padStart(2, '0')}`,
            student_name: st?.name || 'Siswa',
            classroom_name: clsMap.get(att.classroom_id as string) || '-',
            answer_text: String((ans?.answer_json as Record<string, unknown> | null)?.text || ''),
            essay_canvas_url: (ans?.essay_canvas_url as string | null) ?? null,
            score_awarded: Number(ans?.score_awarded ?? 0),
            grader_note: (ans?.grader_note as string | null) ?? '',
          };
        }),
      }));

      return jsonNoStore({ ok: true, essayQuestions: grouped });
    }

    const [{ data: exam }, { data: attempts, error: attErr }, { data: classrooms }, kkmCtx] =
      await Promise.all([
        cbtDb.from('cbt_exams').select('*').eq('id', examId).maybeSingle(),
        cbtDb
          .from('cbt_attempts')
          .select('*')
          .eq('exam_id', examId)
          .order('final_score', { ascending: false }),
        mainDb.from('classrooms').select('id, name, grade_level'),
        loadCbtKkmContext(mainDb),
      ]);

    if (attErr) {
      return apiErrorResponse(attErr, 'Gagal memuat hasil ujian CBT.', 500, 'GET /api/cbt/results');
    }

    const attemptStudentIds = Array.from(
      new Set((attempts || []).map((a) => String(a.student_id || '')).filter(Boolean))
    );
    const { data: students } =
      attemptStudentIds.length > 0
        ? await mainDb.from('students').select('id, full_name, nis').in('id', attemptStudentIds)
        : { data: [] };

    const studentMap = new Map(
      (students || []).map((s) => [
        s.id as string,
        { full_name: s.full_name as string, nis: (s.nis as string | null) ?? null },
      ])
    );
    const clsMap = new Map((classrooms || []).map((c) => [c.id as string, c.name as string]));

    const enriched = (attempts || []).map((a) => {
      const st = studentMap.get(a.student_id as string);
      return {
        ...a,
        student_name: st?.full_name || 'Siswa',
        student_nis: st?.nis || null,
        classroom_name: a.classroom_id ? clsMap.get(a.classroom_id as string) || '-' : '-',
        essay_pending: a.status === 'SUBMITTED' && !a.essay_graded_at,
      };
    });

    const scores = enriched
      .filter((a) => a.status === 'SUBMITTED' || a.status === 'GRADED')
      .map((a) => Number(a.final_score ?? 0));
    const kkm = resolveKkmFromContext(kkmCtx, {
      subjectId: (exam?.subject_id as string | undefined) ?? null,
      classroomIds: Array.isArray(exam?.classroom_ids) ? (exam.classroom_ids as string[]) : [],
      fallback: Number(exam?.passing_grade ?? 75),
    });
    const avg =
      scores.length > 0
        ? Number((scores.reduce((x, y) => x + y, 0) / scores.length).toFixed(2))
        : 0;
    const highest = scores.length > 0 ? Math.max(...scores) : 0;
    const lowest = scores.length > 0 ? Math.min(...scores) : 0;
    const passedCount = scores.filter((s) => s >= kkm).length;
    const pendingEssayCount = enriched.filter((a) => a.essay_pending).length;

    return jsonNoStore({
      ok: true,
      configured: true,
      exam,
      summary: {
        totalAttempts: enriched.length,
        gradedCount: scores.length,
        avg,
        highest,
        lowest,
        kkm,
        passedCount,
        passRate: scores.length > 0 ? Math.round((passedCount / scores.length) * 100) : 0,
        pendingEssayCount,
      },
      attempts: enriched,
    });
  } catch (err) {
    return apiErrorResponse(err, 'Gagal memuat hasil ujian CBT.', 500, 'GET /api/cbt/results');
  }
}

export async function POST(request: NextRequest) {
  const { session, errorResponse } = await requireApiRoles(PERMISSIONS.CBT_TEACHER_MANAGE);
  if (errorResponse || !session) return errorResponse!;

  const diag = diagnoseCbtSupabaseKey();
  if (!diag.ok) {
    const canViewDiag = hasAnyRole(session, PERMISSIONS.CBT_CONFIG_MANAGE);
    return jsonNoStore(
      {
        error: canViewDiag
          ? diag.message
          : 'Database CBT belum siap digunakan. Hubungi admin atau operator sekolah.',
      },
      { status: 503 }
    );
  }

  try {
    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return jsonNoStore({ error: 'Payload JSON tidak valid.' }, { status: 400 });
    }

    const parsed = PostSchema.safeParse(body);
    if (!parsed.success) {
      return jsonNoStore({ error: 'Payload tidak valid.' }, { status: 400 });
    }

    const cbtDb = createCbtSupabaseAdminClient();
    const mainDb = createSupabaseAdminClient();
    const v = parsed.data;

    if (v.action === 'GRADE_ESSAY') {
      const { data: attempt } = await cbtDb
        .from('cbt_attempts')
        .select('*')
        .eq('id', v.attempt_id)
        .maybeSingle();
      if (!attempt) {
        return jsonNoStore({ error: 'Attempt tidak ditemukan.' }, { status: 404 });
      }

      const gradeAccess = await assertCanAccessCbtExam(
        cbtDb,
        session,
        attempt.exam_id as string,
        'MANAGE'
      );
      if (!gradeAccess.allowed) {
        return jsonNoStore(
          { error: gradeAccess.reason },
          { status: gradeAccess.exam === null ? 404 : 403 }
        );
      }

      const { data: allQuestions } = await cbtDb
        .from('cbt_questions')
        .select('id, question_type, weight')
        .eq('exam_id', attempt.exam_id);

      const questionMap = new Map(
        (allQuestions || []).map((q) => [
          String(q.id),
          { questionType: String(q.question_type || ''), weight: Number(q.weight) || 1 },
        ])
      );

      // Deduplikasi per question_id dan tolak soal non-ESAI atau soal dari ujian lain
      const dedupScores = new Map<string, { score_awarded: number; grader_note: string | null }>();
      for (const s of v.scores) {
        const qInfo = questionMap.get(s.question_id);
        if (!qInfo || qInfo.questionType !== 'ESAI') {
          return jsonNoStore(
            {
              error:
                'Penilaian hanya dapat dilakukan pada butir soal bertipe ESAI milik jadwal ujian ini.',
            },
            { status: 400 }
          );
        }
        dedupScores.set(s.question_id, {
          score_awarded: s.score_awarded,
          grader_note: s.grader_note?.trim() || null,
        });
      }

      const nowIso = new Date().toISOString();
      for (const [questionId, entry] of dedupScores.entries()) {
        const maxWeight = questionMap.get(questionId)?.weight ?? 100;
        const clampedScore = Math.max(0, Math.min(maxWeight, Number(entry.score_awarded) || 0));
        await cbtDb.from('cbt_attempt_answers').upsert(
          {
            attempt_id: v.attempt_id,
            question_id: questionId,
            score_awarded: clampedScore,
            grader_note: entry.grader_note,
            graded_by: session.userId,
            graded_at: nowIso,
          },
          { onConflict: 'attempt_id,question_id' }
        );
      }

      const { data: allAnswers } = await cbtDb
        .from('cbt_attempt_answers')
        .select('question_id, score_awarded, graded_at')
        .eq('attempt_id', v.attempt_id);

      const maxPossible = (allQuestions || []).reduce(
        (sum, q) => sum + (Number(q.weight) || 1),
        0
      );

      let autoScore = 0;
      let essayScore = 0;
      const gradedEssayIds = new Set<string>();
      for (const a of allAnswers || []) {
        const qId = String(a.question_id);
        const sc = Number(a.score_awarded || 0);
        if (questionMap.get(qId)?.questionType === 'ESAI') {
          essayScore += sc;
          if (a.graded_at) gradedEssayIds.add(qId);
        } else {
          autoScore += sc;
        }
      }

      const essayQuestionIds = (allQuestions || [])
        .filter((q) => String(q.question_type || '') === 'ESAI')
        .map((q) => String(q.id));
      const allEssaysGraded = areAllEssayQuestionsGraded(essayQuestionIds, gradedEssayIds);

      const totalEarned = autoScore + essayScore;
      const finalScore =
        maxPossible > 0 ? Number(Math.min(100, (totalEarned / maxPossible) * 100).toFixed(2)) : 0;

      await cbtDb
        .from('cbt_attempts')
        .update({
          auto_score: Number(autoScore.toFixed(2)),
          essay_score: Number(essayScore.toFixed(2)),
          final_score: finalScore,
          status: allEssaysGraded ? 'GRADED' : 'SUBMITTED',
          essay_graded_at: allEssaysGraded ? nowIso : null,
          essay_graded_by: session.userId,
        })
        .eq('id', v.attempt_id);

      await logCbtAdminActivity(cbtDb, {
        session,
        action: 'GRADE_ESSAY',
        targetType: 'cbt_attempts',
        targetId: v.attempt_id,
        summary: `Menilai ${dedupScores.size} soal esai (nilai akhir: ${finalScore}, status: ${
          allEssaysGraded ? 'GRADED' : 'SUBMITTED'
        })`,
      });

      return jsonNoStore({
        ok: true,
        finalScore,
        allEssaysGraded,
        message: allEssaysGraded
          ? `Nilai esai berhasil disimpan. Nilai akhir diperbarui menjadi ${finalScore}.`
          : `Skor esai tersimpan (${finalScore}), masih ada soal esai lain yang belum dikoreksi.`,
      });
    }

    // SYNC_TO_PENILAIAN — Sinkronisasi langsung ke DB-1 SIMMS (/portal/penilaian)
    const syncAccess = await assertCanAccessCbtExam(cbtDb, session, v.exam_id, 'MANAGE');
    if (!syncAccess.allowed) {
      return jsonNoStore(
        { error: syncAccess.reason },
        { status: syncAccess.exam === null ? 404 : 403 }
      );
    }

    const [{ data: exam }, { data: attempts }, { data: activeYear }, { data: classrooms }] =
      await Promise.all([
        cbtDb.from('cbt_exams').select('*').eq('id', v.exam_id).maybeSingle(),
        cbtDb
          .from('cbt_attempts')
          .select('id, student_id, classroom_id, final_score, status')
          .eq('exam_id', v.exam_id)
          .in('status', ['SUBMITTED', 'GRADED']),
        mainDb.from('academic_years').select('id').eq('is_active', true).limit(1).maybeSingle(),
        mainDb.from('classrooms').select('id, grade_level'),
      ]);

    if (!exam) return jsonNoStore({ error: 'Ujian tidak ditemukan.' }, { status: 404 });
    if (!exam.subject_id) {
      return jsonNoStore(
        { error: 'Jadwal ujian belum memiliki mata pelajaran yang valid untuk sinkronisasi.' },
        { status: 400 }
      );
    }
    if (!activeYear?.id) {
      return jsonNoStore(
        { error: 'Tahun ajaran aktif tidak ditemukan di DB-1.' },
        { status: 400 }
      );
    }
    if (!attempts || attempts.length === 0) {
      return jsonNoStore(
        { error: 'Belum ada nilai siswa yang dapat disinkronkan.' },
        { status: 400 }
      );
    }

    const validAttempts = attempts.filter((a) => Boolean(a.classroom_id));
    if (validAttempts.length === 0) {
      return jsonNoStore(
        { error: 'Belum ada nilai siswa dengan rombel valid yang dapat disinkronkan.' },
        { status: 400 }
      );
    }

    const syncedAttemptIds: string[] = [];

    if (v.target_type === 'STS' || v.target_type === 'SAS') {
      const upsertRows = validAttempts.map((a) => ({
        academic_year_id: activeYear.id,
        subject_id: exam.subject_id,
        classroom_id: a.classroom_id,
        student_id: a.student_id,
        exam_type: v.target_type,
        score: Number(a.final_score ?? 0),
        notes: `Sinkron CBT: ${exam.title}`,
        recorded_by: session.userId,
      }));

      const { error: syncErr } = await mainDb
        .from('assessment_exam_scores')
        .upsert(upsertRows, {
          onConflict: 'academic_year_id,subject_id,classroom_id,student_id,exam_type',
        });

      if (syncErr) {
        return apiErrorResponse(
          syncErr,
          'Gagal menyinkronkan nilai ke tabel STS/SAS Penilaian.',
          500,
          'POST /api/cbt/results (SYNC_TO_PENILAIAN)'
        );
      }
      for (const a of validAttempts) syncedAttemptIds.push(String(a.id));
    } else {
      // SUMATIF — buat kolom per grade_level
      const gradeByCls = new Map(
        (classrooms || []).map((c) => [c.id as string, String(c.grade_level ?? '7')])
      );
      const byGrade = new Map<string, typeof validAttempts>();
      for (const a of validAttempts) {
        const g = gradeByCls.get(a.classroom_id as string) || '7';
        const list = byGrade.get(g) || [];
        list.push(a);
        byGrade.set(g, list);
      }

      const label = v.column_label?.trim() || `CBT: ${String(exam.title).slice(0, 50)}`;
      for (const [gradeLevel, list] of byGrade.entries()) {
        const { data: existingCol } = await mainDb
          .from('assessment_columns')
          .select('id')
          .eq('academic_year_id', activeYear.id)
          .eq('subject_id', exam.subject_id)
          .eq('grade_level', gradeLevel)
          .eq('category', 'SUMATIF')
          .eq('label', label)
          .maybeSingle();

        let columnId = existingCol?.id as string | undefined;
        if (!columnId) {
          const { data: newCol, error: colErr } = await mainDb
            .from('assessment_columns')
            .insert({
              academic_year_id: activeYear.id,
              subject_id: exam.subject_id,
              grade_level: gradeLevel,
              category: 'SUMATIF',
              naming_mode: 'CUSTOM',
              label,
              created_by: session.userId,
            })
            .select('id')
            .single();
          if (colErr || !newCol) continue;
          columnId = newCol.id as string;
        }

        const scoreRows = list.map((a) => ({
          column_id: columnId,
          student_id: a.student_id,
          classroom_id: a.classroom_id,
          score: Number(a.final_score ?? 0),
          recorded_by: session.userId,
        }));
        const { error: scErr } = await mainDb
          .from('assessment_column_scores')
          .upsert(scoreRows, { onConflict: 'column_id,student_id' });
        if (!scErr) {
          for (const a of list) syncedAttemptIds.push(String(a.id));
        }
      }
    }

    if (syncedAttemptIds.length === 0) {
      return jsonNoStore(
        { error: 'Gagal menyimpan nilai sinkronisasi ke Modul Penilaian.' },
        { status: 500 }
      );
    }

    const nowIso = new Date().toISOString();
    await cbtDb
      .from('cbt_attempts')
      .update({ synced_to_assessment_at: nowIso })
      .in('id', syncedAttemptIds);

    await logCbtAdminActivity(cbtDb, {
      session,
      action: 'SYNC_GRADES',
      targetType: 'cbt_exams',
      targetId: v.exam_id,
      summary: `Menyinkronkan ${syncedAttemptIds.length} nilai CBT "${exam.title}" ke Modul Penilaian (${v.target_type})`,
    });

    return jsonNoStore({
      ok: true,
      syncedCount: syncedAttemptIds.length,
      message: `${syncedAttemptIds.length} nilai siswa berhasil disinkronkan ke Modul Penilaian (${v.target_type}).`,
    });
  } catch (err) {
    return apiErrorResponse(err, 'Gagal memproses nilai CBT.', 500, 'POST /api/cbt/results');
  }
}
