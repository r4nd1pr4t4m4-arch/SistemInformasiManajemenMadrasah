import { NextResponse } from 'next/server';
import { z } from 'zod';
import { createSupabaseAdminClient, isSupabaseAdminConfigured } from '@/lib/supabase/admin';
import { requireApiRoles, PERMISSIONS } from '@/lib/auth/api-guard';
import { getCurrentUserWithRoles, hasAnyRole } from '@/lib/auth/session';
import { sanitizeApiError } from '@/lib/security/api-error';
import { sanitizeRichTextHtml, stripHtmlToPlainText } from '@/lib/security/rich-text';
import { notifyCmsPostPublished } from '@/lib/notifications/event-hooks';
import { toPublicMediaProxyUrl } from '@/lib/storage/r2-url-helper';

function isValidCoverUrl(val: string | null | undefined): boolean {
  if (!val) return true;
  const trimmed = val.trim();
  if (!trimmed) return true;
  return (
    /^https?:\/\//i.test(trimmed) ||
    (trimmed.startsWith('/') && !trimmed.startsWith('//'))
  );
}

const CreatePostSchema = z.object({
  title: z
    .string()
    .refine((val) => stripHtmlToPlainText(val).length >= 4, {
      message: 'Judul artikel minimal 4 karakter teks.',
    }),
  category: z.enum(['BERITA', 'ARTIKEL', 'PENGUMUMAN', 'KARYA_GURU', 'KARYA_SISWA']),
  excerpt: z.string().optional().default(''),
  content: z
    .string()
    .refine((val) => stripHtmlToPlainText(val).length >= 10, {
      message: 'Isi konten artikel minimal 10 karakter teks.',
    }),
  cover_image_url: z
    .string()
    .optional()
    .nullable()
    .refine((val) => isValidCoverUrl(val), {
      message: 'URL gambar sampul harus diawali http://, https://, atau /.',
    }),
  author_display_name: z.string().optional().default('Admin CMS'),
  status: z.enum(['DRAFT', 'PUBLISHED', 'ARCHIVED']).default('PUBLISHED'),
});

const UpdatePostSchema = CreatePostSchema.extend({
  id: z.string().uuid(),
});

function toSlug(title: string): string {
  const base = stripHtmlToPlainText(title)
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, '')
    .trim()
    .replace(/\s+/g, '-')
    .slice(0, 60);
  return `${base || 'artikel'}-${Date.now().toString().slice(-5)}`;
}

export async function GET() {
  if (!isSupabaseAdminConfigured()) {
    return NextResponse.json({ posts: [] });
  }

  const session = await getCurrentUserWithRoles();
  const canViewAll = hasAnyRole(session, PERMISSIONS.CMS_VIEW);

  const supabase = createSupabaseAdminClient();
  let query = supabase
    .from('posts')
    .select('*')
    .order('created_at', { ascending: false })
    .limit(50);

  if (!canViewAll) {
    query = query.eq('status', 'PUBLISHED');
  }

  const { data, error } = await query;

  if (error) return NextResponse.json({ error: sanitizeApiError(error) }, { status: 500 });
  const posts = (data || []).map((post) => ({
    ...post,
    cover_image_url: post.cover_image_url ? toPublicMediaProxyUrl(post.cover_image_url) : null,
  }));
  return NextResponse.json({ posts });
}

export async function POST(request: Request) {
  const guard = await requireApiRoles(PERMISSIONS.CMS_MANAGE);
  if (guard.errorResponse) return guard.errorResponse;

  if (!isSupabaseAdminConfigured()) {
    return NextResponse.json({ error: 'Supabase belum dikonfigurasi.' }, { status: 503 });
  }

  try {
    const body = await request.json();
    const parsed = CreatePostSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: 'Data artikel tidak valid.', details: parsed.error.flatten() },
        { status: 400 }
      );
    }

    const sanitizedTitle = sanitizeRichTextHtml(parsed.data.title, 'inline-single');
    const sanitizedExcerpt = sanitizeRichTextHtml(parsed.data.excerpt, 'inline');
    const sanitizedContent = sanitizeRichTextHtml(parsed.data.content, 'block');

    const supabase = createSupabaseAdminClient();
    const { data, error } = await supabase
      .from('posts')
      .insert({
        ...parsed.data,
        title: sanitizedTitle,
        excerpt: sanitizedExcerpt,
        content: sanitizedContent,
        slug: toSlug(sanitizedTitle),
        published_at:
          parsed.data.status === 'PUBLISHED' ? new Date().toISOString() : null,
      })
      .select('*')
      .single();

    if (error) return NextResponse.json({ error: sanitizeApiError(error) }, { status: 500 });
    if (data && data.status === 'PUBLISHED') {
      await notifyCmsPostPublished({
        postId: data.id,
        title: stripHtmlToPlainText(data.title),
        slug: data.slug,
        category: data.category,
        createdBy: guard.session.userId,
      });
    }
    const normalizedPost = data
      ? {
          ...data,
          cover_image_url: data.cover_image_url
            ? toPublicMediaProxyUrl(data.cover_image_url)
            : null,
        }
      : data;
    return NextResponse.json({ post: normalizedPost });
  } catch {
    return NextResponse.json({ error: 'Gagal menyimpan artikel.' }, { status: 500 });
  }
}

export async function PATCH(request: Request) {
  const guard = await requireApiRoles(PERMISSIONS.CMS_MANAGE);
  if (guard.errorResponse) return guard.errorResponse;

  if (!isSupabaseAdminConfigured()) {
    return NextResponse.json({ error: 'Supabase belum dikonfigurasi.' }, { status: 503 });
  }

  try {
    const body = await request.json();
    const parsed = UpdatePostSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: 'Data pembaruan artikel tidak valid.', details: parsed.error.flatten() },
        { status: 400 }
      );
    }

    const { id, ...fields } = parsed.data;
    const sanitizedFields = {
      ...fields,
      title: sanitizeRichTextHtml(fields.title, 'inline-single'),
      excerpt: sanitizeRichTextHtml(fields.excerpt, 'inline'),
      content: sanitizeRichTextHtml(fields.content, 'block'),
    };
    const supabase = createSupabaseAdminClient();
    const { data: existing } = await supabase
      .from('posts')
      .select('status, published_at')
      .eq('id', id)
      .maybeSingle();

    const becomingPublished =
      sanitizedFields.status === 'PUBLISHED' && (!existing || existing.status !== 'PUBLISHED');

    const { data, error } = await supabase
      .from('posts')
      .update({
        ...sanitizedFields,
        published_at:
          sanitizedFields.status === 'PUBLISHED'
            ? existing?.published_at || new Date().toISOString()
            : null,
        updated_at: new Date().toISOString(),
      })
      .eq('id', id)
      .select('*')
      .single();

    if (error) return NextResponse.json({ error: sanitizeApiError(error) }, { status: 500 });
    if (data && becomingPublished) {
      await notifyCmsPostPublished({
        postId: data.id,
        title: stripHtmlToPlainText(data.title),
        slug: data.slug,
        category: data.category,
        createdBy: guard.session.userId,
      });
    }
    const normalizedPost = data
      ? {
          ...data,
          cover_image_url: data.cover_image_url
            ? toPublicMediaProxyUrl(data.cover_image_url)
            : null,
        }
      : data;
    return NextResponse.json({ post: normalizedPost });
  } catch {
    return NextResponse.json({ error: 'Gagal memperbarui artikel.' }, { status: 500 });
  }
}

export async function DELETE(request: Request) {
  const guard = await requireApiRoles(PERMISSIONS.CMS_MANAGE);
  if (guard.errorResponse) return guard.errorResponse;

  if (!isSupabaseAdminConfigured()) {
    return NextResponse.json({ error: 'Supabase belum dikonfigurasi.' }, { status: 503 });
  }

  const { searchParams } = new URL(request.url);
  const id = searchParams.get('id')?.trim() || '';
  if (!z.string().uuid().safeParse(id).success) {
    return NextResponse.json({ error: 'ID artikel tidak valid.' }, { status: 400 });
  }

  const supabase = createSupabaseAdminClient();
  const { error } = await supabase.from('posts').delete().eq('id', id);
  if (error) return NextResponse.json({ error: sanitizeApiError(error) }, { status: 500 });
  return NextResponse.json({ deleted: true });
}
