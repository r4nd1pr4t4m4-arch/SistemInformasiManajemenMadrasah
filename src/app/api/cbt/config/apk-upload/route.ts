import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireApiRoles, PERMISSIONS } from '@/lib/auth/api-guard';
import { apiErrorResponse } from '@/lib/security/api-error';
import {
  createCbtSupabaseAdminClient,
  diagnoseCbtSupabaseKey,
} from '@/lib/supabase/cbt-admin';
import {
  createR2PresignedUploadUrl,
  deleteR2Object,
  isR2Configured,
} from '@/lib/storage/r2';
import { logCbtAdminActivity } from '@/lib/cbt/audit';
import {
  CBT_EXAM_APP_MAX_APK_BYTES,
  isMissingExamAppColumnError,
  isSafeExamAppDownloadUrl,
  isValidCbtApkObjectKey,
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

const APK_CONTENT_TYPE = 'application/vnd.android.package-archive';

const PresignApkSchema = z.object({
  fileName: z
    .string()
    .trim()
    .min(5)
    .max(180)
    .refine((name) => name.toLowerCase().endsWith('.apk'), {
      message: 'File yang diunggah harus berformat .apk.',
    }),
  fileSize: z
    .number()
    .int()
    .min(1, 'Ukuran file APK tidak valid.')
    .max(
      CBT_EXAM_APP_MAX_APK_BYTES,
      'Ukuran file APK melebihi batas maksimal 100 MB.'
    ),
});

const ConfirmApkSchema = z.object({
  objectKey: z
    .string()
    .trim()
    .min(10)
    .max(300)
    .refine((key) => isValidCbtApkObjectKey(key), {
      message: 'Kunci objek APK tidak valid.',
    }),
  fileName: z.string().trim().max(180).optional(),
  fileSize: z.number().int().min(1).max(CBT_EXAM_APP_MAX_APK_BYTES).optional(),
});

function buildServerApkPublicUrl(objectKey: string): string | null {
  const publicBase = process.env.R2_PUBLIC_URL?.replace(/\/$/, '') || '';
  if (!publicBase) return null;
  const candidate = `${publicBase}/${objectKey}`;
  return isSafeExamAppDownloadUrl(candidate) ? candidate : null;
}

/**
 * POST /api/cbt/config/apk-upload
 * Menerbitkan presigned URL Cloudflare R2 untuk unggah langsung file .apk (maks. 100 MB).
 * Khusus SUPERADMIN & OPERATOR (PERMISSIONS.CBT_CONFIG_MANAGE).
 */
export async function POST(request: NextRequest) {
  const { session, errorResponse } = await requireApiRoles(PERMISSIONS.CBT_CONFIG_MANAGE);
  if (errorResponse || !session) {
    return errorResponse ? withNoStore(errorResponse) : jsonNoStore({ error: 'Unauthorized' }, 401);
  }

  if (!isR2Configured()) {
    return jsonNoStore(
      {
        error:
          'Cloudflare R2 belum dikonfigurasi di server. Silakan isi URL unduh secara manual atau konfigurasi R2 terlebih dahulu.',
      },
      503
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonNoStore({ error: 'Payload JSON tidak valid.' }, 400);
  }

  const parsed = PresignApkSchema.safeParse(body);
  if (!parsed.success) {
    return jsonNoStore(
      {
        error:
          parsed.error.issues[0]?.message ||
          'Data file APK tidak valid. Pastikan file berformat .apk dan maksimal 100 MB.',
      },
      400
    );
  }

  try {
    const presigned = await createR2PresignedUploadUrl({
      folder: 'cbt-apk',
      fileName: parsed.data.fileName,
      contentType: APK_CONTENT_TYPE,
      expiresInSeconds: 600,
    });

    if (!isSafeExamAppDownloadUrl(presigned.publicUrl)) {
      return jsonNoStore(
        {
          error:
            'R2_PUBLIC_URL belum dikonfigurasi dengan URL HTTPS yang valid sehingga link unduh publik belum dapat dibuat.',
        },
        503
      );
    }

    return jsonNoStore({
      ok: true,
      uploadUrl: presigned.uploadUrl,
      objectKey: presigned.objectKey,
      publicUrl: presigned.publicUrl,
      contentType: APK_CONTENT_TYPE,
    });
  } catch (err) {
    return withNoStore(
      apiErrorResponse(err, 'Gagal membuat URL unggah APK ke Cloudflare R2.', 500, 'POST /api/cbt/config/apk-upload')
    );
  }
}

/**
 * PUT /api/cbt/config/apk-upload
 * Konfirmasi setelah file .apk selesai diunggah ke R2:
 * - Simpan exam_app_download_url & exam_app_download_object_key di cbt_config
 * - Hapus file .apk lama di R2 (jika ada) agar tidak menumpuk storage
 */
export async function PUT(request: NextRequest) {
  const { session, errorResponse } = await requireApiRoles(PERMISSIONS.CBT_CONFIG_MANAGE);
  if (errorResponse || !session) {
    return errorResponse ? withNoStore(errorResponse) : jsonNoStore({ error: 'Unauthorized' }, 401);
  }

  if (!isR2Configured()) {
    return jsonNoStore({ error: 'Cloudflare R2 belum dikonfigurasi di server.' }, 503);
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

  const parsed = ConfirmApkSchema.safeParse(body);
  if (!parsed.success) {
    return jsonNoStore(
      { error: parsed.error.issues[0]?.message || 'Payload konfirmasi APK tidak valid.' },
      400
    );
  }

  const derivedPublicUrl = buildServerApkPublicUrl(parsed.data.objectKey);
  if (!derivedPublicUrl) {
    return jsonNoStore(
      {
        error:
          'R2_PUBLIC_URL belum dikonfigurasi dengan URL HTTPS yang valid sehingga tautan APK tidak dapat dikonfirmasi.',
      },
      503
    );
  }

  try {
    const cbtDb = createCbtSupabaseAdminClient();
    const { data: existing } = await cbtDb
      .from('cbt_config')
      .select('exam_app_download_object_key')
      .eq('id', 'default')
      .maybeSingle();

    const oldObjectKey =
      (existing as { exam_app_download_object_key?: string | null } | null)
        ?.exam_app_download_object_key || null;

    const { data, error } = await cbtDb
      .from('cbt_config')
      .upsert(
        {
          id: 'default',
          exam_app_download_url: derivedPublicUrl,
          exam_app_download_object_key: parsed.data.objectKey,
          updated_by: session.userId,
        },
        { onConflict: 'id' }
      )
      .select('exam_app_download_url, exam_app_download_object_key')
      .single();

    if (error) {
      if (isMissingExamAppColumnError(error)) {
        return jsonNoStore(
          {
            error:
              'Kolom konfigurasi aplikasi ujian belum tersedia di database CBT. Jalankan migrasi supabase-cbt/migrations/0006_cbt_exam_app_guard.sql terlebih dahulu.',
          },
          400
        );
      }
      return withNoStore(
        apiErrorResponse(error, 'Gagal menyimpan tautan APK ke konfigurasi CBT.', 500, 'PUT /api/cbt/config/apk-upload')
      );
    }

    if (
      oldObjectKey &&
      oldObjectKey !== parsed.data.objectKey &&
      isValidCbtApkObjectKey(oldObjectKey) &&
      isR2Configured()
    ) {
      try {
        await deleteR2Object(oldObjectKey);
      } catch (cleanupErr) {
        console.warn('[CBT APK Upload] Gagal menghapus file APK lama di R2:', cleanupErr);
      }
    }

    await logCbtAdminActivity(cbtDb, {
      session,
      action: 'UPLOAD_EXAM_APP_APK',
      targetType: 'cbt_config',
      targetId: 'default',
      summary: `Mengunggah file APK UjianGuard (${parsed.data.fileName || parsed.data.objectKey})`,
      metadata: {
        object_key: parsed.data.objectKey,
        public_url: derivedPublicUrl,
        file_size: parsed.data.fileSize ?? null,
        replaced_object_key: oldObjectKey,
      },
    });

    return jsonNoStore({
      ok: true,
      exam_app_download_url: data?.exam_app_download_url ?? derivedPublicUrl,
      exam_app_download_object_key: data?.exam_app_download_object_key ?? parsed.data.objectKey,
    });
  } catch (err) {
    return withNoStore(
      apiErrorResponse(err, 'Gagal mengonfirmasi unggahan APK.', 500, 'PUT /api/cbt/config/apk-upload')
    );
  }
}

/**
 * DELETE /api/cbt/config/apk-upload
 * Menghapus file .apk yang diunggah ke R2 dan mengosongkan URL unduh utama di cbt_config.
 */
export async function DELETE() {
  const { session, errorResponse } = await requireApiRoles(PERMISSIONS.CBT_CONFIG_MANAGE);
  if (errorResponse || !session) {
    return errorResponse ? withNoStore(errorResponse) : jsonNoStore({ error: 'Unauthorized' }, 401);
  }

  const diag = diagnoseCbtSupabaseKey();
  if (!diag.ok) {
    return jsonNoStore({ error: diag.message }, 503);
  }

  try {
    const cbtDb = createCbtSupabaseAdminClient();
    const { data: existing } = await cbtDb
      .from('cbt_config')
      .select('exam_app_download_object_key')
      .eq('id', 'default')
      .maybeSingle();

    const oldObjectKey =
      (existing as { exam_app_download_object_key?: string | null } | null)
        ?.exam_app_download_object_key || null;

    const { error } = await cbtDb
      .from('cbt_config')
      .upsert(
        {
          id: 'default',
          exam_app_download_url: null,
          exam_app_download_object_key: null,
          updated_by: session.userId,
        },
        { onConflict: 'id' }
      );

    if (error) {
      if (isMissingExamAppColumnError(error)) {
        return jsonNoStore({ ok: true });
      }
      return withNoStore(
        apiErrorResponse(error, 'Gagal menghapus tautan APK dari konfigurasi CBT.', 500, 'DELETE /api/cbt/config/apk-upload')
      );
    }

    if (oldObjectKey && oldObjectKey.startsWith('cbt-apk/') && isR2Configured()) {
      try {
        await deleteR2Object(oldObjectKey);
      } catch (cleanupErr) {
        console.warn('[CBT APK Delete] Gagal menghapus file APK di R2:', cleanupErr);
      }
    }

    await logCbtAdminActivity(cbtDb, {
      session,
      action: 'DELETE_EXAM_APP_APK',
      targetType: 'cbt_config',
      targetId: 'default',
      summary: 'Menghapus file APK UjianGuard yang tersimpan di Cloudflare R2',
      metadata: {
        deleted_object_key: oldObjectKey,
      },
    });

    return jsonNoStore({ ok: true });
  } catch (err) {
    return withNoStore(
      apiErrorResponse(err, 'Gagal menghapus file APK.', 500, 'DELETE /api/cbt/config/apk-upload')
    );
  }
}
