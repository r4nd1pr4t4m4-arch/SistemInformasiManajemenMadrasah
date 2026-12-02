import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireApiRoles, PERMISSIONS } from '@/lib/auth/api-guard';
import { apiErrorResponse } from '@/lib/security/api-error';
import { createSupabaseAdminClient } from '@/lib/supabase/admin';
import {
  createCbtSupabaseAdminClient,
  diagnoseCbtSupabaseKey,
} from '@/lib/supabase/cbt-admin';
import { logCbtAdminActivity } from '@/lib/cbt/audit';
import { assertCanAccessCbtExam } from '@/lib/cbt/access';
import { loadCbtKkmContext, resolveKkmFromContext } from '@/lib/cbt/kkm';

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
    .min(1),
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
    return NextResponse.json({
      ok: false,
      configured: false,
      message: diag.message,
      attempts: [],
      exam: null,
    });
  }

  try {
    const { searchParams } = new URL(request.url);
    const examId = searchParams.get('exam_id') || '';
    const attemptId = searchParams.get('attempt_id') || '';
    const mode = searchParams.get('mode') || '';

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
        return NextResponse.json({ error: 'Sesi ujian tidak ditemukan.' }, { status: 404 });
      }
      const attAccess = await assertCanAccessCbtExam(cbtDb, session, attempt.exam_id as string, 'MANAGE');
      if (!attAccess.allowed) {
        return NextResponse.json({ error: attAccess.reason }, { status: 403 });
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

      return NextResponse.json({ ok: true, attempt, details });
    }

    if (!examId) {
      return NextResponse.json({ ok: true, configured: true, exam: null, attempts: [] });
    }

    const examAccess = await assertCanAccessCbtExam(cbtDb, session, examId, 'MANAGE');
    if (!examAccess.allowed) {
      return NextResponse.json({ error: examAccess.reason }, { status: 403 });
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
      const studentIds = Array.from(new Set((submittedAttempts || []).map((a) => a.student_id as string)));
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
        (students || []).map((s) => [s.id as string, { name: s.full_name as string, nis: s.nis as string | null }])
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

      return NextResponse.json({ ok: true, essayQuestions: grouped });
    }

    const [{ data: exam }, { data: attempts, error: attErr }, { data: students }, { data: classrooms }, kkmCtx] =
      await Promise.all([
        cbtDb.from('cbt_exams').select('*').eq('id', examId).maybeSingle(),
        cbtDb
          .from('cbt_attempts')
          .select('*')
          .eq('exam_id', examId)
          .order('final_score', { ascending: false }),
        mainDb.from('students').select('id, full_name, nis'),
        mainDb.from('classrooms').select('id, name, grade_level'),
        loadCbtKkmContext(mainDb),
      ]);

    if (attErr) {
      return apiErrorResponse(attErr, 'Gagal memuat hasil ujian CBT.', 500, 'GET /api/cbt/results');
    }

    const studentMap = new Map(
      (students || []).map((s) => [s.id as string, { full_name: s.full_name as string, nis: (s.nis as string | null) ?? null }])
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
    const avg = scores.length > 0 ? Number((scores.reduce((x, y) => x + y, 0) / scores.length).toFixed(2)) : 0;
    const highest = scores.length > 0 ? Math.max(...scores) : 0;
    const lowest = scores.length > 0 ? Math.min(...scores) : 0;
    const passedCount = scores.filter((s) => s >= kkm).length;
    const pendingEssayCount = enriched.filter((a) => a.essay_pending).length;

    return NextResponse.json({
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
  if (!diag.ok) return NextResponse.json({ error: diag.message }, { status: 503 });

  try {
    const body = await request.json();
    const parsed = PostSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: 'Payload tidak valid.' }, { status: 400 });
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
        return NextResponse.json({ error: 'Attempt tidak ditemukan.' }, { status: 404 });
      }

      const gradeAccess = await assertCanAccessCbtExam(cbtDb, session, attempt.exam_id as string, 'MANAGE');
      if (!gradeAccess.allowed) {
        return NextResponse.json({ error: gradeAccess.reason }, { status: 403 });
      }

      const { data: allQuestions } = await cbtDb
        .from('cbt_questions')
        .select('id, question_type, weight')
        .eq('exam_id', attempt.exam_id);
      const weightByQ = new Map((allQuestions || []).map((q) => [q.id as string, Number(q.weight) || 1]));

      for (const s of v.scores) {
        const maxWeight = weightByQ.get(s.question_id) ?? 100;
        const clampedScore = Math.max(0, Math.min(maxWeight, Number(s.score_awarded) || 0));
        await cbtDb.from('cbt_attempt_answers').upsert(
          {
            attempt_id: v.attempt_id,
            question_id: s.question_id,
            score_awarded: clampedScore,
            grader_note: s.grader_note || null,
            graded_by: session.userId,
            graded_at: new Date().toISOString(),
          },
          { onConflict: 'attempt_id,question_id' }
        );
      }

      const { data: allAnswers } = await cbtDb
        .from('cbt_attempt_answers')
        .select('question_id, score_awarded')
        .eq('attempt_id', v.attempt_id);

      const qTypeMap = new Map((allQuestions || []).map((q) => [q.id as string, q.question_type as string]));
      const maxPossible = (allQuestions || []).reduce((sum, q) => sum + (Number(q.weight) || 1), 0);

      let autoScore = 0;
      let essayScore = 0;
      for (const a of allAnswers || []) {
        const sc = Number(a.score_awarded || 0);
        if (qTypeMap.get(a.question_id as string) === 'ESAI') essayScore += sc;
        else autoScore += sc;
      }

      const totalEarned = autoScore + essayScore;
      const finalScore =
        maxPossible > 0 ? Number(Math.min(100, (totalEarned / maxPossible) * 100).toFixed(2)) : 0;

      await cbtDb
        .from('cbt_attempts')
        .update({
          auto_score: Number(autoScore.toFixed(2)),
          essay_score: Number(essayScore.toFixed(2)),
          final_score: finalScore,
          status: 'GRADED',
          essay_graded_at: new Date().toISOString(),
          essay_graded_by: session.userId,
        })
        .eq('id', v.attempt_id);

      return NextResponse.json({
        ok: true,
        finalScore,
        message: `Nilai esai berhasil disimpan. Nilai akhir diperbarui menjadi ${finalScore}.`,
      });
    }

    // SYNC_TO_PENILAIAN — Sinkronisasi langsung ke DB-1 SIMMS (/portal/penilaian)
    if (v.action === 'SYNC_TO_PENILAIAN') {
      const syncAccess = await assertCanAccessCbtExam(cbtDb, session, v.exam_id, 'MANAGE');
      if (!syncAccess.allowed) {
        return NextResponse.json({ error: syncAccess.reason }, { status: 403 });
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

      if (!exam) return NextResponse.json({ error: 'Ujian tidak ditemukan.' }, { status: 404 });
      if (!activeYear?.id) {
        return NextResponse.json({ error: 'Tahun ajaran aktif tidak ditemukan di DB-1.' }, { status: 400 });
      }
      if (!attempts || attempts.length === 0) {
        return NextResponse.json({ error: 'Belum ada nilai siswa yang dapat disinkronkan.' }, { status: 400 });
      }

      const validAttempts = attempts.filter((a) => Boolean(a.classroom_id));
      let syncedCount = 0;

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
        syncedCount = upsertRows.length;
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
          if (!scErr) syncedCount += scoreRows.length;
        }
      }

      const nowIso = new Date().toISOString();
      await cbtDb
        .from('cbt_attempts')
        .update({ synced_to_assessment_at: nowIso })
        .in(
          'id',
          validAttempts.map((a) => a.id as string)
        );

      await logCbtAdminActivity(cbtDb, {
        session,
        action: 'SYNC_GRADES',
        targetType: 'cbt_exams',
        targetId: v.exam_id,
        summary: `Menyinkronkan ${syncedCount} nilai CBT "${exam.title}" ke Modul Penilaian (${v.target_type})`,
      });

      return NextResponse.json({
        ok: true,
        syncedCount,
        message: `${syncedCount} nilai siswa berhasil disinkronkan ke Modul Penilaian (${v.target_type}).`,
      });
    }

    return NextResponse.json({ error: 'Aksi tidak dikenal.' }, { status: 400 });
  } catch (err) {
    return apiErrorResponse(err, 'Gagal memproses nilai CBT.', 500, 'POST /api/cbt/results');
  }
}
