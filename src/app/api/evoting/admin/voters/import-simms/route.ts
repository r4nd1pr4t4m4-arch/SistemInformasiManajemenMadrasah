import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { createEvotingSupabaseAdminClient } from '@/lib/supabase/evoting-admin';
import { createSupabaseAdminClient, isSupabaseAdminConfigured } from '@/lib/supabase/admin';
import {
  canManageElection,
  requireEvotingApiAccess,
  resolveEffectiveRoleForElection,
} from '@/lib/evoting/access';
import {
  decryptEvotingSecret,
  encryptEvotingSecret,
  fingerprintEvotingPin,
  generateEvotingPin5,
  hashEvotingPin,
  isValidEvotingIdentifier,
  normalizeEvotingIdentifier,
} from '@/lib/evoting/crypto';
import { logEvotingActivity } from '@/lib/evoting/audit';

const importSimmsSchema = z.object({
  electionId: z.string().uuid(),
  source: z.enum(['students', 'gtk']),
  classroomIds: z.array(z.string().uuid()).optional(),
  gtkLabelMode: z.enum(['combined', 'by_staff_type']).optional().default('combined'),
  updateExistingInfo: z.boolean().optional().default(false),
});

export async function GET(req: NextRequest) {
  const { ctx, errorResponse } = await requireEvotingApiAccess();
  if (errorResponse) return errorResponse;

  const electionId = req.nextUrl.searchParams.get('electionId')?.trim() || '';
  if (electionId && !canManageElection(resolveEffectiveRoleForElection(ctx, electionId))) {
    return NextResponse.json({ error: 'Anda tidak memiliki izin mengimpor pemilih.' }, { status: 403 });
  }

  if (!isSupabaseAdminConfigured()) {
    return NextResponse.json({ error: 'Database utama SIMMS belum dikonfigurasi.' }, { status: 503 });
  }

  const mainDb = createSupabaseAdminClient();
  const { data: activeYear } = await mainDb
    .from('academic_years')
    .select('id, name, semester')
    .eq('is_active', true)
    .limit(1)
    .maybeSingle();

  let classroomsQuery = mainDb
    .from('classrooms')
    .select('id, name, grade_level')
    .order('grade_level')
    .order('name');
  if (activeYear?.id) {
    classroomsQuery = classroomsQuery.eq('academic_year_id', activeYear.id);
  }

  const [{ data: classrooms }, { count: gtkCount }] = await Promise.all([
    classroomsQuery,
    mainDb.from('teachers_staff').select('id', { count: 'exact', head: true }).eq('is_active', true),
  ]);

  return NextResponse.json({
    activeYear: activeYear || null,
    classrooms: classrooms || [],
    gtkCount: gtkCount ?? 0,
  });
}

export async function POST(req: NextRequest) {
  const { ctx, errorResponse } = await requireEvotingApiAccess();
  if (errorResponse) return errorResponse;

  if (!isSupabaseAdminConfigured()) {
    return NextResponse.json({ error: 'Database utama SIMMS belum dikonfigurasi.' }, { status: 503 });
  }

  const body = await req.json().catch(() => null);
  const parsed = importSimmsSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: 'Parameter impor dari SIMMS tidak valid.' }, { status: 400 });
  }

  const d = parsed.data;
  const role = resolveEffectiveRoleForElection(ctx, d.electionId);
  if (!canManageElection(role)) {
    return NextResponse.json({ error: 'Anda tidak memiliki izin mengimpor pemilih.' }, { status: 403 });
  }

  const mainDb = createSupabaseAdminClient();
  const evDb = createEvotingSupabaseAdminClient();

  // Ambil pemilih eksisting & PIN terpakai di pemilihan ini
  const { data: existingVoters } = await evDb
    .from('evoting_voters')
    .select('id, identifier, pin_encrypted')
    .eq('election_id', d.electionId);

  const existingById = new Map<string, string>();
  const usedPins = new Set<string>();
  for (const row of existingVoters || []) {
    existingById.set(normalizeEvotingIdentifier(String(row.identifier)), String(row.id));
    try {
      usedPins.add(decryptEvotingSecret(String(row.pin_encrypted)));
    } catch {
      // ignore
    }
  }

  interface CandidateImportRow {
    sourceType: 'simms_student' | 'simms_gtk';
    sourceRefId: string;
    identifier: string;
    identifierType: 'nisn' | 'nip_nuptk';
    name: string;
    className: string;
    birthPlace: string;
    birthDate: string | null;
  }

  const candidatesToImport: CandidateImportRow[] = [];
  let skippedInvalid = 0;

  if (d.source === 'students') {
    const { data: activeYear } = await mainDb
      .from('academic_years')
      .select('id')
      .eq('is_active', true)
      .limit(1)
      .maybeSingle();

    let enrollQuery = mainDb
      .from('student_enrollments')
      .select('classroom:classrooms(id, name), student:students(id, nisn, nis, full_name, birth_place, birth_date, status)')
      .eq('status', 'AKTIF');

    if (d.classroomIds && d.classroomIds.length > 0) {
      enrollQuery = enrollQuery.in('classroom_id', d.classroomIds);
    } else if (activeYear?.id) {
      enrollQuery = enrollQuery.eq('academic_year_id', activeYear.id);
    }

    const { data: enrollments, error: enrollErr } = await enrollQuery;
    if (enrollErr) {
      return NextResponse.json({ error: enrollErr.message }, { status: 500 });
    }

    for (const row of enrollments || []) {
      const st = Array.isArray(row.student) ? row.student[0] : row.student;
      const cls = Array.isArray(row.classroom) ? row.classroom[0] : row.classroom;
      if (!st || !st.full_name) continue;

      const rawId = String(st.nisn || st.nis || '').trim();
      const identifier = normalizeEvotingIdentifier(rawId);
      if (!isValidEvotingIdentifier(identifier)) {
        skippedInvalid += 1;
        continue;
      }

      candidatesToImport.push({
        sourceType: 'simms_student',
        sourceRefId: String(st.id),
        identifier,
        identifierType: 'nisn',
        name: String(st.full_name).trim(),
        className: String(cls?.name || 'Siswa').trim(),
        birthPlace: String(st.birth_place || '').trim(),
        birthDate: st.birth_date ? String(st.birth_date).slice(0, 10) : null,
      });
    }
  } else {
    const { data: gtkRows, error: gtkErr } = await mainDb
      .from('teachers_staff')
      .select('id, full_name, staff_type, nip, nuptk, npk, peg_id')
      .eq('is_active', true)
      .order('full_name');

    if (gtkErr) {
      return NextResponse.json({ error: gtkErr.message }, { status: 500 });
    }

    for (const g of gtkRows || []) {
      const rawId = String(g.nip || g.nuptk || g.npk || g.peg_id || '').trim();
      const identifier = normalizeEvotingIdentifier(rawId);
      if (!isValidEvotingIdentifier(identifier)) {
        skippedInvalid += 1;
        continue;
      }

      const staffTypeLabel =
        d.gtkLabelMode === 'by_staff_type' && g.staff_type
          ? String(g.staff_type).trim()
          : 'GTK';

      candidatesToImport.push({
        sourceType: 'simms_gtk',
        sourceRefId: String(g.id),
        identifier,
        identifierType: 'nip_nuptk',
        name: String(g.full_name || '').trim(),
        className: staffTypeLabel,
        birthPlace: '',
        birthDate: null,
      });
    }
  }

  // Deduplikasi dalam batch sumber
  const uniqueMap = new Map<string, CandidateImportRow>();
  for (const item of candidatesToImport) {
    if (!uniqueMap.has(item.identifier)) {
      uniqueMap.set(item.identifier, item);
    }
  }

  const toInsert: Array<Record<string, unknown>> = [];
  let skippedExisting = 0;
  let updatedExisting = 0;

  for (const item of uniqueMap.values()) {
    const existingRowId = existingById.get(item.identifier);
    if (existingRowId) {
      if (d.updateExistingInfo) {
        const { error: updErr } = await evDb
          .from('evoting_voters')
          .update({
            name: item.name,
            class_name: item.className,
            birth_place: item.birthPlace,
            birth_date: item.birthDate,
            updated_at: new Date().toISOString(),
          })
          .eq('id', existingRowId);
        if (!updErr) updatedExisting += 1;
      } else {
        skippedExisting += 1;
      }
      continue;
    }

    const pin = generateEvotingPin5(usedPins);
    usedPins.add(pin);
    toInsert.push({
      election_id: d.electionId,
      source_type: item.sourceType,
      source_ref_id: item.sourceRefId,
      identifier: item.identifier,
      identifier_type: item.identifierType,
      name: item.name,
      class_name: item.className,
      birth_place: item.birthPlace,
      birth_date: item.birthDate,
      pin_hash: hashEvotingPin(pin),
      pin_encrypted: encryptEvotingSecret(pin),
      pin_fingerprint: fingerprintEvotingPin(d.electionId, pin),
      is_active: true,
    });
  }

  let insertedCount = 0;
  const CHUNK_SIZE = 100;
  for (let i = 0; i < toInsert.length; i += CHUNK_SIZE) {
    const chunk = toInsert.slice(i, i + CHUNK_SIZE);
    const { error: insErr } = await evDb.from('evoting_voters').insert(chunk);
    if (insErr) {
      return NextResponse.json(
        { error: `Gagal menyisipkan sebagian data pemilih: ${insErr.message}`, insertedCount },
        { status: 500 }
      );
    }
    insertedCount += chunk.length;
  }

  await logEvotingActivity({
    electionId: d.electionId,
    action: 'VOTERS_IMPORTED_SIMMS',
    actorId: ctx.session.userId,
    actorType: 'admin',
    actorName: ctx.session.fullName || '',
    detail: {
      source: d.source,
      insertedCount,
      updatedExisting,
      skippedExisting,
      skippedInvalid,
    },
  });

  return NextResponse.json({
    ok: true,
    insertedCount,
    updatedExisting,
    skippedExisting,
    skippedInvalid,
  });
}
