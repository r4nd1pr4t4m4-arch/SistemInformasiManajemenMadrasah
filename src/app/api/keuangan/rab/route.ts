import crypto from 'node:crypto';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { createSupabaseAdminClient, isSupabaseAdminConfigured } from '@/lib/supabase/admin';
import { requireApiRoles } from '@/lib/auth/api-guard';
import { sanitizeApiError } from '@/lib/security/api-error';
import { recordAuditLog } from '@/lib/security/audit-log';
import {
  ALL_FUNDING_SOURCES,
  resolveFinanceTerminology,
  type FinanceFundingSource,
} from '@/lib/domain/finance-terminology';
import {
  canUserActAsHeadmaster,
  canUserActAsTreasurerForSource,
  enqueueFinancePosting,
  evaluateRabTransition,
  type RabAction,
  type RabStatus,
} from '@/lib/domain/finance-posting-queue';

const RAB_ACCESS_ROLES = [
  'SUPERADMIN',
  'OPERATOR',
  'KEPALA_LEMBAGA',
  'WAKA_KESISWAAN',
  'WAKA_KURIKULUM',
  'WAKA_HUMAS',
  'WAKA_SARPRAS',
  'KEPALA_TU',
  'STAF_TU',
  'GURU',
  'WALI_KELAS',
  'GURU_WALI',
  'GURU_BK',
  'BENDAHARA',
  'BENDAHARA_KOMITE',
  'PENGELOLA_TABUNGAN',
  'PEMBINA_OSIM',
  'PEMBINA_EKSTRAKURIKULER',
  'PUSTAKAWAN',
] as const;

const RAB_REVIEWER_ROLES = [
  'SUPERADMIN',
  'OPERATOR',
  'KEPALA_LEMBAGA',
  'BENDAHARA',
  'BENDAHARA_KOMITE',
  'KEPALA_TU',
] as const;

const FundingSourceEnum = z.enum(ALL_FUNDING_SOURCES as [FinanceFundingSource, ...FinanceFundingSource[]]);

const ALLOWED_STATUS_FILTERS = [
  'ALL',
  'DRAFT',
  'PENDING_TREASURER',
  'REVISION_REQUESTED',
  'PENDING_HEADMASTER',
  'APPROVED',
  'REJECTED',
  'DISBURSED',
  'LPJ_SUBMITTED',
  'CLOSED_POSTED',
] as const;

const RabItemSchema = z.object({
  name: z.string().trim().min(1).max(200),
  qty: z.number().finite().positive().max(100_000),
  unit: z.string().trim().min(1).max(40).default('paket'),
  unit_price: z.number().finite().min(0).max(1_000_000_000_000),
});

function getCurrentWibYear(): number {
  const iso = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Jakarta' });
  const parsed = Number(iso.slice(0, 4));
  return Number.isFinite(parsed) && parsed >= 2020 ? parsed : new Date().getFullYear();
}

export async function GET(request: Request) {
  const guard = await requireApiRoles([...RAB_ACCESS_ROLES]);
  if (guard.errorResponse) return guard.errorResponse;

  const roles = guard.session.roles;
  const isReviewer = roles.some((r) => (RAB_REVIEWER_ROLES as readonly string[]).includes(r));
  const isFullTreasurer = canUserActAsTreasurerForSource(roles, 'BOS');
  const isKomiteTreasurerOnly = !isFullTreasurer && roles.includes('BENDAHARA_KOMITE');
  const isHeadmaster = canUserActAsHeadmaster(roles);

  const { searchParams } = new URL(request.url);
  const rawStatus = (searchParams.get('status') || 'ALL').toUpperCase();
  const statusFilter = (ALLOWED_STATUS_FILTERS as readonly string[]).includes(rawStatus)
    ? rawStatus
    : 'ALL';

  if (!isSupabaseAdminConfigured()) {
    return NextResponse.json({
      requests: [],
      budgets: [],
      terminology: resolveFinanceTerminology('MADRASAH', 'MA'),
      permissions: { isReviewer, isFullTreasurer, isKomiteTreasurerOnly, isHeadmaster },
    });
  }

  const supabase = createSupabaseAdminClient();
  const currentYear = getCurrentWibYear();

  const [settingsRes, budgetsRes, reqRes] = await Promise.all([
    supabase
      .from('institution_settings')
      .select('institution_type, education_level, name')
      .limit(1)
      .maybeSingle(),
    supabase
      .from('budget_plans')
      .select('id, code, name, fiscal_year, funding_source, allocated_amount')
      .eq('fiscal_year', currentYear)
      .order('code'),
    (() => {
      let q = supabase
        .from('budget_requests')
        .select('*, budget:budget_plans(id, code, name, fiscal_year, funding_source, allocated_amount)')
        .order('created_at', { ascending: false })
        .limit(250);
      if (!isReviewer) {
        q = q.eq('requester_id', guard.session.userId);
      }
      if (statusFilter !== 'ALL') {
        q = q.eq('status', statusFilter);
      }
      return q;
    })(),
  ]);

  const terminology = resolveFinanceTerminology(
    settingsRes.data?.institution_type,
    settingsRes.data?.education_level
  );

  if (reqRes.error && reqRes.error.code === '42P01') {
    return NextResponse.json({
      requests: [],
      budgets: budgetsRes.data || [],
      terminology,
      permissions: { isReviewer, isFullTreasurer, isKomiteTreasurerOnly, isHeadmaster },
      migrationPending: true,
    });
  }

  const requests = (reqRes.data || []).map((r) => ({
    ...r,
    budget: Array.isArray(r.budget) ? r.budget[0] || null : r.budget || null,
    is_requester: r.requester_id === guard.session.userId,
    can_treasurer_review: canUserActAsTreasurerForSource(roles, r.funding_source),
    can_headmaster_review: isHeadmaster,
  }));

  return NextResponse.json({
    requests,
    budgets: budgetsRes.data || [],
    terminology,
    permissions: { isReviewer, isFullTreasurer, isKomiteTreasurerOnly, isHeadmaster },
  });
}

export async function POST(request: Request) {
  const guard = await requireApiRoles([...RAB_ACCESS_ROLES]);
  if (guard.errorResponse) return guard.errorResponse;
  if (!isSupabaseAdminConfigured()) {
    return NextResponse.json({ error: 'Supabase belum dikonfigurasi.' }, { status: 503 });
  }

  try {
    const body = await request.json();
    const supabase = createSupabaseAdminClient();
    const roles = guard.session.roles;

    if (body.action === 'CREATE_REQUEST') {
      const p = z
        .object({
          fiscal_year: z.number().int().min(2020).max(2100).default(getCurrentWibYear()),
          funding_source: FundingSourceEnum.default('BOS'),
          budget_plan_id: z.string().uuid().optional().nullable(),
          unit_label: z.string().trim().min(2, 'Unit/bidang pengaju minimal 2 karakter.').max(120, 'Unit/bidang maksimal 120 karakter.'),
          title: z.string().trim().min(3, 'Judul kegiatan RAB minimal 3 karakter.').max(250, 'Judul kegiatan maksimal 250 karakter.'),
          description: z.string().trim().max(1000).optional().nullable(),
          planned_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Format tanggal rencana tidak valid.'),
          items: z.array(RabItemSchema).max(100, 'Maksimal 100 baris item RAB.').default([]),
          requested_amount: z
            .number()
            .finite('Nominal pengajuan harus berupa angka valid.')
            .positive('Nominal pengajuan harus lebih dari 0.')
            .max(1_000_000_000_000, 'Nominal pengajuan melebihi batas maksimum.'),
          save_as_draft: z.boolean().optional().default(false),
        })
        .safeParse(body);

      if (!p.success) {
        return NextResponse.json(
          { error: p.error.issues[0]?.message || 'Data pengajuan RAB tidak valid.' },
          { status: 400 }
        );
      }

      const { data: profile } = await supabase
        .from('profiles')
        .select('full_name')
        .eq('id', guard.session.userId)
        .maybeSingle();

      const requesterName = profile?.full_name || guard.session.email || 'GTK';
      const yyyymm = p.data.planned_date.slice(0, 7).replace('-', '');
      const requestNumber = `RAB-${yyyymm}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;

      const normalizedItems = p.data.items.map((it) => ({
        ...it,
        subtotal: Math.round(it.qty * it.unit_price),
      }));

      const { data, error } = await supabase
        .from('budget_requests')
        .insert({
          request_number: requestNumber,
          fiscal_year: p.data.fiscal_year,
          funding_source: p.data.funding_source,
          budget_plan_id: p.data.budget_plan_id || null,
          requester_id: guard.session.userId,
          requester_name: requesterName,
          unit_label: p.data.unit_label,
          title: p.data.title,
          description: p.data.description || null,
          items: normalizedItems,
          requested_amount: Math.round(p.data.requested_amount),
          planned_date: p.data.planned_date,
          status: p.data.save_as_draft ? 'DRAFT' : 'PENDING_TREASURER',
        })
        .select('*')
        .single();

      if (error) return NextResponse.json({ error: sanitizeApiError(error) }, { status: 500 });

      await recordAuditLog({
        session: guard.session,
        request,
        module: 'KEUANGAN_KAS_RKAS',
        action: 'RAB_CREATED',
        entityType: 'budget_requests',
        entityId: data.id,
        summary: `Pengajuan RAB [${data.request_number}] ${data.title} dibuat (Rp ${Math.round(p.data.requested_amount).toLocaleString('id-ID')}).`,
        metadata: {
          funding_source: p.data.funding_source,
          unit_label: p.data.unit_label,
          requested_amount: Math.round(p.data.requested_amount),
        },
      });

      return NextResponse.json({ request: data });
    }

    // Aksi transisi workflow 2-tahap
    const transitionParse = z
      .object({
        action: z.enum([
          'SUBMIT_TO_TREASURER',
          'TREASURER_APPROVE',
          'TREASURER_REVISE',
          'TREASURER_REJECT',
          'HEADMASTER_APPROVE',
          'HEADMASTER_REVISE',
          'HEADMASTER_REJECT',
          'DISBURSE',
          'SUBMIT_LPJ',
          'VERIFY_LPJ',
        ]),
        request_id: z.string().uuid(),
        notes: z.string().trim().max(1000, 'Catatan maksimal 1000 karakter.').optional().nullable(),
        approved_amount: z
          .number()
          .finite()
          .positive()
          .max(1_000_000_000_000)
          .optional(),
        disbursement_channel: z.enum(['TUNAI', 'BANK', 'NON_TUNAI']).optional(),
        lpj_actual_amount: z
          .number()
          .finite()
          .positive()
          .max(1_000_000_000_000)
          .optional(),
        lpj_receipt_url: z
          .string()
          .trim()
          .max(1000)
          .refine(
            (val) => !val || /^https?:\/\//i.test(val) || val.startsWith('/'),
            'Tautan berkas LPJ harus diawali http://, https://, atau path internal (/).'
          )
          .optional()
          .nullable(),
      })
      .safeParse(body);

    if (!transitionParse.success) {
      return NextResponse.json(
        { error: transitionParse.error.issues[0]?.message || 'Aksi workflow RAB tidak valid.' },
        { status: 400 }
      );
    }

    const { data: rabRow, error: fetchErr } = await supabase
      .from('budget_requests')
      .select('*')
      .eq('id', transitionParse.data.request_id)
      .maybeSingle();

    if (fetchErr || !rabRow) {
      return NextResponse.json({ error: 'Pengajuan RAB tidak ditemukan.' }, { status: 404 });
    }

    const transition = evaluateRabTransition({
      currentStatus: rabRow.status as RabStatus,
      action: transitionParse.data.action as RabAction,
      actorRoles: roles,
      isRequester: rabRow.requester_id === guard.session.userId,
      fundingSource: rabRow.funding_source,
    });

    if (!transition.allowed || !transition.nextStatus) {
      return NextResponse.json(
        { error: transition.reason || 'Transisi status RAB tidak diizinkan.' },
        { status: 403 }
      );
    }

    const nowIso = new Date().toISOString();
    const updatePayload: Record<string, unknown> = {
      status: transition.nextStatus,
      updated_at: nowIso,
    };

    const act = transitionParse.data.action;
    if (act === 'TREASURER_APPROVE' || act === 'TREASURER_REVISE' || act === 'TREASURER_REJECT') {
      updatePayload.treasurer_notes = transitionParse.data.notes || null;
      updatePayload.treasurer_reviewed_by = guard.session.userId;
      updatePayload.treasurer_reviewed_at = nowIso;
      if (act === 'TREASURER_APPROVE' && transitionParse.data.approved_amount) {
        updatePayload.approved_amount = Math.round(transitionParse.data.approved_amount);
      }
    } else if (
      act === 'HEADMASTER_APPROVE' ||
      act === 'HEADMASTER_REVISE' ||
      act === 'HEADMASTER_REJECT'
    ) {
      updatePayload.headmaster_notes = transitionParse.data.notes || null;
      updatePayload.headmaster_reviewed_by = guard.session.userId;
      updatePayload.headmaster_reviewed_at = nowIso;
      if (act === 'HEADMASTER_APPROVE') {
        updatePayload.approved_amount = Math.round(
          transitionParse.data.approved_amount ||
            Number(rabRow.approved_amount) ||
            Number(rabRow.requested_amount)
        );
      }
    } else if (act === 'DISBURSE') {
      updatePayload.disbursed_at = nowIso;
      updatePayload.disbursed_by = guard.session.userId;
      updatePayload.disbursement_channel = transitionParse.data.disbursement_channel || 'TUNAI';
    } else if (act === 'SUBMIT_LPJ') {
      updatePayload.lpj_actual_amount = Math.round(
        transitionParse.data.lpj_actual_amount ||
          Number(rabRow.approved_amount) ||
          Number(rabRow.requested_amount)
      );
      updatePayload.lpj_receipt_url = transitionParse.data.lpj_receipt_url || null;
      updatePayload.lpj_notes = transitionParse.data.notes || null;
      updatePayload.lpj_submitted_at = nowIso;
    }

    const { data: updated, error: updErr } = await supabase
      .from('budget_requests')
      .update(updatePayload)
      .eq('id', rabRow.id)
      .select('*')
      .single();

    if (updErr) return NextResponse.json({ error: sanitizeApiError(updErr) }, { status: 500 });

    // Jika LPJ diverifikasi Bendahara -> masukkan ke Antrean Posting Semi-Otomatis BKU
    if (act === 'VERIFY_LPJ') {
      const finalAmount =
        Number(updated.lpj_actual_amount) ||
        Number(updated.approved_amount) ||
        Number(updated.requested_amount);

      await enqueueFinancePosting({
        sourceModule: 'RAB_LPJ',
        sourceRefId: updated.id,
        entryType: 'KELUAR',
        suggestedFundingSource: updated.funding_source,
        suggestedCategory: `Realisasi RAB (${updated.unit_label})`,
        budgetPlanId: updated.budget_plan_id || null,
        description: `[${updated.request_number}] ${updated.title} — Pengaju: ${updated.requester_name}`,
        amount: finalAmount,
        paymentChannel: (updated.disbursement_channel || 'TUNAI') as 'TUNAI' | 'BANK' | 'NON_TUNAI',
        referenceNo: updated.request_number,
        receiptUrl: updated.lpj_receipt_url || null,
        createdBy: guard.session.userId,
      });
    }

    await recordAuditLog({
      session: guard.session,
      request,
      module: 'KEUANGAN_KAS_RKAS',
      action: `RAB_${act}`,
      entityType: 'budget_requests',
      entityId: updated.id,
      summary: `RAB [${updated.request_number}] ${updated.title}: ${rabRow.status} -> ${updated.status}`,
      metadata: { notes: transitionParse.data.notes || null },
    });

    return NextResponse.json({ request: updated });
  } catch {
    return NextResponse.json({ error: 'Gagal memproses pengajuan RAB.' }, { status: 500 });
  }
}
