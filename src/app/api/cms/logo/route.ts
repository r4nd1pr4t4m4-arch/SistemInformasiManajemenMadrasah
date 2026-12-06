import { NextRequest, NextResponse } from 'next/server';
import { requireApiRoles, PERMISSIONS } from '@/lib/auth/api-guard';
import { createSupabaseAdminClient, isSupabaseAdminConfigured } from '@/lib/supabase/admin';
import { getR2ObjectBuffer, isR2Configured, uploadBufferToR2 } from '@/lib/storage/r2';
import { sanitizeApiError } from '@/lib/security/api-error';
import { enforceProxyRateLimit, isSafeR2Key } from '@/lib/storage/safe-file-proxy';

const MAX_LOGO_BYTES = 2 * 1024 * 1024; // 2 MB

const EXT_TO_MIME: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  svg: 'image/svg+xml',
  ico: 'image/x-icon',
};

const ALLOWED_MIMES = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/svg+xml',
  'image/x-icon',
  'image/vnd.microsoft.icon',
]);

function inferMimeFromKey(key: string): string {
  const ext = key.split('.').pop()?.toLowerCase() || '';
  return EXT_TO_MIME[ext] || 'image/png';
}

function extractLogoR2Key(rawUrl: string): string | null {
  const trimmed = rawUrl.trim();
  if (trimmed.startsWith('institution-logos/')) return trimmed;
  const r2PublicBase = process.env.R2_PUBLIC_URL?.replace(/\/$/, '') || '';
  if (r2PublicBase && trimmed.startsWith(`${r2PublicBase}/`)) {
    return trimmed.slice(r2PublicBase.length + 1);
  }
  return null;
}

export async function GET(request: NextRequest) {
  const rateLimitResponse = await enforceProxyRateLimit(request, 'cms-logo', {
    ttlSeconds: 60,
    maxRequests: 180,
    lockoutMs: 60_000,
  });
  if (rateLimitResponse) return rateLimitResponse;

  try {
    const requestedKey = request.nextUrl.searchParams.get('key')?.trim() || '';

    let rawLogoUrl = '';
    if (requestedKey) {
      if (!isSafeR2Key(requestedKey, ['institution-logos/'])) {
        return NextResponse.json({ error: 'Kunci logo tidak valid.' }, { status: 400 });
      }
      rawLogoUrl = requestedKey;
    } else if (isSupabaseAdminConfigured()) {
      const supabase = createSupabaseAdminClient();
      const { data } = await supabase
        .from('institution_settings')
        .select('logo_url')
        .limit(1)
        .maybeSingle();
      rawLogoUrl = data?.logo_url?.trim() || '';
    }

    if (!rawLogoUrl) {
      return new NextResponse(null, { status: 404 });
    }

    if (rawLogoUrl.startsWith('data:')) {
      const match = /^data:([^;]+);base64,(.+)$/.exec(rawLogoUrl);
      if (!match) return new NextResponse(null, { status: 404 });
      const mime = match[1].toLowerCase().trim();
      if (!ALLOWED_MIMES.has(mime)) {
        return new NextResponse(null, { status: 400 });
      }
      const buf = Buffer.from(match[2], 'base64');
      return new NextResponse(buf, {
        headers: {
          'Content-Type': mime,
          'Content-Security-Policy': "sandbox; default-src 'none'",
          'X-Content-Type-Options': 'nosniff',
          'Cache-Control': 'public, max-age=300, stale-while-revalidate=86400',
        },
      });
    }

    const r2Key = extractLogoR2Key(rawLogoUrl);
    if (r2Key && isSafeR2Key(r2Key, ['institution-logos/']) && isR2Configured()) {
      const bytes = await getR2ObjectBuffer(r2Key);
      return new NextResponse(Buffer.from(bytes), {
        headers: {
          'Content-Type': inferMimeFromKey(r2Key),
          'Content-Security-Policy': "sandbox; default-src 'none'",
          'X-Content-Type-Options': 'nosniff',
          'Cache-Control': 'public, max-age=300, stale-while-revalidate=86400',
        },
      });
    }

    if (/^https?:\/\//i.test(rawLogoUrl)) {
      const parsedLogoUrl = new URL(rawLogoUrl);
      const host = parsedLogoUrl.hostname.toLowerCase();
      if (
        parsedLogoUrl.protocol !== 'https:' ||
        host === 'localhost' ||
        host === '127.0.0.1' ||
        host === '::1' ||
        host.endsWith('.local') ||
        /^(10\.|172\.(1[6-9]|2\d|3[01])\.|192\.168\.|169\.254\.)/.test(host)
      ) {
        return new NextResponse(null, { status: 404 });
      }
      const upstream = await fetch(rawLogoUrl, {
        signal: AbortSignal.timeout(5000),
      });
      if (!upstream.ok) {
        return new NextResponse(null, { status: 404 });
      }
      const rawContentType = (upstream.headers.get('content-type') || 'image/png')
        .split(';')[0]
        .trim()
        .toLowerCase();
      if (!ALLOWED_MIMES.has(rawContentType)) {
        return new NextResponse(null, { status: 415 });
      }
      const buf = Buffer.from(await upstream.arrayBuffer());
      return new NextResponse(buf, {
        headers: {
          'Content-Type': rawContentType,
          'Content-Security-Policy': "sandbox; default-src 'none'",
          'X-Content-Type-Options': 'nosniff',
          'Cache-Control': 'public, max-age=300, stale-while-revalidate=86400',
        },
      });
    }

    return new NextResponse(null, { status: 404 });
  } catch {
    return new NextResponse(null, { status: 404 });
  }
}

export async function POST(request: Request) {
  const guard = await requireApiRoles(PERMISSIONS.CMS_MANAGE);
  if (guard.errorResponse) return guard.errorResponse;

  if (!isSupabaseAdminConfigured()) {
    return NextResponse.json(
      { error: 'Supabase belum dikonfigurasi.' },
      { status: 503 }
    );
  }

  try {
    const formData = await request.formData();
    const file = formData.get('file');

    if (!(file instanceof File)) {
      return NextResponse.json(
        { error: 'File logo tidak ditemukan.' },
        { status: 400 }
      );
    }

    if (file.size <= 0 || file.size > MAX_LOGO_BYTES) {
      return NextResponse.json(
        { error: 'Ukuran file logo maksimal 2 MB.' },
        { status: 400 }
      );
    }

    const ext = file.name.split('.').pop()?.toLowerCase() || '';
    const mime = file.type || EXT_TO_MIME[ext] || '';
    if (!ALLOWED_MIMES.has(mime)) {
      return NextResponse.json(
        { error: 'Format logo harus PNG, JPG, WEBP, SVG, atau ICO.' },
        { status: 400 }
      );
    }

    const arrayBuffer = await file.arrayBuffer();
    const buffer = Buffer.from(arrayBuffer);

    // Validasi magic bytes dasar untuk mencegah upload file non-gambar yang disamarkan
    const isPng =
      buffer.length >= 8 &&
      buffer[0] === 0x89 &&
      buffer[1] === 0x50 &&
      buffer[2] === 0x4e &&
      buffer[3] === 0x47;
    const isJpeg =
      buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
    const isWebp =
      buffer.length >= 12 &&
      buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
      buffer.subarray(8, 12).toString('ascii') === 'WEBP';
    const isIco =
      buffer.length >= 4 &&
      buffer[0] === 0x00 &&
      buffer[1] === 0x00 &&
      buffer[2] === 0x01 &&
      buffer[3] === 0x00;
    const isSvg =
      mime === 'image/svg+xml' &&
      /<svg[\s>]/i.test(buffer.subarray(0, 512).toString('utf8'));

    if (!isPng && !isJpeg && !isWebp && !isIco && !isSvg) {
      return NextResponse.json(
        { error: 'Isi file tidak sesuai format gambar yang valid (PNG, JPG, WEBP, SVG, atau ICO).' },
        { status: 400 }
      );
    }

    let logoUrl = '';

    if (isR2Configured()) {
      try {
        const uploaded = await uploadBufferToR2({
          folder: 'institution-logos',
          fileName: file.name,
          contentType: mime,
          body: buffer,
        });
        if (uploaded.objectKey) {
          logoUrl = `/api/cms/logo?key=${encodeURIComponent(uploaded.objectKey)}`;
        }
      } catch {
        // Fallback ke Data URL jika R2 gagal
      }
    }

    if (!logoUrl) {
      logoUrl = `data:${mime};base64,${buffer.toString('base64')}`;
    }

    const supabase = createSupabaseAdminClient();
    const { data: existing } = await supabase
      .from('institution_settings')
      .select('id')
      .limit(1)
      .maybeSingle();

    if (!existing) {
      return NextResponse.json(
        { error: 'Data pengaturan lembaga belum dibuat. Simpan profil lembaga terlebih dahulu.' },
        { status: 404 }
      );
    }

    const { data, error } = await supabase
      .from('institution_settings')
      .update({
        logo_url: logoUrl,
        updated_at: new Date().toISOString(),
      })
      .eq('id', existing.id)
      .select('*')
      .single();

    if (error) {
      return NextResponse.json({ error: sanitizeApiError(error) }, { status: 500 });
    }

    return NextResponse.json({ logo_url: logoUrl, settings: data });
  } catch {
    return NextResponse.json(
      { error: 'Gagal memproses unggahan logo lembaga.' },
      { status: 500 }
    );
  }
}
