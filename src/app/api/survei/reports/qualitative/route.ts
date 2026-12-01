import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { PERMISSIONS, requireApiRoles } from '@/lib/auth/api-guard';
import { apiErrorResponse } from '@/lib/security/api-error';
import { SURVEY_DEFAULT_QUALITATIVE_THEMES } from '@/lib/domain/survei';
import {
  createSurveySupabaseAdminClient,
  isSurveySupabaseConfigured,
} from '@/lib/supabase/survey-admin';
import { UUID_REGEX } from '@/lib/survei/server-service';

const tagSchema = z.object({
  periodId: z.string().uuid(),
  responseId: z.string().uuid(),
  questionCode: z.string().trim().min(2).max(20),
  themeLabel: z.string().trim().min(2).max(60),
});

const QUALITATIVE_MODULES = [
  'SISWA_REFLEKSI',
  'GTK_REFLEKSI',
  'ORTU_REFLEKSI',
  'SISWA_RUTIN',
] as const;

/**
 * GET /api/survei/reports/qualitative?periodId=<uuid>&mode=clean|raw&group=ALL|SISWA|GTK|ORANG_TUA
 * Mengambil seluruh isian refleksi & harapan secara 100% ANONIM beserta tag tema besarnya.
 */
export async function GET(request: NextRequest) {
  const { errorResponse } = await requireApiRoles(
    PERMISSIONS.SURVEI_REPORT_VIEW
  );
  if (errorResponse) return errorResponse;

  if (!isSurveySupabaseConfigured()) {
    return NextResponse.json({
      configured: false,
      items: [],
      themes: SURVEY_DEFAULT_QUALITATIVE_THEMES,
      themeCounts: {},
    });
  }

  try {
    const periodId = request.nextUrl.searchParams.get('periodId');
    if (!periodId || !UUID_REGEX.test(periodId)) {
      return NextResponse.json(
        { error: 'Parameter periodId wajib berupa UUID yang valid.' },
        { status: 400 }
      );
    }

    const mode =
      request.nextUrl.searchParams.get('mode') === 'raw' ? 'raw' : 'clean';
    const groupFilter = (
      request.nextUrl.searchParams.get('group') || 'ALL'
    ).toUpperCase();

    const surveyDb = createSurveySupabaseAdminClient();

    let respQuery = surveyDb
      .from('survey_responses')
      .select(
        'id, respondent_group, module_code, classroom_name_snapshot, gtk_category_snapshot, answers, quality_status, submitted_date'
      )
      .eq('period_id', periodId)
      .in('module_code', [...QUALITATIVE_MODULES])
      .order('submitted_date', { ascending: false })
      .limit(300);

    if (mode === 'clean') {
      respQuery = respQuery.eq('quality_status', 'VALID');
    }
    if (
      groupFilter === 'SISWA' ||
      groupFilter === 'GTK' ||
      groupFilter === 'ORANG_TUA'
    ) {
      respQuery = respQuery.eq('respondent_group', groupFilter);
    }

    const [respRes, bankRes, tagsRes] = await Promise.all([
      respQuery,
      surveyDb
        .from('survey_question_bank')
        .select('code, dimension, prompt, question_type')
        .eq('question_type', 'TEXT'),
      surveyDb
        .from('survey_qualitative_tags')
        .select('response_id, question_code, theme_label')
        .eq('period_id', periodId),
    ]);

    if (respRes.error || bankRes.error || tagsRes.error) {
      return apiErrorResponse(
        respRes.error ?? bankRes.error ?? tagsRes.error,
        'Gagal memuat data jawaban kualitatif dari DB Survei.',
        503,
        'GET /api/survei/reports/qualitative (queries)'
      );
    }

    const questionMeta = new Map(
      (bankRes.data ?? []).map((q) => [
        q.code as string,
        { dimension: q.dimension as string, prompt: q.prompt as string },
      ])
    );

    const tagsMap = new Map<string, string[]>();
    const themeCounts: Record<string, number> = {};
    for (const theme of SURVEY_DEFAULT_QUALITATIVE_THEMES) {
      themeCounts[theme] = 0;
    }

    for (const t of tagsRes.data ?? []) {
      const key = `${t.response_id}::${t.question_code}`;
      const list = tagsMap.get(key) ?? [];
      list.push(t.theme_label as string);
      tagsMap.set(key, list);
    }

    const items: Array<{
      responseId: string;
      respondentGroup: string;
      moduleCode: string;
      segmentLabel: string;
      questionCode: string;
      dimension: string;
      text: string;
      qualityStatus: string;
      tags: string[];
    }> = [];

    for (const row of respRes.data ?? []) {
      const ans = (row.answers ?? {}) as Record<string, unknown>;
      for (const [code, val] of Object.entries(ans)) {
        if (typeof val !== 'string' || !val.trim()) continue;
        const meta = questionMeta.get(code);
        if (!meta) continue;
        const seg =
          row.respondent_group === 'GTK'
            ? row.gtk_category_snapshot || 'GTK'
            : row.classroom_name_snapshot
            ? `Kelas ${row.classroom_name_snapshot}`
            : row.respondent_group;

        const itemTags = tagsMap.get(`${row.id}::${code}`) ?? [];
        for (const lbl of itemTags) {
          themeCounts[lbl] = (themeCounts[lbl] ?? 0) + 1;
        }

        items.push({
          responseId: row.id as string,
          respondentGroup: row.respondent_group as string,
          moduleCode: row.module_code as string,
          segmentLabel: seg,
          questionCode: code,
          dimension: meta.dimension,
          text: val.trim(),
          qualityStatus: row.quality_status as string,
          tags: itemTags,
        });
      }
    }

    return NextResponse.json({
      configured: true,
      themes: SURVEY_DEFAULT_QUALITATIVE_THEMES,
      themeCounts,
      items,
    });
  } catch (err) {
    return apiErrorResponse(
      err,
      'Gagal memuat jawaban kualitatif survei.',
      500,
      'GET /api/survei/reports/qualitative'
    );
  }
}

export async function POST(request: NextRequest) {
  const { errorResponse } = await requireApiRoles(
    PERMISSIONS.SURVEI_REPORT_VIEW
  );
  if (errorResponse) return errorResponse;

  if (!isSurveySupabaseConfigured()) {
    return NextResponse.json(
      { error: 'Database Survei belum dikonfigurasi.' },
      { status: 503 }
    );
  }

  try {
    const body = await request.json().catch(() => null);
    const parsed = tagSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || 'Data tag tidak valid.' },
        { status: 400 }
      );
    }

    const surveyDb = createSurveySupabaseAdminClient();
    const { error } = await surveyDb.from('survey_qualitative_tags').upsert(
      {
        period_id: parsed.data.periodId,
        response_id: parsed.data.responseId,
        question_code: parsed.data.questionCode,
        theme_label: parsed.data.themeLabel,
      },
      {
        onConflict: 'response_id,question_code,theme_label',
        ignoreDuplicates: true,
      }
    );

    if (error) {
      return apiErrorResponse(
        error,
        'Gagal menyimpan tag tema kualitatif.',
        500,
        'POST /api/survei/reports/qualitative'
      );
    }

    return NextResponse.json({ ok: true });
  } catch (err) {
    return apiErrorResponse(
      err,
      'Gagal menyimpan tag tema.',
      500,
      'POST /api/survei/reports/qualitative'
    );
  }
}

export async function DELETE(request: NextRequest) {
  const { errorResponse } = await requireApiRoles(
    PERMISSIONS.SURVEI_REPORT_VIEW
  );
  if (errorResponse) return errorResponse;

  if (!isSurveySupabaseConfigured()) {
    return NextResponse.json(
      { error: 'Database Survei belum dikonfigurasi.' },
      { status: 503 }
    );
  }

  try {
    const body = await request.json().catch(() => null);
    const parsed = tagSchema.omit({ periodId: true }).safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: 'Data penghapusan tag tidak valid.' },
        { status: 400 }
      );
    }

    const surveyDb = createSurveySupabaseAdminClient();
    const { error } = await surveyDb
      .from('survey_qualitative_tags')
      .delete()
      .eq('response_id', parsed.data.responseId)
      .eq('question_code', parsed.data.questionCode)
      .eq('theme_label', parsed.data.themeLabel);

    if (error) {
      return apiErrorResponse(
        error,
        'Gagal menghapus tag tema.',
        500,
        'DELETE /api/survei/reports/qualitative'
      );
    }

    return NextResponse.json({ ok: true });
  } catch (err) {
    return apiErrorResponse(
      err,
      'Gagal menghapus tag tema.',
      500,
      'DELETE /api/survei/reports/qualitative'
    );
  }
}
