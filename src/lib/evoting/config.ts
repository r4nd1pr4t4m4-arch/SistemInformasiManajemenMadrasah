import { createEvotingSupabaseAdminClient, isEvotingSupabaseConfigured } from '@/lib/supabase/evoting-admin';
import { createSupabaseAdminClient, isSupabaseAdminConfigured } from '@/lib/supabase/admin';
import type { EvotingGlobalConfig, EvotingLoginField } from '@/lib/evoting/types';

export const DEFAULT_EVOTING_CONFIG: EvotingGlobalConfig = {
  APP_TITLE: 'eVoting Madrasah',
  APP_SUBTITLE: 'Pemilihan Ketua OSIM & Pemilihan Resmi Madrasah',
  VOTER_LOGIN_FIELDS: ['birthPlace', 'birthDate'],
  ALLOW_PUBLIC_RESULT: false,
  MAINTENANCE_MODE: false,
  MAX_LOGIN_ATTEMPTS: 5,
};

export function parseVoterLoginFields(raw: string | null | undefined): EvotingLoginField[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return parsed.filter(
        (item): item is EvotingLoginField => item === 'birthPlace' || item === 'birthDate'
      );
    }
  } catch {
    // Fallback CSV
    return String(raw)
      .split(',')
      .map((s) => s.trim())
      .filter((item): item is EvotingLoginField => item === 'birthPlace' || item === 'birthDate');
  }
  return [];
}

export async function getEvotingGlobalConfig(): Promise<EvotingGlobalConfig> {
  if (!isEvotingSupabaseConfigured()) {
    return { ...DEFAULT_EVOTING_CONFIG };
  }

  const db = createEvotingSupabaseAdminClient();
  const { data } = await db.from('evoting_config').select('key, value');

  const map = new Map<string, string>();
  for (const row of data || []) {
    map.set(String(row.key), String(row.value ?? ''));
  }

  const maxAttemptsRaw = Number.parseInt(map.get('MAX_LOGIN_ATTEMPTS') || '5', 10);

  return {
    APP_TITLE: map.get('APP_TITLE')?.trim() || DEFAULT_EVOTING_CONFIG.APP_TITLE,
    APP_SUBTITLE: map.get('APP_SUBTITLE')?.trim() || DEFAULT_EVOTING_CONFIG.APP_SUBTITLE,
    VOTER_LOGIN_FIELDS: map.has('VOTER_LOGIN_FIELDS')
      ? parseVoterLoginFields(map.get('VOTER_LOGIN_FIELDS'))
      : DEFAULT_EVOTING_CONFIG.VOTER_LOGIN_FIELDS,
    ALLOW_PUBLIC_RESULT: map.get('ALLOW_PUBLIC_RESULT') === 'true',
    MAINTENANCE_MODE: map.get('MAINTENANCE_MODE') === 'true',
    MAX_LOGIN_ATTEMPTS:
      Number.isFinite(maxAttemptsRaw) && maxAttemptsRaw >= 3 && maxAttemptsRaw <= 20
        ? maxAttemptsRaw
        : 5,
  };
}

export interface EvotingInstitutionInfo {
  name: string;
  logoUrl: string | null;
  address: string;
  headmasterName: string;
  headmasterNip: string;
}

export async function getEvotingInstitutionInfo(): Promise<EvotingInstitutionInfo> {
  const fallback: EvotingInstitutionInfo = {
    name: 'Madrasah',
    logoUrl: null,
    address: '',
    headmasterName: '',
    headmasterNip: '',
  };

  if (!isSupabaseAdminConfigured()) return fallback;

  try {
    const mainDb = createSupabaseAdminClient();
    const { data } = await mainDb
      .from('institution_settings')
      .select('name, logo_url, address, headmaster_name, headmaster_nip')
      .limit(1)
      .maybeSingle();

    if (!data) return fallback;
    return {
      name: String(data.name || fallback.name),
      logoUrl: data.logo_url ? String(data.logo_url) : null,
      address: String(data.address || ''),
      headmasterName: String(data.headmaster_name || ''),
      headmasterNip: String(data.headmaster_nip || ''),
    };
  } catch {
    return fallback;
  }
}
