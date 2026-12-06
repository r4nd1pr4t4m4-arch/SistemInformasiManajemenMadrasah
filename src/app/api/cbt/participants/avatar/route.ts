import { NextRequest, NextResponse } from 'next/server';
import { createSupabaseAdminClient, isSupabaseAdminConfigured } from '@/lib/supabase/admin';
import { getCurrentUserWithRoles, hasAnyRole } from '@/lib/auth/session';
import { PERMISSIONS } from '@/lib/auth/rbac';
import { UUID_REGEX } from '@/lib/storage/safe-file-proxy';
import {
  buildAvatarImageResponse,
  resolveStudentAvatarSource,
} from '@/lib/cbt/avatar-server';

/**
 * GET /api/cbt/participants/avatar?studentId=<uuid>
 * Menyajikan foto profil siswa sebagai binary image ter-cache untuk:
 * - Cetak massal Kartu Peserta CBT (/portal/cbt/peserta)
 * - Kartu Ujian & Widget CBT di Portal Siswa / Orang Tua
 */
export async function GET(request: NextRequest) {
  const session = await getCurrentUserWithRoles();
  if (!session) {
    return NextResponse.json({ error: 'Silakan login terlebih dahulu.' }, { status: 401 });
  }

  const studentId = request.nextUrl.searchParams.get('studentId')?.trim() || '';
  if (!UUID_REGEX.test(studentId)) {
    return NextResponse.json({ error: 'Parameter studentId tidak valid.' }, { status: 400 });
  }

  if (!isSupabaseAdminConfigured()) {
    return new NextResponse(null, { status: 404 });
  }

  const mainDb = createSupabaseAdminClient();
  const isCbtStaff =
    hasAnyRole(session, PERMISSIONS.CBT_ADMIN_MANAGE) ||
    hasAnyRole(session, PERMISSIONS.CBT_PESERTA_MANAGE) ||
    hasAnyRole(session, PERMISSIONS.CBT_MONITOR_VIEW) ||
    hasAnyRole(session, PERMISSIONS.CBT_DASHBOARD_VIEW);

  if (!isCbtStaff) {
    let allowed = false;

    if (session.roles.includes('SISWA')) {
      const { data: ownStudent } = await mainDb
        .from('students')
        .select('id')
        .eq('id', studentId)
        .eq('profile_id', session.userId)
        .maybeSingle();
      if (ownStudent) allowed = true;
    }

    if (!allowed && session.roles.includes('ORANG_TUA')) {
      const { data: ownGuardian } = await mainDb
        .from('student_guardians')
        .select('id')
        .eq('student_id', studentId)
        .eq('profile_id', session.userId)
        .eq('is_active', true)
        .limit(1)
        .maybeSingle();
      if (ownGuardian) allowed = true;
    }

    if (!allowed) {
      return NextResponse.json(
        { error: 'Anda tidak memiliki izin mengakses foto profil siswa ini.' },
        { status: 403 }
      );
    }
  }

  try {
    const avatar = await resolveStudentAvatarSource(mainDb, studentId);
    return await buildAvatarImageResponse(avatar.rawUrl, request.url);
  } catch {
    return new NextResponse(null, { status: 404 });
  }
}
