import { createSupabaseAdminClient, isSupabaseAdminConfigured } from '@/lib/supabase/admin';
import type { InstitutionHeaderInfo } from './buku-tamu-export';

/**
 * Mengambil profil lembaga dari tabel resmi `institution_settings` pada DB utama SIMMS
 * untuk kop PDF Buku Tamu, Poster QR, dan Kartu Pengumuman Kelulusan.
 */
export async function getInstitutionHeaderInfo(): Promise<InstitutionHeaderInfo> {
  if (!isSupabaseAdminConfigured()) {
    return { name: 'Madrasah' };
  }

  try {
    const mainDb = createSupabaseAdminClient();
    const { data } = await mainDb
      .from('institution_settings')
      .select('name, address, phone, email, website_url, headmaster_name, head_title_label')
      .limit(1)
      .maybeSingle();

    if (!data) return { name: 'Madrasah' };

    return {
      name: data.name || 'Madrasah',
      address: data.address || null,
      phone: data.phone || null,
      email: data.email || null,
      website: data.website_url || null,
      principalName: data.headmaster_name || null,
      principalNip: null,
      city: null,
    };
  } catch {
    return { name: 'Madrasah' };
  }
}
