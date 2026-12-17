import { NextRequest, NextResponse } from 'next/server';
import { createCbtSupabaseAdminClient, diagnoseCbtSupabaseKey } from '@/lib/supabase/cbt-admin';
import { getR2ObjectStream, isR2Configured } from '@/lib/storage/r2';
import { enforceProxyRateLimit } from '@/lib/storage/safe-file-proxy';
import {
  extractCbtApkObjectKeyFromUrl,
  isValidCbtApkObjectKey,
} from '@/lib/cbt/exam-app-guard';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function buildSafeApkAttachmentFilename(objectKey: string): string {
  const rawName = objectKey.split('/').pop() || 'UjianGuard.apk';
  // Hapus prefix timestamp "1765987200000-" agar nama file unduhan siswa bersih
  const withoutTimestamp = rawName.replace(/^\d{10,}-/, '');
  const sanitized = withoutTimestamp.replace(/[^a-zA-Z0-9._-]/g, '_');
  if (!sanitized || !sanitized.toLowerCase().endsWith('.apk')) {
    return 'UjianGuard.apk';
  }
  return sanitized;
}

/**
 * GET /api/cbt/exam-app/download
 * Streaming proxy same-origin untuk mengunduh file APK UjianGuard dari Cloudflare R2.
 * Menghindari "Your connection is not private" (SSL Privacy Error ISP pada *.r2.dev)
 * dan mendukung HTTP Range untuk resume unduhan di perangkat Android.
 */
export async function GET(request: NextRequest) {
  const rateLimitResponse = await enforceProxyRateLimit(request, 'cbt-apk-download', {
    ttlSeconds: 60,
    maxRequests: 60,
    lockoutMs: 60_000,
  });
  if (rateLimitResponse) return rateLimitResponse;

  if (!isR2Configured()) {
    return NextResponse.json(
      { error: 'Penyimpanan file aplikasi belum dikonfigurasi.' },
      { status: 503, headers: { 'Cache-Control': 'no-store' } }
    );
  }

  const diag = diagnoseCbtSupabaseKey();
  if (!diag.ok) {
    return NextResponse.json(
      { error: 'Layanan database CBT belum siap.' },
      { status: 503, headers: { 'Cache-Control': 'no-store' } }
    );
  }

  try {
    const cbtDb = createCbtSupabaseAdminClient();
    const { data: config } = await cbtDb
      .from('cbt_config')
      .select('exam_app_download_object_key, exam_app_download_url')
      .eq('id', 'default')
      .maybeSingle();

    const storedKey =
      (config as { exam_app_download_object_key?: string | null } | null)
        ?.exam_app_download_object_key || null;
    const storedUrl =
      (config as { exam_app_download_url?: string | null } | null)
        ?.exam_app_download_url || null;

    const resolvedKey = isValidCbtApkObjectKey(storedKey)
      ? storedKey!.trim()
      : extractCbtApkObjectKeyFromUrl(storedUrl);

    if (!resolvedKey || !isValidCbtApkObjectKey(resolvedKey)) {
      return NextResponse.json(
        { error: 'File APK UjianGuard belum tersedia untuk diunduh.' },
        { status: 404, headers: { 'Cache-Control': 'no-store' } }
      );
    }

    const rangeHeader = request.headers.get('range');
    const r2Res = await getR2ObjectStream(resolvedKey, rangeHeader);
    const filename = buildSafeApkAttachmentFilename(resolvedKey);

    const headers: Record<string, string> = {
      'Content-Type': 'application/vnd.android.package-archive',
      'Content-Disposition': `attachment; filename="${filename}"`,
      'Accept-Ranges': 'bytes',
      'Cache-Control': 'public, max-age=300',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
    };

    if (r2Res.contentLength != null) {
      headers['Content-Length'] = String(r2Res.contentLength);
    }
    if (r2Res.contentRange) {
      headers['Content-Range'] = r2Res.contentRange;
    }

    return new NextResponse(r2Res.stream as ReadableStream<Uint8Array>, {
      status: r2Res.isPartial ? 206 : 200,
      headers,
    });
  } catch (err) {
    console.error('[GET /api/cbt/exam-app/download] Gagal mengalirkan APK dari R2:', err);
    return NextResponse.json(
      { error: 'Gagal mengunduh file APK UjianGuard. Silakan coba lagi atau gunakan tautan mirror.' },
      { status: 502, headers: { 'Cache-Control': 'no-store' } }
    );
  }
}
