import { NextRequest, NextResponse } from 'next/server';
import {
  createLayananSupabaseAdminClient,
  isLayananSupabaseConfigured,
  resolveLayananDbError,
} from '@/lib/supabase/layanan-admin';
import { getLayananAccessProfile } from '@/lib/layanan/access';
import { isValidLayananUuid, logKelulusanAudit } from '@/lib/layanan/kelulusan-helpers';
import {
  computeGraduationPredicate,
  generateGraduationVerificationCode,
} from '@/lib/layanan/wib';
import type { KelulusanStatus, PredicateRule } from '@/lib/layanan/types';

interface ImportRowInput {
  nisn?: string | number;
  nis?: string | number;
  examNumber?: string | number;
  fullName?: string;
  className?: string;
  status?: string;
  pendingReason?: string;
  averageScore?: string | number | null;
  predicate?: string;
  studentNote?: string;
}

function normalizeStatus(raw?: string): KelulusanStatus {
  const s = String(raw || 'LULUS')
    .trim()
    .toUpperCase()
    .replace(/\s+/g, '_');
  if (s === 'TIDAK_LULUS' || s === 'BELUM_LULUS') return 'TIDAK_LULUS';
  if (s === 'DITUNDA' || s === 'PENDING') return 'DITUNDA';
  return 'LULUS';
}

export async function POST(request: NextRequest) {
  const access = await getLayananAccessProfile();
  if (!access) {
    return NextResponse.json({ error: 'Silakan login terlebih dahulu.' }, { status: 401 });
  }
  if (!access.canManageKelulusan) {
    return NextResponse.json(
      { error: 'Hanya Admin dan TU yang dapat mengimpor data kelulusan.' },
      { status: 403 }
    );
  }
  if (!isLayananSupabaseConfigured()) {
    return NextResponse.json({ error: 'DB Layanan belum dikonfigurasi.' }, { status: 503 });
  }

  let body: { periodId?: string; rows?: ImportRowInput[] };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: 'Format payload tidak valid.' }, { status: 400 });
  }

  const periodId = String(body.periodId || '').trim();
  const rows = Array.isArray(body.rows) ? body.rows : [];
  if (!isValidLayananUuid(periodId) || rows.length === 0) {
    return NextResponse.json(
      { error: 'Periode tidak valid atau file Excel kosong.' },
      { status: 400 }
    );
  }
  if (rows.length > 2000) {
    return NextResponse.json(
      { error: 'Maksimal 2.000 baris per unggahan Excel. Bagi file menjadi beberapa bagian.' },
      { status: 400 }
    );
  }

  const db = createLayananSupabaseAdminClient();
  const [{ data: period }, { data: existingRows }] = await Promise.all([
    db
      .from('kelulusan_periods')
      .select('id, academic_year_label, predicate_rules_json')
      .eq('id', periodId)
      .maybeSingle(),
    db.from('kelulusan_students').select('id, nisn').eq('period_id', periodId),
  ]);

  if (!period) {
    return NextResponse.json({ error: 'Periode tidak ditemukan.' }, { status: 404 });
  }

  const existingByNisn = new Map<string, string>();
  for (const r of existingRows || []) {
    existingByNisn.set(String(r.nisn), String(r.id));
  }

  const rules = (period.predicate_rules_json as PredicateRule[] | null) || null;
  let inserted = 0;
  let updated = 0;
  let skipped = 0;
  const nowIso = new Date().toISOString();

  for (const row of rows) {
    const nisn = String(row.nisn ?? '')
      .replace(/\s+/g, '')
      .trim();
    const fullName = String(row.fullName ?? '').trim();
    const className = String(row.className ?? '').trim();

    if (!/^\d{6,15}$/.test(nisn) || !fullName || !className) {
      skipped += 1;
      continue;
    }

    const status = normalizeStatus(row.status);
    const pendingReason =
      status === 'DITUNDA'
        ? String(row.pendingReason || 'Silakan menghubungi Tata Usaha / Wali Kelas.').trim()
        : null;
    const rawScore =
      row.averageScore !== '' && row.averageScore !== null && row.averageScore !== undefined
        ? Number(String(row.averageScore).replace(',', '.'))
        : null;
    const averageScore = rawScore !== null && Number.isFinite(rawScore) ? rawScore : null;
    const manualPredicate = String(row.predicate || '').trim();
    const predicate = manualPredicate || computeGraduationPredicate(averageScore, rules);

    const existingId = existingByNisn.get(nisn);
    if (existingId) {
      const { error } = await db
        .from('kelulusan_students')
        .update({
          nis: row.nis ? String(row.nis).trim() : null,
          exam_number: row.examNumber ? String(row.examNumber).trim() : null,
          full_name: fullName,
          class_name: className,
          status,
          pending_reason: pendingReason,
          average_score: averageScore,
          predicate: predicate || null,
          student_note: row.studentNote ? String(row.studentNote).trim() : null,
          updated_by: access.session.userId,
          updated_at: nowIso,
        })
        .eq('id', existingId);
      if (!error) updated += 1;
      else skipped += 1;
    } else {
      const { data: insertedRow, error } = await db
        .from('kelulusan_students')
        .insert({
          period_id: periodId,
          verification_code: generateGraduationVerificationCode(period.academic_year_label),
          nisn,
          nis: row.nis ? String(row.nis).trim() : null,
          exam_number: row.examNumber ? String(row.examNumber).trim() : null,
          full_name: fullName,
          class_name: className,
          status,
          pending_reason: pendingReason,
          average_score: averageScore,
          predicate: predicate || null,
          student_note: row.studentNote ? String(row.studentNote).trim() : null,
          updated_by: access.session.userId,
        })
        .select('id')
        .single();
      if (!error && insertedRow?.id) {
        inserted += 1;
        existingByNisn.set(nisn, String(insertedRow.id));
      } else {
        const resolved = resolveLayananDbError(error, 'Sebagian baris gagal diimpor.');
        if (resolved.status === 503) {
          return NextResponse.json({ error: resolved.message }, { status: 503 });
        }
        skipped += 1;
      }
    }
  }

  await logKelulusanAudit({
    periodId,
    action: 'STUDENTS_IMPORT_EXCEL',
    actorUserId: access.session.userId,
    actorName: access.session.fullName,
    details: { totalRows: rows.length, inserted, updated, skipped },
  });

  return NextResponse.json({ ok: true, inserted, updated, skipped });
}
