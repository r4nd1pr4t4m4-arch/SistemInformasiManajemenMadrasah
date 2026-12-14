import { cookies } from 'next/headers';
import { NextResponse } from 'next/server';
import { createKoperasiSupabaseAdminClient, isKoperasiSupabaseConfigured } from '@/lib/supabase/koperasi-admin';
import { getKoperasiConfig } from './config';
import { evaluateKoperasiLoginAccess, hasKoperasiPermission, resolveEffectivePermissions } from './rbac';
import { toKoperasiMediaProxyUrl } from '@/lib/storage/koperasi-r2';
import {
  KOPERASI_SESSION_COOKIE,
  KOPERASI_SESSION_TTL_SECONDS,
  signKoperasiSessionToken,
  verifyKoperasiSessionToken,
} from './token';
import type { KoperasiPermission, KoperasiSessionUser, KoperasiStaffRole } from './types';

export {
  KOPERASI_SESSION_COOKIE,
  KOPERASI_SESSION_TTL_SECONDS,
  signKoperasiSessionToken,
  verifyKoperasiSessionToken,
};

export function setKoperasiSessionCookie(
  res: NextResponse,
  payload: { userId: string; memberId: string }
): NextResponse {
  const token = signKoperasiSessionToken(payload);
  res.cookies.set(KOPERASI_SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: KOPERASI_SESSION_TTL_SECONDS,
  });
  return res;
}

export function clearKoperasiSessionCookie(res: NextResponse): NextResponse {
  res.cookies.set(KOPERASI_SESSION_COOKIE, '', {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: 0,
  });
  return res;
}

export async function getCurrentKoperasiSession(): Promise<KoperasiSessionUser | null> {
  if (!isKoperasiSupabaseConfigured()) return null;

  const cookieStore = await cookies();
  const raw = cookieStore.get(KOPERASI_SESSION_COOKIE)?.value;
  const parsed = verifyKoperasiSessionToken(raw);
  if (!parsed) return null;

  try {
    const db = createKoperasiSupabaseAdminClient();
    const [{ data: member }, config] = await Promise.all([
      db
        .from('koperasi_members')
        .select('*')
        .eq('id', parsed.mid)
        .eq('user_id', parsed.uid)
        .is('deleted_at', null)
        .maybeSingle(),
      getKoperasiConfig(),
    ]);

    if (!member) return null;

    const access = evaluateKoperasiLoginAccess({
      simmsPrimaryRole: String(member.simms_primary_role || 'UMUM'),
      globalPolicies: config.global_role_policies,
      memberRecord: {
        access_override: member.access_override,
        staff_role: member.staff_role,
        status: member.status,
        deleted_at: member.deleted_at,
      },
    });

    if (!access.allowed) return null;

    const staffRole = (member.staff_role || null) as KoperasiStaffRole | null;
    const permissions = resolveEffectivePermissions(
      staffRole,
      Array.isArray(member.custom_permissions) ? member.custom_permissions : []
    );

    const rawAvatar = member.avatar_url ? String(member.avatar_url) : null;
    const avatarUrl =
      rawAvatar && member.avatar_source === 'KOPERASI_R2'
        ? toKoperasiMediaProxyUrl(rawAvatar)
        : rawAvatar;

    return {
      memberId: String(member.id),
      memberCode: String(member.member_code),
      userId: String(member.user_id),
      simmsPrimaryRole: String(member.simms_primary_role || 'UMUM'),
      memberCategory: member.member_category,
      staffRole,
      permissions,
      isStaff: Boolean(staffRole) || permissions.length > 0,
      isUmum: String(member.simms_primary_role || 'UMUM').toUpperCase() === 'UMUM',
      fullName: String(member.full_name || ''),
      email: String(member.email || ''),
      phone: String(member.phone || ''),
      classOrPosition: String(member.class_or_position || '-'),
      birthDate: member.birth_date ? String(member.birth_date) : null,
      avatarUrl,
      avatarSource: member.avatar_source === 'KOPERASI_R2' ? 'KOPERASI_R2' : 'DB1',
      status: member.status,
      poinBalance: Number(member.poin_balance || 0),
      simpananPokok: Number(member.simpanan_pokok || 0),
      simpananWajib: Number(member.simpanan_wajib || 0),
      simpananSukarela: Number(member.simpanan_sukarela || 0),
      joinedAt: String(member.joined_at || member.created_at),
    };
  } catch {
    return null;
  }
}

export async function requireKoperasiApiSession(
  requiredPermission?: KoperasiPermission
): Promise<
  | { session: KoperasiSessionUser; errorResponse: null }
  | { session: null; errorResponse: NextResponse }
> {
  if (!isKoperasiSupabaseConfigured()) {
    return {
      session: null,
      errorResponse: NextResponse.json(
        { error: 'Database Koperasi (DB-5) belum dikonfigurasi pada server.' },
        { status: 503 }
      ),
    };
  }

  const session = await getCurrentKoperasiSession();
  if (!session) {
    return {
      session: null,
      errorResponse: NextResponse.json(
        { error: 'Sesi Koperasi tidak valid atau telah berakhir. Silakan login kembali.' },
        { status: 401 }
      ),
    };
  }

  if (requiredPermission && !hasKoperasiPermission(session.permissions, requiredPermission)) {
    return {
      session: null,
      errorResponse: NextResponse.json(
        { error: 'Anda tidak memiliki izin untuk mengakses fitur Koperasi ini.' },
        { status: 403 }
      ),
    };
  }

  return { session, errorResponse: null };
}
