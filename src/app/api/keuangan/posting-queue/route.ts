import { NextResponse } from 'next/server';
import { z } from 'zod';
import { createSupabaseAdminClient, isSupabaseAdminConfigured } from '@/lib/supabase/admin';
import { requireApiRoles } from '@/lib/auth/api-guard';
import { sanitizeApiError } from '@/lib/security/api-error';
import { recordAuditLog } from '@/lib/security/audit-log';
import {
  INDONESIAN_MONTHS,
  isMonthClosedForFundingSource,
} from '@/lib/domain/finance-terminology';
import { canUserActAsTreasurerForSource } from '@/lib/domain/finance-posting-queue';

const VIEW_ROLES = [
  'SUPERADMIN',
  'OPERATOR',
  'KEPALA_LEMBAGA',
  'BENDAHARA',
  'BENDAHARA_KOMITE',
  'KEPALA_TU',
] as const;

export async function GET(request: Request) {
  const guard = await requireApiRoles([...VIEW_ROLES]);
  if (guard.errorResponse) return guard.errorResponse;

  const { searchParams } = new URL(request.url);
  const rawStatus = (searchParams.get('status') || 'PENDING').toUpperCase();
  const statusFilter = (['PENDING', 'POSTED', 'REJECTED', 'ALL'] as const).includes(
    rawStatus as 'PENDING' | 'POSTED' | 'REJECTED' | 'ALL'
  )
    ? rawStatus
    : 'PENDING';

  if (!isSupabaseAdminConfigured()) {
    return NextResponse.json({ items: [], pendingCount: 0 });
  }

  const supabase = createSupabaseAdminClient();
  let query = supabase
    .from('finance_posting_queue')
    .select('*, budget:budget_plans(id, code, name, fiscal_year)')
    .order('entry_date', { ascending: false })
    .order('created_at', { ascending: false })
    .limit(200);

  if (statusFilter !== 'ALL') {
    query = query.eq('status', statusFilter);
  }

  const [{ data, error }, { count: pendingCount }] = await Promise.all([
    query,
    supabase
      .from('finance_posting_queue')
      .select('id', { count: 'exact', head: true })
      .eq('status', 'PENDING'),
  ]);

  if (error) {
    if (error.code === '42P01') {
      return NextResponse.json({ items: [], pendingCount: 0, migrationPending: true });
    }
    return NextResponse.json({ error: sanitizeApiError(error) }, { status: 500 });
  }

  const roles = guard.session.roles;
  const items = (data || []).map((item) => ({
    ...item,
    budget: Array.isArray(item.budget) ? item.budget[0] || null : item.budget || null,
    can_action: canUserActAsTreasurerForSource(roles, item.suggested_funding_source),
  }));

  return NextResponse.json({
    items,
    pendingCount: pendingCount || 0,
  });
}

export async function POST(request: Request) {
  const guard = await requireApiRoles([...VIEW_ROLES]);
  if (guard.errorResponse) return guard.errorResponse;
  if (!isSupabaseAdminConfigured()) {
    return NextResponse.json({ error: 'Supabase belum dikonfigurasi.' }, { status: 503 });
  }

  try {
    const body = await request.json();
    const supabase = createSupabaseAdminClient();
    const roles = guard.session.roles;

    // 1. POSTING KE BKU (SINGLE ATAU BATCH)
    if (body.action === 'POST_TO_BKU') {
      const p = z
        .object({
          ids: z.array(z.string().uuid()).min(1).max(100),
          override_funding_source: z.string().trim().optional().nullable(),
          override_budget_plan_id: z.string().uuid().optional().nullable(),
        })
        .safeParse(body);

      if (!p.success) {
        return NextResponse.json({ error: 'Pilih minimal 1 item antrean untuk diposting.' }, { status: 400 });
      }

      if (p.data.override_budget_plan_id) {
        const { data: overrideBudget } = await supabase
          .from('budget_plans')
          .select('id, funding_source')
          .eq('id', p.data.override_budget_plan_id)
          .maybeSingle();
        if (!overrideBudget) {
          return NextResponse.json(
            { error: 'Pos anggaran tujuan tidak ditemukan.' },
            { status: 404 }
          );
        }
        if (!canUserActAsTreasurerForSource(roles, overrideBudget.funding_source)) {
          return NextResponse.json(
            { error: 'Akses ditolak untuk mengaitkan pos anggaran sumber dana ini.' },
            { status: 403 }
          );
        }
      }

      const [{ data: queueItems, error: qErr }, { data: closingsRows }] = await Promise.all([
        supabase
          .from('finance_posting_queue')
          .select('*')
          .in('id', p.data.ids)
          .eq('status', 'PENDING'),
        supabase.from('cashbook_monthly_closings').select('fiscal_year, month, funding_source, status'),
      ]);

      if (qErr) return NextResponse.json({ error: sanitizeApiError(qErr) }, { status: 500 });
      if (!queueItems || queueItems.length === 0) {
        return NextResponse.json({ error: 'Tidak ada item PENDING yang valid untuk diposting.' }, { status: 404 });
      }

      const closings = closingsRows || [];
      let postedCount = 0;
      const skippedReasons: string[] = [];

      for (const item of queueItems) {
        const effectiveSource = (
          p.data.override_funding_source ||
          item.suggested_funding_source ||
          'LAINNYA'
        ).toUpperCase();

        if (!canUserActAsTreasurerForSource(roles, effectiveSource)) {
          skippedReasons.push(`${item.description}: Akses ditolak untuk sumber dana ${effectiveSource}`);
          continue;
        }

        const yr = Number(String(item.entry_date).slice(0, 4));
        const mo = Number(String(item.entry_date).slice(5, 7));
        if (isMonthClosedForFundingSource(closings, yr, mo, effectiveSource)) {
          skippedReasons.push(
            `${item.description}: Bulan ${INDONESIAN_MONTHS[mo - 1]} ${yr} sudah ditutup buku`
          );
          continue;
        }

        const { data: cbEntry, error: cbErr } = await supabase
          .from('cashbook_entries')
          .insert({
            entry_date: item.entry_date,
            entry_type: item.entry_type,
            funding_source: effectiveSource,
            payment_channel: item.payment_channel || 'TUNAI',
            budget_plan_id: p.data.override_budget_plan_id || item.budget_plan_id || null,
            category: item.suggested_category,
            description: item.description,
            amount: Number(item.amount),
            reference_no: item.reference_no || null,
            receipt_url: item.receipt_url || null,
            source_module: item.source_module,
            source_ref_id:
              /^[0-9a-f-]{36}$/i.test(String(item.source_ref_id)) ? item.source_ref_id : null,
            created_by: guard.session.userId,
          })
          .select('id')
          .single();

        if (cbErr || !cbEntry) {
          skippedReasons.push(`${item.description}: Gagal simpan ke BKU`);
          continue;
        }

        await supabase
          .from('finance_posting_queue')
          .update({
            status: 'POSTED',
            posted_cashbook_id: cbEntry.id,
            reviewed_by: guard.session.userId,
            reviewed_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
          })
          .eq('id', item.id);

        if (item.source_module === 'RAB_LPJ' && /^[0-9a-f-]{36}$/i.test(String(item.source_ref_id))) {
          await supabase
            .from('budget_requests')
            .update({ posted_cashbook_id: cbEntry.id, updated_at: new Date().toISOString() })
            .eq('id', item.source_ref_id);
        }

        postedCount += 1;
      }

      if (postedCount > 0) {
        await recordAuditLog({
          session: guard.session,
          request,
          module: 'KEUANGAN_KAS_RKAS',
          action: 'POSTING_QUEUE_COMMITTED',
          entityType: 'finance_posting_queue',
          summary: `${postedCount} transaksi dari Antrean Posting berhasil diverifikasi & dicatat ke BKU.`,
          metadata: { postedCount, skippedCount: skippedReasons.length },
        });
      }

      return NextResponse.json({
        postedCount,
        skippedCount: skippedReasons.length,
        skippedReasons,
      });
    }

    // 2. TOLAK ITEM ANTREAN
    if (body.action === 'REJECT_QUEUE_ITEM') {
      const p = z
        .object({
          id: z.string().uuid(),
          reason: z.string().trim().min(5, 'Alasan penolakan minimal 5 karakter.'),
        })
        .safeParse(body);

      if (!p.success) {
        return NextResponse.json(
          { error: p.error.issues[0]?.message || 'Data penolakan tidak valid.' },
          { status: 400 }
        );
      }

      const { data: item } = await supabase
        .from('finance_posting_queue')
        .select('id, status, suggested_funding_source, description')
        .eq('id', p.data.id)
        .maybeSingle();

      if (!item) {
        return NextResponse.json({ error: 'Item antrean tidak ditemukan.' }, { status: 404 });
      }
      if (item.status !== 'PENDING') {
        return NextResponse.json(
          { error: `Item antrean sudah berstatus ${item.status} sehingga tidak dapat ditolak.` },
          { status: 409 }
        );
      }
      if (!canUserActAsTreasurerForSource(roles, item.suggested_funding_source)) {
        return NextResponse.json({ error: 'Akses ditolak untuk sumber dana ini.' }, { status: 403 });
      }

      const { error: updErr } = await supabase
        .from('finance_posting_queue')
        .update({
          status: 'REJECTED',
          rejection_reason: p.data.reason,
          reviewed_by: guard.session.userId,
          reviewed_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        })
        .eq('id', p.data.id);

      if (updErr) return NextResponse.json({ error: sanitizeApiError(updErr) }, { status: 500 });

      await recordAuditLog({
        session: guard.session,
        request,
        module: 'KEUANGAN_KAS_RKAS',
        action: 'POSTING_QUEUE_REJECTED',
        entityType: 'finance_posting_queue',
        entityId: item.id,
        summary: `Item Antrean Posting ditolak: ${item.description}. Alasan: ${p.data.reason}`,
      });

      return NextResponse.json({ rejected: true });
    }

    return NextResponse.json({ error: 'Aksi tidak dikenal.' }, { status: 400 });
  } catch {
    return NextResponse.json({ error: 'Gagal memproses antrean posting BKU.' }, { status: 500 });
  }
}
