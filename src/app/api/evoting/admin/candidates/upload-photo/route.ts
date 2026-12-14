import { NextRequest, NextResponse } from 'next/server';
import {
  canManageElection,
  requireEvotingApiAccess,
  resolveEffectiveRoleForElection,
} from '@/lib/evoting/access';
import { createEvotingSupabaseAdminClient } from '@/lib/supabase/evoting-admin';
import { isValidEvotingUuid } from '@/lib/evoting/crypto';
import { isR2Configured, uploadBufferToR2 } from '@/lib/storage/r2';
import { enforceProxyRateLimit } from '@/lib/storage/safe-file-proxy';

const NO_STORE_HEADERS = { 'Cache-Control': 'no-store, private' } as const;
const ALLOWED_MIME = new Set(['image/jpeg', 'image/png', 'image/webp']);
const MAX_BYTES = 5 * 1024 * 1024; // 5 MB

function matchesImageMagicBytes(buf: Buffer, mime: string): boolean {
  if (mime === 'image/jpeg') {
    return buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  }
  if (mime === 'image/png') {
    return (
      buf.length >= 8 &&
      buf[0] === 0x89 &&
      buf[1] === 0x50 &&
      buf[2] === 0x4e &&
      buf[3] === 0x47 &&
      buf[4] === 0x0d &&
      buf[5] === 0x0a &&
      buf[6] === 0x1a &&
      buf[7] === 0x0a
    );
  }
  if (mime === 'image/webp') {
    return (
      buf.length >= 12 &&
      buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
      buf.subarray(8, 12).toString('ascii') === 'WEBP'
    );
  }
  return false;
}

export async function POST(req: NextRequest) {
  const { ctx, errorResponse } = await requireEvotingApiAccess();
  if (errorResponse) return errorResponse;

  const rateLimitResponse = await enforceProxyRateLimit(req, 'evoting-photo-upload', {
    ttlSeconds: 60,
    maxRequests: 30,
    lockoutMs: 60_000,
  });
  if (rateLimitResponse) return rateLimitResponse;

  if (!isR2Configured()) {
    return NextResponse.json(
      { error: 'Cloudflare R2 belum dikonfigurasi pada server.' },
      { status: 503, headers: NO_STORE_HEADERS }
    );
  }

  const formData = await req.formData().catch(() => null);
  if (!formData) {
    return NextResponse.json(
      { error: 'Payload upload tidak valid.' },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const electionId = String(formData.get('electionId') || '').trim();
  const file = formData.get('file');

  if (!electionId || !isValidEvotingUuid(electionId)) {
    return NextResponse.json(
      { error: 'electionId tidak valid.' },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const role = resolveEffectiveRoleForElection(ctx, electionId);
  if (!canManageElection(role)) {
    return NextResponse.json(
      { error: 'Anda tidak memiliki izin mengunggah foto kandidat.' },
      { status: 403, headers: NO_STORE_HEADERS }
    );
  }

  const db = createEvotingSupabaseAdminClient();
  const { data: electionRow } = await db
    .from('evoting_elections')
    .select('id')
    .eq('id', electionId)
    .maybeSingle();

  if (!electionRow) {
    return NextResponse.json(
      { error: 'Pemilihan tidak ditemukan.' },
      { status: 404, headers: NO_STORE_HEADERS }
    );
  }

  if (!(file instanceof File) || file.size <= 0) {
    return NextResponse.json(
      { error: 'File foto wajib disertakan.' },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  if (!ALLOWED_MIME.has(file.type)) {
    return NextResponse.json(
      { error: 'Format foto harus JPG, PNG, atau WebP.' },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  if (file.size > MAX_BYTES) {
    return NextResponse.json(
      { error: 'Ukuran foto maksimal 5 MB.' },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const arrayBuffer = await file.arrayBuffer();
  const buffer = Buffer.from(arrayBuffer);
  if (!matchesImageMagicBytes(buffer, file.type)) {
    return NextResponse.json(
      { error: 'Isi file tidak sesuai dengan format gambar JPG, PNG, atau WebP.' },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const ext = file.type === 'image/png' ? 'png' : file.type === 'image/webp' ? 'webp' : 'jpg';
  const safeName = `${electionId.slice(0, 8)}-${Date.now()}.${ext}`;

  try {
    const uploaded = await uploadBufferToR2({
      folder: 'evoting-candidates',
      fileName: safeName,
      contentType: file.type,
      body: buffer,
    });

    const proxiedPhotoUrl = `/api/public/media?key=${encodeURIComponent(uploaded.objectKey)}`;

    return NextResponse.json(
      {
        photoUrl: proxiedPhotoUrl,
        photoR2Key: uploaded.objectKey,
      },
      { headers: NO_STORE_HEADERS }
    );
  } catch {
    return NextResponse.json(
      { error: 'Gagal mengunggah foto kandidat ke penyimpanan.' },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }
}
