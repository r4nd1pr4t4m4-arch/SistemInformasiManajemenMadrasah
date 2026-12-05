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
});

export async function GET() {
  const { session, errorResponse } = await requireApiRoles(PERMISSIONS.CBT_DASHBOARD_VIEW);
  if (errorResponse || !session) return errorResponse!;

  const canEditConfig = hasAnyRole(session, PERMISSIONS.CBT_CONFIG_MANAGE);
  const diag = diagnoseCbtSupabaseKey();
  if (!diag.ok) {
    return NextResponse.json(
      { ok: false, configured: false, canEditConfig, message: diag.message, config: null },
      { status: 200 }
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
      return apiErrorResponse(error, 'Gagal memuat konfigurasi CBT.', 500, 'GET /api/cbt/config');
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
          has_ai_api_key: Boolean(data.ai_api_key_encrypted),
          ai_api_key_encrypted: undefined,
        }
      : null;

    return NextResponse.json({
      ok: true,
      configured: true,
      canEditConfig,
      crypto: isCbtCryptoConfigured(),
      config: safeConfig,
    });
  } catch (err) {
    return apiErrorResponse(err, 'Gagal memuat konfigurasi CBT.', 500, 'GET /api/cbt/config');
  }
}

export async function PUT(request: NextRequest) {
  const { session, errorResponse } = await requireApiRoles(PERMISSIONS.CBT_CONFIG_MANAGE);
  if (errorResponse || !session) return errorResponse!;

  const diag = diagnoseCbtSupabaseKey();
  if (!diag.ok) {
    return NextResponse.json({ error: diag.message }, { status: 503 });
  }

  try {
    const body = await request.json();
    const parsed = UpdateConfigSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: 'Data konfigurasi tidak valid.', details: parsed.error.flatten() },
        { status: 400 }
      );
    }

    const v = parsed.data;
    const updatePayload: Record<string, unknown> = {
      id: 'default',
      app_title: v.app_title,
      app_subtitle: v.app_subtitle,
      max_violations: v.max_violations,
      show_exam_result: v.show_exam_result,
      enable_essay_canvas: v.enable_essay_canvas,
      enable_portrait_lock: v.enable_portrait_lock,
      portrait_grace_seconds: v.portrait_grace_seconds,
      question_input_start_at: v.question_input_start_at || null,
      question_input_end_at: v.question_input_end_at || null,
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
      updatePayload.ai_api_key_encrypted = encryptCbtSecret(v.ai_api_key);
    }

    if (v.allow_student_exam_card !== undefined) {
      let activeYearId: string | null = null;
      let activeSem: 'GANJIL' | 'GENAP' | null = null;
      if (isSupabaseAdminConfigured()) {
        const { data: ay } = await createSupabaseAdminClient()
          .from('academic_years')
          .select('id, semester')
          .eq('is_active', true)
          .limit(1)
          .maybeSingle();
        if (ay?.id) {
          activeYearId = ay.id as string;
          activeSem =
            String(ay.semester || 'GANJIL').toUpperCase() === 'GENAP' ? 'GENAP' : 'GANJIL';
        }
      }
      updatePayload.allow_student_exam_card = v.allow_student_exam_card;
      updatePayload.exam_card_academic_year_id = activeYearId;
      updatePayload.exam_card_semester = activeSem;
    }

    const cbtDb = createCbtSupabaseAdminClient();
    const { data, error } = await cbtDb
      .from('cbt_config')
      .upsert(updatePayload, { onConflict: 'id' })
      .select('*')
      .single();

    if (error) {
      return apiErrorResponse(error, 'Gagal menyimpan konfigurasi CBT.', 500, 'PUT /api/cbt/config');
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
      },
    });

    return NextResponse.json({
      ok: true,
      config: {
        ...data,
        has_ai_api_key: Boolean(data.ai_api_key_encrypted),
        ai_api_key_encrypted: undefined,
      },
    });
  } catch (err) {
    return apiErrorResponse(err, 'Gagal menyimpan konfigurasi CBT.', 500, 'PUT /api/cbt/config');
  }
}
