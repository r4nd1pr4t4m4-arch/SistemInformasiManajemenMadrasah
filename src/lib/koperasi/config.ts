import { createKoperasiSupabaseAdminClient, isKoperasiSupabaseConfigured } from '@/lib/supabase/koperasi-admin';
import { createSupabaseAdminClient, isSupabaseAdminConfigured } from '@/lib/supabase/admin';
import { toKoperasiMediaProxyUrl } from '@/lib/storage/koperasi-r2';
import { toPublicMediaProxyUrl } from '@/lib/storage/r2-url-helper';
import { DEFAULT_GLOBAL_ROLE_POLICIES } from './rbac';
import type { KoperasiBankAccount, KoperasiConfig, KoperasiGlobalRolePolicies } from './types';

function parseBool(raw: string | undefined, fallback: boolean): boolean {
  if (raw === undefined || raw === '') return fallback;
  return raw === 'true' || raw === '1';
}

function parseNum(raw: string | undefined, fallback: number, min = 0): number {
  if (raw === undefined || raw === '') return fallback;
  const n = Number(raw);
  return Number.isFinite(n) && n >= min ? n : fallback;
}

function parseGlobalPolicies(raw: string | undefined): KoperasiGlobalRolePolicies {
  if (!raw) return { ...DEFAULT_GLOBAL_ROLE_POLICIES };
  try {
    const parsed = JSON.parse(raw) as Partial<KoperasiGlobalRolePolicies>;
    return {
      SISWA: typeof parsed.SISWA === 'boolean' ? parsed.SISWA : DEFAULT_GLOBAL_ROLE_POLICIES.SISWA,
      GTK: typeof parsed.GTK === 'boolean' ? parsed.GTK : DEFAULT_GLOBAL_ROLE_POLICIES.GTK,
      ORANG_TUA:
        typeof parsed.ORANG_TUA === 'boolean' ? parsed.ORANG_TUA : DEFAULT_GLOBAL_ROLE_POLICIES.ORANG_TUA,
      ALUMNI: typeof parsed.ALUMNI === 'boolean' ? parsed.ALUMNI : DEFAULT_GLOBAL_ROLE_POLICIES.ALUMNI,
      UMUM: typeof parsed.UMUM === 'boolean' ? parsed.UMUM : DEFAULT_GLOBAL_ROLE_POLICIES.UMUM,
    };
  } catch {
    return { ...DEFAULT_GLOBAL_ROLE_POLICIES };
  }
}

function parseBankAccounts(raw: string | undefined): KoperasiBankAccount[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item) => item && typeof item === 'object')
      .map((item, idx) => ({
        id: String(item.id || `bank-${idx + 1}`),
        bank_name: String(item.bank_name || '').trim(),
        account_number: String(item.account_number || '').trim(),
        account_holder: String(item.account_holder || '').trim(),
        is_active: item.is_active !== false,
      }))
      .filter((b) => b.bank_name && b.account_number);
  } catch {
    return [];
  }
}

async function getDb1InstitutionFallback() {
  const fallback = {
    name: 'Koperasi Madrasah',
    address: '',
    phone: '',
    email: '',
    logoUrl: '',
  };
  if (!isSupabaseAdminConfigured()) return fallback;
  try {
    const db1 = createSupabaseAdminClient();
    const { data } = await db1
      .from('institution_settings')
      .select('name, address, phone, email, logo_url')
      .limit(1)
      .maybeSingle();
    if (!data) return fallback;
    const rawLogo = data.logo_url ? String(data.logo_url).trim() : '';
    return {
      name: data.name ? `Koperasi ${String(data.name)}` : fallback.name,
      address: String(data.address || ''),
      phone: String(data.phone || ''),
      email: String(data.email || ''),
      logoUrl: rawLogo ? toPublicMediaProxyUrl(rawLogo) || rawLogo : '',
    };
  } catch {
    return fallback;
  }
}

export async function getKoperasiConfig(): Promise<KoperasiConfig> {
  const [inst, settingsMap] = await Promise.all([
    getDb1InstitutionFallback(),
    (async () => {
      const map = new Map<string, string>();
      if (!isKoperasiSupabaseConfigured()) return map;
      try {
        const db5 = createKoperasiSupabaseAdminClient();
        const { data } = await db5.from('koperasi_settings').select('key, value');
        for (const row of data || []) {
          map.set(String(row.key), String(row.value ?? ''));
        }
      } catch {
        // DB-5 belum diinisialisasi; gunakan default
      }
      return map;
    })(),
  ]);

  const logoKey = settingsMap.get('logo_key')?.trim() || '';
  const logoUrl = logoKey ? toKoperasiMediaProxyUrl(logoKey) : inst.logoUrl;
  const qrisKey = settingsMap.get('qris_image_key')?.trim() || '';

  return {
    nama_koperasi: settingsMap.get('nama_koperasi')?.trim() || inst.name,
    tagline:
      settingsMap.get('tagline')?.trim() ||
      'Belanja Hemat, Menabung Berkah, Sejahtera Bersama Warga Madrasah',
    deskripsi:
      settingsMap.get('deskripsi')?.trim() ||
      'Unit usaha koperasi resmi madrasah yang melayani kebutuhan alat tulis, seragam, konsumsi, simpanan, cicilan 0%, serta program poin loyalitas anggota.',
    alamat: settingsMap.get('alamat')?.trim() || inst.address,
    no_wa: settingsMap.get('no_wa')?.trim() || inst.phone,
    email_koperasi: settingsMap.get('email_koperasi')?.trim() || inst.email,
    email_admin: settingsMap.get('email_admin')?.trim() || inst.email,
    jam_operasional: settingsMap.get('jam_operasional')?.trim() || 'Senin - Sabtu, 07.00 - 15.00 WIB',
    tahun_berdiri: settingsMap.get('tahun_berdiri')?.trim() || '2024',
    jumlah_anggota_display: settingsMap.get('jumlah_anggota_display')?.trim() || '',
    logo_key: logoKey,
    logo_url: logoUrl,
    stok_kritis_threshold: Math.max(1, Math.min(100, Math.round(parseNum(settingsMap.get('stok_kritis_threshold'), 10, 1)))),
    rasio_poin: Math.max(100, Math.round(parseNum(settingsMap.get('rasio_poin'), 10000, 100))),
    poin_ultah: Math.round(parseNum(settingsMap.get('poin_ultah'), 25, 0)),
    pay_enable_tunai: parseBool(settingsMap.get('pay_enable_tunai'), true),
    pay_enable_qris: parseBool(settingsMap.get('pay_enable_qris'), true),
    pay_enable_transfer: parseBool(settingsMap.get('pay_enable_transfer'), true),
    pay_enable_saldo: parseBool(settingsMap.get('pay_enable_saldo'), true),
    qris_max_amount: Math.round(parseNum(settingsMap.get('qris_max_amount'), 500000, 0)),
    fee_cash: Math.round(parseNum(settingsMap.get('fee_cash'), 0, 0)),
    fee_qris_percent: parseNum(settingsMap.get('fee_qris_percent'), 1, 0),
    fee_transfer_flat: Math.round(parseNum(settingsMap.get('fee_transfer_flat'), 2500, 0)),
    qris_image_key: qrisKey,
    qris_image_url: qrisKey ? toKoperasiMediaProxyUrl(qrisKey) : '',
    bank_accounts: parseBankAccounts(settingsMap.get('bank_accounts_json')),
    global_role_policies: parseGlobalPolicies(settingsMap.get('global_role_policies')),
    wa_provider: settingsMap.get('wa_provider') === 'wablas' ? 'wablas' : 'fonnte',
    wa_admin_no: settingsMap.get('wa_admin_no')?.trim() || '',
    api_key_publik: settingsMap.get('api_key_publik')?.trim() || '',
    laporan_eksekutif_email: settingsMap.get('laporan_eksekutif_email')?.trim() || '',
  };
}

export async function saveKoperasiSettingsBatch(
  entries: Record<string, string>,
  updatedByUserId: string
): Promise<void> {
  const db5 = createKoperasiSupabaseAdminClient();
  const now = new Date().toISOString();
  const rows = Object.entries(entries).map(([key, value]) => ({
    key,
    value,
    updated_by: updatedByUserId,
    updated_at: now,
  }));
  if (rows.length === 0) return;

  const { error } = await db5.from('koperasi_settings').upsert(rows, { onConflict: 'key' });
  if (error) {
    throw error;
  }
}
