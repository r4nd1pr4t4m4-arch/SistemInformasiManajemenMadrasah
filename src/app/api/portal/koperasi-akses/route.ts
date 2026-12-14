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
  KOPERASI_STAFF_ROLES,
  resolveEffectivePermissions,
} from '@/lib/koperasi/rbac';
import { syncKoperasiMemberFromDb1 } from '@/lib/koperasi/profile-sync';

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

export async function GET(request: Request) {
  const guard = await requireApiRoles(PERMISSIONS.KOPERASI_PORTAL_ACCESS_MANAGE);
  if (guard.errorResponse) return guard.errorResponse;

  if (!isSupabaseAdminConfigured()) {
    return NextResponse.json({ error: 'Database utama belum dikonfigurasi.' }, { status: 503 });
  }

  const db5Configured = isKoperasiSupabaseConfigured();
  const { searchParams } = new URL(request.url);
  const rawQ = (searchParams.get('q') || '').trim().toLowerCase();
  const q = rawQ.replace(/[,()\\]/g, '').slice(0, 80);
  const roleFilter = (searchParams.get('role') || '').trim().toUpperCase();

  const db1 = createSupabaseAdminClient();
  let profilesQuery = db1
    .from('profiles')
    .select('id, full_name, email, phone, primary_role, is_active, account_status')
    .order('full_name', { ascending: true })
    .limit(150);

  if (roleFilter && roleFilter !== 'ALL') {
    profilesQuery = profilesQuery.eq('primary_role', roleFilter);
  }
  if (q) {
    profilesQuery = profilesQuery.or(`full_name.ilike.%${q}%,email.ilike.%${q}%`);
  }

  const { data: db1Users, error: db1Err } = await profilesQuery;
  if (db1Err) {
    return NextResponse.json({ error: 'Gagal memuat daftar akun dari database utama.' }, { status: 500 });
  }

  const config = await getKoperasiConfig();

  if (!db5Configured) {
    return NextResponse.json({
      db5Configured: false,
      globalPolicies: config.global_role_policies,
      users: (db1Users || []).map((u) => ({
        userId: u.id,
        fullName: u.full_name || '-',
        email: u.email || '-',
        phone: u.phone || '',
        primaryRole: u.primary_role || 'UMUM',
        isActive: Boolean(u.is_active),
        accountStatus: u.account_status || 'AKTIF',
        memberCode: null,
        koperasiStatus: null,
        accessOverride: 'DEFAULT',
        staffRole: null,
        customPermissions: [],
        effectiveAllowed: evaluateKoperasiLoginAccess({
          simmsPrimaryRole: String(u.primary_role || 'UMUM'),
          globalPolicies: config.global_role_policies,
          memberRecord: null,
        }).allowed,
      })),
      logs: [],
      permissionCatalog: KOPERASI_ALL_PERMISSIONS,
      staffRoles: KOPERASI_STAFF_ROLES,
    });
  }

  try {
    const db5 = createKoperasiSupabaseAdminClient();
    const userIds = (db1Users || []).map((u) => String(u.id));

    const [{ data: kopMembers, error: memErr }, { data: logs }] = await Promise.all([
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
      return NextResponse.json({ error: resolved.message }, { status: resolved.status });
    }

    const memberMap = new Map(
      (kopMembers || []).map((m) => [String(m.user_id), m])
    );

    const users = (db1Users || []).map((u) => {
      const m = memberMap.get(String(u.id));
      const accessEval = evaluateKoperasiLoginAccess({
        simmsPrimaryRole: String(u.primary_role || 'UMUM'),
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
        userId: String(u.id),
        fullName: String(u.full_name || '-'),
        email: String(u.email || '-'),
        phone: String(u.phone || ''),
        primaryRole: String(u.primary_role || 'UMUM'),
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

    return NextResponse.json({
      db5Configured: true,
      globalPolicies: config.global_role_policies,
      users,
      logs: logs || [],
      permissionCatalog: KOPERASI_ALL_PERMISSIONS,
      staffRoles: KOPERASI_STAFF_ROLES,
    });
  } catch (err) {
    console.error('[portal/koperasi-akses GET] error:', err);
    return NextResponse.json({ error: 'Gagal memuat data kontrol akses Koperasi.' }, { status: 500 });
  }
}

export async function POST(request: Request) {
  const guard = await requireApiRoles(PERMISSIONS.KOPERASI_PORTAL_ACCESS_MANAGE);
  if (guard.errorResponse) return guard.errorResponse;

  if (!isKoperasiSupabaseConfigured()) {
    return NextResponse.json(
      { error: 'Database Koperasi (DB-5) belum dikonfigurasi pada server.' },
      { status: 503 }
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Payload tidak valid.' }, { status: 400 });
  }

  const db5 = createKoperasiSupabaseAdminClient();

  if (typeof body === 'object' && body !== null && (body as { action?: string }).action === 'UPDATE_GLOBAL_POLICIES') {
    const parsed = UpdateGlobalPoliciesSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: 'Format kebijakan global tidak valid.' }, { status: 400 });
    }

    try {
      await saveKoperasiSettingsBatch(
        { global_role_policies: JSON.stringify(parsed.data.policies) },
        guard.session.userId
      );

      await db5.from('koperasi_activity_logs').insert({
        actor_user_id: guard.session.userId,
        actor_name: guard.session.fullName,
        action: 'UBAH_KEBIJAKAN_GLOBAL_KOPERASI',
        target_type: 'SETTINGS',
        target_id: 'global_role_policies',
        payload: parsed.data.policies,
      });

      return NextResponse.json({
        ok: true,
        message: 'Kebijakan akses global Modul Koperasi berhasil diperbarui.',
      });
    } catch (err) {
      const resolved = resolveKoperasiDbError(err as { code?: string; message?: string }, 'Gagal menyimpan kebijakan global.');
      return NextResponse.json({ error: resolved.message }, { status: resolved.status });
    }
  }

  const parsed = UpdateUserAccessSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || 'Data perubahan akses tidak valid.' },
      { status: 400 }
    );
  }

  const { userId, accessOverride, staffRole, customPermissions } = parsed.data;
  const validCustomPerms = resolveEffectivePermissions(null, customPermissions);

  try {
    // Pastikan record koperasi_members ada (sinkron dari DB-1)
    const member = await syncKoperasiMemberFromDb1(userId, { createIfMissing: true });
    if (!member) {
      return NextResponse.json({ error: 'Akun tidak ditemukan pada database utama.' }, { status: 404 });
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
      return NextResponse.json({ error: resolved.message }, { status: resolved.status });
    }

    await db5.from('koperasi_activity_logs').insert({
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

    return NextResponse.json({
      ok: true,
      message: `Hak akses Koperasi untuk ${member.full_name} berhasil diperbarui.`,
    });
  } catch (err) {
    console.error('[portal/koperasi-akses POST] error:', err);
    return NextResponse.json({ error: 'Gagal menyimpan pengaturan akses akun.' }, { status: 500 });
  }
}
