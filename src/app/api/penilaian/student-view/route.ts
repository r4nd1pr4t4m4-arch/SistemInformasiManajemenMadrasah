import { NextResponse } from 'next/server';
import { createSupabaseAdminClient, isSupabaseAdminConfigured } from '@/lib/supabase/admin';
import { requireApiRoles } from '@/lib/auth/api-guard';
import { UUID_REGEX } from '@/lib/storage/safe-file-proxy';
import {
  computeAverageScore,
  computeExamEffectiveScore,
  computeRaportScore,
  formatChapterLabel,
  getActiveAcademicYear,
  resolveEffectiveKkm,
  type RaportWeights,
} from '@/lib/domain/penilaian';

const NO_STORE_HEADERS = { 'Cache-Control': 'private, no-store' };
const ALLOWED_SCOPES = new Set(['siswa', 'orang-tua']);

export async function GET(request: Request) {
  const { session, errorResponse } = await requireApiRoles(['SISWA', 'ORANG_TUA', 'SUPERADMIN']);
  if (errorResponse || !session) return errorResponse;

  if (!isSupabaseAdminConfigured()) {
    return NextResponse.json(
      { error: 'Konfigurasi database belum siap.' },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }

  const { searchParams } = new URL(request.url);
  const requestedStudentId = searchParams.get('studentId')?.trim() || null;
  const requestedScope = searchParams.get('scope');

  if (requestedStudentId && !UUID_REGEX.test(requestedStudentId)) {
    return NextResponse.json(
      { error: 'Parameter studentId tidak valid.' },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  if (requestedScope && !ALLOWED_SCOPES.has(requestedScope)) {
    return NextResponse.json(
      { error: 'Parameter ruang lingkup (scope) tidak valid.' },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const isSuperadmin = session.roles.includes('SUPERADMIN');
  const isSiswa = session.roles.includes('SISWA');
  const isOrtu = session.roles.includes('ORANG_TUA');

  if (
    (requestedScope === 'siswa' && !isSiswa && !isSuperadmin) ||
    (requestedScope === 'orang-tua' && !isOrtu && !isSuperadmin)
  ) {
    return NextResponse.json(
      { error: 'Akses ditolak. Peran akun Anda tidak memiliki izin untuk ruang lingkup ini.' },
      { status: 403, headers: NO_STORE_HEADERS }
    );
  }

  const db = createSupabaseAdminClient();

  const activeYear = await getActiveAcademicYear(db);
  if (!activeYear) {
    return NextResponse.json(
      { error: 'Tahun ajaran aktif tidak ditemukan.' },
      { status: 404, headers: NO_STORE_HEADERS }
    );
  }

  let linkedStudents: Array<{ id: string; full_name: string; nis: string | null }> = [];

  const preferGuardian = requestedScope === 'orang-tua' && isOrtu;

  if (!preferGuardian && isSiswa && requestedScope !== 'orang-tua') {
    const { data: studentRow } = await db
      .from('students')
      .select('id, full_name, nis')
      .eq('profile_id', session.userId)
      .maybeSingle();
    if (studentRow) linkedStudents = [studentRow];
  } else if (isOrtu && requestedScope !== 'siswa') {
    const { data: guardianRows } = await db
      .from('student_guardians')
      .select('student:students(id, full_name, nis)')
      .eq('profile_id', session.userId)
      .eq('is_active', true);

    const map = new Map<string, { id: string; full_name: string; nis: string | null }>();
    for (const g of guardianRows || []) {
      const st = Array.isArray(g.student) ? g.student[0] : g.student;
      if (st?.id) map.set(st.id as string, st);
    }
    linkedStudents = Array.from(map.values()).sort((a, b) =>
      a.full_name.localeCompare(b.full_name)
    );
  } else if (isSuperadmin) {
    const { data: sampleStudents } = await db
      .from('students')
      .select('id, full_name, nis')
      .eq('status', 'AKTIF')
      .order('full_name', { ascending: true })
      .limit(20);
    linkedStudents = sampleStudents || [];
  }

  if (linkedStudents.length === 0) {
    return NextResponse.json(
      {
        academicYear: activeYear,
        students: [],
        selectedStudent: null,
        classroom: null,
        subjects: [],
      },
      { headers: NO_STORE_HEADERS }
    );
  }

  let selectedStudent = linkedStudents[0];
  if (requestedStudentId) {
    const matchedStudent = linkedStudents.find((s) => s.id === requestedStudentId);
    if (!matchedStudent) {
      return NextResponse.json(
        { error: 'Anda tidak memiliki izin mengakses data nilai siswa tersebut.' },
        { status: 403, headers: NO_STORE_HEADERS }
      );
    }
    selectedStudent = matchedStudent;
  }

  const { data: enrollment } = await db
    .from('student_enrollments')
    .select('classroom:classrooms(id, name, grade_level)')
    .eq('student_id', selectedStudent.id)
    .eq('academic_year_id', activeYear.id)
    .maybeSingle();

  const classroom = enrollment
    ? Array.isArray(enrollment.classroom)
      ? enrollment.classroom[0]
      : enrollment.classroom
    : null;

  if (!classroom) {
    return NextResponse.json(
      {
        academicYear: activeYear,
        students: linkedStudents,
        selectedStudent,
        classroom: null,
        subjects: [],
      },
      { headers: NO_STORE_HEADERS }
    );
  }

  const gradeLevel = String(classroom.grade_level);

  const [
    { data: scheduleRows, error: scheduleErr },
    { data: chapters, error: chapErr },
    { data: columns, error: colErr },
    { data: colScores, error: colScoreErr },
    { data: examScores, error: examScoreErr },
    { data: raportWeightRows, error: weightErr },
  ] = await Promise.all([
    db
      .from('schedules')
      .select('subject:subjects(id, code, name)')
      .eq('academic_year_id', activeYear.id)
      .eq('classroom_id', classroom.id),
    db
      .from('assessment_chapters')
      .select('id, subject_id, chapter_number, title, sort_order')
      .eq('academic_year_id', activeYear.id)
      .eq('grade_level', gradeLevel)
      .order('sort_order', { ascending: true })
      .order('chapter_number', { ascending: true }),
    db
      .from('assessment_columns')
      .select('id, subject_id, category, chapter_id, label, sort_order')
      .eq('academic_year_id', activeYear.id)
      .eq('grade_level', gradeLevel)
      .order('sort_order', { ascending: true }),
    db
      .from('assessment_column_scores')
      .select('column_id, score')
      .eq('student_id', selectedStudent.id)
      .eq('classroom_id', classroom.id),
    db
      .from('assessment_exam_scores')
      .select('subject_id, exam_type, score, remedial_score, enrichment_score, notes')
      .eq('academic_year_id', activeYear.id)
      .eq('classroom_id', classroom.id)
      .eq('student_id', selectedStudent.id),
    db
      .from('assessment_raport_weights')
      .select('subject_id, weight_formatif, weight_sumatif, weight_sts, weight_sas, weight_praktik')
      .eq('academic_year_id', activeYear.id)
      .eq('grade_level', gradeLevel),
  ]);

  const firstQueryErr =
    scheduleErr || chapErr || colErr || colScoreErr || examScoreErr || weightErr;
  if (firstQueryErr) {
    console.error('[api/penilaian/student-view] query error:', firstQueryErr.message);
    return NextResponse.json(
      { error: 'Gagal memuat data penilaian siswa. Silakan coba beberapa saat lagi.' },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }

  const subjectMap = new Map<string, { id: string; code: string; name: string }>();
  for (const row of scheduleRows || []) {
    const sub = Array.isArray(row.subject) ? row.subject[0] : row.subject;
    if (sub?.id) subjectMap.set(sub.id as string, sub);
  }

  const colScoreMap = new Map<string, number | null>();
  for (const s of colScores || []) {
    colScoreMap.set(
      s.column_id as string,
      s.score !== null && s.score !== undefined ? Number(s.score) : null
    );
  }

  const sortedSubjects = Array.from(subjectMap.values()).sort((a, b) =>
    a.name.localeCompare(b.name)
  );
  const resolvedKkms = await Promise.all(
    sortedSubjects.map((sub) => resolveEffectiveKkm(db, activeYear.id, gradeLevel, sub.id))
  );

  const subjectsPayload = [];
  for (let subIdx = 0; subIdx < sortedSubjects.length; subIdx += 1) {
    const sub = sortedSubjects[subIdx];
    const kkm = resolvedKkms[subIdx];
    const subChapters = (chapters || []).filter((c) => c.subject_id === sub.id);
    const subCols = (columns || []).filter((c) => c.subject_id === sub.id);

    const allFormatifScores: Array<number | null> = [];
    const formatif = subChapters.map((ch) => {
      const chCols = subCols
        .filter((c) => c.category === 'FORMATIF' && c.chapter_id === ch.id)
        .map((c) => {
          const score = colScoreMap.get(c.id) ?? null;
          allFormatifScores.push(score);
          return { label: c.label, score };
        });
      return {
        chapterLabel: formatChapterLabel(Number(ch.chapter_number), ch.title),
        items: chCols,
        average: computeAverageScore(chCols.map((i) => i.score)),
      };
    });

    const formatifOverallAverage = computeAverageScore(allFormatifScores);

    const sumatifItems = subCols
      .filter((c) => c.category === 'SUMATIF')
      .map((c) => ({ label: c.label, score: colScoreMap.get(c.id) ?? null }));
    const sumatifAverage = computeAverageScore(sumatifItems.map((i) => i.score));

    const praktikItems = subCols
      .filter((c) => c.category === 'PRAKTIK')
      .map((c) => ({ label: c.label, score: colScoreMap.get(c.id) ?? null }));
    const praktikAverage = computeAverageScore(praktikItems.map((i) => i.score));
    const hasPraktik = praktikItems.some((i) => i.score !== null);

    const stsRow = (examScores || []).find(
      (e) => e.subject_id === sub.id && e.exam_type === 'STS'
    );
    const sasRow = (examScores || []).find(
      (e) => e.subject_id === sub.id && e.exam_type === 'SAS'
    );

    const stsScore = stsRow?.score !== null && stsRow?.score !== undefined ? Number(stsRow.score) : null;
    const stsRem =
      stsRow?.remedial_score !== null && stsRow?.remedial_score !== undefined
        ? Number(stsRow.remedial_score)
        : null;
    const stsEnr =
      stsRow?.enrichment_score !== null && stsRow?.enrichment_score !== undefined
        ? Number(stsRow.enrichment_score)
        : null;
    const stsEffective = computeExamEffectiveScore(stsScore, stsRem, stsEnr);

    const sasScore = sasRow?.score !== null && sasRow?.score !== undefined ? Number(sasRow.score) : null;
    const sasRem =
      sasRow?.remedial_score !== null && sasRow?.remedial_score !== undefined
        ? Number(sasRow.remedial_score)
        : null;
    const sasEnr =
      sasRow?.enrichment_score !== null && sasRow?.enrichment_score !== undefined
        ? Number(sasRow.enrichment_score)
        : null;
    const sasEffective = computeExamEffectiveScore(sasScore, sasRem, sasEnr);

    const wRow = (raportWeightRows || []).find((w) => w.subject_id === sub.id);
    const weights: RaportWeights = (() => {
      const defaultW: RaportWeights = hasPraktik
        ? {
            weight_formatif: 20,
            weight_sumatif: 20,
            weight_sts: 20,
            weight_sas: 20,
            weight_praktik: 20,
          }
        : {
            weight_formatif: 25,
            weight_sumatif: 25,
            weight_sts: 25,
            weight_sas: 25,
            weight_praktik: 0,
          };
      if (!wRow) return defaultW;
      const wF = Number(wRow.weight_formatif);
      const wS = Number(wRow.weight_sumatif);
      const wSts = Number(wRow.weight_sts);
      const wSas = Number(wRow.weight_sas);
      const wP = Number(wRow.weight_praktik);
      if (hasPraktik || wP === 0) {
        return {
          weight_formatif: wF,
          weight_sumatif: wS,
          weight_sts: wSts,
          weight_sas: wSas,
          weight_praktik: hasPraktik ? wP : 0,
        };
      }
      const baseSum = wF + wS + wSts + wSas;
      if (baseSum <= 0) return defaultW;
      const scale = 100 / baseSum;
      const nf = Math.round(wF * scale * 100) / 100;
      const ns = Math.round(wS * scale * 100) / 100;
      const nsts = Math.round(wSts * scale * 100) / 100;
      const nsas = Math.round((100 - nf - ns - nsts) * 100) / 100;
      return {
        weight_formatif: nf,
        weight_sumatif: ns,
        weight_sts: nsts,
        weight_sas: nsas,
        weight_praktik: 0,
      };
    })();

    const raportScore = computeRaportScore(
      {
        formatifAvg: formatifOverallAverage,
        sumatifAvg: sumatifAverage,
        stsEffective,
        sasEffective,
        praktikAvg: praktikAverage,
      },
      weights,
      hasPraktik
    );

    subjectsPayload.push({
      subjectId: sub.id,
      subjectCode: sub.code,
      subjectName: sub.name,
      kkm: kkm.minScore,
      formatif,
      formatifAverage: formatifOverallAverage,
      sumatif: {
        items: sumatifItems,
        average: sumatifAverage,
      },
      praktik: {
        items: praktikItems,
        average: praktikAverage,
      },
      sts: stsRow
        ? {
            score: stsScore,
            remedial_score: stsRem,
            enrichment_score: stsEnr,
            effective_score: stsEffective,
            notes: stsRow.notes ?? null,
          }
        : null,
      sas: sasRow
        ? {
            score: sasScore,
            remedial_score: sasRem,
            enrichment_score: sasEnr,
            effective_score: sasEffective,
            notes: sasRow.notes ?? null,
          }
        : null,
      raportScore,
    });
  }

  return NextResponse.json(
    {
      academicYear: activeYear,
      students: linkedStudents,
      selectedStudent,
      classroom,
      subjects: subjectsPayload,
    },
    { headers: NO_STORE_HEADERS }
  );
}
