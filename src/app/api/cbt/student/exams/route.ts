import { NextResponse } from 'next/server';
import { apiErrorResponse } from '@/lib/security/api-error';
import { createSupabaseAdminClient } from '@/lib/supabase/admin';
import { createCbtSupabaseAdminClient } from '@/lib/supabase/cbt-admin';
import { getCurrentCbtStudent } from '@/lib/cbt/session';
import { loadCbtKkmContext, resolveKkmFromContext } from '@/lib/cbt/kkm';

export async function GET() {
  const student = await getCurrentCbtStudent();
  if (!student) {
    return NextResponse.json({ error: 'Sesi CBT siswa tidak valid atau telah berakhir.' }, { status: 401 });
  }

  try {
    const cbtDb = createCbtSupabaseAdminClient();
    const mainDb = createSupabaseAdminClient();

    const [{ data: config }, { data: exams, error: examErr }, { data: attempts }, { data: subjects }, kkmCtx] =
      await Promise.all([
        cbtDb.from('cbt_config').select('show_exam_result, app_title').eq('id', 'default').maybeSingle(),
        student.classroomId
          ? cbtDb
              .from('cbt_exams')
              .select('*')
              .contains('classroom_ids', [student.classroomId])
              .in('status', ['ACTIVE', 'CLOSED'])
              .order('start_at', { ascending: false })
          : Promise.resolve({ data: [], error: null }),
        cbtDb
          .from('cbt_attempts')
          .select('id, exam_id, status, started_at, ends_at, submitted_at, final_score, auto_score, essay_score, essay_graded_at, violation_count')
          .eq('student_id', student.studentId),
        mainDb.from('subjects').select('id, name'),
        loadCbtKkmContext(mainDb),
      ]);

    if (examErr) {
      return apiErrorResponse(examErr, 'Gagal memuat daftar ujian siswa.', 500, 'GET /api/cbt/student/exams');
    }

    const subjectMap = new Map((subjects || []).map((s) => [s.id as string, s.name as string]));
    const attemptByExam = new Map((attempts || []).map((a) => [a.exam_id as string, a]));
    const globalShowResult = config?.show_exam_result ?? true;
    const nowMs = Date.now();

    const eligibleExams = (exams || []).filter((ex) => {
      const targetIds = (ex as Record<string, unknown>).target_student_ids;
      if (Array.isArray(targetIds) && targetIds.length > 0) {
        return targetIds.includes(student.studentId);
      }
      return true;
    });

    const enriched = eligibleExams.map((ex) => {
      const att = attemptByExam.get(ex.id as string) || null;
      const startMs = new Date(ex.start_at as string).getTime();
      const endMs = new Date(ex.end_at as string).getTime();

      let studentStatus: 'BELUM_DIMULAI' | 'AKTIF' | 'SEDANG' | 'SELESAI' | 'DISKUALIFIKASI' | 'BERAKHIR' =
        'AKTIF';
      if (att?.status === 'DISQUALIFIED' || att?.status === 'LOCKED') {
        studentStatus = 'DISKUALIFIKASI';
      } else if (att?.status === 'SUBMITTED' || att?.status === 'GRADED') {
        studentStatus = 'SELESAI';
      } else if (att?.status === 'IN_PROGRESS') {
        studentStatus = 'SEDANG';
      } else if (ex.status === 'CLOSED' || nowMs > endMs) {
        studentStatus = 'BERAKHIR';
      } else if (nowMs < startMs) {
        studentStatus = 'BELUM_DIMULAI';
      }

      const canViewScore = globalShowResult && Boolean(ex.show_result_to_student);
      const effectiveKkm = resolveKkmFromContext(kkmCtx, {
        subjectId: ex.subject_id as string,
        gradeLevel: student.gradeLevel,
        classroomIds: student.classroomId ? [student.classroomId] : [],
        fallback: Number(ex.passing_grade ?? 75),
      });

      return {
        ...ex,
        passing_grade: effectiveKkm,
        subject_name: subjectMap.get(ex.subject_id as string) || 'Mata Pelajaran',
        student_status: studentStatus,
        can_view_result: canViewScore,
        attempt: att
          ? {
              ...att,
              final_score: canViewScore ? att.final_score : null,
            }
          : null,
      };
    });

    return NextResponse.json({
      ok: true,
      student,
      globalShowResult,
      exams: enriched,
    });
  } catch (err) {
    return apiErrorResponse(err, 'Gagal memuat dashboard ujian siswa.', 500, 'GET /api/cbt/student/exams');
  }
}
