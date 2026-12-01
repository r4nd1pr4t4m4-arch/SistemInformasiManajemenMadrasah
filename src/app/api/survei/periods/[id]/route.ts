import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { PERMISSIONS, requireApiRoles } from '@/lib/auth/api-guard';
import { apiErrorResponse } from '@/lib/security/api-error';
import { recordAuditLog } from '@/lib/security/audit-log';
import {
  createSurveySupabaseAdminClient,
  diagnoseSurveySupabaseKey,
} from '@/lib/supabase/survey-admin';

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SLUG_REGEX = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

const updatePeriodSchema = z.object({
  title: z
    .string()
    .trim()
    .min(5, 'Judul periode survei minimal 5 karakter.')
    .max(160, 'Judul periode survei maksimal 160 karakter.')
    .optional(),
  public_parent_slug: z
    .string()
    .trim()
    .toLowerCase()
    .min(4, 'Slug tautan orang tua minimal 4 karakter.')
    .max(80, 'Slug tautan orang tua maksimal 80 karakter.')
    .regex(
      SLUG_REGEX,
      'Slug hanya boleh huruf kecil, angka, dan tanda hubung (-).'
    )
    .optional(),
  status: z.enum(['DRAFT', 'OPEN', 'CLOSED', 'ARCHIVED']).optional(),
  starts_at: z.string().datetime({ offset: true }).nullable().optional(),
  ends_at: z.string().datetime({ offset: true }).nullable().optional(),
  subject_sampling_rounding: z.enum(['FLOOR', 'CEIL']).optional(),
  require_student_completion_for_report: z.boolean().optional(),
  min_respondents_k_anonymity: z.coerce
    .number()
    .int()
    .min(1, 'Ambang K-Anonymity minimal 1.')
    .max(50, 'Ambang K-Anonymity maksimal 50.')
    .optional(),
});

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const { session, errorResponse } = await requireApiRoles(
    PERMISSIONS.SURVEI_MANAGE
  );
  if (errorResponse) return errorResponse;

  const keyDiag = diagnoseSurveySupabaseKey();
  if (!keyDiag.ok) {
    return NextResponse.json({ error: keyDiag.message }, { status: 503 });
  }

  const { id } = await context.params;
  if (!UUID_REGEX.test(id)) {
    return NextResponse.json(
      { error: 'ID periode survei tidak valid.' },
      { status: 400 }
    );
  }

  try {
    const body = await request.json().catch(() => null);
    const parsed = updatePeriodSchema.safeParse(body);
    if (!parsed.success) {
      const firstIssue = parsed.error.issues[0]?.message || 'Data tidak valid.';
      return NextResponse.json({ error: firstIssue }, { status: 400 });
    }

    const payload = parsed.data;
    if (Object.keys(payload).length === 0) {
      return NextResponse.json(
        { error: 'Tidak ada perubahan yang dikirim.' },
        { status: 400 }
      );
    }

    const surveyDb = createSurveySupabaseAdminClient();

    // Validasi rentang tanggal termasuk saat hanya satu sisi (starts_at / ends_at) yang diubah
    if (payload.starts_at !== undefined || payload.ends_at !== undefined) {
      const { data: currentRow } = await surveyDb
        .from('survey_periods')
        .select('starts_at, ends_at')
        .eq('id', id)
        .maybeSingle();

      const effectiveStart =
        payload.starts_at !== undefined
          ? payload.starts_at
          : currentRow?.starts_at ?? null;
      const effectiveEnd =
        payload.ends_at !== undefined
          ? payload.ends_at
          : currentRow?.ends_at ?? null;

      if (
        effectiveStart &&
        effectiveEnd &&
        new Date(effectiveEnd).getTime() <= new Date(effectiveStart).getTime()
      ) {
        return NextResponse.json(
          { error: 'Tanggal selesai harus lebih besar dari tanggal mulai.' },
          { status: 400 }
        );
      }
    }

    // Cegah lebih dari 1 periode OPEN sekaligus
    if (payload.status === 'OPEN') {
      const { data: existingOpen } = await surveyDb
        .from('survey_periods')
        .select('id, title')
        .eq('status', 'OPEN')
        .neq('id', id)
        .limit(1);

      if (existingOpen && existingOpen.length > 0) {
        return NextResponse.json(
          {
            error: `Masih ada periode survei aktif ("${existingOpen[0].title}"). Tutup periode tersebut terlebih dahulu.`,
          },
          { status: 409 }
        );
      }
    }

    const { data: updated, error: updateErr } = await surveyDb
      .from('survey_periods')
      .update(payload)
      .eq('id', id)
      .select('*')
      .single();

    if (updateErr) {
      if (updateErr.code === '23505') {
        return NextResponse.json(
          { error: 'Slug tautan orang tua sudah dipakai periode lain.' },
          { status: 409 }
        );
      }
      if (updateErr.code === 'PGRST116') {
        return NextResponse.json(
          { error: 'Periode survei tidak ditemukan.' },
          { status: 404 }
        );
      }
      return apiErrorResponse(
        updateErr,
        'Gagal memperbarui periode survei.',
        500,
        'PATCH /api/survei/periods/[id]'
      );
    }

    await recordAuditLog({
      session,
      request,
      module: 'SURVEI_EVALUASI',
      action: 'UPDATE_SURVEY_PERIOD',
      entityType: 'survey_periods',
      entityId: updated.id,
      summary: `Memperbarui periode survei "${updated.title}" (status: ${updated.status})`,
      metadata: payload,
    });

    return NextResponse.json({ period: updated });
  } catch (err) {
    return apiErrorResponse(
      err,
      'Gagal memperbarui periode survei.',
      500,
      'PATCH /api/survei/periods/[id]'
    );
  }
}

export async function DELETE(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const { session, errorResponse } = await requireApiRoles(
    PERMISSIONS.SURVEI_MANAGE
  );
  if (errorResponse) return errorResponse;

  const keyDiag = diagnoseSurveySupabaseKey();
  if (!keyDiag.ok) {
    return NextResponse.json({ error: keyDiag.message }, { status: 503 });
  }

  const { id } = await context.params;
  if (!UUID_REGEX.test(id)) {
    return NextResponse.json(
      { error: 'ID periode survei tidak valid.' },
      { status: 400 }
    );
  }

  try {
    const surveyDb = createSurveySupabaseAdminClient();

    const { data: existing, error: fetchErr } = await surveyDb
      .from('survey_periods')
      .select('id, title, status')
      .eq('id', id)
      .single();

    if (fetchErr || !existing) {
      return NextResponse.json(
        { error: 'Periode survei tidak ditemukan.' },
        { status: 404 }
      );
    }

    // Lindungi data mentah: cegah hapus jika sudah ada respons masuk
    const { count: responseCount } = await surveyDb
      .from('survey_responses')
      .select('id', { count: 'exact', head: true })
      .eq('period_id', id);

    if ((responseCount ?? 0) > 0) {
      return NextResponse.json(
        {
          error:
            'Periode survei yang sudah memiliki jawaban masuk tidak dapat dihapus demi menjaga integritas arsip. Ubah statusnya menjadi ARCHIVED.',
        },
        { status: 409 }
      );
    }

    const { error: deleteErr } = await surveyDb
      .from('survey_periods')
      .delete()
      .eq('id', id);

    if (deleteErr) {
      return apiErrorResponse(
        deleteErr,
        'Gagal menghapus periode survei.',
        500,
        'DELETE /api/survei/periods/[id]'
      );
    }

    await recordAuditLog({
      session,
      request,
      module: 'SURVEI_EVALUASI',
      action: 'DELETE_SURVEY_PERIOD',
      entityType: 'survey_periods',
      entityId: existing.id,
      summary: `Menghapus periode survei kosong "${existing.title}"`,
    });

    return NextResponse.json({ deleted: true, id: existing.id });
  } catch (err) {
    return apiErrorResponse(
      err,
      'Gagal menghapus periode survei.',
      500,
      'DELETE /api/survei/periods/[id]'
    );
  }
}
