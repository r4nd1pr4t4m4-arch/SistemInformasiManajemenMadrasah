import crypto from 'node:crypto';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { createSupabaseAdminClient, isSupabaseAdminConfigured } from '@/lib/supabase/admin';
import { getCurrentUserWithRoles, hasAnyRole } from '@/lib/auth/session';
import { PERMISSIONS } from '@/lib/auth/rbac';
import { canUserAccessStudentFinance } from '@/lib/auth/finance-ownership';
import { sanitizeApiError } from '@/lib/security/api-error';
import { recordAuditLog } from '@/lib/security/audit-log';
import { notifyStudentFamilyEvent } from '@/lib/notifications/event-hooks';
import { calculateSiblingGroupBilling } from '@/lib/domain/sibling-discount';
import { enqueueFinancePosting } from '@/lib/domain/finance-posting-queue';
import {
  calculateStackedBillDiscount,
  classifyBillAging,
  computeHumaneEwsFinanceRisks,
  type ActiveScholarshipInput,
} from '@/lib/domain/spp-enrichment';

const EWS_VIEW_ROLES = [
  ...PERMISSIONS.SPP_VIEW,
  'GURU_BK',
  'WALI_KELAS',
  'WAKA_KESISWAAN',
] as const;

const SAVINGS_PAY_ROLES = [...PERMISSIONS.SPP_MANAGE, 'PENGELOLA_TABUNGAN'] as const;

function getTodayWibIso(): string {
  return new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Jakarta' });
}

export async function GET() {
  const session = await getCurrentUserWithRoles();
  if (!session) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const isSppView = hasAnyRole(session, PERMISSIONS.SPP_VIEW);
  const isSppManage = hasAnyRole(session, PERMISSIONS.SPP_MANAGE);
  const canReviewDispensation = isSppManage || session.roles.includes('KEPALA_LEMBAGA');
  const canPayFromSavings = hasAnyRole(session, [...SAVINGS_PAY_ROLES]);
  const isEwsViewer = hasAnyRole(session, [...EWS_VIEW_ROLES]);

  if (!isSppView && !isEwsViewer && !canPayFromSavings) {
    return NextResponse.json({ error: 'Akses ditolak.' }, { status: 403 });
  }

  if (!isSupabaseAdminConfigured()) {
    return NextResponse.json({
      permissions: { isSppView, isSppManage, canReviewDispensation, canPayFromSavings, isEwsViewer },
      schemes: [],
      studentScholarships: [],
      dispensations: [],
      paymentChannels: [],
      feeTypes: [],
      classrooms: [],
      activeStudents: [],
      unpaidBillsWithSavings: [],
      agingSummary: {
        belumJatuhTempo: { count: 0, amount: 0 },
        lewat1_30: { count: 0, amount: 0 },
        lewat31_90: { count: 0, amount: 0 },
        lewat90Plus: { count: 0, amount: 0 },
      },
      ewsStudents: [],
    });
  }

  const supabase = createSupabaseAdminClient();
  const todayIso = getTodayWibIso();

  const [
    schemesRes,
    stuSchRes,
    dispRes,
    settingsRes,
    feeTypesRes,
    classroomsRes,
    studentsRes,
    unpaidBillsRes,
    savingsRes,
  ] = await Promise.all([
    supabase.from('scholarship_schemes').select('*').order('created_at', { ascending: false }),
    supabase
      .from('student_scholarships')
      .select('*, student:students(id, full_name, nis), scheme:scholarship_schemes(id, name, scheme_type, discount_type, discount_value)')
      .order('created_at', { ascending: false })
      .limit(300),
    supabase
      .from('spp_dispensation_requests')
      .select('*, student:students(id, full_name, nis), bill:student_bills(id, amount, paid_amount, due_date, billing_month, billing_year, fee_type:fee_types(name))')
      .order('created_at', { ascending: false })
      .limit(200),
    supabase.from('institution_settings').select('id, finance_payment_channels').limit(1).maybeSingle(),
    supabase.from('fee_types').select('*').order('name'),
    supabase.from('classrooms').select('id, name, grade_level').order('name'),
    supabase
      .from('students')
      .select('id, full_name, nis, classroom_id, status, classroom:classrooms(id, name, grade_level)')
      .eq('status', 'AKTIF')
      .order('full_name')
      .limit(1000),
    supabase
      .from('student_bills')
      .select('id, student_id, amount, paid_amount, status, due_date, billing_month, billing_year, fee_type:fee_types(name, category), student:students(id, full_name, nis, classroom:classrooms(name))')
      .neq('status', 'LUNAS')
      .order('due_date', { ascending: true })
      .limit(1000),
    supabase
      .from('savings_accounts')
      .select('id, student_id, account_number, balance, is_active')
      .eq('owner_type', 'SISWA')
      .eq('is_active', true)
      .gt('balance', 0),
  ]);

  const rawUnpaid = unpaidBillsRes.error ? [] : unpaidBillsRes.data || [];
  const savingsByStudent = new Map<string, { id: string; account_number: string; balance: number }>();
  for (const acc of savingsRes.data || []) {
    if (acc.student_id) {
      savingsByStudent.set(acc.student_id as string, {
        id: acc.id as string,
        account_number: acc.account_number as string,
        balance: Number(acc.balance || 0),
      });
    }
  }

  const agingSummary = {
    belumJatuhTempo: { count: 0, amount: 0 },
    lewat1_30: { count: 0, amount: 0 },
    lewat31_90: { count: 0, amount: 0 },
    lewat90Plus: { count: 0, amount: 0 },
  };

  const normalizedUnpaidForEws: Array<{
    student_id: string;
    student_name: string;
    nis?: string | null;
    classroom_name?: string | null;
    remaining_amount: number;
    due_date?: string | null;
  }> = [];

  const unpaidBillsWithSavings: Array<Record<string, unknown>> = [];

  for (const b of rawUnpaid) {
    const remaining = Math.max(0, Number(b.amount || 0) - Number(b.paid_amount || 0));
    if (remaining <= 0) continue;

    const stu = Array.isArray(b.student) ? b.student[0] : b.student;
    const cls = stu && (Array.isArray(stu.classroom) ? stu.classroom[0] : stu.classroom);
    const fee = Array.isArray(b.fee_type) ? b.fee_type[0] : b.fee_type;
    const aging = classifyBillAging(b.due_date as string | null, todayIso);

    if (aging.bucket === 'BELUM_JATUH_TEMPO') {
      agingSummary.belumJatuhTempo.count += 1;
      agingSummary.belumJatuhTempo.amount += remaining;
    } else if (aging.bucket === 'LEWAT_1_30') {
      agingSummary.lewat1_30.count += 1;
      agingSummary.lewat1_30.amount += remaining;
    } else if (aging.bucket === 'LEWAT_31_90') {
      agingSummary.lewat31_90.count += 1;
      agingSummary.lewat31_90.amount += remaining;
    } else {
      agingSummary.lewat90Plus.count += 1;
      agingSummary.lewat90Plus.amount += remaining;
    }

    normalizedUnpaidForEws.push({
      student_id: b.student_id as string,
      student_name: stu?.full_name || 'Siswa',
      nis: stu?.nis || null,
      classroom_name: cls?.name || null,
      remaining_amount: remaining,
      due_date: (b.due_date as string | null) || null,
    });

    const acc = savingsByStudent.get(b.student_id as string);
    if (acc && acc.balance > 0) {
      unpaidBillsWithSavings.push({
        bill_id: b.id,
        student_id: b.student_id,
        student_name: stu?.full_name || 'Siswa',
        nis: stu?.nis || null,
        fee_name: fee?.name || 'SPP',
        fee_category: fee?.category || 'SPP',
        billing_month: b.billing_month,
        billing_year: b.billing_year,
        remaining_amount: remaining,
        savings_account_id: acc.id,
        savings_account_number: acc.account_number,
        savings_balance: acc.balance,
      });
    }
  }

  const ewsStudents = computeHumaneEwsFinanceRisks(normalizedUnpaidForEws, todayIso);

  // Jika bukan staf SPP_VIEW (mis. Guru BK, Wali Kelas, atau Pengelola Tabungan), kembalikan data sesuai izin masing-masing
  if (!isSppView) {
    return NextResponse.json({
      permissions: { isSppView, isSppManage, canReviewDispensation, canPayFromSavings, isEwsViewer },
      schemes: [],
      studentScholarships: [],
      dispensations: [],
      paymentChannels: [],
      feeTypes: [],
      classrooms: [],
      activeStudents: [],
      unpaidBillsWithSavings: canPayFromSavings ? unpaidBillsWithSavings : [],
      agingSummary: isEwsViewer
        ? agingSummary
        : {
            belumJatuhTempo: { count: 0, amount: 0 },
            lewat1_30: { count: 0, amount: 0 },
            lewat31_90: { count: 0, amount: 0 },
            lewat90Plus: { count: 0, amount: 0 },
          },
      ewsStudents: isEwsViewer ? ewsStudents : [],
    });
  }

  return NextResponse.json({
    permissions: { isSppView, isSppManage, canReviewDispensation, canPayFromSavings, isEwsViewer },
    schemes: schemesRes.error ? [] : schemesRes.data || [],
    studentScholarships: stuSchRes.error ? [] : stuSchRes.data || [],
    dispensations: dispRes.error ? [] : dispRes.data || [],
    paymentChannels: Array.isArray(settingsRes.data?.finance_payment_channels)
      ? settingsRes.data.finance_payment_channels
      : [],
    feeTypes: feeTypesRes.error ? [] : feeTypesRes.data || [],
    classrooms: classroomsRes.error ? [] : classroomsRes.data || [],
    activeStudents: (studentsRes.data || []).map((s) => ({
      id: s.id,
      full_name: s.full_name,
      nis: s.nis,
      classroom_id: s.classroom_id,
      classroom_name:
        (Array.isArray(s.classroom) ? s.classroom[0]?.name : (s.classroom as { name?: string } | null)?.name) ||
        null,
    })),
    unpaidBillsWithSavings,
    agingSummary,
    ewsStudents,
  });
}

export async function POST(request: Request) {
  const session = await getCurrentUserWithRoles();
  if (!session) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  if (!isSupabaseAdminConfigured()) {
    return NextResponse.json({ error: 'Supabase belum dikonfigurasi.' }, { status: 503 });
  }

  const isSppManage = hasAnyRole(session, PERMISSIONS.SPP_MANAGE);
  const canPayFromSavings = hasAnyRole(session, [...SAVINGS_PAY_ROLES]);
  const canReviewDispensation = isSppManage || session.roles.includes('KEPALA_LEMBAGA');

  try {
    const body = await request.json();
    const supabase = createSupabaseAdminClient();
    const todayIso = getTodayWibIso();

    // 1. BUAT SKEMA BEASISWA / KERINGANAN
    if (body.action === 'CREATE_SCHEME') {
      if (!isSppManage) return NextResponse.json({ error: 'Akses ditolak.' }, { status: 403 });
      const p = z
        .object({
          name: z.string().trim().min(2, 'Nama skema minimal 2 karakter.').max(120),
          scheme_type: z
            .enum(['BEASISWA', 'KERINGANAN', 'SUBSIDI_ORANG_TUA_ASUH', 'PIP_KIP'])
            .default('BEASISWA'),
          discount_type: z.enum(['PERCENT', 'FIXED']).default('PERCENT'),
          discount_value: z.number().finite().min(0).max(999_999_999_999),
          applies_to_categories: z.array(z.string()).default(['SPP', 'KOMITE']),
          description: z.string().trim().max(500).optional().nullable(),
          is_public_visible: z.boolean().default(true),
        })
        .refine(
          (val) => (val.discount_type === 'PERCENT' ? val.discount_value <= 100 : true),
          { message: 'Persentase potongan maksimal 100%.' }
        )
        .safeParse(body);
      if (!p.success) {
        return NextResponse.json({ error: p.error.issues[0]?.message || 'Data skema tidak valid.' }, { status: 400 });
      }
      const { data, error } = await supabase
        .from('scholarship_schemes')
        .insert({ ...p.data, created_by: session.userId })
        .select('*')
        .single();
      if (error) return NextResponse.json({ error: sanitizeApiError(error) }, { status: 500 });

      await recordAuditLog({
        session,
        request,
        module: 'KEUANGAN_SPP',
        action: 'CREATE_SCHOLARSHIP_SCHEME',
        entityType: 'scholarship_scheme',
        entityId: data.id,
        summary: `Menambahkan skema beasiswa "${data.name}" (${data.discount_type === 'PERCENT' ? `${data.discount_value}%` : `Rp${Number(data.discount_value).toLocaleString('id-ID')}`})`,
      });

      return NextResponse.json({ scheme: data });
    }

    // 2. TETAPKAN BEASISWA KE SISWA
    if (body.action === 'ASSIGN_SCHOLARSHIP') {
      if (!isSppManage) return NextResponse.json({ error: 'Akses ditolak.' }, { status: 403 });
      const p = z
        .object({
          student_id: z.string().uuid(),
          scheme_id: z.string().uuid(),
          valid_from: z.string().default(todayIso),
          valid_until: z.string().optional().nullable(),
          custom_discount_value: z.number().finite().min(0).max(999_999_999_999).optional().nullable(),
          notes: z.string().trim().max(500).optional().nullable(),
        })
        .safeParse(body);
      if (!p.success) {
        return NextResponse.json({ error: 'Data penetapan beasiswa tidak valid.' }, { status: 400 });
      }
      const { data, error } = await supabase
        .from('student_scholarships')
        .insert({
          student_id: p.data.student_id,
          scheme_id: p.data.scheme_id,
          valid_from: p.data.valid_from,
          valid_until: p.data.valid_until || null,
          custom_discount_value: p.data.custom_discount_value ?? null,
          notes: p.data.notes || null,
          status: 'AKTIF',
          approved_by: session.userId,
        })
        .select('*')
        .single();
      if (error) return NextResponse.json({ error: sanitizeApiError(error) }, { status: 500 });

      await recordAuditLog({
        session,
        request,
        module: 'KEUANGAN_SPP',
        action: 'ASSIGN_SCHOLARSHIP',
        entityType: 'student_scholarship',
        entityId: data.id,
        summary: `Menetapkan skema beasiswa ke siswa (${p.data.student_id})`,
        metadata: { studentId: p.data.student_id, schemeId: p.data.scheme_id },
      });

      return NextResponse.json({ studentScholarship: data });
    }

    // 3. CABUT BEASISWA SISWA
    if (body.action === 'REVOKE_SCHOLARSHIP') {
      if (!isSppManage) return NextResponse.json({ error: 'Akses ditolak.' }, { status: 403 });
      const parsedId = z.string().uuid().safeParse(body.id);
      if (!parsedId.success) return NextResponse.json({ error: 'ID beasiswa tidak valid.' }, { status: 400 });
      const { data: revokedRow, error } = await supabase
        .from('student_scholarships')
        .update({ status: 'DICABUT' })
        .eq('id', parsedId.data)
        .eq('status', 'AKTIF')
        .select('id, student_id')
        .maybeSingle();
      if (error) return NextResponse.json({ error: sanitizeApiError(error) }, { status: 500 });
      if (!revokedRow) {
        return NextResponse.json(
          { error: 'Beasiswa siswa tidak ditemukan atau sudah dicabut.' },
          { status: 404 }
        );
      }

      await recordAuditLog({
        session,
        request,
        module: 'KEUANGAN_SPP',
        action: 'REVOKE_SCHOLARSHIP',
        entityType: 'student_scholarship',
        entityId: revokedRow.id,
        summary: `Mencabut beasiswa siswa (${revokedRow.student_id})`,
      });

      return NextResponse.json({ revoked: true });
    }

    // 4. TERBITKAN TAGIHAN MASSAL (BATCH BILLING + STACKABLE DISCOUNT)
    if (body.action === 'BATCH_GENERATE_BILLS') {
      if (!isSppManage) return NextResponse.json({ error: 'Akses ditolak.' }, { status: 403 });
      const p = z
        .object({
          fee_type_id: z.string().uuid(),
          classroom_id: z.string().uuid().optional().nullable(),
          billing_year: z.number().int().min(2020).max(2100),
          months: z.array(z.number().int().min(1).max(12)).min(1).max(12),
          due_day: z.number().int().min(1).max(28).default(10),
          override_amount: z.number().min(0).optional().nullable(),
        })
        .safeParse(body);
      if (!p.success) {
        return NextResponse.json(
          { error: p.error.issues[0]?.message || 'Parameter penerbitan massal tidak valid.' },
          { status: 400 }
        );
      }

      const [{ data: feeType }, studentsRes, siblingMembersRes, scholarshipsRes, existingBillsRes] =
        await Promise.all([
          supabase.from('fee_types').select('*').eq('id', p.data.fee_type_id).maybeSingle(),
          (() => {
            let q = supabase.from('students').select('id, full_name, status').eq('status', 'AKTIF');
            if (p.data.classroom_id) q = q.eq('classroom_id', p.data.classroom_id);
            return q;
          })(),
          supabase
            .from('sibling_group_members')
            .select('group_id, student_id, is_exempt, group:sibling_groups(id, name, is_active), student:students(id, status)'),
          supabase
            .from('student_scholarships')
            .select('student_id, custom_discount_value, valid_from, valid_until, scheme:scholarship_schemes(name, discount_type, discount_value, applies_to_categories, is_active)')
            .eq('status', 'AKTIF'),
          supabase
            .from('student_bills')
            .select('student_id, billing_month, billing_year')
            .eq('fee_type_id', p.data.fee_type_id)
            .eq('billing_year', p.data.billing_year)
            .in('billing_month', p.data.months),
        ]);

      if (!feeType) {
        return NextResponse.json({ error: 'Jenis biaya tidak ditemukan.' }, { status: 404 });
      }

      const targetStudents = studentsRes.data || [];
      if (targetStudents.length === 0) {
        return NextResponse.json({ error: 'Tidak ada siswa aktif pada target yang dipilih.' }, { status: 400 });
      }

      // Peta pembebasan kelompok saudara
      const membersByGroup = new Map<
        string,
        { groupName: string; activeIds: string[]; preferredExempt: string | null }
      >();
      for (const m of siblingMembersRes.data || []) {
        const grp = Array.isArray(m.group) ? m.group[0] : m.group;
        const st = Array.isArray(m.student) ? m.student[0] : m.student;
        if (!grp?.is_active || st?.status !== 'AKTIF') continue;
        const cur = membersByGroup.get(m.group_id as string) || {
          groupName: grp.name as string,
          activeIds: [],
          preferredExempt: null,
        };
        cur.activeIds.push(m.student_id as string);
        if (m.is_exempt) cur.preferredExempt = m.student_id as string;
        membersByGroup.set(m.group_id as string, cur);
      }
      const exemptByStudent = new Map<string, string>();
      for (const grp of membersByGroup.values()) {
        const calc = calculateSiblingGroupBilling(grp.activeIds, grp.preferredExempt);
        if (calc.exemptStudentId) {
          exemptByStudent.set(calc.exemptStudentId, grp.groupName);
        }
      }

      // Peta beasiswa aktif per siswa
      const scholarshipsByStudent = new Map<string, ActiveScholarshipInput[]>();
      for (const row of scholarshipsRes.data || []) {
        const sch = Array.isArray(row.scheme) ? row.scheme[0] : row.scheme;
        if (!sch?.is_active) continue;
        if (row.valid_until && String(row.valid_until) < todayIso) continue;
        const list = scholarshipsByStudent.get(row.student_id as string) || [];
        list.push({
          schemeName: sch.name as string,
          discountType: sch.discount_type as 'PERCENT' | 'FIXED',
          discountValue:
            row.custom_discount_value != null
              ? Number(row.custom_discount_value)
              : Number(sch.discount_value || 0),
          appliesToCategories: Array.isArray(sch.applies_to_categories)
            ? (sch.applies_to_categories as string[])
            : ['SPP', 'KOMITE'],
        });
        scholarshipsByStudent.set(row.student_id as string, list);
      }

      const existingKeys = new Set<string>(
        (existingBillsRes.data || []).map(
          (b) => `${b.student_id}:${b.billing_year}:${b.billing_month}`
        )
      );

      const baseAmount =
        p.data.override_amount != null && p.data.override_amount >= 0
          ? p.data.override_amount
          : Number(feeType.default_amount || 0);

      const rowsToInsert: Array<Record<string, unknown>> = [];
      let skippedCount = 0;
      let freeCount = 0;
      let totalSubsidy = 0;

      for (const student of targetStudents) {
        const siblingGroupName = exemptByStudent.get(student.id as string) || null;
        const studentScholarships = scholarshipsByStudent.get(student.id as string) || [];

        const calc = calculateStackedBillDiscount({
          baseAmount,
          feeCategory: feeType.category as string,
          isSiblingExempt: Boolean(siblingGroupName),
          siblingGroupName,
          scholarships: studentScholarships,
        });

        for (const month of p.data.months) {
          const key = `${student.id}:${p.data.billing_year}:${month}`;
          if (existingKeys.has(key)) {
            skippedCount += 1;
            continue;
          }
          const dueDate = `${p.data.billing_year}-${String(month).padStart(2, '0')}-${String(
            p.data.due_day
          ).padStart(2, '0')}`;

          if (calc.finalAmount === 0) freeCount += 1;
          totalSubsidy += calc.siblingDiscount + calc.scholarshipDiscount;

          rowsToInsert.push({
            student_id: student.id,
            fee_type_id: feeType.id,
            billing_month: month,
            billing_year: p.data.billing_year,
            base_amount: calc.baseAmount,
            sibling_discount: calc.siblingDiscount,
            scholarship_discount: calc.scholarshipDiscount,
            discount_notes: calc.discountNotes,
            amount: calc.finalAmount,
            paid_amount: 0,
            status: calc.finalAmount === 0 ? 'LUNAS' : 'BELUM_LUNAS',
            due_date: dueDate,
          });
        }
      }

      if (rowsToInsert.length > 0) {
        const { error: insErr } = await supabase.from('student_bills').insert(rowsToInsert);
        if (insErr) return NextResponse.json({ error: sanitizeApiError(insErr) }, { status: 500 });
      }

      await recordAuditLog({
        session,
        request,
        module: 'KEUANGAN_SPP',
        action: 'BATCH_GENERATE_BILLS',
        entityType: 'student_bills',
        summary: `Terbitkan massal ${rowsToInsert.length} tagihan ${feeType.name} (dilewati ${skippedCount}, bebas 100%: ${freeCount}, total subsidi silang Rp ${totalSubsidy.toLocaleString('id-ID')}).`,
      });

      return NextResponse.json({
        createdCount: rowsToInsert.length,
        skippedCount,
        freeCount,
        totalSubsidy,
      });
    }

    // 5. BAYAR SPP DARI SALDO TABUNGAN SISWA (+ NOTIFIKASI REAL-TIME ORANG TUA)
    if (body.action === 'PAY_BILL_FROM_SAVINGS') {
      if (!canPayFromSavings) {
        return NextResponse.json({ error: 'Akses ditolak.' }, { status: 403 });
      }
      const p = z
        .object({
          bill_id: z.string().uuid(),
          savings_account_id: z.string().uuid(),
          amount_paid: z.number().positive(),
        })
        .safeParse(body);
      if (!p.success) {
        return NextResponse.json({ error: 'Parameter pembayaran dari tabungan tidak valid.' }, { status: 400 });
      }

      const [{ data: bill }, { data: account }] = await Promise.all([
        supabase
          .from('student_bills')
          .select('id, student_id, amount, paid_amount, status, fee_type:fee_types(name, category), student:students(full_name)')
          .eq('id', p.data.bill_id)
          .maybeSingle(),
        supabase
          .from('savings_accounts')
          .select('id, student_id, account_number, balance, is_active')
          .eq('id', p.data.savings_account_id)
          .maybeSingle(),
      ]);

      if (!bill || !account) {
        return NextResponse.json({ error: 'Tagihan atau rekening tabungan tidak ditemukan.' }, { status: 404 });
      }
      if (account.student_id !== bill.student_id) {
        return NextResponse.json({ error: 'Rekening tabungan bukan milik siswa pemilik tagihan.' }, { status: 400 });
      }
      if (!account.is_active) {
        return NextResponse.json({ error: 'Rekening tabungan tidak aktif.' }, { status: 400 });
      }
      if (bill.status === 'LUNAS') {
        return NextResponse.json({ error: 'Tagihan ini sudah berstatus LUNAS.' }, { status: 400 });
      }

      const remaining = Math.max(0, Number(bill.amount) - Number(bill.paid_amount));
      const payAmt = Math.round(p.data.amount_paid);
      if (payAmt > remaining) {
        return NextResponse.json({ error: 'Nominal melebihi sisa tagihan.' }, { status: 400 });
      }
      if (payAmt > Number(account.balance)) {
        return NextResponse.json({ error: 'Saldo tabungan siswa tidak mencukupi.' }, { status: 400 });
      }

      const newBalance = Number(account.balance) - payAmt;
      const trxRef = `TRX-SPP-${Date.now().toString().slice(-8)}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
      const receiptNumber = `KW-TAB-${Date.now().toString().slice(-8)}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;

      const feeObj = Array.isArray(bill.fee_type) ? bill.fee_type[0] : bill.fee_type;
      const stuObj = Array.isArray(bill.student) ? bill.student[0] : bill.student;

      // Optimistic lock pada saldo rekening tabungan agar aman dari double-spend bersamaan
      const { data: lockedAcc, error: lockErr } = await supabase
        .from('savings_accounts')
        .update({ balance: newBalance, updated_at: new Date().toISOString() })
        .eq('id', account.id)
        .eq('balance', account.balance)
        .select('id')
        .maybeSingle();

      if (lockErr || !lockedAcc) {
        return NextResponse.json(
          { error: 'Saldo tabungan berubah karena transaksi bersamaan. Silakan muat ulang dan coba lagi.' },
          { status: 409 }
        );
      }

      // 1) Tarik saldo tabungan (fee 0% untuk pembayaran SPP internal)
      const { error: trxErr } = await supabase.from('savings_transactions').insert({
        account_id: account.id,
        transaction_type: 'TARIK',
        amount: payAmt,
        fee_percentage: 0,
        fee_amount: 0,
        net_amount: payAmt,
        balance_after: newBalance,
        reference_number: trxRef,
        notes: `Pembayaran ${feeObj?.name || 'SPP'} via Saldo Tabungan (${receiptNumber})`,
        recorded_by: session.userId,
      });
      if (trxErr) {
        // Rollback saldo jika insert transaksi gagal
        await supabase
          .from('savings_accounts')
          .update({ balance: account.balance })
          .eq('id', account.id);
        return NextResponse.json({ error: sanitizeApiError(trxErr) }, { status: 500 });
      }

      // 2) Catat pembayaran tagihan SPP
      const newPaid = Number(bill.paid_amount) + payAmt;
      const newStatus = newPaid >= Number(bill.amount) ? 'LUNAS' : 'CICILAN';

      await supabase
        .from('student_bills')
        .update({ paid_amount: newPaid, status: newStatus })
        .eq('id', bill.id);

      const { data: paymentRow } = await supabase
        .from('bill_payments')
        .insert({
          bill_id: bill.id,
          receipt_number: receiptNumber,
          amount_paid: payAmt,
          payment_method: 'TABUNGAN',
          recorded_by: session.userId,
          notes: `Potong Saldo Tabungan Rek. ${account.account_number} (${trxRef})`,
        })
        .select('id')
        .single();

      // 3) Enqueue ke Antrean Posting Semi-Otomatis BKU
      const isKomite = feeObj?.category === 'KOMITE';
      await enqueueFinancePosting({
        sourceModule: isKomite ? 'KOMITE_PAYMENT' : 'SPP_PAYMENT',
        sourceRefId: paymentRow?.id || receiptNumber,
        entryType: 'MASUK',
        suggestedFundingSource: isKomite ? 'KOMITE' : 'LAINNYA',
        suggestedCategory: feeObj?.name || 'SPP Siswa',
        description: `Pembayaran ${feeObj?.name || 'SPP'} dari Tabungan — ${stuObj?.full_name || 'Siswa'} (${receiptNumber})`,
        amount: payAmt,
        paymentChannel: 'NON_TUNAI',
        referenceNo: receiptNumber,
        createdBy: session.userId,
      });

      // 4) Notifikasi Real-Time ke Orang Tua / Wali
      await notifyStudentFamilyEvent({
        studentId: bill.student_id as string,
        categoryKey: 'KEUANGAN_SPP',
        title: 'Pembayaran SPP dari Saldo Tabungan',
        body: `Tagihan ${feeObj?.name || 'SPP'} untuk {studentName} sebesar Rp${payAmt.toLocaleString('id-ID')} (${receiptNumber}) telah dibayar melalui saldo Tabungan. Sisa saldo tabungan: Rp${newBalance.toLocaleString('id-ID')}.`,
        url: '/portal/orang-tua/spp',
        dedupeKey: `spp-from-tab-${receiptNumber}`,
        createdBy: session.userId,
      });

      await recordAuditLog({
        session,
        request,
        module: 'KEUANGAN_SPP',
        action: 'PAY_SPP_FROM_SAVINGS',
        entityType: 'student_bill',
        entityId: bill.id,
        summary: `Pembayaran SPP dari saldo tabungan Rp${payAmt.toLocaleString('id-ID')} (${receiptNumber})`,
      });

      return NextResponse.json({
        receiptNumber,
        newBalance,
        newStatus,
      });
    }

    // 6. PENGAJUAN DISPENSASI / CICILAN OLEH ORANG TUA / SISWA
    if (body.action === 'SUBMIT_DISPENSATION') {
      const p = z
        .object({
          bill_id: z.string().uuid(),
          request_type: z
            .enum(['PENANGGUHAN_JATUH_TEMPO', 'RENCANA_CICILAN', 'PERMOHONAN_KERINGANAN'])
            .default('PENANGGUHAN_JATUH_TEMPO'),
          requested_due_date: z
            .string()
            .regex(/^\d{4}-\d{2}-\d{2}$/, 'Format usulan tanggal jatuh tempo harus YYYY-MM-DD.')
            .refine((val) => {
              const parsed = Date.parse(`${val}T00:00:00Z`);
              return !Number.isNaN(parsed) && new Date(parsed).toISOString().slice(0, 10) === val;
            }, 'Usulan tanggal jatuh tempo tidak valid.')
            .optional()
            .nullable(),
          proposed_installment_count: z.number().int().min(2).max(12).optional().nullable(),
          reason: z
            .string()
            .trim()
            .min(10, 'Alasan permohonan minimal 10 karakter.')
            .max(500, 'Alasan permohonan maksimal 500 karakter.'),
        })
        .safeParse(body);
      if (!p.success) {
        return NextResponse.json(
          { error: p.error.issues[0]?.message || 'Data pengajuan dispensasi tidak valid.' },
          { status: 400, headers: { 'Cache-Control': 'private, no-store' } }
        );
      }

      if (
        p.data.request_type === 'PENANGGUHAN_JATUH_TEMPO' &&
        p.data.requested_due_date &&
        p.data.requested_due_date < todayIso
      ) {
        return NextResponse.json(
          { error: 'Usulan tanggal jatuh tempo tidak boleh lebih awal dari hari ini.' },
          { status: 400, headers: { 'Cache-Control': 'private, no-store' } }
        );
      }

      const { data: bill } = await supabase
        .from('student_bills')
        .select('id, student_id, status')
        .eq('id', p.data.bill_id)
        .maybeSingle();

      if (!bill) return NextResponse.json({ error: 'Tagihan tidak ditemukan.' }, { status: 404 });
      const canSubmitDisp = await canUserAccessStudentFinance(
        supabase,
        session,
        bill.student_id as string,
        isSppManage
      );
      if (!canSubmitDisp) {
        return NextResponse.json(
          { error: 'Akses ditolak. Anda hanya dapat mengajukan dispensasi untuk tagihan milik sendiri/putra-putri Anda.' },
          { status: 403 }
        );
      }
      if (bill.status === 'LUNAS') {
        return NextResponse.json({ error: 'Tagihan sudah lunas.' }, { status: 400 });
      }

      const { data, error } = await supabase
        .from('spp_dispensation_requests')
        .insert({
          bill_id: bill.id,
          student_id: bill.student_id,
          submitted_by: session.userId,
          request_type: p.data.request_type,
          requested_due_date: p.data.requested_due_date || null,
          proposed_installment_count: p.data.proposed_installment_count || null,
          reason: p.data.reason,
          status: 'MENUNGGU',
        })
        .select('*')
        .single();

      if (error) return NextResponse.json({ error: sanitizeApiError(error) }, { status: 500, headers: { 'Cache-Control': 'private, no-store' } });
      return NextResponse.json({ dispensation: data }, { headers: { 'Cache-Control': 'private, no-store' } });
    }

    // 7. REVIEW DISPENSASI OLEH BENDAHARA / KEPALA LEMBAGA
    if (body.action === 'REVIEW_DISPENSATION') {
      if (!canReviewDispensation) {
        return NextResponse.json({ error: 'Akses ditolak.' }, { status: 403 });
      }
      const p = z
        .object({
          id: z.string().uuid(),
          decision: z.enum(['DISETUJUI', 'DITOLAK']),
          reviewer_notes: z.string().trim().max(500).optional().nullable(),
        })
        .safeParse(body);
      if (!p.success) {
        return NextResponse.json({ error: 'Data keputusan dispensasi tidak valid.' }, { status: 400 });
      }

      const { data: disp } = await supabase
        .from('spp_dispensation_requests')
        .select('*')
        .eq('id', p.data.id)
        .maybeSingle();

      if (!disp) return NextResponse.json({ error: 'Permohonan dispensasi tidak ditemukan.' }, { status: 404 });
      if (disp.status !== 'MENUNGGU') {
        return NextResponse.json(
          { error: 'Permohonan dispensasi ini sudah diproses sebelumnya.' },
          { status: 409 }
        );
      }

      const nowIso = new Date().toISOString();
      const { data: updated, error: updErr } = await supabase
        .from('spp_dispensation_requests')
        .update({
          status: p.data.decision,
          reviewer_notes: p.data.reviewer_notes || null,
          reviewed_by: session.userId,
          reviewed_at: nowIso,
          updated_at: nowIso,
        })
        .eq('id', disp.id)
        .eq('status', 'MENUNGGU')
        .select('*')
        .maybeSingle();
      if (updErr) return NextResponse.json({ error: sanitizeApiError(updErr) }, { status: 500 });
      if (!updated) {
        return NextResponse.json(
          { error: 'Permohonan dispensasi baru saja diproses pengguna lain.' },
          { status: 409 }
        );
      }

      if (
        p.data.decision === 'DISETUJUI' &&
        disp.request_type === 'PENANGGUHAN_JATUH_TEMPO' &&
        disp.requested_due_date
      ) {
        await supabase
          .from('student_bills')
          .update({ due_date: disp.requested_due_date })
          .eq('id', disp.bill_id);
      }

      await recordAuditLog({
        session,
        request,
        module: 'KEUANGAN_SPP',
        action: p.data.decision === 'DISETUJUI' ? 'APPROVE_DISPENSATION' : 'REJECT_DISPENSATION',
        entityType: 'spp_dispensation_request',
        entityId: disp.id,
        summary: `${p.data.decision === 'DISETUJUI' ? 'Menyetujui' : 'Menolak'} dispensasi ${disp.request_type}`,
        metadata: {
          dispensationId: disp.id,
          billId: disp.bill_id,
          decision: p.data.decision,
          reviewerNotes: p.data.reviewer_notes || null,
        },
      });

      await notifyStudentFamilyEvent({
        studentId: disp.student_id as string,
        categoryKey: 'KEUANGAN_SPP',
        title:
          p.data.decision === 'DISETUJUI'
            ? 'Permohonan Dispensasi SPP Disetujui'
            : 'Permohonan Dispensasi SPP Ditolak',
        body:
          p.data.decision === 'DISETUJUI'
            ? `Permohonan ${disp.request_type.replace(/_/g, ' ')} untuk {studentName} telah disetujui.${p.data.reviewer_notes ? ` Catatan: ${p.data.reviewer_notes}` : ''}`
            : `Permohonan dispensasi untuk {studentName} belum dapat disetujui.${p.data.reviewer_notes ? ` Catatan: ${p.data.reviewer_notes}` : ''}`,
        url: '/portal/orang-tua/spp',
        createdBy: session.userId,
      });

      return NextResponse.json({ dispensation: updated });
    }

    // 8. SIMPAN KANAL PEMBAYARAN RESMI (KHUSUS PORTAL PERSONAL)
    if (body.action === 'SAVE_PAYMENT_CHANNELS') {
      if (!isSppManage) return NextResponse.json({ error: 'Akses ditolak.' }, { status: 403 });
      const p = z
        .object({
          channels: z
            .array(
              z.object({
                id: z.string().min(1).max(64),
                bank_name: z.string().trim().min(2).max(100),
                account_number: z.string().trim().min(4).max(60),
                account_holder: z.string().trim().min(2).max(120),
                purpose: z.enum(['SPP', 'KOMITE', 'SEMUA']).default('SEMUA'),
                qris_image_url: z
                  .string()
                  .trim()
                  .max(2048)
                  .refine(
                    (val) => !val || /^https?:\/\//i.test(val) || val.startsWith('/'),
                    'URL gambar QRIS harus diawali https://, http://, atau /.'
                  )
                  .optional()
                  .nullable(),
                notes: z.string().trim().max(300).optional().nullable(),
              })
            )
            .max(30),
        })
        .safeParse(body);
      if (!p.success) {
        return NextResponse.json(
          { error: p.error.issues[0]?.message || 'Data kanal pembayaran tidak valid.' },
          { status: 400 }
        );
      }

      const { data: existingSettings } = await supabase
        .from('institution_settings')
        .select('id')
        .limit(1)
        .maybeSingle();

      if (!existingSettings) {
        return NextResponse.json({ error: 'Pengaturan institusi tidak ditemukan.' }, { status: 404 });
      }

      const { error } = await supabase
        .from('institution_settings')
        .update({ finance_payment_channels: p.data.channels })
        .eq('id', existingSettings.id);
      if (error) return NextResponse.json({ error: sanitizeApiError(error) }, { status: 500 });

      await recordAuditLog({
        session,
        request,
        module: 'KEUANGAN_SPP',
        action: 'SAVE_PAYMENT_CHANNELS',
        entityType: 'institution_settings',
        entityId: existingSettings.id,
        summary: `Memperbarui daftar kanal pembayaran SPP/Komite (${p.data.channels.length} kanal aktif)`,
      });

      return NextResponse.json({ channels: p.data.channels });
    }

    // 9. KIRIM PENGINGAT JATUH TEMPO SANTUN (H-3 / H-0 / LEWAT JATUH TEMPO)
    if (body.action === 'SEND_DUE_REMINDERS') {
      if (!isSppManage) return NextResponse.json({ error: 'Akses ditolak.' }, { status: 403 });
      const { data: unpaid } = await supabase
        .from('student_bills')
        .select('id, student_id, amount, paid_amount, due_date, fee_type:fee_types(name)')
        .neq('status', 'LUNAS')
        .not('due_date', 'is', null)
        .limit(500);

      const todayMs = Date.parse(`${todayIso}T00:00:00Z`);
      let sentCount = 0;

      for (const b of unpaid || []) {
        const rem = Math.max(0, Number(b.amount) - Number(b.paid_amount));
        if (rem <= 0 || !b.due_date) continue;
        const dueMs = Date.parse(`${b.due_date}T00:00:00Z`);
        const diffDays = Math.floor((dueMs - todayMs) / 86_400_000);
        // Kirim jika H-3 s/d H-0 atau sudah lewat jatuh tempo
        if (diffDays > 3) continue;

        const feeObj = Array.isArray(b.fee_type) ? b.fee_type[0] : b.fee_type;
        await notifyStudentFamilyEvent({
          studentId: b.student_id as string,
          categoryKey: 'KEUANGAN_SPP',
          title:
            diffDays >= 0
              ? 'Pengingat Jatuh Tempo Pembayaran SPP'
              : 'Informasi Tagihan SPP Melewati Jatuh Tempo',
          body: `Yth. Orang Tua/Wali {studentName}, tagihan ${feeObj?.name || 'SPP'} sebesar Rp${rem.toLocaleString('id-ID')} memiliki tanggal jatuh tempo ${b.due_date}. Jika membutuhkan keringanan/penangguhan, silakan ajukan melalui menu Dispensasi di Portal Orang Tua.`,
          url: '/portal/orang-tua/spp',
          dedupeKey: `spp-remind-${b.id}-${todayIso.slice(0, 7)}`,
          createdBy: session.userId,
        });
        sentCount += 1;
      }

      return NextResponse.json({ sentCount });
    }

    // 10. TERBITKAN SURAT KETERANGAN BEBAS TUNGGAKAN (TERDAFTAR QR /verifikasi)
    if (body.action === 'ISSUE_FREE_ARREARS_CERTIFICATE') {
      const parsedStudentId = z.string().uuid('student_id tidak valid.').safeParse(body.student_id);
      if (!parsedStudentId.success) {
        return NextResponse.json(
          { error: parsedStudentId.error.issues[0]?.message || 'student_id wajib berupa UUID yang valid.' },
          { status: 400, headers: { 'Cache-Control': 'private, no-store' } }
        );
      }
      const studentId = parsedStudentId.data;
      const canIssueCert = await canUserAccessStudentFinance(
        supabase,
        session,
        studentId,
        hasAnyRole(session, PERMISSIONS.SPP_VIEW)
      );
      if (!canIssueCert) {
        return NextResponse.json(
          { error: 'Akses ditolak. Anda hanya dapat mengunduh Surat Bebas Tunggakan milik sendiri/putra-putri Anda.' },
          { status: 403 }
        );
      }

      const [{ data: student }, { data: unpaidBills }, { data: inst }] = await Promise.all([
        supabase
          .from('students')
          .select('id, full_name, nis, nisn, classroom:classrooms(name)')
          .eq('id', studentId)
          .maybeSingle(),
        supabase
          .from('student_bills')
          .select('id, amount, paid_amount, due_date, status')
          .eq('student_id', studentId)
          .neq('status', 'LUNAS'),
        supabase
          .from('institution_settings')
          .select('name, address, headmaster_name, head_title_label')
          .limit(1)
          .maybeSingle(),
      ]);

      if (!student) {
        return NextResponse.json({ error: 'Data siswa tidak ditemukan.' }, { status: 404 });
      }

      const overdueUnpaid = (unpaidBills || []).filter((b) => {
        const rem = Math.max(0, Number(b.amount) - Number(b.paid_amount));
        if (rem <= 0) return false;
        if (!b.due_date) return true;
        return String(b.due_date) <= todayIso;
      });

      if (overdueUnpaid.length > 0) {
        return NextResponse.json(
          {
            error: `Siswa masih memiliki ${overdueUnpaid.length} tagihan jatuh tempo yang belum lunas sehingga Surat Bebas Tunggakan belum dapat diterbitkan.`,
          },
          { status: 400 }
        );
      }

      const yyyymm = todayIso.slice(0, 7).replace('-', '');
      const verificationCode = `SBT-${yyyymm}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
      const cls = Array.isArray(student.classroom) ? student.classroom[0] : student.classroom;

      try {
        await supabase.from('document_verification_ledger').upsert(
          {
            reference_code: verificationCode,
            document_type: 'SPP',
            title: `Surat Keterangan Bebas Tunggakan — ${student.full_name}`,
            issued_by: session.userId,
            issued_at: new Date().toISOString(),
            metadata: {
              kind: 'SURAT_BEBAS_TUNGGAKAN',
              studentName: student.full_name,
              nis: student.nis || '-',
              nisn: student.nisn || '-',
              classroomName: cls?.name || '-',
              issuedDate: todayIso,
              institutionName: inst?.name || 'Institusi',
            },
            is_revoked: false,
          },
          { onConflict: 'reference_code' }
        );
      } catch {
        // Non-blocking fallback
      }

      return NextResponse.json(
        {
          certificate: {
            verificationCode,
            issuedDate: todayIso,
            studentName: student.full_name,
            nis: student.nis || '-',
            nisn: student.nisn || '-',
            classroomName: cls?.name || '-',
            institutionName: inst?.name || 'Institusi Pendidikan',
            institutionAddress: inst?.address || '',
            headmasterName: inst?.headmaster_name || '',
            headTitleLabel: inst?.head_title_label || 'Kepala Lembaga',
          },
        },
        { headers: { 'Cache-Control': 'private, no-store' } }
      );
    }

    return NextResponse.json({ error: 'Aksi tidak dikenal.' }, { status: 400 });
  } catch {
    return NextResponse.json({ error: 'Gagal memproses pengayaan SPP.' }, { status: 500 });
  }
}
