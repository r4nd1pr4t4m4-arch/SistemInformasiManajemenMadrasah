import { NextResponse } from 'next/server';
import { apiErrorResponse } from '@/lib/security/api-error';
import { CBT_SESSION_COOKIE, getCurrentCbtStudent } from '@/lib/cbt/session';
import { resolveStudentExamCardForTerm } from '@/lib/cbt/exam-card-access';

const NO_STORE_HEADERS = {
  'Cache-Control': 'no-store, private',
  Pragma: 'no-cache',
};

/**
 * GET /api/cbt/student/exam-card — Mengambil Kartu Peserta Ujian CBT siswa aktif
 * untuk ditampilkan di dalam modal pada halaman /cbt (terikat TA & semester aktif serta izin admin).
 */
export async function GET() {
  const student = await getCurrentCbtStudent();
  if (!student) {
    const res = NextResponse.json(
      { error: 'Sesi CBT siswa tidak valid.' },
      { status: 401, headers: NO_STORE_HEADERS }
    );
    res.cookies.set(CBT_SESSION_COOKIE, '', {
      httpOnly: true,
      sameSite: 'lax',
      secure: process.env.NODE_ENV === 'production',
      path: '/',
      maxAge: 0,
    });
    return res;
  }

  try {
    const result = await resolveStudentExamCardForTerm(student.studentId, {
      avatarScope: 'cbt',
    });
    return NextResponse.json(
      {
        ok: true,
        ...result,
      },
      { headers: NO_STORE_HEADERS }
    );
  } catch (err) {
    const res = apiErrorResponse(
      err,
      'Gagal memuat kartu ujian peserta CBT.',
      500,
      'GET /api/cbt/student/exam-card'
    );
    res.headers.set('Cache-Control', 'no-store, private');
    res.headers.set('Pragma', 'no-cache');
    return res;
  }
}
