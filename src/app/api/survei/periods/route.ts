import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { PERMISSIONS, requireApiRoles } from '@/lib/auth/api-guard';
import { apiErrorResponse } from '@/lib/security/api-error';
import { recordAuditLog } from '@/lib/security/audit-log';
import {
  createSupabaseAdminClient,
  isSupabaseAdminConfigured,
} from '@/lib/supabase/admin';
import {
  createSurveySupabaseAdminClient,
  diagnoseSurveySupabaseKey,
} from '@/lib/supabase/survey-admin';
import {
  SURVEY_EXPECTED_QUESTION_BANK_COUNT,
  SURVEY_PERIOD_SLUG_REGEX,
} from '@/lib/domain/survei';
import {
  fetchAllSupabaseRows,
  syncSurveyPeriodSchedules,
} from '@/lib/survei/server-service';

const createPeriodSchema = z.object({
  academic_year_id: z.string().uuid('Tahun ajaran tidak valid.'),
  semester: z.enum(['GANJIL', 'GENAP']),
  title: z
    .string()
    .trim()
    .min(5, 'Judul periode survei minimal 5 karakter.')
    .max(160, 'Judul periode survei maksimal 160 karakter.'),
  public_parent_slug: z
    .string()
    .trim()
    .toLowerCase()
    .min(4, 'Slug tautan orang tua minimal 4 karakter.')
    .max(80, 'Slug tautan orang tua maksimal 80 karakter.')
    .regex(
      SURVEY_PERIOD_SLUG_REGEX,
      'Slug hanya boleh huruf kecil, angka, dan tanda hubung (-).'
    ),
  status: z.enum(['DRAFT', 'OPEN', 'CLOSED', 'ARCHIVED']).default('DRAFT'),
  starts_at: z.string().datetime({ offset: true }).nullable().optional(),
  ends_at: z.string().datetime({ offset: true }).nullable().optional(),
  subject_sampling_rounding: z.enum(['FLOOR', 'CEIL']).default('FLOOR'),
  require_student_completion_for_report: z.boolean().default(true),
  min_respondents_k_anonymity: z.coerce
    .number()
    .int()
    .min(1, 'Ambang K-Anonymity minimal 1.')
    .max(50, 'Ambang K-Anonymity maksimal 50.')
    .default(5),
});

export async function GET() {
  const { errorResponse } = await requireApiRoles(PERMISSIONS.SURVEI_MANAGE);
  if (errorResponse) return errorResponse;

  try {
    // Ambil daftar Tahun Ajaran dari DB Utama (DB-1)
    let academicYears: Array<{
      id: string;
      name: string;
      semester: string;
      is_active: boolean;
    }> = [];

    if (isSupabaseAdminConfigured()) {
      const mainDb = createSupabaseAdminClient();
      const { data: yearsData, error: yearsErr } = await mainDb
        .from('academic_years')
        .select('id, name, semester, is_active')
        .order('is_active', { ascending: false })
        .order('name', { ascending: false });
      if (yearsErr) {
        console.error('[GET /api/survei/periods] academic_years error:', yearsErr);
      } else {
        academicYears = yearsData ?? [];
      }
    }

    const keyDiag = diagnoseSurveySupabaseKey();
    const pepperConfigured =
      (process.env.SURVEY_ANONYMITY_PEPPER?.trim().length ?? 0) >= 16;

    if (!keyDiag.ok) {
      return NextResponse.json({
        configured: false,
        configError: keyDiag.message,
        pepperConfigured,
        questionBankCount: 0,
        expectedQuestionBankCount: SURVEY_EXPECTED_QUESTION_BANK_COUNT,
        academicYears,
        periods: [],
      });
    }

    const surveyDb = createSurveySupabaseAdminClient();
    await syncSurveyPeriodSchedules(surveyDb);

    type PeriodCompletionRow = {
      period_id: string;
      respondent_group: string;
      status: string;
    };
    type PeriodResponseRow = {
      period_id: string;
      quality_status: string;
    };

    const [periodsRes, bankCountRes, completionsRes, responsesRes] =
      await Promise.all([
        surveyDb
          .from('survey_periods')
          .select('*')
          .order('created_at', { ascending: false }),
        surveyDb
          .from('survey_question_bank')
          .select('code', { count: 'exact', head: true })
          .eq('is_active', true),
        fetchAllSupabaseRows<PeriodCompletionRow>((from, to) =>
          surveyDb
            .from('survey_completion_status')
            .select('period_id, respondent_group, status')
            .order('id', { ascending: true })
            .range(from, to)
        ),
        fetchAllSupabaseRows<PeriodResponseRow>((from, to) =>
          surveyDb
            .from('survey_responses')
            .select('period_id, quality_status')
            .order('id', { ascending: true })
            .range(from, to)
        ),
      ]);

    if (periodsRes.error) {
      return apiErrorResponse(
        periodsRes.error,
        'Gagal memuat daftar periode survei dari DB Survei. Pastikan migrasi SQL sudah dijalankan.',
        503,
        'GET /api/survei/periods'
      );
    }

    if (bankCountRes.error || completionsRes.error || responsesRes.error) {
      return apiErrorResponse(
        bankCountRes.error ?? completionsRes.error ?? responsesRes.error,
        'Gagal memuat statistik pendukung survei dari DB Survei.',
        503,
        'GET /api/survei/periods (stats)'
      );
    }

    const completionStats = new Map<
      string,
      { siswaTuntas: number; gtkTuntas: number; ortuTuntas: number }
    >();
    for (const row of completionsRes.data ?? []) {
      const current = completionStats.get(row.period_id) ?? {
        siswaTuntas: 0,
        gtkTuntas: 0,
        ortuTuntas: 0,
      };
      if (row.status === 'TUNTAS') {
        if (row.respondent_group === 'SISWA') current.siswaTuntas++;
        else if (row.respondent_group === 'GTK') current.gtkTuntas++;
        else if (row.respondent_group === 'ORANG_TUA') current.ortuTuntas++;
      }
      completionStats.set(row.period_id, current);
    }

    const responseStats = new Map<
      string,
      { total: number; valid: number; suspect: number; excluded: number }
    >();
    for (const row of responsesRes.data ?? []) {
      const current = responseStats.get(row.period_id) ?? {
        total: 0,
        valid: 0,
        suspect: 0,
        excluded: 0,
      };
      current.total++;
      if (row.quality_status === 'VALID') current.valid++;
      else if (row.quality_status === 'SUSPECT') current.suspect++;
      else if (row.quality_status === 'EXCLUDED') current.excluded++;
      responseStats.set(row.period_id, current);
    }

    const enrichedPeriods = (periodsRes.data ?? []).map((period) => ({
      ...period,
      stats: {
        ...(completionStats.get(period.id) ?? {
          siswaTuntas: 0,
          gtkTuntas: 0,
          ortuTuntas: 0,
        }),
        responses: responseStats.get(period.id) ?? {
          total: 0,
          valid: 0,
          suspect: 0,
          excluded: 0,
        },
      },
    }));

    return NextResponse.json({
      configured: true,
      pepperConfigured,
      questionBankCount: bankCountRes.count ?? 0,
      expectedQuestionBankCount: SURVEY_EXPECTED_QUESTION_BANK_COUNT,
      academicYears,
      periods: enrichedPeriods,
    });
  } catch (err) {
    return apiErrorResponse(
      err,
      'Gagal memuat data manajemen periode survei.',
      500,
      'GET /api/survei/periods'
    );
  }
}

export async function POST(request: NextRequest) {
  const { session, errorResponse } = await requireApiRoles(
    PERMISSIONS.SURVEI_MANAGE
  );
  if (errorResponse) return errorResponse;

  const postKeyDiag = diagnoseSurveySupabaseKey();
  if (!postKeyDiag.ok) {
    return NextResponse.json(
      { error: postKeyDiag.message },
      { status: 503 }
    );
  }

  try {
    const body = await request.json().catch(() => null);
    const parsed = createPeriodSchema.safeParse(body);
    if (!parsed.success) {
      const firstIssue = parsed.error.issues[0]?.message || 'Data tidak valid.';
      return NextResponse.json({ error: firstIssue }, { status: 400 });
    }

    const payload = parsed.data;
    if (
      payload.starts_at &&
      payload.ends_at &&
      new Date(payload.ends_at).getTime() <= new Date(payload.starts_at).getTime()
    ) {
      return NextResponse.json(
        { error: 'Tanggal selesai harus lebih besar dari tanggal mulai.' },
        { status: 400 }
      );
    }

    if (!isSupabaseAdminConfigured()) {
      return NextResponse.json(
        { error: 'Konfigurasi database utama (DB-1) belum lengkap.' },
        { status: 503 }
      );
    }

    // Verifikasi Tahun Ajaran dari DB Utama untuk snapshot label yang akurat
    const mainDb = createSupabaseAdminClient();
    const { data: yearRow, error: yearErr } = await mainDb
      .from('academic_years')
      .select('id, name, semester')
      .eq('id', payload.academic_year_id)
      .single();

    if (yearErr || !yearRow) {
      return NextResponse.json(
        { error: 'Tahun ajaran tidak ditemukan pada database utama.' },
        { status: 404 }
      );
    }

    const surveyDb = createSurveySupabaseAdminClient();
    await syncSurveyPeriodSchedules(surveyDb);

    // Cegah membuka periode yang jadwal selesainya sudah lewat & cegah > 1 periode OPEN
    if (payload.status === 'OPEN') {
      if (
        payload.ends_at &&
        new Date(payload.ends_at).getTime() <= Date.now()
      ) {
        return NextResponse.json(
          {
            error:
              'Jadwal selesai periode sudah terlewati. Perbarui atau kosongkan Jadwal Selesai sebelum membuka survei.',
          },
          { status: 400 }
        );
      }

      const { data: existingOpen, error: existingOpenErr } = await surveyDb
        .from('survey_periods')
        .select('id, title')
        .eq('status', 'OPEN')
        .limit(1);

      if (existingOpenErr) {
        return apiErrorResponse(
          existingOpenErr,
          'Gagal memverifikasi status periode aktif.',
          503,
          'POST /api/survei/periods (open check)'
        );
      }

      if (existingOpen && existingOpen.length > 0) {
        return NextResponse.json(
          {
            error: `Masih ada periode survei aktif ("${existingOpen[0].title}"). Tutup periode tersebut terlebih dahulu sebelum membuka periode baru.`,
          },
          { status: 409 }
        );
      }
    }

    const { data: inserted, error: insertErr } = await surveyDb
      .from('survey_periods')
      .insert({
        academic_year_id: yearRow.id,
        academic_year_label: yearRow.name,
        semester: payload.semester,
        title: payload.title,
        public_parent_slug: payload.public_parent_slug,
        status: payload.status,
        starts_at: payload.starts_at ?? null,
        ends_at: payload.ends_at ?? null,
        subject_sampling_rounding: payload.subject_sampling_rounding,
        require_student_completion_for_report:
          payload.require_student_completion_for_report,
        min_respondents_k_anonymity: payload.min_respondents_k_anonymity,
        created_by_user_id: session.userId,
        created_by_name_snapshot: session.fullName || session.email,
      })
      .select('*')
      .single();

    if (insertErr) {
      if (insertErr.code === '23505') {
        return NextResponse.json(
          {
            error:
              'Periode untuk kombinasi Tahun Ajaran & Semester tersebut atau Slug Tautan Orang Tua sudah terdaftar.',
          },
          { status: 409 }
        );
      }
      return apiErrorResponse(
        insertErr,
        'Gagal membuat periode survei baru.',
        500,
        'POST /api/survei/periods'
      );
    }

    await recordAuditLog({
      session,
      request,
      module: 'SURVEI_EVALUASI',
      action: 'CREATE_SURVEY_PERIOD',
      entityType: 'survey_periods',
      entityId: inserted.id,
      summary: `Membuat periode survei "${inserted.title}" (${inserted.academic_year_label} ${inserted.semester})`,
      metadata: {
        status: inserted.status,
        public_parent_slug: inserted.public_parent_slug,
        subject_sampling_rounding: inserted.subject_sampling_rounding,
        require_student_completion_for_report:
          inserted.require_student_completion_for_report,
      },
    });

    return NextResponse.json({ period: inserted }, { status: 201 });
  } catch (err) {
    return apiErrorResponse(
      err,
      'Gagal membuat periode survei.',
      500,
      'POST /api/survei/periods'
    );
  }
}
