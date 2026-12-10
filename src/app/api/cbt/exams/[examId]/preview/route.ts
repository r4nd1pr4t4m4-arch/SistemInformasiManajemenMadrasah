import { NextRequest, NextResponse } from 'next/server';
import { requireApiRoles, PERMISSIONS } from '@/lib/auth/api-guard';
import { apiErrorResponse } from '@/lib/security/api-error';
import { createSupabaseAdminClient } from '@/lib/supabase/admin';
import {
  createCbtSupabaseAdminClient,
  diagnoseCbtSupabaseKey,
} from '@/lib/supabase/cbt-admin';
import { assertCanAccessCbtExam } from '@/lib/cbt/access';
import { isValidUuid } from '@/lib/cbt/dashboard-helpers';
import { loadCbtKkmContext, resolveKkmFromContext } from '@/lib/cbt/kkm';

const NO_STORE_HEADERS = {
  'Cache-Control': 'no-store, private',
  Pragma: 'no-cache',
};

function jsonNoStore(body: unknown, status = 200): NextResponse {
  return NextResponse.json(body, { status, headers: NO_STORE_HEADERS });
}

function withNoStore(res: NextResponse): NextResponse {
  res.headers.set('Cache-Control', 'no-store, private');
  res.headers.set('Pragma', 'no-cache');
  return res;
}

export async function GET(
  _request: NextRequest,
  context: { params: Promise<{ examId: string }> }
) {
  const { session, errorResponse } = await requireApiRoles(PERMISSIONS.CBT_TEACHER_MANAGE);
  if (errorResponse || !session) return withNoStore(errorResponse!);

  const diag = diagnoseCbtSupabaseKey();
  if (!diag.ok) {
    return jsonNoStore({ error: diag.message }, 503);
  }

  try {
    const { examId } = await context.params;
    if (!isValidUuid(examId)) {
      return jsonNoStore({ error: 'ID ujian tidak valid.' }, 400);
    }

    const cbtDb = createCbtSupabaseAdminClient();
    const access = await assertCanAccessCbtExam(cbtDb, session, examId, 'MANAGE');
    if (!access.exam) {
      return jsonNoStore({ error: 'Jadwal ujian tidak ditemukan.' }, 404);
    }
    if (!access.allowed) {
      return jsonNoStore({ error: access.reason || 'Akses ditolak.' }, 403);
    }

    const exam = access.exam;
    const mainDb = createSupabaseAdminClient();
    const [{ data: questions, error: qErr }, { data: cfg }] = await Promise.all([
      cbtDb
        .from('cbt_questions')
        .select(
          'id, question_type, order_no, content_html, media_url, audio_url, max_audio_plays, options_json, answer_key_json, essay_rubric, essay_min_chars, weight, is_required'
        )
        .eq('exam_id', examId)
        .order('order_no', { ascending: true })
        .order('created_at', { ascending: true }),
      cbtDb.from('cbt_config').select('enable_essay_canvas').eq('id', 'default').maybeSingle(),
    ]);

    if (qErr) {
      return withNoStore(
        apiErrorResponse(
          qErr,
          'Gagal memuat butir soal ujian.',
          500,
          'GET /api/cbt/exams/[examId]/preview'
        )
      );
    }

    const [{ data: subject }, kkmCtx] = await Promise.all([
      exam.subject_id
        ? mainDb.from('subjects').select('name').eq('id', exam.subject_id).maybeSingle()
        : Promise.resolve({ data: null }),
      loadCbtKkmContext(mainDb, (exam.academic_year_id as string | null) ?? null),
    ]);

    const effectiveKkm = resolveKkmFromContext(kkmCtx, {
      subjectId: (exam.subject_id as string | null) ?? null,
      classroomIds: Array.isArray(exam.classroom_ids)
        ? (exam.classroom_ids as string[])
        : [],
      fallback: Number(exam.passing_grade ?? 75),
    });

    return jsonNoStore({
      ok: true,
      exam: {
        id: exam.id,
        title: exam.title,
        subject_name: (subject?.name as string | undefined) || null,
        duration_minutes: Number(exam.duration_minutes) || 60,
        kkm: effectiveKkm,
        status: exam.status,
      },
      config: {
        enable_essay_canvas: cfg?.enable_essay_canvas ?? true,
      },
      questions: questions || [],
    });
  } catch (err) {
    return withNoStore(
      apiErrorResponse(
        err,
        'Gagal memuat pratinjau ujian.',
        500,
        'GET /api/cbt/exams/[examId]/preview'
      )
    );
  }
}
