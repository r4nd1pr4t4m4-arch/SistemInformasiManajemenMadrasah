import { NextRequest, NextResponse } from 'next/server';
import {
  createLayananSupabaseAdminClient,
  isLayananSupabaseConfigured,
} from '@/lib/supabase/layanan-admin';
import { createSupabaseAdminClient, isSupabaseAdminConfigured } from '@/lib/supabase/admin';
import { getR2ObjectBuffer, isR2Configured } from '@/lib/storage/r2';
import { enforceProxyRateLimit } from '@/lib/storage/safe-file-proxy';
import { isValidLayananUuid } from '@/lib/layanan/kelulusan-helpers';
import { resolveKelulusanPublicPhase } from '@/lib/layanan/wib';

function buildInitialAvatarSvg(fullName: string): string {
  const words = String(fullName || 'S')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  const initials =
    words.length >= 2
      ? `${words[0][0]}${words[words.length - 1][0]}`.toUpperCase()
      : (words[0]?.slice(0, 2) || 'S').toUpperCase();
  const safeInitials = initials.replace(/[^A-Z0-9]/g, '') || 'S';

  return `<svg xmlns="http://www.w3.org/2000/svg" width="300" height="400" viewBox="0 0 300 400">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#ecfdf5"/>
      <stop offset="100%" stop-color="#cbd5e1"/>
    </linearGradient>
  </defs>
  <rect width="300" height="400" fill="url(#bg)"/>
  <circle cx="150" cy="145" r="56" fill="#059669" fill-opacity="0.14"/>
  <text x="150" y="162" text-anchor="middle" font-family="system-ui, -apple-system, sans-serif" font-size="48" font-weight="700" fill="#065f46">${safeInitials}</text>
  <path d="M68 355 C68 278 232 278 232 355" fill="#059669" fill-opacity="0.14"/>
</svg>`;
}

function svgResponse(fullName: string): NextResponse {
  const svg = buildInitialAvatarSvg(fullName);
  return new NextResponse(svg, {
    status: 200,
    headers: {
      'Content-Type': 'image/svg+xml; charset=utf-8',
      'Cache-Control': 'public, max-age=300',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}

function extractR2KeyFromUrl(rawUrl: string): string | null {
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  if (!/^https?:\/\//i.test(trimmed)) {
    return trimmed.replace(/^\/+/, '');
  }
  const publicBase = process.env.R2_PUBLIC_URL?.replace(/\/$/, '');
  if (publicBase && trimmed.startsWith(`${publicBase}/`)) {
    return trimmed.slice(publicBase.length + 1);
  }
  return null;
}

function isSafeRemoteImageUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    if (
      !host ||
      host === 'localhost' ||
      host.endsWith('.local') ||
      host.endsWith('.internal') ||
      host === '0.0.0.0' ||
      host === '::1' ||
      host.startsWith('[::') ||
      /^127\./.test(host) ||
      /^10\./.test(host) ||
      /^192\.168\./.test(host) ||
      /^169\.254\./.test(host) ||
      /^172\.(1[6-9]|2\d|3[0-1])\./.test(host)
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

/**
 * Same-origin image proxy untuk pas foto siswa pada Kartu Pengumuman Kelulusan.
 * Menjamin gambar tidak broken image dan tidak menimbulkan CORS canvas tainting saat ekspor PNG.
 */
export async function GET(request: NextRequest) {
  const rateLimitRes = await enforceProxyRateLimit(request, 'pub-kelulusan-photo', {
    ttlSeconds: 60,
    maxRequests: 40,
    lockoutMs: 60_000,
  });
  if (rateLimitRes) return rateLimitRes;

  const studentId = String(request.nextUrl.searchParams.get('id') || '').trim();
  if (!isValidLayananUuid(studentId) || !isLayananSupabaseConfigured()) {
    return svgResponse('Siswa');
  }

  let fullName = 'Siswa';
  let photoUrl: string | null = null;
  let sourceStudentId: string | null = null;

  try {
    const db = createLayananSupabaseAdminClient();
    const { data: st } = await db
      .from('kelulusan_students')
      .select(
        'full_name, photo_url, source_student_id, period:kelulusan_periods(is_active, is_archived, open_at, close_at)'
      )
      .eq('id', studentId)
      .maybeSingle();

    if (!st) return svgResponse('Siswa');

    // Privasi: hanya sajikan foto jika periode pengumuman sedang OPEN
    const periodRaw = (st as { period?: unknown }).period;
    const period = (Array.isArray(periodRaw) ? periodRaw[0] : periodRaw) as {
      is_active: boolean;
      is_archived: boolean;
      open_at: string;
      close_at: string | null;
    } | null;
    if (resolveKelulusanPublicPhase({ period }) !== 'OPEN') {
      return svgResponse('Siswa');
    }

    fullName = st.full_name || 'Siswa';
    photoUrl = st.photo_url || null;
    sourceStudentId = st.source_student_id || null;

    // Jika photo_url belum tersimpan tapi terhubung ke DB utama, ambil avatar_url terbaru dari profiles
    if (!photoUrl && sourceStudentId && isSupabaseAdminConfigured()) {
      const mainDb = createSupabaseAdminClient();
      const { data: mainSt } = await mainDb
        .from('students')
        .select('profile_id, profile:profiles(avatar_url)')
        .eq('id', sourceStudentId)
        .maybeSingle();
      const profRaw = (mainSt as { profile?: unknown } | null)?.profile;
      const prof = Array.isArray(profRaw) ? profRaw[0] : profRaw;
      const avatarUrl = (prof as { avatar_url?: string | null } | null)?.avatar_url || null;
      if (avatarUrl) {
        photoUrl = avatarUrl;
      }
    }

    if (!photoUrl) {
      return svgResponse(fullName);
    }

    // 1. Coba baca langsung dari R2 utama jika berupa R2 key / R2_PUBLIC_URL
    const r2Key = extractR2KeyFromUrl(photoUrl);
    if (r2Key && isR2Configured()) {
      try {
        const bytes = await getR2ObjectBuffer(r2Key);
        if (bytes && bytes.length > 0) {
          const lower = r2Key.toLowerCase();
          const contentType = lower.endsWith('.png')
            ? 'image/png'
            : lower.endsWith('.webp')
              ? 'image/webp'
              : 'image/jpeg';
          return new NextResponse(Buffer.from(bytes), {
            status: 200,
            headers: {
              'Content-Type': contentType,
              'Cache-Control': 'public, max-age=600',
              'X-Content-Type-Options': 'nosniff',
            },
          });
        }
      } catch {
        // Lanjut ke fallback HTTP fetch jika R2 gagal
      }
    }

    // 2. Jika berupa URL https publik yang aman (anti-SSRF), fetch server-side dengan timeout ketat
    if (isSafeRemoteImageUrl(photoUrl)) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 4500);
      try {
        const imgRes = await fetch(photoUrl, {
          signal: controller.signal,
          redirect: 'error',
        });
        const ct = imgRes.headers.get('content-type') || '';
        if (imgRes.ok && ct.startsWith('image/')) {
          const arrBuf = await imgRes.arrayBuffer();
          if (arrBuf.byteLength > 0 && arrBuf.byteLength <= 5 * 1024 * 1024) {
            return new NextResponse(Buffer.from(arrBuf), {
              status: 200,
              headers: {
                'Content-Type': ct.split(';')[0],
                'Cache-Control': 'public, max-age=600',
                'X-Content-Type-Options': 'nosniff',
              },
            });
          }
        }
      } finally {
        clearTimeout(timer);
      }
    }
  } catch {
    // Fallback aman
  }

  return svgResponse(fullName);
}
