import { NextResponse } from 'next/server';
import { getCurrentUserWithRoles } from '@/lib/auth/session';
import { createKoperasiSupabaseAdminClient, isKoperasiSupabaseConfigured } from '@/lib/supabase/koperasi-admin';
import { getKoperasiConfig } from '@/lib/koperasi/config';
import { evaluateKoperasiLoginAccess } from '@/lib/koperasi/rbac';
import { syncKoperasiMemberFromDb1 } from '@/lib/koperasi/profile-sync';
import { setKoperasiSessionCookie } from '@/lib/koperasi/session';

/**
 * SSO pintasan dari Portal Utama SIMMS → Dashboard Koperasi.
 * Memverifikasi sesi Portal aktif + hak akses Koperasi, lalu menerbitkan cookie koperasi_session.
 */
function redirectNoStore(target: URL): NextResponse {
  const res = NextResponse.redirect(target);
  res.headers.set('Cache-Control', 'private, no-store');
  return res;
}

export async function GET(request: Request) {
  const url = new URL(request.url);
  if (!isKoperasiSupabaseConfigured()) {
    return redirectNoStore(new URL('/koperasi/login?err=db_unconfigured', url.origin));
  }

  const portalSession = await getCurrentUserWithRoles();
  if (!portalSession) {
    return redirectNoStore(new URL('/koperasi/login', url.origin));
  }

  try {
    const db5 = createKoperasiSupabaseAdminClient();
    const [config, { data: existingMember }] = await Promise.all([
      getKoperasiConfig(),
      db5
        .from('koperasi_members')
        .select('id, access_override, staff_role, status, deleted_at')
        .eq('user_id', portalSession.userId)
        .maybeSingle(),
    ]);

    const access = evaluateKoperasiLoginAccess({
      simmsPrimaryRole: portalSession.primaryRole,
      simmsRoles: portalSession.roles,
      globalPolicies: config.global_role_policies,
      memberRecord: existingMember
        ? {
            access_override: existingMember.access_override,
            staff_role: existingMember.staff_role,
            status: existingMember.status,
            deleted_at: existingMember.deleted_at,
          }
        : null,
    });

    if (!access.allowed) {
      return redirectNoStore(new URL('/koperasi/login?err=forbidden', url.origin));
    }

    const syncedMember = await syncKoperasiMemberFromDb1(portalSession.userId, {
      createIfMissing: true,
    });
    if (!syncedMember) {
      return redirectNoStore(new URL('/koperasi/login?err=sync_failed', url.origin));
    }

    const res = redirectNoStore(new URL('/koperasi/dashboard', url.origin));
    return setKoperasiSessionCookie(res, {
      userId: portalSession.userId,
      memberId: syncedMember.id,
    });
  } catch {
    return redirectNoStore(new URL('/koperasi/login?err=server_error', url.origin));
  }
}
