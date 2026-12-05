import { NextResponse } from 'next/server';
import { z } from 'zod';
import { createSupabaseAdminClient, isSupabaseAdminConfigured } from '@/lib/supabase/admin';
import { requireApiRoles } from '@/lib/auth/api-guard';
import { sanitizeApiError } from '@/lib/security/api-error';
import { recordAuditLog } from '@/lib/security/audit-log';
import { normalizeTransparencyConfig } from '@/lib/domain/finance-terminology';

const ALLOWED_ROLES = [
  'SUPERADMIN',
  'OPERATOR',
  'KEPALA_LEMBAGA',
  'BENDAHARA',
  'KEPALA_TU',
  'WAKA_HUMAS',
] as const;

const UpdateTransparencySchema = z.object({
  enabled: z.boolean(),
  show_rkam_rkas: z.boolean(),
  show_komite_spp: z.boolean(),
  show_savings_stats: z.boolean(),
  show_savings_aum: z.boolean(),
  show_philanthropy_summary: z.boolean(),
  public_note: z.string().max(600).default(''),
});

export async function GET() {
  const guard = await requireApiRoles([...ALLOWED_ROLES]);
  if (guard.errorResponse) return guard.errorResponse;

  if (!isSupabaseAdminConfigured()) {
    return NextResponse.json({ config: normalizeTransparencyConfig(null) });
  }

  const supabase = createSupabaseAdminClient();
  const { data } = await supabase
    .from('institution_settings')
    .select('finance_transparency_config')
    .limit(1)
    .maybeSingle();

  return NextResponse.json({
    config: normalizeTransparencyConfig(data?.finance_transparency_config),
  });
}

export async function POST(request: Request) {
  const guard = await requireApiRoles([...ALLOWED_ROLES]);
  if (guard.errorResponse) return guard.errorResponse;
  if (!isSupabaseAdminConfigured()) {
    return NextResponse.json({ error: 'Supabase belum dikonfigurasi.' }, { status: 503 });
  }

  try {
    const body = await request.json();
    const parsed = UpdateTransparencySchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: 'Konfigurasi transparansi publik tidak valid.' },
        { status: 400 }
      );
    }

    const supabase = createSupabaseAdminClient();
    const { data: settingsRow } = await supabase
      .from('institution_settings')
      .select('id')
      .limit(1)
      .maybeSingle();

    if (!settingsRow) {
      return NextResponse.json({ error: 'Pengaturan institusi tidak ditemukan.' }, { status: 404 });
    }

    const { error } = await supabase
      .from('institution_settings')
      .update({ finance_transparency_config: parsed.data })
      .eq('id', settingsRow.id);

    if (error) return NextResponse.json({ error: sanitizeApiError(error) }, { status: 500 });

    await recordAuditLog({
      session: guard.session,
      request,
      module: 'KEUANGAN_KAS_RKAS',
      action: 'UPDATE_PUBLIC_TRANSPARENCY_CONFIG',
      entityType: 'institution_settings',
      entityId: settingsRow.id,
      summary: `Pengaturan Transparansi Keuangan Publik diperbarui (aktif: ${parsed.data.enabled}, AUM Tabungan: ${parsed.data.show_savings_aum}).`,
    });

    return NextResponse.json({ config: parsed.data });
  } catch {
    return NextResponse.json({ error: 'Gagal menyimpan pengaturan transparansi.' }, { status: 500 });
  }
}
