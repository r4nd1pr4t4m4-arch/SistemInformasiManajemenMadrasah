import type { SupabaseClient } from '@supabase/supabase-js';
import { notifyCmsPostPublished } from '@/lib/notifications/event-hooks';
import { stripHtmlToPlainText } from '@/lib/security/rich-text';

export const PRESET_CMS_TAGS = [
  'Liputan',
  'Prestasi',
  'Opini',
  'Buletin',
  'Kegiatan',
  'Sosok Alumni',
  'Keagamaan',
  'Literasi',
] as const;

export function normalizeCmsTags(rawTags?: string[] | null): string[] {
  if (!Array.isArray(rawTags)) return [];
  const seen = new Set<string>();
  const result: string[] = [];
  for (const tag of rawTags) {
    const clean = String(tag || '')
      .replace(/^#+/, '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 32);
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(clean);
    if (result.length >= 5) break;
  }
  return result;
}

export async function promoteDueScheduledPosts(
  supabase: SupabaseClient
): Promise<{ promotedCount: number; promotedIds: string[] }> {
  const nowIso = new Date().toISOString();

  const { data: duePosts, error } = await supabase
    .from('posts')
    .select('id, title, slug, category, scheduled_publish_at, humas_reviewed_by, author_user_id')
    .eq('status', 'SCHEDULED')
    .lte('scheduled_publish_at', nowIso)
    .limit(50);

  if (error || !duePosts || duePosts.length === 0) {
    return { promotedCount: 0, promotedIds: [] };
  }

  const promotedIds: string[] = [];

  for (const post of duePosts) {
    const publishTime = post.scheduled_publish_at || nowIso;
    const { data: updated, error: updErr } = await supabase
      .from('posts')
      .update({
        status: 'PUBLISHED',
        published_at: publishTime,
        updated_at: nowIso,
      })
      .eq('id', post.id)
      .eq('status', 'SCHEDULED')
      .select('id')
      .maybeSingle();

    if (updErr || !updated) continue;

    promotedIds.push(String(post.id));

    await supabase.from('post_review_logs').insert({
      post_id: post.id,
      actor_user_id: post.humas_reviewed_by || post.author_user_id || null,
      actor_name: 'Sistem Penjadwalan Otomatis',
      actor_role_label: 'Scheduled Publish',
      from_status: 'SCHEDULED',
      to_status: 'PUBLISHED',
      notes: `Diterbitkan otomatis sesuai jadwal (${publishTime}).`,
    });

    await notifyCmsPostPublished({
      postId: String(post.id),
      title: stripHtmlToPlainText(String(post.title || '')),
      slug: String(post.slug || ''),
      category: String(post.category || 'BERITA'),
      createdBy: post.humas_reviewed_by || post.author_user_id || null,
    });
  }

  return { promotedCount: promotedIds.length, promotedIds };
}
