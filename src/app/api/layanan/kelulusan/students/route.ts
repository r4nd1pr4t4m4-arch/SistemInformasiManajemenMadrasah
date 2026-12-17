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

export async function GET(request: NextRequest) {
  const access = await getLayananAccessProfile();
  if (!access) {
    return NextResponse.json({ error: 'Silakan login terlebih dahulu.' }, { status: 401 });
  }
  if (!access.canViewClassKelulusan) {
    return NextResponse.json({ error: 'Akses ditolak.' }, { status: 403 });
  }
  if (!isLayananSupabaseConfigured()) {
    return NextResponse.json({ error: 'DB Layanan belum dikonfigurasi.' }, { status: 503 });
  }

  const periodId = String(request.nextUrl.searchParams.get('periodId') || '').trim();
  if (!isValidLayananUuid(periodId)) {
    return NextResponse.json({ error: 'Parameter periodId tidak valid.' }, { status: 400 });
  }

  const db = createLayananSupabaseAdminClient();
  let query = db
    .from('kelulusan_students')
    .select('*')
    .eq('period_id', periodId)
    .order('class_name', { ascending: true })
    .order('full_name', { ascending: true });

  // Wali Kelas (bukan Admin/TU/Kepmad) otomatis terfilter hanya kelas binaannya
  if (!access.canViewAllKelulusan) {
    if (access.homeroomClassIds.length === 0) {
      return NextResponse.json({ students: [] });
    }
    query = query.in('class_id', access.homeroomClassIds);
  }

  const { data, error } = await query;
  if (error) {
    const resolved = resolveLayananDbError(error, 'Gagal memuat daftar peserta kelulusan.');
    return NextResponse.json({ error: resolved.message }, { status: resolved.status });
  }

  return NextResponse.json({ students: data || [] });
}

export async function POST(request: NextRequest) {
  const access = await getLayananAccessProfile();
  if (!access) {
    return NextResponse.json({ error: 'Silakan login terlebih dahulu.' }, { status: 401 });
  }
  if (!access.canManageKelulusan) {
    return NextResponse.json(
      { error: 'Hanya Admin dan TU yang dapat menambahkan peserta kelulusan.' },
      { status: 403 }
    );
  }
  if (!isLayananSupabaseConfigured()) {
    return NextResponse.json({ error: 'DB Layanan belum dikonfigurasi.' }, { status: 503 });
  }

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: 'Format payload tidak valid.' }, { status: 400 });
  }

  const periodId = String(body.periodId || '').trim();
  const nisn = String(body.nisn || '').replace(/\s+/g, '').trim();
  const fullName = String(body.fullName || '').trim();
  const className = String(body.className || '').trim();
  const status: KelulusanStatus =
    body.status === 'TIDAK_LULUS'
      ? 'TIDAK_LULUS'
      : body.status === 'DITUNDA'
        ? 'DITUNDA'
        : 'LULUS';
  const pendingReason = body.pendingReason ? String(body.pendingReason).trim() : null;

  if (!periodId || !nisn || !fullName || !className) {
    return NextResponse.json(
      { error: 'Periode, NISN, Nama Lengkap, dan Kelas wajib diisi.' },
      { status: 400 }
    );
  }
  if (status === 'DITUNDA' && !pendingReason) {
    return NextResponse.json(
      { error: 'Penjelasan alasan penundaan wajib diisi untuk status DITUNDA.' },
      { status: 400 }
    );
  }

  const db = createLayananSupabaseAdminClient();
  const { data: period } = await db
    .from('kelulusan_periods')
    .select('academic_year_label, predicate_rules_json')
    .eq('id', periodId)
    .maybeSingle();

  const rawScore =
    body.averageScore !== '' && body.averageScore !== null && body.averageScore !== undefined
      ? Number(body.averageScore)
      : null;
  const averageScore = rawScore !== null && Number.isFinite(rawScore) ? rawScore : null;
  const manualPredicate = body.predicate ? String(body.predicate).trim() : '';
  const predicate =
    manualPredicate ||
    computeGraduationPredicate(
      averageScore,
      (period?.predicate_rules_json as PredicateRule[] | null) || null
    );

  const { data, error } = await db
    .from('kelulusan_students')
    .insert({
      period_id: periodId,
      verification_code: generateGraduationVerificationCode(period?.academic_year_label),
      nisn,
      nis: body.nis ? String(body.nis).trim() : null,
      exam_number: body.examNumber ? String(body.examNumber).trim() : null,
      full_name: fullName,
      photo_url: body.photoUrl ? String(body.photoUrl).trim() : null,
      class_id: body.classId ? String(body.classId).trim() : null,
      class_name: className,
      status,
      pending_reason: status === 'DITUNDA' ? pendingReason : null,
      average_score: averageScore,
      predicate: predicate || null,
      student_note: body.studentNote ? String(body.studentNote).trim() : null,
      updated_by: access.session.userId,
    })
    .select('*')
    .single();

  if (error) {
    const resolved = resolveLayananDbError(error, 'Gagal menambahkan peserta kelulusan.');
    return NextResponse.json({ error: resolved.message }, { status: resolved.status });
  }

  return NextResponse.json({ ok: true, student: data }, { status: 201 });
}

export async function PATCH(request: NextRequest) {
  const access = await getLayananAccessProfile();
  if (!access) {
    return NextResponse.json({ error: 'Silakan login terlebih dahulu.' }, { status: 401 });
  }
  if (!access.canManageKelulusan) {
    return NextResponse.json(
      { error: 'Hanya Admin dan TU yang dapat mengubah data peserta kelulusan.' },
      { status: 403 }
    );
  }
  if (!isLayananSupabaseConfigured()) {
    return NextResponse.json({ error: 'DB Layanan belum dikonfigurasi.' }, { status: 503 });
  }

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: 'Format payload tidak valid.' }, { status: 400 });
  }

  const id = String(body.id || '').trim();
  if (!isValidLayananUuid(id)) {
    return NextResponse.json({ error: 'ID peserta tidak valid.' }, { status: 400 });
  }

  const db = createLayananSupabaseAdminClient();
  const { data: existing } = await db
    .from('kelulusan_students')
    .select('id, period_id')
    .eq('id', id)
    .maybeSingle();
  if (!existing) {
    return NextResponse.json({ error: 'Data peserta tidak ditemukan.' }, { status: 404 });
  }

  const { data: period } = await db
    .from('kelulusan_periods')
    .select('predicate_rules_json')
    .eq('id', existing.period_id)
    .maybeSingle();

  const status: KelulusanStatus =
    body.status === 'TIDAK_LULUS'
      ? 'TIDAK_LULUS'
      : body.status === 'DITUNDA'
        ? 'DITUNDA'
        : 'LULUS';
  const pendingReason = body.pendingReason ? String(body.pendingReason).trim() : null;

  if (status === 'DITUNDA' && !pendingReason) {
    return NextResponse.json(
      { error: 'Alasan penundaan wajib diisi untuk status DITUNDA.' },
      { status: 400 }
    );
  }

  const rawScore =
    body.averageScore !== '' && body.averageScore !== null && body.averageScore !== undefined
      ? Number(body.averageScore)
      : null;
  const averageScore = rawScore !== null && Number.isFinite(rawScore) ? rawScore : null;
  const manualPredicate = body.predicate ? String(body.predicate).trim() : '';
  const predicate =
    manualPredicate ||
    computeGraduationPredicate(
      averageScore,
      (period?.predicate_rules_json as PredicateRule[] | null) || null
    );

  const { error } = await db
    .from('kelulusan_students')
    .update({
      nisn: String(body.nisn || '').replace(/\s+/g, '').trim(),
      nis: body.nis ? String(body.nis).trim() : null,
      exam_number: body.examNumber ? String(body.examNumber).trim() : null,
      full_name: String(body.fullName || '').trim(),
      class_name: String(body.className || '').trim(),
      status,
      pending_reason: status === 'DITUNDA' ? pendingReason : null,
      average_score: averageScore,
      predicate: predicate || null,
      student_note: body.studentNote ? String(body.studentNote).trim() : null,
      updated_by: access.session.userId,
      updated_at: new Date().toISOString(),
    })
    .eq('id', id);

  if (error) {
    const resolved = resolveLayananDbError(error, 'Gagal memperbarui data peserta.');
    return NextResponse.json({ error: resolved.message }, { status: resolved.status });
  }

  return NextResponse.json({ ok: true });
}

export async function DELETE(request: NextRequest) {
  const access = await getLayananAccessProfile();
  if (!access) {
    return NextResponse.json({ error: 'Silakan login terlebih dahulu.' }, { status: 401 });
  }
  if (!access.canDeleteKelulusanPermanent) {
    return NextResponse.json(
      { error: 'Hapus permanen peserta hanya diperbolehkan untuk Admin.' },
      { status: 403 }
    );
  }
  if (!isLayananSupabaseConfigured()) {
    return NextResponse.json({ error: 'DB Layanan belum dikonfigurasi.' }, { status: 503 });
  }

  const id = String(request.nextUrl.searchParams.get('id') || '').trim();
  if (!isValidLayananUuid(id)) {
    return NextResponse.json({ error: 'ID peserta tidak valid.' }, { status: 400 });
  }

  const db = createLayananSupabaseAdminClient();
  await logKelulusanAudit({
    action: 'STUDENT_DELETE',
    actorUserId: access.session.userId,
    actorName: access.session.fullName,
    details: { studentId: id },
  });
  const { error } = await db.from('kelulusan_students').delete().eq('id', id);
  if (error) {
    const resolved = resolveLayananDbError(error, 'Gagal menghapus peserta.');
    return NextResponse.json({ error: resolved.message }, { status: resolved.status });
  }
  return NextResponse.json({ ok: true });
}
