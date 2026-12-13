import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { createEvotingSupabaseAdminClient, resolveEvotingDbError } from '@/lib/supabase/evoting-admin';
import { requireEvotingApiAccess } from '@/lib/evoting/access';
import { getEvotingGlobalConfig, getEvotingInstitutionInfo } from '@/lib/evoting/config';
import { logEvotingActivity } from '@/lib/evoting/audit';
import { toPublicMediaProxyUrl } from '@/lib/storage/r2-url-helper';
import { deleteR2Object, isR2Configured } from '@/lib/storage/r2';
import { extractR2KeyFromPdfImageUrl } from '@/lib/evoting/pdf-image-helper';

const NO_STORE_HEADERS = { 'Cache-Control': 'no-store, private' } as const;

const safeLogoUrlSchema = z
  .string()
  .trim()
  .max(2048)
  .refine((v) => {
    if (v === '') return true;
    if (v.startsWith('/api/public/media') || v.startsWith('/api/cms/logo')) return true;
    if (v.startsWith('https://')) return true;
    if (/^data:image\/(png|jpeg|jpg);base64,/i.test(v)) return true;
    return false;
  }, 'URL Logo Kedua harus berupa unggahan R2, HTTPS, atau gambar PNG/JPG yang valid.');

const updateSettingsSchema = z.object({
  APP_TITLE: z.string().trim().min(2).max(100).optional(),
  APP_SUBTITLE: z.string().trim().max(200).optional(),
  VOTER_LOGIN_FIELDS: z.array(z.enum(['birthPlace', 'birthDate'])).optional(),
  ALLOW_PUBLIC_RESULT: z.boolean().optional(),
  MAINTENANCE_MODE: z.boolean().optional(),
  MAX_LOGIN_ATTEMPTS: z.number().int().min(3).max(20).optional(),
  PDF_KOP_TOP_LINES: z.string().trim().max(240).optional(),
  PDF_SECONDARY_LOGO_URL: safeLogoUrlSchema.optional(),
  PDF_CARD_LOGO_LAYOUT: z
    .enum(['inst_left_sec_right', 'sec_left_inst_right', 'inst_left_only'])
    .optional(),
});

export async function GET() {
  const { ctx, errorResponse } = await requireEvotingApiAccess();
  if (errorResponse) return errorResponse;

  if (!ctx.canManageGlobal) {
    return NextResponse.json(
      { error: 'Hanya Admin Global yang dapat mengakses Pengaturan Global eVoting.' },
      { status: 403, headers: NO_STORE_HEADERS }
    );
  }

  const [config, institution] = await Promise.all([
    getEvotingGlobalConfig(),
    getEvotingInstitutionInfo(),
  ]);

  return NextResponse.json(
    {
      config,
      institution,
      canToggleMaintenance: ctx.canSuperManage,
    },
    { headers: NO_STORE_HEADERS }
  );
}

export async function PATCH(req: NextRequest) {
  const { ctx, errorResponse } = await requireEvotingApiAccess();
  if (errorResponse) return errorResponse;

  if (!ctx.canManageGlobal) {
    return NextResponse.json(
      { error: 'Hanya Admin Global yang dapat mengubah Pengaturan Global eVoting.' },
      { status: 403, headers: NO_STORE_HEADERS }
    );
  }

  const body = await req.json().catch(() => null);
  const parsed = updateSettingsSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || 'Data pengaturan tidak valid.' },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const d = parsed.data;
  if (d.MAINTENANCE_MODE !== undefined && !ctx.canSuperManage) {
    return NextResponse.json(
      { error: 'Hanya Superadmin yang dapat mengubah Mode Maintenance Bilik Suara.' },
      { status: 403, headers: NO_STORE_HEADERS }
    );
  }

  const previousConfig =
    d.PDF_SECONDARY_LOGO_URL !== undefined ? await getEvotingGlobalConfig() : null;

  const now = new Date().toISOString();
  const rows: Array<{ key: string; value: string; updated_by: string; updated_at: string }> = [];

  if (d.APP_TITLE !== undefined) {
    rows.push({ key: 'APP_TITLE', value: d.APP_TITLE, updated_by: ctx.session.userId, updated_at: now });
  }
  if (d.APP_SUBTITLE !== undefined) {
    rows.push({ key: 'APP_SUBTITLE', value: d.APP_SUBTITLE, updated_by: ctx.session.userId, updated_at: now });
  }
  if (d.VOTER_LOGIN_FIELDS !== undefined) {
    rows.push({
      key: 'VOTER_LOGIN_FIELDS',
      value: JSON.stringify(Array.from(new Set(d.VOTER_LOGIN_FIELDS))),
      updated_by: ctx.session.userId,
      updated_at: now,
    });
  }
  if (d.ALLOW_PUBLIC_RESULT !== undefined) {
    rows.push({
      key: 'ALLOW_PUBLIC_RESULT',
      value: d.ALLOW_PUBLIC_RESULT ? 'true' : 'false',
      updated_by: ctx.session.userId,
      updated_at: now,
    });
  }
  if (d.MAINTENANCE_MODE !== undefined) {
    rows.push({
      key: 'MAINTENANCE_MODE',
      value: d.MAINTENANCE_MODE ? 'true' : 'false',
      updated_by: ctx.session.userId,
      updated_at: now,
    });
  }
  if (d.MAX_LOGIN_ATTEMPTS !== undefined) {
    rows.push({
      key: 'MAX_LOGIN_ATTEMPTS',
      value: String(d.MAX_LOGIN_ATTEMPTS),
      updated_by: ctx.session.userId,
      updated_at: now,
    });
  }
  if (d.PDF_KOP_TOP_LINES !== undefined) {
    rows.push({
      key: 'PDF_KOP_TOP_LINES',
      value: d.PDF_KOP_TOP_LINES,
      updated_by: ctx.session.userId,
      updated_at: now,
    });
  }
  if (d.PDF_SECONDARY_LOGO_URL !== undefined) {
    const normalizedSecondaryLogo = d.PDF_SECONDARY_LOGO_URL
      ? toPublicMediaProxyUrl(d.PDF_SECONDARY_LOGO_URL)
      : '';
    rows.push({
      key: 'PDF_SECONDARY_LOGO_URL',
      value: normalizedSecondaryLogo,
      updated_by: ctx.session.userId,
      updated_at: now,
    });
  }
  if (d.PDF_CARD_LOGO_LAYOUT !== undefined) {
    rows.push({
      key: 'PDF_CARD_LOGO_LAYOUT',
      value: d.PDF_CARD_LOGO_LAYOUT,
      updated_by: ctx.session.userId,
      updated_at: now,
    });
  }

  if (rows.length > 0) {
    const db = createEvotingSupabaseAdminClient();
    const { error } = await db.from('evoting_config').upsert(rows, { onConflict: 'key' });
    if (error) {
      const diag = resolveEvotingDbError(error, 'Gagal menyimpan pengaturan global eVoting.');
      return NextResponse.json(
        { error: diag.message },
        { status: diag.status, headers: NO_STORE_HEADERS }
      );
    }

    // Bersihkan file logo kedua lama di R2 bila diganti atau dihapus
    if (previousConfig && d.PDF_SECONDARY_LOGO_URL !== undefined && isR2Configured()) {
      const oldKey = extractR2KeyFromPdfImageUrl(previousConfig.PDF_SECONDARY_LOGO_URL);
      const newKey = extractR2KeyFromPdfImageUrl(
        d.PDF_SECONDARY_LOGO_URL ? toPublicMediaProxyUrl(d.PDF_SECONDARY_LOGO_URL) : ''
      );
      if (oldKey && oldKey.startsWith('evoting-logos/') && oldKey !== newKey) {
        await deleteR2Object(oldKey).catch(() => null);
      }
    }

    await logEvotingActivity({
      level: d.MAINTENANCE_MODE ? 'WARN' : 'INFO',
      action: 'CONFIG_UPDATED',
      actorId: ctx.session.userId,
      actorType: 'admin',
      actorName: ctx.session.fullName || '',
      detail: { keys: rows.map((r) => r.key) },
    });
  }

  const updated = await getEvotingGlobalConfig();
  return NextResponse.json({ config: updated }, { headers: NO_STORE_HEADERS });
}
