import { NextResponse } from 'next/server';
import { z } from 'zod';
import { createSupabaseAdminClient, isSupabaseAdminConfigured } from '@/lib/supabase/admin';
import { decimalNumber } from '@/lib/validation/decimal-schema';
import { requireApiRoles, PERMISSIONS } from '@/lib/auth/api-guard';
import { hasAnyRole } from '@/lib/auth/session';
import { sanitizeApiError } from '@/lib/security/api-error';
import {
  getActiveAcademicYear,
  DEFAULT_KKM_SCORE,
  sortGradeLevelsAsc,
} from '@/lib/domain/penilaian';

const UpdateModeSchema = z.object({
  action: z.literal('UPDATE_MODE'),
  active_mode: z.enum(['PER_GRADE', 'PER_SUBJECT_GRADE']),
});

const UpsertRulesSchema = z.object({
  action: z.literal('UPSERT_RULES'),
  rules: z
    .array(
      z.object({
        grade_level: z.string().trim().min(1, 'Tingkat kelas wajib diisi.').max(32),
        subject_id: z.string().uuid('ID mata pelajaran tidak valid.').nullable().optional(),
        min_score: decimalNumber({ min: 0, max: 100, maxDecimals: 2, label: 'Nilai KKM' }),
      })
    )
    .min(1, 'Minimal 1 aturan KKM harus disertakan.')
    .max(500, 'Maksimal 500 aturan KKM per permintaan.'),
});

export async function GET() {
  const { session, errorResponse } = await requireApiRoles(PERMISSIONS.KKM_VIEW);
  if (errorResponse || !session) return errorResponse;

  const canManageKkm = hasAnyRole(session, PERMISSIONS.KKM_MANAGE);

  if (!isSupabaseAdminConfigured()) {
    return NextResponse.json({ error: 'Konfigurasi database belum siap.' }, { status: 500 });
  }

  const db = createSupabaseAdminClient();
  const activeYear = await getActiveAcademicYear(db);
  if (!activeYear) {
    return NextResponse.json({ error: 'Tahun ajaran aktif tidak ditemukan.' }, { status: 404 });
  }

  const [
    { data: setting, error: settingErr },
    { data: rules, error: rulesErr },
    { data: classrooms, error: classroomsErr },
    { data: subjects, error: subjectsErr },
  ] = await Promise.all([
    db
      .from('kkm_settings')
      .select('active_mode')
      .eq('academic_year_id', activeYear.id)
      .maybeSingle(),
    db
      .from('kkm_rules')
      .select('id, grade_level, subject_id, min_score')
      .eq('academic_year_id', activeYear.id),
    db
      .from('classrooms')
      .select('grade_level')
      .eq('academic_year_id', activeYear.id),
    db.from('subjects').select('id, code, name, subject_group').order('name', { ascending: true }),
  ]);

  const firstErr = settingErr || rulesErr || classroomsErr || subjectsErr;
  if (firstErr) {
    return NextResponse.json({ error: sanitizeApiError(firstErr) }, { status: 500 });
  }

  const gradeLevels = sortGradeLevelsAsc(
    Array.from(
      new Set((classrooms || []).map((c) => String(c.grade_level || '').trim()).filter(Boolean))
    )
  );

  return NextResponse.json({
    academicYear: activeYear,
    activeMode: setting?.active_mode === 'PER_SUBJECT_GRADE' ? 'PER_SUBJECT_GRADE' : 'PER_GRADE',
    defaultScore: DEFAULT_KKM_SCORE,
    canManageKkm,
    gradeLevels,
    subjects: subjects || [],
    rules: (rules || []).map((r) => ({
      id: r.id,
      grade_level: r.grade_level,
      subject_id: r.subject_id,
      min_score: Number(r.min_score),
    })),
  });
}

export async function POST(request: Request) {
  const { session, errorResponse } = await requireApiRoles(PERMISSIONS.KKM_MANAGE);
  if (errorResponse || !session) return errorResponse;

  if (!isSupabaseAdminConfigured()) {
    return NextResponse.json({ error: 'Konfigurasi database belum siap.' }, { status: 500 });
  }

  const body = await request.json().catch(() => null);
  const db = createSupabaseAdminClient();
  const activeYear = await getActiveAcademicYear(db);
  if (!activeYear) {
    return NextResponse.json({ error: 'Tahun ajaran aktif tidak ditemukan.' }, { status: 404 });
  }

  if (body?.action === 'UPDATE_MODE') {
    const parsed = UpdateModeSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || 'Mode KKM tidak valid.' },
        { status: 400 }
      );
    }

    const { error } = await db.from('kkm_settings').upsert(
      {
        academic_year_id: activeYear.id,
        active_mode: parsed.data.active_mode,
        updated_by: session.userId,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'academic_year_id' }
    );

    if (error) {
      return NextResponse.json({ error: sanitizeApiError(error) }, { status: 500 });
    }
    return NextResponse.json({ success: true, activeMode: parsed.data.active_mode });
  }

  if (body?.action === 'UPSERT_RULES') {
    const parsed = UpsertRulesSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || 'Data aturan KKM tidak valid.' },
        { status: 400 }
      );
    }

    const { data: existingRows, error: existingErr } = await db
      .from('kkm_rules')
      .select('id, grade_level, subject_id')
      .eq('academic_year_id', activeYear.id);

    if (existingErr) {
      return NextResponse.json({ error: sanitizeApiError(existingErr) }, { status: 500 });
    }

    const existingMap = new Map<string, string>();
    for (const row of existingRows || []) {
      const k = `${String(row.grade_level).trim()}::${row.subject_id || 'ALL'}`;
      existingMap.set(k, row.id);
    }

    // Deduplicate incoming rules by key (last write wins)
    const deduped = new Map<
      string,
      { grade_level: string; subject_id: string | null; min_score: number }
    >();
    for (const rule of parsed.data.rules) {
      const subjectId = rule.subject_id ?? null;
      const k = `${rule.grade_level}::${subjectId || 'ALL'}`;
      deduped.set(k, {
        grade_level: rule.grade_level,
        subject_id: subjectId,
        min_score: rule.min_score,
      });
    }

    const nowIso = new Date().toISOString();
    const toInsert: Array<{
      academic_year_id: string;
      grade_level: string;
      subject_id: string | null;
      min_score: number;
      updated_by: string;
    }> = [];
    const toUpdate: Array<{ id: string; min_score: number }> = [];

    for (const [key, rule] of deduped.entries()) {
      const existingId = existingMap.get(key);
      if (existingId) {
        toUpdate.push({ id: existingId, min_score: rule.min_score });
      } else {
        toInsert.push({
          academic_year_id: activeYear.id,
          grade_level: rule.grade_level,
          subject_id: rule.subject_id,
          min_score: rule.min_score,
          updated_by: session.userId,
        });
      }
    }

    if (toInsert.length > 0) {
      const { error: insertErr } = await db.from('kkm_rules').insert(toInsert);
      if (insertErr) {
        return NextResponse.json({ error: sanitizeApiError(insertErr) }, { status: 500 });
      }
    }

    if (toUpdate.length > 0) {
      const updateResults = await Promise.all(
        toUpdate.map((u) =>
          db
            .from('kkm_rules')
            .update({
              min_score: u.min_score,
              updated_by: session.userId,
              updated_at: nowIso,
            })
            .eq('id', u.id)
        )
      );
      const firstUpdateErr = updateResults.find((r) => r.error)?.error;
      if (firstUpdateErr) {
        return NextResponse.json({ error: sanitizeApiError(firstUpdateErr) }, { status: 500 });
      }
    }

    return NextResponse.json({ success: true });
  }

  return NextResponse.json({ error: 'Aksi tidak dikenali.' }, { status: 400 });
}
