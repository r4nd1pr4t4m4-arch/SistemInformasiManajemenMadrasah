import { NextRequest, NextResponse } from 'next/server';
import { requireApiRoles, PERMISSIONS } from '@/lib/auth/api-guard';
import { hasAnyRole } from '@/lib/auth/session';
import { apiErrorResponse } from '@/lib/security/api-error';
import {
  createCbtSupabaseAdminClient,
  diagnoseCbtSupabaseKey,
} from '@/lib/supabase/cbt-admin';
import { deleteR2Object, isR2Configured, uploadBufferToR2 } from '@/lib/storage/r2';
import { logCbtAdminActivity } from '@/lib/cbt/audit';
import { buildCbtR2ProxyUrl, resolveCbtMediaUrl } from '@/lib/cbt/media-url';

const ALLOWED_IMAGE_MIME = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
  'image/svg+xml',
]);
const ALLOWED_AUDIO_MIME = new Set([
  'audio/mpeg',
  'audio/mp3',
  'audio/wav',
  'audio/ogg',
  'audio/mp4',
  'audio/x-m4a',
  'audio/webm',
]);

export async function GET(request: NextRequest) {
  const { errorResponse } = await requireApiRoles(PERMISSIONS.CBT_TEACHER_MANAGE);
  if (errorResponse) return errorResponse;

  const diag = diagnoseCbtSupabaseKey();
  if (!diag.ok) {
    return NextResponse.json({
      ok: false,
      configured: false,
      message: diag.message,
      assets: [],
      r2Configured: isR2Configured(),
    });
  }

  try {
    const { searchParams } = new URL(request.url);
    const assetType = searchParams.get('type') || '';
    const search = (searchParams.get('search') || '').trim();

    const cbtDb = createCbtSupabaseAdminClient();
    let query = cbtDb
      .from('cbt_media_assets')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(200);

    if (assetType === 'IMAGE' || assetType === 'AUDIO') {
      query = query.eq('asset_type', assetType);
    }
    if (search) {
      const escaped = search.replace(/[%_]/g, '');
      query = query.ilike('title', `%${escaped}%`);
    }

    const { data, error } = await query;
    if (error) {
      return apiErrorResponse(error, 'Gagal memuat galeri media CBT.', 500, 'GET /api/cbt/media');
    }

    const normalizedAssets = (data || []).map((row) => {
      const r2Key = typeof row.r2_key === 'string' && row.r2_key.trim() ? row.r2_key.trim() : null;
      const assetKind = row.asset_type === 'AUDIO' ? 'AUDIO' : 'IMAGE';
      const resolvedUrl = r2Key
        ? buildCbtR2ProxyUrl(r2Key)
        : resolveCbtMediaUrl(String(row.file_url || ''), assetKind);
      return {
        ...row,
        file_url: resolvedUrl || row.file_url,
        public_url: resolvedUrl || row.file_url,
      };
    });

    return NextResponse.json({
      ok: true,
      configured: true,
      r2Configured: isR2Configured(),
      assets: normalizedAssets,
    });
  } catch (err) {
    return apiErrorResponse(err, 'Gagal memuat galeri media CBT.', 500, 'GET /api/cbt/media');
  }
}

export async function POST(request: NextRequest) {
  const { session, errorResponse } = await requireApiRoles(PERMISSIONS.CBT_TEACHER_MANAGE);
  if (errorResponse || !session) return errorResponse!;

  const diag = diagnoseCbtSupabaseKey();
  if (!diag.ok) return NextResponse.json({ error: diag.message }, { status: 503 });
  if (!isR2Configured()) {
    return NextResponse.json(
      { error: 'Cloudflare R2 belum dikonfigurasi pada environment variables.' },
      { status: 503 }
    );
  }

  try {
    const formData = await request.formData();
    const file = formData.get('file');
    const customTitle = String(formData.get('title') || '').trim();
    const subjectId = String(formData.get('subject_id') || '').trim() || null;

    if (!(file instanceof File)) {
      return NextResponse.json({ error: 'Berkas gambar atau audio wajib diunggah.' }, { status: 400 });
    }

    const isImage = ALLOWED_IMAGE_MIME.has(file.type);
    const isAudio = ALLOWED_AUDIO_MIME.has(file.type);
    if (!isImage && !isAudio) {
      return NextResponse.json(
        { error: `Format berkas "${file.type}" tidak didukung. Gunakan JPG/PNG/WEBP/GIF atau MP3/WAV/OGG/M4A.` },
        { status: 400 }
      );
    }

    const maxBytes = isImage ? 5 * 1024 * 1024 : 15 * 1024 * 1024;
    if (file.size > maxBytes) {
      return NextResponse.json(
        { error: `Ukuran berkas melebihi batas maksimal (${isImage ? '5 MB' : '15 MB'}).` },
        { status: 400 }
      );
    }

    const buffer = Buffer.from(await file.arrayBuffer());
    const uploaded = await uploadBufferToR2({
      folder: isImage ? 'cbt-images' : 'cbt-audio',
      fileName: file.name,
      contentType: file.type,
      body: buffer,
    });

    const proxyFileUrl = buildCbtR2ProxyUrl(uploaded.objectKey);

    const cbtDb = createCbtSupabaseAdminClient();
    const { data, error } = await cbtDb
      .from('cbt_media_assets')
      .insert({
        asset_type: isImage ? 'IMAGE' : 'AUDIO',
        title: customTitle || file.name,
        r2_key: uploaded.objectKey,
        file_url: proxyFileUrl,
        mime_type: file.type,
        file_size: file.size,
        subject_id: subjectId,
        uploaded_by: session.userId,
        uploaded_by_name: session.fullName || session.email || 'Pengguna',
      })
      .select('*')
      .single();

    if (error) {
      return apiErrorResponse(error, 'Gagal menyimpan metadata media CBT.', 500, 'POST /api/cbt/media');
    }

    await logCbtAdminActivity(cbtDb, {
      session,
      action: 'UPLOAD_MEDIA',
      targetType: 'cbt_media_assets',
      targetId: data.id as string,
      summary: `Mengunggah ${isImage ? 'gambar' : 'audio'} soal "${data.title}"`,
    });

    return NextResponse.json(
      {
        ok: true,
        asset: {
          ...data,
          file_url: proxyFileUrl,
          public_url: proxyFileUrl,
        },
      },
      { status: 201 }
    );
  } catch (err) {
    return apiErrorResponse(err, 'Gagal mengunggah media CBT ke R2.', 500, 'POST /api/cbt/media');
  }
}

export async function DELETE(request: NextRequest) {
  const { session, errorResponse } = await requireApiRoles(PERMISSIONS.CBT_TEACHER_MANAGE);
  if (errorResponse || !session) return errorResponse!;

  const diag = diagnoseCbtSupabaseKey();
  if (!diag.ok) return NextResponse.json({ error: diag.message }, { status: 503 });

  try {
    const { searchParams } = new URL(request.url);
    const id = searchParams.get('id');
    if (!id) {
      return NextResponse.json({ error: 'Parameter id media wajib disertakan.' }, { status: 400 });
    }

    const cbtDb = createCbtSupabaseAdminClient();
    const { data: asset } = await cbtDb
      .from('cbt_media_assets')
      .select('id, title, r2_key, asset_type, uploaded_by')
      .eq('id', id)
      .maybeSingle();

    if (!asset) {
      return NextResponse.json({ error: 'Media tidak ditemukan.' }, { status: 404 });
    }

    const isAdmin = hasAnyRole(session, PERMISSIONS.CBT_ADMIN_MANAGE);
    if (!isAdmin && asset.uploaded_by !== session.userId) {
      return NextResponse.json(
        { error: 'Anda hanya dapat menghapus media yang Anda unggah sendiri.' },
        { status: 403 }
      );
    }

    if (isR2Configured() && asset.r2_key) {
      try {
        await deleteR2Object(asset.r2_key as string);
      } catch (r2Err) {
        console.warn('[CBT] Gagal menghapus objek R2:', r2Err);
      }
    }

    const { error } = await cbtDb.from('cbt_media_assets').delete().eq('id', id);
    if (error) {
      return apiErrorResponse(error, 'Gagal menghapus media CBT.', 500, 'DELETE /api/cbt/media');
    }

    await logCbtAdminActivity(cbtDb, {
      session,
      action: 'DELETE_MEDIA',
      targetType: 'cbt_media_assets',
      targetId: id,
      summary: `Menghapus ${asset.asset_type === 'IMAGE' ? 'gambar' : 'audio'} "${asset.title}"`,
    });

    return NextResponse.json({ ok: true });
  } catch (err) {
    return apiErrorResponse(err, 'Gagal menghapus media CBT.', 500, 'DELETE /api/cbt/media');
  }
}
