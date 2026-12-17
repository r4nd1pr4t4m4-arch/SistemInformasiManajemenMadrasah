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
import { deleteR2Object, isR2Configured } from '@/lib/storage/r2';
import {
  CBT_EXAM_APP_DEFAULT_MIN_VERSION,
  CBT_EXAM_APP_DOWNLOAD_PROXY_PATH,
  isMissingExamAppColumnError,
  isSafeExamAppDownloadUrl,
  isValidExamAppVersion,
  normalizeExamAppDownloadUrl,
  normalizeExamAppMinVersion,
  resolveExamAppDownloadHref,
} from '@/lib/cbt/exam-app-guard';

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
  require_exam_app: z.boolean().optional(),
  exam_app_min_version: z.string().trim().max(32).optional(),
  exam_app_download_url: z.string().trim().max(1000).nullable().optional(),
  exam_app_mirror_url: z.string().trim().max(1000).nullable().optional(),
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
          require_exam_app: Boolean(
            (data as { require_exam_app?: boolean | null }).require_exam_app
          ),
          exam_app_min_version: normalizeExamAppMinVersion(
            (data as { exam_app_min_version?: string | null }).exam_app_min_version
          ),
          exam_app_download_url: resolveExamAppDownloadHref(
            (data as { exam_app_download_url?: string | null }).exam_app_download_url,
            (data as { exam_app_download_object_key?: string | null }).exam_app_download_object_key
          ),
          exam_app_download_object_key:
            (data as { exam_app_download_object_key?: string | null })
              .exam_app_download_object_key || null,
          exam_app_mirror_url: normalizeExamAppDownloadUrl(
            (data as { exam_app_mirror_url?: string | null }).exam_app_mirror_url
          ),
          has_ai_api_key: Boolean(data.ai_api_key_encrypted),
          ai_api_key_encrypted: undefined,
        }
      : null;

    return jsonNoStore({
      ok: true,
      configured: true,
      canEditConfig,
      r2Configured: canEditConfig ? isR2Configured() : undefined,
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

    if (v.exam_app_min_version !== undefined) {
      if (!isValidExamAppVersion(v.exam_app_min_version)) {
        return jsonNoStore(
          {
            error:
              'Format Versi Minimal Aplikasi tidak valid. Gunakan format versi seperti 1.0 atau 1.2.1.',
          },
          400
        );
      }
      updatePayload.exam_app_min_version = v.exam_app_min_version.trim();
    }

    if (v.exam_app_download_url !== undefined) {
      if (!isSafeExamAppDownloadUrl(v.exam_app_download_url)) {
        return jsonNoStore(
          {
            error:
              'URL Unduh Utama tidak valid. Gunakan tautan HTTPS (https://...) atau path internal (/...).',
          },
          400
        );
      }
      updatePayload.exam_app_download_url = normalizeExamAppDownloadUrl(v.exam_app_download_url);
    }

    if (v.exam_app_mirror_url !== undefined) {
      if (!isSafeExamAppDownloadUrl(v.exam_app_mirror_url)) {
        return jsonNoStore(
          {
            error:
              'URL Alternatif/Mirror tidak valid. Gunakan tautan HTTPS (https://...) atau path internal (/...).',
          },
          400
        );
      }
      updatePayload.exam_app_mirror_url = normalizeExamAppDownloadUrl(v.exam_app_mirror_url);
    }

    if (v.require_exam_app !== undefined) {
      updatePayload.require_exam_app = v.require_exam_app;
    }

    const cbtDb = createCbtSupabaseAdminClient();

    // Cek objek APK R2 sebelumnya jika admin mengubah/mengosongkan URL unduh utama secara manual
    let staleApkObjectKeyToDelete: string | null = null;
    if (v.exam_app_download_url !== undefined) {
      const { data: existingApkRow } = await cbtDb
        .from('cbt_config')
        .select('exam_app_download_url, exam_app_download_object_key')
        .eq('id', 'default')
        .maybeSingle();
      const prevUrl =
        (existingApkRow as { exam_app_download_url?: string | null } | null)
          ?.exam_app_download_url || null;
      const prevKey =
        (existingApkRow as { exam_app_download_object_key?: string | null } | null)
          ?.exam_app_download_object_key || null;
      const prevEffectiveUrl = resolveExamAppDownloadHref(prevUrl, prevKey);
      const nextUrl = normalizeExamAppDownloadUrl(v.exam_app_download_url);
      if (
        prevKey &&
        nextUrl !== CBT_EXAM_APP_DOWNLOAD_PROXY_PATH &&
        prevUrl !== nextUrl &&
        prevEffectiveUrl !== nextUrl
      ) {
        updatePayload.exam_app_download_object_key = null;
        if (prevKey.startsWith('cbt-apk/')) {
          staleApkObjectKeyToDelete = prevKey;
        }
      }
    }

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
      } else if (isMissingExamAppColumnError(error)) {
        const tryingToUseExamApp =
          v.require_exam_app === true ||
          Boolean(normalizeExamAppDownloadUrl(v.exam_app_download_url)) ||
          Boolean(normalizeExamAppDownloadUrl(v.exam_app_mirror_url)) ||
          (v.exam_app_min_version !== undefined &&
            v.exam_app_min_version.trim() !== CBT_EXAM_APP_DEFAULT_MIN_VERSION);
        if (tryingToUseExamApp) {
          return jsonNoStore(
            {
              error:
                'Kolom konfigurasi aplikasi UjianGuard belum tersedia di database CBT. Jalankan migrasi supabase-cbt/migrations/0006_cbt_exam_app_guard.sql terlebih dahulu.',
            },
            400
          );
        }
        delete updatePayload.require_exam_app;
        delete updatePayload.exam_app_min_version;
        delete updatePayload.exam_app_download_url;
        delete updatePayload.exam_app_download_object_key;
        delete updatePayload.exam_app_mirror_url;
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

    if (staleApkObjectKeyToDelete && isR2Configured()) {
      try {
        await deleteR2Object(staleApkObjectKeyToDelete);
      } catch (cleanupErr) {
        console.warn('[CBT Config] Gagal menghapus APK R2 lama:', cleanupErr);
      }
    }

    await logCbtAdminActivity(cbtDb, {
      session,
      action: 'UPDATE_CONFIG',
      targetType: 'cbt_config',
      targetId: 'default',
      summary: `Memperbarui konfigurasi sistem CBT (AI: ${v.ai_provider}, batas pelanggaran: ${v.max_violations}, wajib UjianGuard: ${Boolean((data as { require_exam_app?: boolean | null }).require_exam_app) ? 'Aktif' : 'Nonaktif'})`,
      metadata: {
        ai_provider: v.ai_provider,
        max_violations: v.max_violations,
        show_exam_result: v.show_exam_result,
        enable_portrait_lock: v.enable_portrait_lock,
        allow_qr_login: Boolean((data as { allow_qr_login?: boolean | null }).allow_qr_login),
        require_exam_app: Boolean((data as { require_exam_app?: boolean | null }).require_exam_app),
        exam_app_min_version: normalizeExamAppMinVersion(
          (data as { exam_app_min_version?: string | null }).exam_app_min_version
        ),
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
        require_exam_app: Boolean(
          (data as { require_exam_app?: boolean | null }).require_exam_app
        ),
        exam_app_min_version: normalizeExamAppMinVersion(
          (data as { exam_app_min_version?: string | null }).exam_app_min_version
        ),
        exam_app_download_url: normalizeExamAppDownloadUrl(
          (data as { exam_app_download_url?: string | null }).exam_app_download_url
        ),
        exam_app_download_object_key:
          (data as { exam_app_download_object_key?: string | null })
            .exam_app_download_object_key || null,
        exam_app_mirror_url: normalizeExamAppDownloadUrl(
          (data as { exam_app_mirror_url?: string | null }).exam_app_mirror_url
        ),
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
