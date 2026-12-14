import crypto from 'node:crypto';
import { createSupabaseAdminClient, isSupabaseAdminConfigured } from '@/lib/supabase/admin';
import { createKoperasiSupabaseAdminClient, isKoperasiSupabaseConfigured } from '@/lib/supabase/koperasi-admin';
import { toPublicMediaProxyUrl } from '@/lib/storage/r2-url-helper';
import { mapSimmsRoleToMemberCategory } from './rbac';
import type { KoperasiMemberRecord } from './types';

function generateMemberCode(): string {
  const year = new Date().getFullYear();
  const suffix = crypto.randomBytes(3).toString('hex').toUpperCase();
  return `KOP-${year}-${suffix}`;
}

export interface Db1UserProfileSnapshot {
  userId: string;
  fullName: string;
  email: string;
  phone: string;
  primaryRole: string;
  roles: string[];
  classOrPosition: string;
  birthDate: string | null;
  avatarUrl: string | null;
  isActive: boolean;
  accountStatus: string;
}

export async function fetchDb1ProfileSnapshot(userId: string): Promise<Db1UserProfileSnapshot | null> {
  if (!isSupabaseAdminConfigured()) return null;
  const db1 = createSupabaseAdminClient();

  const [{ data: profile }, { data: extraRoles }, { data: student }, { data: teacher }] =
    await Promise.all([
      db1
        .from('profiles')
        .select('id, full_name, email, phone, primary_role, avatar_url, is_active, account_status')
        .eq('id', userId)
        .maybeSingle(),
      db1.from('user_roles').select('role').eq('user_id', userId),
      db1
        .from('students')
        .select('id, birth_date, classroom:classrooms(name)')
        .eq('profile_id', userId)
        .maybeSingle(),
      db1
        .from('teachers_staff')
        .select('id, position, birth_date')
        .eq('profile_id', userId)
        .maybeSingle(),
    ]);

  if (!profile) return null;

  const primaryRole = String(profile.primary_role || 'UMUM');
  const roles = Array.from(
    new Set([primaryRole, ...(extraRoles || []).map((r) => String(r.role || ''))].filter(Boolean))
  );

  const rawAvatar = profile.avatar_url ? String(profile.avatar_url).trim() : '';
  const normalizedAvatar = rawAvatar ? toPublicMediaProxyUrl(rawAvatar) || rawAvatar : null;

  const classroomRel = student?.classroom as { name?: string } | { name?: string }[] | null | undefined;
  const classroomName = Array.isArray(classroomRel) ? classroomRel[0]?.name : classroomRel?.name;

  let classOrPosition = '-';
  if (classroomName) {
    classOrPosition = String(classroomName);
  } else if (teacher?.position) {
    classOrPosition = String(teacher.position);
  } else if (primaryRole !== 'UMUM') {
    classOrPosition = primaryRole.replace(/_/g, ' ');
  }

  const birthDate =
    (student?.birth_date ? String(student.birth_date) : null) ||
    (teacher?.birth_date ? String(teacher.birth_date) : null);

  return {
    userId: String(profile.id),
    fullName: String(profile.full_name || ''),
    email: String(profile.email || ''),
    phone: String(profile.phone || ''),
    primaryRole,
    roles,
    classOrPosition,
    birthDate,
    avatarUrl: normalizedAvatar,
    isActive: Boolean(profile.is_active),
    accountStatus: String(profile.account_status || 'AKTIF'),
  };
}

/**
 * Menyelaraskan profil anggota Koperasi di DB-5 dengan data terbaru DB-1.
 * - Non-UMUM: selalu menyinkronkan biodata & foto profil (avatar_source = 'DB1').
 * - UMUM: mempertahankan foto R2 Koperasi & biodata yang diedit di Koperasi, hanya melengkapi jika kosong.
 * - Jika belum ada record di DB-5 dan `createIfMissing = true`, otomatis membuat record anggota.
 */
export async function syncKoperasiMemberFromDb1(
  userId: string,
  options?: {
    createIfMissing?: boolean;
    initialStatus?: 'Aktif' | 'Pending';
    preloadedSnapshot?: Db1UserProfileSnapshot;
    preloadedExisting?: KoperasiMemberRecord | null;
  }
): Promise<KoperasiMemberRecord | null> {
  if (!isKoperasiSupabaseConfigured() || !isSupabaseAdminConfigured()) return null;

  const snap = options?.preloadedSnapshot ?? (await fetchDb1ProfileSnapshot(userId));
  if (!snap) return null;

  const db5 = createKoperasiSupabaseAdminClient();
  let existing: KoperasiMemberRecord | null;
  if (options && 'preloadedExisting' in options) {
    existing = options.preloadedExisting ?? null;
  } else {
    const { data } = await db5
      .from('koperasi_members')
      .select('*')
      .eq('user_id', userId)
      .maybeSingle();
    existing = (data as KoperasiMemberRecord | null) ?? null;
  }

  const isUmum = snap.primaryRole.toUpperCase() === 'UMUM';
  const now = new Date().toISOString();

  if (!existing) {
    if (!options?.createIfMissing) return null;

    const payload = {
      member_code: generateMemberCode(),
      user_id: userId,
      simms_primary_role: snap.primaryRole,
      member_category: mapSimmsRoleToMemberCategory(snap.primaryRole),
      status: options.initialStatus || 'Aktif',
      full_name: snap.fullName,
      email: snap.email,
      phone: snap.phone,
      class_or_position: snap.classOrPosition,
      birth_date: snap.birthDate,
      avatar_url: snap.avatarUrl,
      avatar_source: 'DB1' as const,
      updated_at: now,
    };

    const { data: created, error } = await db5
      .from('koperasi_members')
      .insert(payload)
      .select('*')
      .single();

    if (error || !created) {
      throw error || new Error('Gagal membuat profil anggota Koperasi.');
    }
    return created as KoperasiMemberRecord;
  }

  // Untuk non-UMUM, sinkronkan penuh dari DB-1 termasuk foto profil
  const patch: Record<string, unknown> = {
    simms_primary_role: snap.primaryRole,
    email: snap.email || existing.email,
    updated_at: now,
  };

  if (!isUmum) {
    patch.member_category = mapSimmsRoleToMemberCategory(snap.primaryRole);
    patch.full_name = snap.fullName || existing.full_name;
    patch.phone = snap.phone || existing.phone;
    patch.class_or_position = snap.classOrPosition || existing.class_or_position;
    if (snap.birthDate) {
      patch.birth_date = snap.birthDate;
    }
    patch.avatar_url = snap.avatarUrl;
    patch.avatar_source = 'DB1';
  }

  const { data: updated, error } = await db5
    .from('koperasi_members')
    .update(patch)
    .eq('id', existing.id)
    .select('*')
    .single();

  if (error || !updated) {
    return existing as KoperasiMemberRecord;
  }
  return updated as KoperasiMemberRecord;
}
