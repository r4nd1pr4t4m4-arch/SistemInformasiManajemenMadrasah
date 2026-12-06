import crypto from 'node:crypto';
import { NextResponse } from 'next/server';
import type { SupabaseClient } from '@supabase/supabase-js';

const DATA_IMAGE_REGEX = /^data:image\/(jpeg|jpg|png|webp);base64,([A-Za-z0-9+/=\s]+)$/i;
const MAX_AVATAR_BYTES = 5 * 1024 * 1024; // 5 MB

export interface ResolvedStudentAvatarMeta {
  rawUrl: string | null;
  hasAvatar: boolean;
  version: string | null;
}

function buildAvatarVersionHash(rawUrl: string | null | undefined): string | null {
  const trimmed = rawUrl?.trim();
  if (!trimmed) return null;
  return crypto.createHash('sha1').update(trimmed).digest('hex').slice(0, 12);
}

export function extractAvatarFromStudentRow(row: {
  photo_url?: string | null;
  profile?: { avatar_url?: string | null } | Array<{ avatar_url?: string | null }> | null;
} | null | undefined): ResolvedStudentAvatarMeta {
  if (!row) {
    return { rawUrl: null, hasAvatar: false, version: null };
  }
  const prof = Array.isArray(row.profile) ? row.profile[0] : row.profile;
  const rawUrl = (prof?.avatar_url || row.photo_url || null)?.trim() || null;
  if (!rawUrl) {
    return { rawUrl: null, hasAvatar: false, version: null };
  }
  return {
    rawUrl,
    hasAvatar: true,
    version: buildAvatarVersionHash(rawUrl),
  };
}

/**
 * Mengambil sumber foto profil siswa dari DB-1 dengan prioritas:
 * `profiles.avatar_url` || `students.photo_url` || `null`.
 */
export async function resolveStudentAvatarSource(
  mainDb: SupabaseClient,
  studentId: string
): Promise<ResolvedStudentAvatarMeta> {
  if (!studentId) {
    return { rawUrl: null, hasAvatar: false, version: null };
  }

  const { data } = await mainDb
    .from('students')
    .select('id, photo_url, profile:profiles(avatar_url)')
    .eq('id', studentId)
    .maybeSingle();

  return extractAvatarFromStudentRow(
    data as {
      photo_url?: string | null;
      profile?: { avatar_url?: string | null } | Array<{ avatar_url?: string | null }> | null;
    } | null
  );
}

function isDisallowedHostname(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  if (
    lower === 'localhost' ||
    lower === '127.0.0.1' ||
    lower === '0.0.0.0' ||
    lower === '::1' ||
    lower.endsWith('.local') ||
    lower.endsWith('.internal')
  ) {
    return true;
  }
  // Blokir alamat IP privat RFC1918 & link-local
  if (
    /^10\./.test(lower) ||
    /^192\.168\./.test(lower) ||
    /^169\.254\./.test(lower) ||
    /^172\.(1[6-9]|2\d|3[0-1])\./.test(lower)
  ) {
    return true;
  }
  return false;
}

/**
 * Mengubah raw `avatar_url` (Data URL Base64 atau HTTPS URL) menjadi HTTP binary response
 * yang ter-cache di browser sehingga payload JSON API CBT tetap ringan.
 */
export async function buildAvatarImageResponse(
  rawUrl: string | null | undefined,
  requestUrl?: string
): Promise<NextResponse> {
  const trimmed = rawUrl?.trim();
  if (!trimmed) {
    return new NextResponse(null, { status: 404 });
  }

  // 1. Data URL Base64 (format utama dari /api/akun/avatar)
  const dataMatch = DATA_IMAGE_REGEX.exec(trimmed);
  if (dataMatch) {
    const ext = dataMatch[1].toLowerCase();
    const mime = ext === 'jpg' ? 'image/jpeg' : `image/${ext}`;
    const buffer = Buffer.from(dataMatch[2].replace(/\s+/g, ''), 'base64');
    if (buffer.length === 0 || buffer.length > MAX_AVATAR_BYTES) {
      return new NextResponse(null, { status: 404 });
    }
    return new NextResponse(buffer, {
      status: 200,
      headers: {
        'Content-Type': mime,
        'Content-Length': String(buffer.length),
        'Cache-Control': 'private, max-age=300, stale-while-revalidate=600',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  }

  // 2. Relative path internal aman (mis. /uploads/...)
  if (trimmed.startsWith('/') && !trimmed.startsWith('//') && requestUrl) {
    try {
      const target = new URL(trimmed, requestUrl);
      return NextResponse.redirect(target, 302);
    } catch {
      return new NextResponse(null, { status: 404 });
    }
  }

  // 3. URL HTTPS eksternal (mis. Supabase Storage / R2 public URL)
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' || isDisallowedHostname(parsed.hostname)) {
      return new NextResponse(null, { status: 404 });
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    try {
      const upstream = await fetch(parsed.toString(), {
        signal: controller.signal,
        redirect: 'follow',
      });
      if (!upstream.ok) {
        return new NextResponse(null, { status: 404 });
      }
      const contentType = (upstream.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
      if (!contentType.startsWith('image/')) {
        return new NextResponse(null, { status: 404 });
      }
      const arrBuf = await upstream.arrayBuffer();
      if (arrBuf.byteLength === 0 || arrBuf.byteLength > MAX_AVATAR_BYTES) {
        return new NextResponse(null, { status: 404 });
      }
      return new NextResponse(Buffer.from(arrBuf), {
        status: 200,
        headers: {
          'Content-Type': contentType,
          'Content-Length': String(arrBuf.byteLength),
          'Cache-Control': 'private, max-age=300, stale-while-revalidate=600',
          'X-Content-Type-Options': 'nosniff',
        },
      });
    } finally {
      clearTimeout(timer);
    }
  } catch {
    return new NextResponse(null, { status: 404 });
  }
}
