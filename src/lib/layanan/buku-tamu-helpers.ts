import crypto from 'node:crypto';
import { createSupabaseAdminClient, isSupabaseAdminConfigured } from '@/lib/supabase/admin';
import { createLayananSupabaseAdminClient } from '@/lib/supabase/layanan-admin';
import { uploadBufferToR2, isR2Configured } from '@/lib/storage/r2';
import {
  DEFAULT_SERVICE_HOURS,
  type BukuTamuClosedDate,
  type BukuTamuSettings,
} from './types';

export const MAX_SIGNATURE_BYTES = 512 * 1024; // 512 KB

export async function getBukuTamuSettingsRow(): Promise<BukuTamuSettings> {
  const db = createLayananSupabaseAdminClient();
  const { data } = await db
    .from('buku_tamu_settings')
    .select('*')
    .eq('id', 1)
    .maybeSingle();

  if (data) {
    return data as BukuTamuSettings;
  }

  return {
    id: 1,
    service_hours_json: DEFAULT_SERVICE_HOURS,
    service_info_text:
      'Layanan penerimaan tamu madrasah dibuka sesuai jam operasional. Silakan isi buku tamu digital ini sebelum menemui petugas atau GTK tujuan.',
    guest_rules_text:
      '1. Berpakaian rapi, sopan, dan menjaga ketertiban lingkungan madrasah.\n2. Mengisi Buku Tamu Digital dengan data yang benar serta membubuhkan tanda tangan.\n3. Menunggu konfirmasi dari Guru Piket sebelum menuju ruangan tujuan.\n4. Melakukan Check-Out setelah selesai berkunjung.',
    show_public_feedback: true,
    updated_by: null,
    updated_at: new Date().toISOString(),
  };
}

export async function getBukuTamuClosedDates(): Promise<BukuTamuClosedDate[]> {
  const db = createLayananSupabaseAdminClient();
  const { data } = await db
    .from('buku_tamu_closed_dates')
    .select('*')
    .order('start_date', { ascending: false });
  return (data || []) as BukuTamuClosedDate[];
}

/**
 * Daftar GTK aktif (HANYA profile_id & full_name — tanpa jabatan, NIP, email, no HP, atau status kehadiran)
 * demi menjaga privasi GTK pada form publik.
 */
export async function getPublicActiveGtkNames(): Promise<Array<{ id: string; full_name: string }>> {
  if (!isSupabaseAdminConfigured()) return [];
  const mainDb = createSupabaseAdminClient();

  const { data: rows } = await mainDb
    .from('teachers_staff')
    .select('profile_id, profiles!inner(id, full_name, is_active, account_status)')
    .eq('profiles.is_active', true);

  const unique = new Map<string, string>();
  for (const row of rows || []) {
    const profRaw = (row as { profiles?: unknown }).profiles;
    const prof = Array.isArray(profRaw) ? profRaw[0] : profRaw;
    const p = prof as { id?: string; full_name?: string; account_status?: string | null } | null;
    if (!p?.id || !p.full_name) continue;
    if (p.account_status && p.account_status !== 'AKTIF') continue;
    unique.set(p.id, p.full_name.trim());
  }

  return Array.from(unique.entries())
    .map(([id, full_name]) => ({ id, full_name }))
    .sort((a, b) => a.full_name.localeCompare(b.full_name, 'id'));
}

export async function resolveGtkNameByProfileId(profileId: string | null | undefined): Promise<string | null> {
  if (!profileId || !isSupabaseAdminConfigured()) return null;
  const mainDb = createSupabaseAdminClient();
  const { data } = await mainDb
    .from('profiles')
    .select('full_name')
    .eq('id', profileId)
    .maybeSingle();
  return data?.full_name ? String(data.full_name).trim() : null;
}

export async function uploadSignatureDataUrlToR2(dataUrl: string): Promise<string> {
  if (!isR2Configured()) {
    throw new Error('Penyimpanan R2 utama belum dikonfigurasi untuk menyimpan tanda tangan.');
  }

  const trimmed = String(dataUrl || '').trim();
  const match = /^data:image\/(png|webp|jpeg);base64,([A-Za-z0-9+/=]+)$/.exec(trimmed);
  if (!match) {
    throw new Error('Format tanda tangan digital tidak valid (harus berupa gambar PNG).');
  }

  const ext = match[1] === 'jpeg' ? 'jpg' : match[1];
  const contentType = `image/${match[1]}`;
  const buffer = Buffer.from(match[2], 'base64');

  if (buffer.length < 150) {
    throw new Error('Tanda tangan digital terlalu kosong. Silakan bubuhkan tanda tangan Anda.');
  }
  if (buffer.length > MAX_SIGNATURE_BYTES) {
    throw new Error('Ukuran gambar tanda tangan melebihi batas maksimum (512 KB).');
  }

  const fileName = `ttd-${crypto.randomUUID()}.${ext}`;
  const uploaded = await uploadBufferToR2({
    folder: 'buku-tamu-ttd',
    fileName,
    contentType,
    body: buffer,
  });

  return uploaded.objectKey;
}

export async function logBukuTamuAudit(params: {
  visitId?: string | null;
  visitCodeSnapshot?: string | null;
  action: string;
  actorUserId?: string | null;
  actorName?: string | null;
  details?: Record<string, unknown>;
}): Promise<void> {
  try {
    const db = createLayananSupabaseAdminClient();
    await db.from('buku_tamu_audit_logs').insert({
      visit_id: params.visitId || null,
      visit_code_snapshot: params.visitCodeSnapshot || null,
      action: params.action,
      actor_user_id: params.actorUserId || null,
      actor_name: params.actorName || null,
      details_json: params.details || {},
    });
  } catch {
    // Non-blocking audit log
  }
}
