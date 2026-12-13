import { NextRequest, NextResponse } from 'next/server';
import {
  canManageElection,
  requireEvotingApiAccess,
  resolveEffectiveRoleForElection,
} from '@/lib/evoting/access';
import { isR2Configured, uploadBufferToR2 } from '@/lib/storage/r2';

const ALLOWED_MIME = new Set(['image/jpeg', 'image/png', 'image/webp']);
const MAX_BYTES = 5 * 1024 * 1024; // 5 MB

export async function POST(req: NextRequest) {
  const { ctx, errorResponse } = await requireEvotingApiAccess();
  if (errorResponse) return errorResponse;

  if (!isR2Configured()) {
    return NextResponse.json(
      { error: 'Cloudflare R2 belum dikonfigurasi pada server.' },
      { status: 503 }
    );
  }

  const formData = await req.formData().catch(() => null);
  if (!formData) {
    return NextResponse.json({ error: 'Payload upload tidak valid.' }, { status: 400 });
  }

  const electionId = String(formData.get('electionId') || '').trim();
  const file = formData.get('file');

  if (!electionId) {
    return NextResponse.json({ error: 'electionId wajib diisi.' }, { status: 400 });
  }

  const role = resolveEffectiveRoleForElection(ctx, electionId);
  if (!canManageElection(role)) {
    return NextResponse.json({ error: 'Anda tidak memiliki izin mengunggah foto kandidat.' }, { status: 403 });
  }

  if (!(file instanceof File)) {
    return NextResponse.json({ error: 'File foto wajib disertakan.' }, { status: 400 });
  }

  if (!ALLOWED_MIME.has(file.type)) {
    return NextResponse.json(
      { error: 'Format foto harus JPG, PNG, atau WebP.' },
      { status: 400 }
    );
  }

  if (file.size > MAX_BYTES) {
    return NextResponse.json({ error: 'Ukuran foto maksimal 5 MB.' }, { status: 400 });
  }

  const arrayBuffer = await file.arrayBuffer();
  const buffer = Buffer.from(arrayBuffer);
  const ext = file.type === 'image/png' ? 'png' : file.type === 'image/webp' ? 'webp' : 'jpg';
  const safeName = `${electionId.slice(0, 8)}-${Date.now()}.${ext}`;

  const uploaded = await uploadBufferToR2({
    folder: 'evoting-candidates',
    fileName: safeName,
    contentType: file.type,
    body: buffer,
  });

  return NextResponse.json({
    photoUrl: uploaded.publicUrl,
    photoR2Key: uploaded.objectKey,
  });
}
