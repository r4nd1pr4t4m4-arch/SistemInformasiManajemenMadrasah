import type { createSupabaseAdminClient } from '@/lib/supabase/admin';
import {
  DEFAULT_KKM_SCORE,
  getActiveAcademicYear,
  resolveEffectiveKkm,
  type KkmMode,
} from '@/lib/domain/penilaian';

export interface KkmContext {
  academicYearId: string | null;
  mode: KkmMode;
  gradeRules: Map<string, number>;
  subjectGradeRules: Map<string, number>;
  classroomGradeMap: Map<string, string>;
}

/**
 * Memuat konteks KKM DB-1 (kkm_settings, kkm_rules, classrooms) sekali jalan
 * agar penyelesaian KKM pada daftar ujian / hasil / analisis berjalan cepat tanpa N+1 query.
 */
export async function loadCbtKkmContext(
  mainDb: ReturnType<typeof createSupabaseAdminClient>,
  academicYearId?: string | null
): Promise<KkmContext> {
  const yearId = academicYearId || (await getActiveAcademicYear(mainDb))?.id || null;
  if (!yearId) {
    return {
      academicYearId: null,
      mode: 'PER_GRADE',
      gradeRules: new Map(),
      subjectGradeRules: new Map(),
      classroomGradeMap: new Map(),
    };
  }

  const [{ data: setting }, { data: rules }, { data: classrooms }] = await Promise.all([
    mainDb
      .from('kkm_settings')
      .select('active_mode')
      .eq('academic_year_id', yearId)
      .maybeSingle(),
    mainDb
      .from('kkm_rules')
      .select('grade_level, subject_id, min_score')
      .eq('academic_year_id', yearId),
    mainDb
      .from('classrooms')
      .select('id, grade_level')
      .eq('academic_year_id', yearId),
  ]);

  const mode: KkmMode =
    setting?.active_mode === 'PER_SUBJECT_GRADE' ? 'PER_SUBJECT_GRADE' : 'PER_GRADE';
  const gradeRules = new Map<string, number>();
  const subjectGradeRules = new Map<string, number>();

  for (const r of rules || []) {
    const g = String(r.grade_level || '').trim();
    const score = Number(r.min_score);
    if (!g || !Number.isFinite(score)) continue;
    if (r.subject_id) {
      subjectGradeRules.set(`${g}::${String(r.subject_id)}`, score);
    } else {
      gradeRules.set(g, score);
    }
  }

  const classroomGradeMap = new Map<string, string>();
  for (const c of classrooms || []) {
    if (c.id && c.grade_level) {
      classroomGradeMap.set(String(c.id), String(c.grade_level).trim());
    }
  }

  return { academicYearId: yearId, mode, gradeRules, subjectGradeRules, classroomGradeMap };
}

export function resolveKkmFromContext(
  ctx: KkmContext,
  params: {
    subjectId?: string | null;
    classroomIds?: readonly string[];
    gradeLevel?: string | null;
    fallback?: number | null;
  }
): number {
  let grade = params.gradeLevel?.trim() || '';
  if (!grade && params.classroomIds && params.classroomIds.length > 0) {
    for (const cid of params.classroomIds) {
      const g = ctx.classroomGradeMap.get(cid);
      if (g) {
        grade = g;
        break;
      }
    }
  }

  if (grade) {
    if (ctx.mode === 'PER_SUBJECT_GRADE' && params.subjectId) {
      const sg = ctx.subjectGradeRules.get(`${grade}::${params.subjectId}`);
      if (sg !== undefined) return sg;
    }
    const gScore = ctx.gradeRules.get(grade);
    if (gScore !== undefined) return gScore;
  }

  if (typeof params.fallback === 'number' && Number.isFinite(params.fallback)) {
    return params.fallback;
  }
  return DEFAULT_KKM_SCORE;
}

/**
 * Helper langsung untuk 1 ujian (dipakai saat create/update ujian CBT).
 */
export async function resolveSingleExamKkm(
  mainDb: ReturnType<typeof createSupabaseAdminClient>,
  params: {
    academicYearId?: string | null;
    subjectId: string;
    classroomIds: readonly string[];
  }
): Promise<number> {
  const yearId = params.academicYearId || (await getActiveAcademicYear(mainDb))?.id || null;
  if (!yearId || params.classroomIds.length === 0) return DEFAULT_KKM_SCORE;

  const { data: cls } = await mainDb
    .from('classrooms')
    .select('grade_level')
    .in('id', [...params.classroomIds])
    .limit(1)
    .maybeSingle();

  const gradeLevel = cls?.grade_level ? String(cls.grade_level).trim() : '';
  if (!gradeLevel) return DEFAULT_KKM_SCORE;

  const resolved = await resolveEffectiveKkm(mainDb, yearId, gradeLevel, params.subjectId);
  return resolved.minScore;
}
