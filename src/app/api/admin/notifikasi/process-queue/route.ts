import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireApiRoles } from '@/lib/auth/api-guard';
import {
  NOTIFICATION_DASHBOARD_ROLES,
  canManageNotificationCategory,
  isFullNotificationAdmin,
} from '@/lib/notifications/category-access';
import { createSupabaseAdminClient, isSupabaseAdminConfigured } from '@/lib/supabase/admin';
import { processPushQueueBatch } from '@/lib/notifications/queue-worker';
import type { NotificationCategoryKey } from '@/lib/notifications/types';

const ProcessQueueSchema = z.object({
  campaignId: z.string().uuid().optional(),
  batchSize: z.number().int().min(10).max(60).optional(),
});

/**
 * Endpoint pemroses antrean bertahap (live batch drain) yang dipanggil
 * dari Dashboard Notifikasi agar broadcast 150-250+ perangkat tuntas cepat
 * tanpa menyentuh batas timeout serverless Vercel Hobby.
 */
export async function POST(request: Request) {
  const guard = await requireApiRoles(NOTIFICATION_DASHBOARD_ROLES);
  if (guard.errorResponse) return guard.errorResponse;
  const { session } = guard;

  const rawBody = await request.json().catch(() => ({}));
  const parsed = ProcessQueueSchema.safeParse(rawBody);
  const opts = parsed.success ? parsed.data : {};

  if (
    opts.campaignId &&
    !isFullNotificationAdmin(session.roles) &&
    isSupabaseAdminConfigured()
  ) {
    const db = createSupabaseAdminClient();
    const { data: camp } = await db
      .from('push_campaigns')
      .select('category_key')
      .eq('id', opts.campaignId)
      .maybeSingle();

    if (!camp) {
      return NextResponse.json({ error: 'Campaign tidak ditemukan.' }, { status: 404 });
    }
    if (!canManageNotificationCategory(session.roles, camp.category_key as NotificationCategoryKey)) {
      return NextResponse.json(
        { error: 'Anda tidak memiliki izin memproses antrean untuk kategori campaign ini.' },
        { status: 403 }
      );
    }
  }

  const result = await processPushQueueBatch({
    campaignId: opts.campaignId,
    batchSize: opts.batchSize ?? 40,
    maxBatches: 1,
    concurrency: 10,
    timeBudgetMs: 5500,
  });

  return NextResponse.json({
    ok: true,
    ...result,
  });
}
