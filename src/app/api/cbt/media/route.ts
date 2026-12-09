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
import {
  isMimeAllowedForProfile,
  resolveDetectedMediaMime,
} from '@/lib/storage/media-mime';
import {
  CBT_MEDIA_MAX_AUDIO_BYTES,
  CBT_MEDIA_MAX_IMAGE_BYTES,
  isUnsafeSvgContent,
} from '@/lib/cbt/media-helpers';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const NO_STORE_HEADERS = { 'Cache-Control': 'no-store, private' };

function jsonNoStore(data: unknown, init?: ResponseInit) {
  return NextResponse.json(data, {
    ...init,
    headers: {
      ...NO_STORE_HEADERS,
      ...(init?.headers || {}),
    },
  });
}

export async function GET(request: NextRequest) {
  const { session, errorResponse } = await requireApiRoles(PERMISSIONS.CBT_TEACHER_MANAGE);
  if (errorResponse || !session) return errorResponse!;

  const diag = diagnoseCbtSupabaseKey();
  if (!diag.ok) {
    const canViewDiag = hasAnyRole(session, PERMISSIONS.CBT_CONFIG_MANAGE);
    return jsonNoStore({
      ok: false,
      configured: false,
      message: canViewDiag
        ? diag.message
        : 'Database CBT belum siap digunakan. Hubungi admin atau operator sekolah.',
      assets: [],
      r2Configured: isR2Configured(),
    });
  }

  try {
    const { searchParams } = new URL(request.url);
    const assetType = searchParams.get('type') || '';
    const search = (searchParams.get('search') || '').trim().slice(0, 100);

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
      const escaped = search.replace(/[%_,()]/g, '');
      if (escaped) {
        query = query.ilike('title', `%${escaped}%`);
      }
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

    return jsonNoStore({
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
  if (!diag.ok) {
    const canViewDiag = hasAnyRole(session, PERMISSIONS.CBT_CONFIG_MANAGE);
    return jsonNoStore(
      {
        error: canViewDiag
          ? diag.message
          : 'Database CBT belum siap digunakan. Hubungi admin atau operator sekolah.',
      },
      { status: 503 }
    );
  }
  if (!isR2Configured()) {
    return jsonNoStore(
      { error: 'Cloudflare R2 belum dikonfigurasi pada environment variables.' },
      { status: 503 }
    );
  }

  try {
    let formData: FormData;
    try {
      formData = await request.formData();
    } catch {
      return jsonNoStore({ error: 'Payload unggahan form-data tidak valid.' }, { status: 400 });
    }

    const file = formData.get('file');
    const customTitle = String(formData.get('title') || '').trim();
    const subjectId = String(formData.get('subject_id') || '').trim() || null;

    if (subjectId && !UUID_RE.test(subjectId)) {
      return jsonNoStore({ error: 'Format parameter subject_id tidak valid.' }, { status: 400 });
    }
    if (!(file instanceof File)) {
      return jsonNoStore({ error: 'Berkas gambar atau audio wajib diunggah.' }, { status: 400 });
    }
    if (file.size <= 0) {
      return jsonNoStore({ error: 'Berkas yang diunggah kosong (0 B).' }, { status: 400 });
    }
    if (file.size > CBT_MEDIA_MAX_AUDIO_BYTES) {
      return jsonNoStore(
        { error: 'Ukuran berkas melebihi batas maksimal sistem (15 MB).' },
        { status: 400 }
      );
    }

    const buffer = Buffer.from(await file.arrayBuffer());
    const detectedMime = resolveDetectedMediaMime({
      sampleBytes: buffer.subarray(0, 4096),
      headerContentType: file.type,
      fileName: file.name,
    });

    const isImage = isMimeAllowedForProfile(detectedMime, 'CBT_IMAGE');
    const isAudio = !isImage && isMimeAllowedForProfile(detectedMime, 'CBT_AUDIO');
    if (!isImage && !isAudio) {
      return jsonNoStore(
        {
          error: `Format berkas "${detectedMime || file.type || 'tidak dikenal'}" tidak didukung. Gunakan JPG/PNG/WEBP/GIF/SVG atau MP3/WAV/OGG/M4A/WEBM.`,
        },
        { status: 400 }
      );
    }

    const maxBytes = isImage ? CBT_MEDIA_MAX_IMAGE_BYTES : CBT_MEDIA_MAX_AUDIO_BYTES;
    if (buffer.byteLength > maxBytes) {
      return jsonNoStore(
        { error: `Ukuran berkas melebihi batas maksimal (${isImage ? '5 MB' : '15 MB'}).` },
        { status: 400 }
      );
    }

    if (detectedMime === 'image/svg+xml' && isUnsafeSvgContent(buffer.toString('utf8'))) {
      return jsonNoStore(
        { error: 'Berkas SVG mengandung skrip atau atribut aktif yang tidak diizinkan.' },
        { status: 400 }
      );
    }

    const canonicalMime =
      isAudio && detectedMime === 'video/webm' ? 'audio/webm' : detectedMime;
    const safeTitle = (customTitle || file.name).trim().slice(0, 200) || 'media-cbt';

    const uploaded = await uploadBufferToR2({
      folder: isImage ? 'cbt-images' : 'cbt-audio',
      fileName: file.name,
      contentType: canonicalMime,
      body: buffer,
    });

    const proxyFileUrl = buildCbtR2ProxyUrl(uploaded.objectKey);

    const cbtDb = createCbtSupabaseAdminClient();
    const { data, error } = await cbtDb
      .from('cbt_media_assets')
      .insert({
        asset_type: isImage ? 'IMAGE' : 'AUDIO',
        title: safeTitle,
        r2_key: uploaded.objectKey,
        file_url: proxyFileUrl,
        mime_type: canonicalMime,
        file_size: buffer.byteLength,
        subject_id: subjectId,
        uploaded_by: session.userId,
        uploaded_by_name: session.fullName || session.email || 'Pengguna',
      })
      .select('*')
      .single();

    if (error) {
      await deleteR2Object(uploaded.objectKey).catch(() => {});
      return apiErrorResponse(error, 'Gagal menyimpan metadata media CBT.', 500, 'POST /api/cbt/media');
    }

    await logCbtAdminActivity(cbtDb, {
      session,
      action: 'UPLOAD_MEDIA',
      targetType: 'cbt_media_assets',
      targetId: data.id as string,
      summary: `Mengunggah ${isImage ? 'gambar' : 'audio'} soal "${data.title}"`,
    });

    return jsonNoStore(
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
  if (!diag.ok) {
    const canViewDiag = hasAnyRole(session, PERMISSIONS.CBT_CONFIG_MANAGE);
    return jsonNoStore(
      {
        error: canViewDiag
          ? diag.message
          : 'Database CBT belum siap digunakan. Hubungi admin atau operator sekolah.',
      },
      { status: 503 }
    );
  }

  try {
    const { searchParams } = new URL(request.url);
    const id = (searchParams.get('id') || '').trim();
    if (!id) {
      return jsonNoStore({ error: 'Parameter id media wajib disertakan.' }, { status: 400 });
    }
    if (!UUID_RE.test(id)) {
      return jsonNoStore({ error: 'Format id media tidak valid.' }, { status: 400 });
    }

    const cbtDb = createCbtSupabaseAdminClient();
    const { data: asset } = await cbtDb
      .from('cbt_media_assets')
      .select('id, title, r2_key, asset_type, uploaded_by')
      .eq('id', id)
      .maybeSingle();

    if (!asset) {
      return jsonNoStore({ error: 'Media tidak ditemukan.' }, { status: 404 });
    }

    const isAdmin = hasAnyRole(session, PERMISSIONS.CBT_ADMIN_MANAGE);
    if (!isAdmin && asset.uploaded_by !== session.userId) {
      return jsonNoStore(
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

    return jsonNoStore({ ok: true });
  } catch (err) {
    return apiErrorResponse(err, 'Gagal menghapus media CBT.', 500, 'DELETE /api/cbt/media');
  }
}
