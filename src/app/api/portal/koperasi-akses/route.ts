import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireApiRoles, PERMISSIONS } from '@/lib/auth/api-guard';
import { createSupabaseAdminClient, isSupabaseAdminConfigured } from '@/lib/supabase/admin';
import {
  createKoperasiSupabaseAdminClient,
  isKoperasiSupabaseConfigured,
  resolveKoperasiDbError,
} from '@/lib/supabase/koperasi-admin';
import { getKoperasiConfig, saveKoperasiSettingsBatch } from '@/lib/koperasi/config';
import {
  evaluateKoperasiLoginAccess,
  KOPERASI_ALL_PERMISSIONS,
  KOPERASI_PERMISSION_MATRIX,
  KOPERASI_STAFF_ROLES,
  resolveEffectivePermissions,
} from '@/lib/koperasi/rbac';
import { syncKoperasiMemberFromDb1 } from '@/lib/koperasi/profile-sync';
import type { AppRole } from '@/types/database';

const VALID_APP_ROLES = new Set<AppRole>([
  'SUPERADMIN',
  'OPERATOR',
  'KEPALA_LEMBAGA',
  'WAKA_KESISWAAN',
  'WAKA_KURIKULUM',
  'WAKA_HUMAS',
  'WAKA_SARPRAS',
  'KEPALA_TU',
  'STAF_TU',
  'GURU',
  'WALI_KELAS',
  'GURU_WALI',
  'GURU_BK',
  'BENDAHARA',
  'BENDAHARA_KOMITE',
  'PENGELOLA_TABUNGAN',
  'PEMBINA_OSIM',
  'PEMBINA_EKSTRAKURIKULER',
  'PUSTAKAWAN',
  'SISWA',
  'ORANG_TUA',
  'ALUMNI',
  'UMUM',
]);

const UpdateGlobalPoliciesSchema = z.object({
  action: z.literal('UPDATE_GLOBAL_POLICIES'),
  policies: z.object({
    SISWA: z.boolean(),
    GTK: z.boolean(),
    ORANG_TUA: z.boolean(),
    ALUMNI: z.boolean(),
    UMUM: z.boolean(),
  }),
});

const UpdateUserAccessSchema = z.object({
  action: z.literal('UPDATE_USER_ACCESS'),
  userId: z.string().uuid('ID akun tidak valid.'),
  accessOverride: z.enum(['DEFAULT', 'ALLOW', 'DENY']),
  staffRole: z.enum(['Super_Admin', 'Admin', 'Bendahara', 'Operator']).nullable(),
  customPermissions: z.array(z.string()).max(30).default([]),
});

const PostPayloadSchema = z.discriminatedUnion('action', [
  UpdateGlobalPoliciesSchema,
  UpdateUserAccessSchema,
]);

function jsonNoStore(body: unknown, init?: { status?: number }) {
  const res = NextResponse.json(body, init);
  res.headers.set('Cache-Control', 'no-store, private');
  return res;
}

function parsePositiveInt(raw: string | null, fallback: number, min: number, max: number): number {
  if (!raw) return fallback;
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.max(min, Math.min(max, parsed));
}

function sanitizeSearchQuery(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[%_,()\\*'"`]/g, '')
    .slice(0, 80);
}

export async function GET(request: Request) {
  const guard = await requireApiRoles(PERMISSIONS.KOPERASI_PORTAL_ACCESS_MANAGE);
  if (guard.errorResponse) {
    guard.errorResponse.headers.set('Cache-Control', 'no-store, private');
    return guard.errorResponse;
  }

  if (!isSupabaseAdminConfigured()) {
    return jsonNoStore({ error: 'Database utama belum dikonfigurasi.' }, { status: 503 });
  }

  const actorIsSuperadmin =
    guard.session.primaryRole === 'SUPERADMIN' || guard.session.roles.includes('SUPERADMIN');
  const db5Configured = isKoperasiSupabaseConfigured();
  const { searchParams } = new URL(request.url);
  const q = sanitizeSearchQuery(searchParams.get('q') || '');
  const rawRoleFilter = (searchParams.get('role') || '').trim().toUpperCase();
  const roleFilter =
    rawRoleFilter && rawRoleFilter !== 'ALL' && VALID_APP_ROLES.has(rawRoleFilter as AppRole)
      ? rawRoleFilter
      : '';
  const page = parsePositiveInt(searchParams.get('page'), 1, 1, 500);
  const pageSize = parsePositiveInt(searchParams.get('pageSize'), 50, 10, 100);
  const rangeFrom = (page - 1) * pageSize;
  const rangeTo = rangeFrom + pageSize - 1;

  const db1 = createSupabaseAdminClient();
  let profilesQuery = db1
    .from('profiles')
    .select('id, full_name, email, phone, primary_role, is_active, account_status', {
      count: 'exact',
    })
    .order('full_name', { ascending: true })
    .range(rangeFrom, rangeTo);

  if (roleFilter) {
    profilesQuery = profilesQuery.eq('primary_role', roleFilter);
  }
  if (q) {
    profilesQuery = profilesQuery.or(`full_name.ilike.%${q}%,email.ilike.%${q}%`);
  }

  const { data: db1Users, error: db1Err, count: totalCount } = await profilesQuery;
  if (db1Err) {
    console.error('[portal/koperasi-akses GET] db1 error:', db1Err);
    return jsonNoStore(
      { error: 'Gagal memuat daftar akun dari database utama.' },
      { status: 500 }
    );
  }

  const safeUsers = db1Users || [];
  const userIds = safeUsers.map((u) => String(u.id));
  const total = typeof totalCount === 'number' ? totalCount : safeUsers.length;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));

  // Ambil role tambahan dari DB-1 agar evaluasi akses konsisten dengan portal-sso
  const [{ data: extraRoleRows }, config] = await Promise.all([
    userIds.length > 0
      ? db1.from('user_roles').select('user_id, role').in('user_id', userIds)
      : Promise.resolve({ data: [] as { user_id: string; role: string }[] }),
    getKoperasiConfig(),
  ]);

  const extraRolesMap = new Map<string, string[]>();
  for (const row of extraRoleRows || []) {
    const uid = String(row.user_id);
    const list = extraRolesMap.get(uid) || [];
    if (row.role) list.push(String(row.role));
    extraRolesMap.set(uid, list);
  }

  if (!db5Configured) {
    return jsonNoStore({
      db5Configured: false,
      canAssignSuperAdmin: actorIsSuperadmin,
      currentUserId: guard.session.userId,
      globalPolicies: config.global_role_policies,
      pagination: { page, pageSize, total, totalPages },
      users: safeUsers.map((u) => {
        const uid = String(u.id);
        const primaryRole = String(u.primary_role || 'UMUM');
        const simmsRoles = extraRolesMap.get(uid) || [];
        const accessEval = evaluateKoperasiLoginAccess({
          simmsPrimaryRole: primaryRole,
          simmsRoles,
          globalPolicies: config.global_role_policies,
          memberRecord: null,
        });
        return {
          userId: uid,
          fullName: String(u.full_name || '-'),
          email: String(u.email || '-'),
          phone: String(u.phone || ''),
          primaryRole,
          isActive: Boolean(u.is_active),
          accountStatus: String(u.account_status || 'AKTIF'),
          memberCode: null,
          koperasiStatus: null,
          accessOverride: 'DEFAULT',
          staffRole: null,
          customPermissions: [],
          effectiveAllowed: accessEval.allowed,
          effectiveReason: accessEval.reason || null,
        };
      }),
      logs: [],
      permissionCatalog: KOPERASI_ALL_PERMISSIONS,
      permissionMatrix: KOPERASI_PERMISSION_MATRIX,
      staffRoles: KOPERASI_STAFF_ROLES,
    });
  }

  try {
    const db5 = createKoperasiSupabaseAdminClient();

    const [{ data: kopMembers, error: memErr }, { data: logs, error: logsErr }] = await Promise.all([
      userIds.length > 0
        ? db5
            .from('koperasi_members')
            .select(
              'id, user_id, member_code, status, access_override, staff_role, custom_permissions, deleted_at'
            )
            .in('user_id', userIds)
        : Promise.resolve({ data: [], error: null }),
      db5
        .from('koperasi_activity_logs')
        .select('id, actor_name, action, target_type, target_id, payload, created_at')
        .in('action', ['UBAH_AKSES_KOPERASI', 'UBAH_KEBIJAKAN_GLOBAL_KOPERASI', 'UBAH_ROLE'])
        .order('created_at', { ascending: false })
        .limit(30),
    ]);

    if (memErr) {
      const resolved = resolveKoperasiDbError(memErr, 'Gagal memuat data akses Koperasi (DB-5).');
      return jsonNoStore({ error: resolved.message }, { status: resolved.status });
    }
    if (logsErr) {
      console.error('[portal/koperasi-akses GET] logs query error:', logsErr);
    }

    const memberMap = new Map((kopMembers || []).map((m) => [String(m.user_id), m]));

    const users = safeUsers.map((u) => {
      const uid = String(u.id);
      const primaryRole = String(u.primary_role || 'UMUM');
      const simmsRoles = extraRolesMap.get(uid) || [];
      const m = memberMap.get(uid);
      const accessEval = evaluateKoperasiLoginAccess({
        simmsPrimaryRole: primaryRole,
        simmsRoles,
        globalPolicies: config.global_role_policies,
        memberRecord: m
          ? {
              access_override: m.access_override,
              staff_role: m.staff_role,
              status: m.status,
              deleted_at: m.deleted_at,
            }
          : null,
      });

      return {
        userId: uid,
        fullName: String(u.full_name || '-'),
        email: String(u.email || '-'),
        phone: String(u.phone || ''),
        primaryRole,
        isActive: Boolean(u.is_active),
        accountStatus: String(u.account_status || 'AKTIF'),
        memberCode: m ? String(m.member_code) : null,
        koperasiStatus: m ? String(m.status) : null,
        accessOverride: m ? String(m.access_override) : 'DEFAULT',
        staffRole: m?.staff_role || null,
        customPermissions: Array.isArray(m?.custom_permissions) ? m.custom_permissions : [],
        effectiveAllowed: accessEval.allowed,
        effectiveReason: accessEval.reason || null,
      };
    });

    return jsonNoStore({
      db5Configured: true,
      canAssignSuperAdmin: actorIsSuperadmin,
      currentUserId: guard.session.userId,
      globalPolicies: config.global_role_policies,
      pagination: { page, pageSize, total, totalPages },
      users,
      logs: logs || [],
      permissionCatalog: KOPERASI_ALL_PERMISSIONS,
      permissionMatrix: KOPERASI_PERMISSION_MATRIX,
      staffRoles: KOPERASI_STAFF_ROLES,
    });
  } catch (err) {
    console.error('[portal/koperasi-akses GET] error:', err);
    return jsonNoStore({ error: 'Gagal memuat data kontrol akses Koperasi.' }, { status: 500 });
  }
}

export async function POST(request: Request) {
  const guard = await requireApiRoles(PERMISSIONS.KOPERASI_PORTAL_ACCESS_MANAGE);
  if (guard.errorResponse) {
    guard.errorResponse.headers.set('Cache-Control', 'no-store, private');
    return guard.errorResponse;
  }

  if (!isKoperasiSupabaseConfigured()) {
    return jsonNoStore(
      { error: 'Database Koperasi (DB-5) belum dikonfigurasi pada server.' },
      { status: 503 }
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonNoStore({ error: 'Payload tidak valid.' }, { status: 400 });
  }

  const parsed = PostPayloadSchema.safeParse(body);
  if (!parsed.success) {
    return jsonNoStore(
      { error: parsed.error.issues[0]?.message || 'Data perubahan akses tidak valid.' },
      { status: 400 }
    );
  }

  const db5 = createKoperasiSupabaseAdminClient();

  if (parsed.data.action === 'UPDATE_GLOBAL_POLICIES') {
    try {
      await saveKoperasiSettingsBatch(
        { global_role_policies: JSON.stringify(parsed.data.policies) },
        guard.session.userId
      );

      const { error: logErr } = await db5.from('koperasi_activity_logs').insert({
        actor_user_id: guard.session.userId,
        actor_name: guard.session.fullName,
        action: 'UBAH_KEBIJAKAN_GLOBAL_KOPERASI',
        target_type: 'SETTINGS',
        target_id: 'global_role_policies',
        payload: parsed.data.policies,
      });
      if (logErr) {
        console.error('[portal/koperasi-akses POST] audit log error:', logErr);
      }

      return jsonNoStore({
        ok: true,
        message: 'Kebijakan akses global Modul Koperasi berhasil diperbarui.',
      });
    } catch (err) {
      const resolved = resolveKoperasiDbError(
        err as { code?: string; message?: string },
        'Gagal menyimpan kebijakan global.'
      );
      return jsonNoStore({ error: resolved.message }, { status: resolved.status });
    }
  }

  const { userId, accessOverride, staffRole, customPermissions } = parsed.data;
  const actorIsSuperadmin =
    guard.session.primaryRole === 'SUPERADMIN' || guard.session.roles.includes('SUPERADMIN');

  // Cegah self-lockout oleh admin yang sedang login
  if (userId === guard.session.userId && accessOverride === 'DENY') {
    return jsonNoStore(
      { error: 'Anda tidak dapat memblokir akses Koperasi untuk akun Anda sendiri.' },
      { status: 400 }
    );
  }

  if (!isSupabaseAdminConfigured()) {
    return jsonNoStore({ error: 'Database utama belum dikonfigurasi.' }, { status: 503 });
  }

  // Validasi RBAC: cegah privilege escalation oleh non-SUPERADMIN
  const db1 = createSupabaseAdminClient();
  const [{ data: targetProfile }, { data: targetExtraRoles }, { data: existingKopMember }] =
    await Promise.all([
      db1.from('profiles').select('id, primary_role').eq('id', userId).maybeSingle(),
      db1.from('user_roles').select('role').eq('user_id', userId),
      db5
        .from('koperasi_members')
        .select('id, staff_role')
        .eq('user_id', userId)
        .maybeSingle(),
    ]);

  if (!targetProfile) {
    return jsonNoStore({ error: 'Akun tidak ditemukan pada database utama.' }, { status: 404 });
  }

  const targetIsSuperadmin =
    String(targetProfile.primary_role || '').toUpperCase() === 'SUPERADMIN' ||
    (targetExtraRoles || []).some((r) => String(r.role || '').toUpperCase() === 'SUPERADMIN');

  if (!actorIsSuperadmin) {
    if (targetIsSuperadmin) {
      return jsonNoStore(
        { error: 'Hanya SUPERADMIN yang dapat mengubah pengaturan akses akun SUPERADMIN.' },
        { status: 403 }
      );
    }
    if (staffRole === 'Super_Admin' || existingKopMember?.staff_role === 'Super_Admin') {
      return jsonNoStore(
        { error: 'Hanya SUPERADMIN yang dapat menetapkan atau mencabut peran Super Admin Koperasi.' },
        { status: 403 }
      );
    }
  }

  const validCustomPerms = resolveEffectivePermissions(null, customPermissions);

  try {
    // Pastikan record koperasi_members ada (sinkron dari DB-1)
    const member = await syncKoperasiMemberFromDb1(userId, { createIfMissing: true });
    if (!member) {
      return jsonNoStore({ error: 'Akun tidak ditemukan pada database utama.' }, { status: 404 });
    }

    const { error: updErr } = await db5
      .from('koperasi_members')
      .update({
        access_override: accessOverride,
        staff_role: staffRole,
        custom_permissions: validCustomPerms,
        deleted_at: null,
        updated_at: new Date().toISOString(),
      })
      .eq('id', member.id);

    if (updErr) {
      const resolved = resolveKoperasiDbError(updErr, 'Gagal memperbarui hak akses akun.');
      return jsonNoStore({ error: resolved.message }, { status: resolved.status });
    }

    const { error: logErr } = await db5.from('koperasi_activity_logs').insert({
      actor_user_id: guard.session.userId,
      actor_name: guard.session.fullName,
      action: 'UBAH_AKSES_KOPERASI',
      target_type: 'MEMBER',
      target_id: member.id,
      payload: {
        userId,
        fullName: member.full_name,
        email: member.email,
        accessOverride,
        staffRole,
        customPermissions: validCustomPerms,
      },
    });
    if (logErr) {
      console.error('[portal/koperasi-akses POST] audit log error:', logErr);
    }

    return jsonNoStore({
      ok: true,
      message: `Hak akses Koperasi untuk ${member.full_name} berhasil diperbarui.`,
    });
  } catch (err) {
    console.error('[portal/koperasi-akses POST] error:', err);
    return jsonNoStore({ error: 'Gagal menyimpan pengaturan akses akun.' }, { status: 500 });
  }
}
