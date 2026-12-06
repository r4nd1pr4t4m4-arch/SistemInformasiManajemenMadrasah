import { NextRequest, NextResponse } from 'next/server';
import { requireApiRoles } from '@/lib/auth/api-guard';
import { hasAnyRole } from '@/lib/auth/session';
import { apiErrorResponse } from '@/lib/security/api-error';
import { createSupabaseAdminClient, isSupabaseAdminConfigured } from '@/lib/supabase/admin';
import {
  createCbtSupabaseAdminClient,
  diagnoseCbtSupabaseKey,
} from '@/lib/supabase/cbt-admin';
import { loadCbtKkmContext, resolveKkmFromContext } from '@/lib/cbt/kkm';
import { extractAvatarFromStudentRow } from '@/lib/cbt/avatar-server';
import { buildCbtParticipantAvatarUrl } from '@/lib/cbt/student-avatar';
import { UUID_REGEX } from '@/lib/storage/safe-file-proxy';

/**
 * GET /api/cbt/parent-summary?studentId=...
 * Menyediakan ringkasan read-only jadwal ujian CBT aktif & riwayat nilai CBT
 * untuk Portal Siswa dan Portal Orang Tua (terverifikasi via student_guardians / students.profile_id).
 */
export async function GET(request: NextRequest) {
  const { session, errorResponse } = await requireApiRoles([
    'SISWA',
    'ORANG_TUA',
    'SUPERADMIN',
    'OPERATOR',
  ]);
  if (errorResponse || !session) return errorResponse!;

  const diag = diagnoseCbtSupabaseKey();
  if (!diag.ok || !isSupabaseAdminConfigured()) {
    return NextResponse.json({
      ok: true,
      configured: false,
      upcomingExams: [],
      recentResults: [],
    });
  }

  try {
    const { searchParams } = new URL(request.url);
    const rawStudentId = (searchParams.get('studentId') || '').trim();
    const requestedStudentId = UUID_REGEX.test(rawStudentId) ? rawStudentId : '';
    const mainDb = createSupabaseAdminClient();
    const isAdmin = hasAnyRole(session, ['SUPERADMIN', 'OPERATOR']);

    type StudentSummaryRow = {
      id: string;
      classroom_id: string | null;
      full_name: string;
      photo_url?: string | null;
      profile?: { avatar_url?: string | null } | Array<{ avatar_url?: string | null }> | null;
    };
    let studentRow: StudentSummaryRow | null = null;

    if (isAdmin && requestedStudentId) {
      const { data } = await mainDb
        .from('students')
        .select('id, classroom_id, full_name, photo_url, profile:profiles(avatar_url)')
        .eq('id', requestedStudentId)
        .maybeSingle();
      studentRow = data as StudentSummaryRow | null;
    } else if (hasAnyRole(session, ['SISWA'])) {
      const { data } = await mainDb
        .from('students')
        .select('id, classroom_id, full_name, photo_url, profile:profiles(avatar_url)')
        .eq('profile_id', session.userId)
        .maybeSingle();
      studentRow = data as StudentSummaryRow | null;
    } else if (hasAnyRole(session, ['ORANG_TUA'])) {
      const { data: links } = await mainDb
        .from('student_guardians')
        .select('student:students(id, classroom_id, full_name, photo_url, profile:profiles(avatar_url))')
        .eq('profile_id', session.userId);
      const children = (links || [])
        .map((l) => (Array.isArray(l.student) ? l.student[0] : l.student) as StudentSummaryRow | null | undefined)
        .filter((s): s is StudentSummaryRow => Boolean(s && s.id));
      studentRow = requestedStudentId
        ? children.find((c) => c.id === requestedStudentId) || children[0] || null
        : children[0] || null;
    }

    if (!studentRow) {
      return NextResponse.json({
        ok: true,
        configured: true,
        upcomingExams: [],
        recentResults: [],
      });
    }

    const cbtDb = createCbtSupabaseAdminClient();
    const [
      { data: config },
      { data: exams },
      { data: attempts },
      { data: subjects },
      kkmCtx,
    ] = await Promise.all([
      cbtDb.from('cbt_config').select('show_exam_result').eq('id', 'default').maybeSingle(),
      studentRow.classroom_id
        ? cbtDb
            .from('cbt_exams')
            .select('*')
            .contains('classroom_ids', [studentRow.classroom_id])
            .in('status', ['ACTIVE', 'CLOSED'])
            .order('start_at', { ascending: false })
            .limit(20)
        : Promise.resolve({ data: [] }),
      cbtDb
        .from('cbt_attempts')
        .select('id, exam_id, status, final_score, submitted_at')
        .eq('student_id', studentRow.id)
        .order('submitted_at', { ascending: false })
        .limit(15),
      mainDb.from('subjects').select('id, name'),
      loadCbtKkmContext(mainDb),
    ]);

    const subjectMap = new Map((subjects || []).map((s) => [s.id as string, s.name as string]));
    const attemptByExam = new Map((attempts || []).map((a) => [a.exam_id as string, a]));
    const globalShowResult = config?.show_exam_result ?? true;
    const nowMs = Date.now();

    const eligibleExams = (exams || []).filter((ex) => {
      const targetIds = (ex as Record<string, unknown>).target_student_ids;
      if (Array.isArray(targetIds) && targetIds.length > 0) {
        return targetIds.includes(studentRow!.id);
      }
      return true;
    });

    const upcomingExams = eligibleExams
      .filter((ex) => {
        const att = attemptByExam.get(ex.id as string);
        const endMs = new Date(ex.end_at as string).getTime();
        return ex.status === 'ACTIVE' && nowMs <= endMs && att?.status !== 'SUBMITTED' && att?.status !== 'GRADED';
      })
      .slice(0, 5)
      .map((ex) => ({
        id: ex.id as string,
        title: ex.title as string,
        subject_name: subjectMap.get(ex.subject_id as string) || 'Mata Pelajaran',
        start_at: ex.start_at as string,
        end_at: ex.end_at as string,
        duration_minutes: Number(ex.duration_minutes) || 60,
      }));

    const examMap = new Map(eligibleExams.map((e) => [e.id as string, e]));
    const recentResults = (attempts || [])
      .filter((a) => a.status === 'SUBMITTED' || a.status === 'GRADED')
      .map((a) => {
        const ex = examMap.get(a.exam_id as string);
        if (!ex) return null;
        const canView = globalShowResult && Boolean(ex.show_result_to_student);
        const kkm = resolveKkmFromContext(kkmCtx, {
          subjectId: ex.subject_id as string,
          classroomIds: studentRow!.classroom_id ? [studentRow!.classroom_id] : [],
          fallback: Number(ex.passing_grade ?? 75),
        });
        return {
          attempt_id: a.id as string,
          exam_title: ex.title as string,
          subject_name: subjectMap.get(ex.subject_id as string) || 'Mata Pelajaran',
          submitted_at: a.submitted_at as string | null,
          final_score: canView ? Number(a.final_score ?? 0) : null,
          kkm,
          passed: canView ? Number(a.final_score ?? 0) >= kkm : null,
        };
      })
      .filter((x): x is NonNullable<typeof x> => Boolean(x))
      .slice(0, 6);

    const avatarMeta = extractAvatarFromStudentRow(studentRow);
    const avatarUrl = avatarMeta.hasAvatar
      ? buildCbtParticipantAvatarUrl(studentRow.id, avatarMeta.version)
      : null;

    return NextResponse.json(
      {
        ok: true,
        configured: true,
        studentId: studentRow.id,
        studentName: studentRow.full_name,
        avatarUrl,
        upcomingExams,
        recentResults,
      },
      { headers: { 'Cache-Control': 'private, no-store' } }
    );
  } catch (err) {
    return apiErrorResponse(err, 'Gagal memuat ringkasan CBT.', 500, 'GET /api/cbt/parent-summary');
  }
}
