import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireApiRoles, PERMISSIONS } from '@/lib/auth/api-guard';
import { hasAnyRole } from '@/lib/auth/session';
import { apiErrorResponse } from '@/lib/security/api-error';
import {
  createCbtSupabaseAdminClient,
  diagnoseCbtSupabaseKey,
} from '@/lib/supabase/cbt-admin';
import { encryptCbtSecret, isCbtCryptoConfigured } from '@/lib/cbt/crypto';
import { logCbtAdminActivity } from '@/lib/cbt/audit';
import { createSupabaseAdminClient, isSupabaseAdminConfigured } from '@/lib/supabase/admin';
import { parseOptionalIsoDate } from '@/lib/cbt/pengaturan-helpers';

const NO_STORE_HEADERS = {
  'Cache-Control': 'no-store, private',
};

function jsonNoStore(body: unknown, status = 200): NextResponse {
  return NextResponse.json(body, { status, headers: NO_STORE_HEADERS });
}

function withNoStore(res: NextResponse): NextResponse {
  res.headers.set('Cache-Control', 'no-store, private');
  return res;
}

const UpdateConfigSchema = z.object({
  app_title: z.string().trim().min(2).max(100),
  app_subtitle: z.string().trim().min(2).max(180),
  max_violations: z.number().int().min(1).max(50),
  show_exam_result: z.boolean(),
  enable_essay_canvas: z.boolean(),
  enable_portrait_lock: z.boolean(),
  portrait_grace_seconds: z.number().int().min(5).max(120),
  question_input_start_at: z.string().nullable().optional(),
  question_input_end_at: z.string().nullable().optional(),
  enable_teacher_reminder: z.boolean(),
  auto_activate_exams: z.boolean(),
  auto_timeout_attempts: z.boolean(),
  ai_provider: z.enum(['NONE', 'ANTHROPIC', 'GEMINI']),
  ai_model: z.string().trim().max(100).nullable().optional(),
  ai_api_key: z.string().trim().max(300).optional(),
  clear_ai_api_key: z.boolean().optional(),
  allow_student_exam_card: z.boolean().optional(),
  allow_qr_login: z.boolean().optional(),
});

export async function GET() {
  const { session, errorResponse } = await requireApiRoles(PERMISSIONS.CBT_DASHBOARD_VIEW);
  if (errorResponse || !session) {
    return errorResponse ? withNoStore(errorResponse) : jsonNoStore({ error: 'Unauthorized' }, 401);
  }

  const canEditConfig = hasAnyRole(session, PERMISSIONS.CBT_CONFIG_MANAGE);
  const diag = diagnoseCbtSupabaseKey();
  if (!diag.ok) {
    return jsonNoStore(
      {
        ok: false,
        configured: false,
        canEditConfig,
        message: canEditConfig
          ? diag.message
          : 'Database CBT belum dikonfigurasi. Hubungi administrator.',
        config: null,
      },
      200
    );
  }

  try {
    const cbtDb = createCbtSupabaseAdminClient();
    const [{ data, error }, activeYearRes] = await Promise.all([
      cbtDb.from('cbt_config').select('*').eq('id', 'default').maybeSingle(),
      isSupabaseAdminConfigured()
        ? createSupabaseAdminClient()
            .from('academic_years')
            .select('id, semester')
            .eq('is_active', true)
            .limit(1)
            .maybeSingle()
        : Promise.resolve({ data: null }),
    ]);

    if (error) {
      return withNoStore(
        apiErrorResponse(error, 'Gagal memuat konfigurasi CBT.', 500, 'GET /api/cbt/config')
      );
    }

    const activeYear = activeYearRes?.data as { id?: string; semester?: string } | null;
    const activeSem = activeYear?.id
      ? String(activeYear.semester || 'GANJIL').toUpperCase() === 'GENAP'
        ? 'GENAP'
        : 'GANJIL'
      : null;

    const effectiveCardAllowed = Boolean(
      data?.allow_student_exam_card &&
        activeYear?.id &&
        data?.exam_card_academic_year_id === activeYear.id &&
        String(data?.exam_card_semester || '').toUpperCase() === activeSem
    );

    const safeConfig = data
      ? {
          ...data,
          allow_student_exam_card: effectiveCardAllowed,
          allow_qr_login: Boolean((data as { allow_qr_login?: boolean | null }).allow_qr_login),
          has_ai_api_key: Boolean(data.ai_api_key_encrypted),
          ai_api_key_encrypted: undefined,
        }
      : null;

    return jsonNoStore({
      ok: true,
      configured: true,
      canEditConfig,
      crypto: canEditConfig ? isCbtCryptoConfigured() : undefined,
      config: safeConfig,
    });
  } catch (err) {
    return withNoStore(
      apiErrorResponse(err, 'Gagal memuat konfigurasi CBT.', 500, 'GET /api/cbt/config')
    );
  }
}

export async function PUT(request: NextRequest) {
  const { session, errorResponse } = await requireApiRoles(PERMISSIONS.CBT_CONFIG_MANAGE);
  if (errorResponse || !session) {
    return errorResponse ? withNoStore(errorResponse) : jsonNoStore({ error: 'Unauthorized' }, 401);
  }

  const diag = diagnoseCbtSupabaseKey();
  if (!diag.ok) {
    return jsonNoStore({ error: diag.message }, 503);
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonNoStore({ error: 'Payload JSON tidak valid.' }, 400);
  }

  try {
    const parsed = UpdateConfigSchema.safeParse(body);
    if (!parsed.success) {
      return jsonNoStore(
        { error: 'Data konfigurasi tidak valid.', details: parsed.error.flatten() },
        400
      );
    }

    const v = parsed.data;
    const parsedStart = parseOptionalIsoDate(v.question_input_start_at);
    if (!parsedStart.valid) {
      return jsonNoStore({ error: 'Format tanggal mulai input soal tidak valid.' }, 400);
    }
    const parsedEnd = parseOptionalIsoDate(v.question_input_end_at);
    if (!parsedEnd.valid) {
      return jsonNoStore({ error: 'Format tanggal batas akhir input soal tidak valid.' }, 400);
    }
    if (
      parsedStart.iso &&
      parsedEnd.iso &&
      new Date(parsedEnd.iso).getTime() <= new Date(parsedStart.iso).getTime()
    ) {
      return jsonNoStore(
        { error: 'Batas akhir input soal harus lebih lambat dari waktu mulai.' },
        400
      );
    }

    if (v.clear_ai_api_key && v.ai_api_key && v.ai_api_key.length > 0) {
      return jsonNoStore(
        { error: 'Tidak dapat menghapus sekaligus mengganti AI API Key dalam satu permintaan.' },
        400
      );
    }

    const updatePayload: Record<string, unknown> = {
      id: 'default',
      app_title: v.app_title,
      app_subtitle: v.app_subtitle,
      max_violations: v.max_violations,
      show_exam_result: v.show_exam_result,
      enable_essay_canvas: v.enable_essay_canvas,
      enable_portrait_lock: v.enable_portrait_lock,
      portrait_grace_seconds: v.portrait_grace_seconds,
      question_input_start_at: parsedStart.iso,
      question_input_end_at: parsedEnd.iso,
      enable_teacher_reminder: v.enable_teacher_reminder,
      auto_activate_exams: v.auto_activate_exams,
      auto_timeout_attempts: v.auto_timeout_attempts,
      ai_provider: v.ai_provider,
      ai_model: v.ai_model || null,
      updated_by: session.userId,
    };

    if (v.clear_ai_api_key) {
      updatePayload.ai_api_key_encrypted = null;
    } else if (v.ai_api_key && v.ai_api_key.length > 0) {
      if (!isCbtCryptoConfigured().encryptionKeyOk) {
        return jsonNoStore(
          {
            error:
              'Kunci enkripsi CBT (CBT_CREDENTIAL_ENCRYPTION_KEY) belum dikonfigurasi di server.',
          },
          503
        );
      }
      updatePayload.ai_api_key_encrypted = encryptCbtSecret(v.ai_api_key);
    }

    let resolvedActiveYearId: string | null = null;
    let resolvedActiveSem: 'GANJIL' | 'GENAP' | null = null;
    if (v.allow_student_exam_card !== undefined) {
      if (isSupabaseAdminConfigured()) {
        const { data: ay } = await createSupabaseAdminClient()
          .from('academic_years')
          .select('id, semester')
          .eq('is_active', true)
          .limit(1)
          .maybeSingle();
        if (ay?.id) {
          resolvedActiveYearId = ay.id as string;
          resolvedActiveSem =
            String(ay.semester || 'GANJIL').toUpperCase() === 'GENAP' ? 'GENAP' : 'GANJIL';
        }
      }
      updatePayload.allow_student_exam_card = Boolean(
        v.allow_student_exam_card && resolvedActiveYearId
      );
      updatePayload.exam_card_academic_year_id = resolvedActiveYearId;
      updatePayload.exam_card_semester = resolvedActiveSem;
    }

    if (v.allow_qr_login !== undefined) {
      updatePayload.allow_qr_login = v.allow_qr_login;
    }

    const cbtDb = createCbtSupabaseAdminClient();
    let { data, error } = await cbtDb
      .from('cbt_config')
      .upsert(updatePayload, { onConflict: 'id' })
      .select('*')
      .single();

    if (error) {
      const pgCode = (error as { code?: string }).code;
      const errMsg = String((error as { message?: string }).message || '');
      if ((pgCode === '42703' || pgCode === 'PGRST204') && errMsg.includes('allow_qr_login')) {
        if (v.allow_qr_login === true) {
          return jsonNoStore(
            {
              error:
                'Kolom allow_qr_login belum tersedia di database CBT. Jalankan migrasi supabase-cbt/migrations/0004_cbt_qr_login.sql terlebih dahulu.',
            },
            400
          );
        }
        delete updatePayload.allow_qr_login;
        const retryRes = await cbtDb
          .from('cbt_config')
          .upsert(updatePayload, { onConflict: 'id' })
          .select('*')
          .single();
        data = retryRes.data;
        error = retryRes.error;
      }
    }

    if (error || !data) {
      return withNoStore(
        apiErrorResponse(error, 'Gagal menyimpan konfigurasi CBT.', 500, 'PUT /api/cbt/config')
      );
    }

    await logCbtAdminActivity(cbtDb, {
      session,
      action: 'UPDATE_CONFIG',
      targetType: 'cbt_config',
      targetId: 'default',
      summary: `Memperbarui konfigurasi sistem CBT (AI: ${v.ai_provider}, batas pelanggaran: ${v.max_violations})`,
      metadata: {
        ai_provider: v.ai_provider,
        max_violations: v.max_violations,
        show_exam_result: v.show_exam_result,
        enable_portrait_lock: v.enable_portrait_lock,
        allow_qr_login: Boolean((data as { allow_qr_login?: boolean | null }).allow_qr_login),
      },
    });

    const missingActiveYearWarning =
      v.allow_student_exam_card && !resolvedActiveYearId
        ? 'Akses kartu ujian siswa belum dapat diaktifkan karena belum ada Tahun Ajaran aktif.'
        : undefined;

    return jsonNoStore({
      ok: true,
      warning: missingActiveYearWarning,
      config: {
        ...data,
        allow_qr_login: Boolean((data as { allow_qr_login?: boolean | null }).allow_qr_login),
        has_ai_api_key: Boolean(data.ai_api_key_encrypted),
        ai_api_key_encrypted: undefined,
      },
    });
  } catch (err) {
    return withNoStore(
      apiErrorResponse(err, 'Gagal menyimpan konfigurasi CBT.', 500, 'PUT /api/cbt/config')
    );
  }
}
