import { NextRequest, NextResponse } from 'next/server';
import { requireEvotingApiAccess } from '@/lib/evoting/access';
import { logEvotingActivity } from '@/lib/evoting/audit';
import { isR2Configured, uploadBufferToR2 } from '@/lib/storage/r2';

const NO_STORE_HEADERS = { 'Cache-Control': 'no-store, private' } as const;
const ALLOWED_MIME = new Set(['image/png', 'image/jpeg']);
const MAX_BYTES = 2 * 1024 * 1024; // 2 MB

function matchesPngOrJpegMagicBytes(buf: Buffer, mime: string): boolean {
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
  if (mime === 'image/jpeg') {
    return buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  }
  return false;
}

export async function POST(req: NextRequest) {
  const { ctx, errorResponse } = await requireEvotingApiAccess();
  if (errorResponse) return errorResponse;

  if (!ctx.canManageGlobal) {
    return NextResponse.json(
      { error: 'Hanya Admin Global yang dapat mengunggah logo KOP eVoting.' },
      { status: 403, headers: NO_STORE_HEADERS }
    );
  }

  if (!isR2Configured()) {
    return NextResponse.json(
      { error: 'Cloudflare R2 belum dikonfigurasi pada server.' },
      { status: 503, headers: NO_STORE_HEADERS }
    );
  }

  const formData = await req.formData().catch(() => null);
  if (!formData) {
    return NextResponse.json(
      { error: 'Payload upload logo tidak valid.' },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const file = formData.get('file');
  if (!(file instanceof File) || file.size <= 0) {
    return NextResponse.json(
      { error: 'File logo wajib disertakan.' },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  if (!ALLOWED_MIME.has(file.type)) {
    return NextResponse.json(
      { error: 'Format logo untuk PDF harus PNG atau JPG.' },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  if (file.size > MAX_BYTES) {
    return NextResponse.json(
      { error: 'Ukuran logo maksimal 2 MB.' },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const arrayBuffer = await file.arrayBuffer();
  const buffer = Buffer.from(arrayBuffer);
  if (!matchesPngOrJpegMagicBytes(buffer, file.type)) {
    return NextResponse.json(
      { error: 'Isi file tidak sesuai format PNG atau JPG yang valid.' },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const ext = file.type === 'image/png' ? 'png' : 'jpg';
  const safeName = `secondary-logo-${Date.now()}.${ext}`;

  try {
    const uploaded = await uploadBufferToR2({
      folder: 'evoting-logos',
      fileName: safeName,
      contentType: file.type,
      body: buffer,
    });

    const logoUrl = `/api/public/media?key=${encodeURIComponent(uploaded.objectKey)}`;
    await logEvotingActivity({
      action: 'SECONDARY_LOGO_UPLOADED',
      actorId: ctx.session.userId,
      actorType: 'admin',
      actorName: ctx.session.fullName || '',
      detail: { objectKey: uploaded.objectKey },
    });

    return NextResponse.json(
      {
        logoUrl,
        objectKey: uploaded.objectKey,
      },
      { headers: NO_STORE_HEADERS }
    );
  } catch {
    return NextResponse.json(
      { error: 'Gagal mengunggah logo kedua ke penyimpanan.' },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }
}
