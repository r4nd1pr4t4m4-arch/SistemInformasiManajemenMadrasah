import { NextResponse } from 'next/server';
import { apiErrorResponse } from '@/lib/security/api-error';
import { getCurrentCbtStudent } from '@/lib/cbt/session';
import { resolveStudentExamCardForTerm } from '@/lib/cbt/exam-card-access';

/**
 * GET /api/cbt/student/exam-card — Mengambil Kartu Peserta Ujian CBT siswa aktif
 * untuk ditampilkan di dalam modal pada halaman /cbt (terikat TA & semester aktif serta izin admin).
 */
export async function GET() {
  const student = await getCurrentCbtStudent();
  if (!student) {
    return NextResponse.json({ error: 'Sesi CBT siswa tidak valid.' }, { status: 401 });
  }

  try {
    const result = await resolveStudentExamCardForTerm(student.studentId, {
      avatarScope: 'cbt',
    });
    return NextResponse.json({
      ok: true,
      ...result,
    });
  } catch (err) {
    return apiErrorResponse(
      err,
      'Gagal memuat kartu ujian peserta CBT.',
      500,
      'GET /api/cbt/student/exam-card'
    );
  }
}
