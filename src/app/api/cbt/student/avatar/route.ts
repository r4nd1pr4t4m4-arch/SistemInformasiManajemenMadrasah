import { NextRequest, NextResponse } from 'next/server';
import { createSupabaseAdminClient, isSupabaseAdminConfigured } from '@/lib/supabase/admin';
import { getCurrentCbtStudent } from '@/lib/cbt/session';
import {
  buildAvatarImageResponse,
  resolveStudentAvatarSource,
} from '@/lib/cbt/avatar-server';

/**
 * GET /api/cbt/student/avatar
 * Menyajikan foto profil siswa yang sedang login di sesi CBT sebagai binary image ter-cache,
 * sehingga payload JSON API CBT tetap ringan.
 */
export async function GET(request: NextRequest) {
  const student = await getCurrentCbtStudent();
  if (!student) {
    return NextResponse.json(
      { error: 'Sesi CBT siswa tidak valid atau telah berakhir.' },
      { status: 401 }
    );
  }

  if (!isSupabaseAdminConfigured()) {
    return new NextResponse(null, { status: 404 });
  }

  try {
    const mainDb = createSupabaseAdminClient();
    const avatar = await resolveStudentAvatarSource(mainDb, student.studentId);
    return await buildAvatarImageResponse(avatar.rawUrl, request.url);
  } catch {
    return new NextResponse(null, { status: 404 });
  }
}
