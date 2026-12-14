import { createEvotingSupabaseAdminClient, isEvotingSupabaseConfigured } from '@/lib/supabase/evoting-admin';
import { createSupabaseAdminClient, isSupabaseAdminConfigured } from '@/lib/supabase/admin';
import { toPublicMediaProxyUrl } from '@/lib/storage/r2-url-helper';
import type {
  EvotingCardLogoLayout,
  EvotingGlobalConfig,
  EvotingLoginField,
} from '@/lib/evoting/types';

export type PublicEvotingConfig = Pick<
  EvotingGlobalConfig,
  'APP_TITLE' | 'APP_SUBTITLE' | 'VOTER_LOGIN_FIELDS' | 'ALLOW_PUBLIC_RESULT' | 'MAINTENANCE_MODE'
>;

export function toPublicEvotingConfig(config: EvotingGlobalConfig): PublicEvotingConfig {
  return {
    APP_TITLE: config.APP_TITLE,
    APP_SUBTITLE: config.APP_SUBTITLE,
    VOTER_LOGIN_FIELDS: config.VOTER_LOGIN_FIELDS,
    ALLOW_PUBLIC_RESULT: config.ALLOW_PUBLIC_RESULT,
    MAINTENANCE_MODE: config.MAINTENANCE_MODE,
  };
}

export const DEFAULT_EVOTING_CONFIG: EvotingGlobalConfig = {
  APP_TITLE: 'eVoting Madrasah',
  APP_SUBTITLE: 'Pemilihan Ketua OSIM & Pemilihan Resmi Madrasah',
  VOTER_LOGIN_FIELDS: ['birthPlace', 'birthDate'],
  ALLOW_PUBLIC_RESULT: false,
  MAINTENANCE_MODE: false,
  MAX_LOGIN_ATTEMPTS: 5,
  PDF_KOP_TOP_LINES: '',
  PDF_SECONDARY_LOGO_URL: '',
  PDF_CARD_LOGO_LAYOUT: 'inst_left_sec_right',
};

function parseCardLogoLayout(raw: string | null | undefined): EvotingCardLogoLayout {
  if (raw === 'sec_left_inst_right' || raw === 'inst_left_only') {
    return raw;
  }
  return 'inst_left_sec_right';
}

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
    PDF_KOP_TOP_LINES: map.get('PDF_KOP_TOP_LINES')?.trim() || '',
    PDF_SECONDARY_LOGO_URL: toPublicMediaProxyUrl(map.get('PDF_SECONDARY_LOGO_URL')?.trim() || ''),
    PDF_CARD_LOGO_LAYOUT: parseCardLogoLayout(map.get('PDF_CARD_LOGO_LAYOUT')?.trim()),
  };
}

export interface EvotingInstitutionInfo {
  name: string;
  shortName: string;
  logoUrl: string | null;
  address: string;
  phone: string;
  email: string;
  websiteUrl: string;
  nsm: string;
  npsn: string;
  headmasterName: string;
  headmasterNip: string;
  headTitleLabel: string;
}

export async function getEvotingInstitutionInfo(): Promise<EvotingInstitutionInfo> {
  const fallback: EvotingInstitutionInfo = {
    name: 'Madrasah',
    shortName: '',
    logoUrl: null,
    address: '',
    phone: '',
    email: '',
    websiteUrl: '',
    nsm: '',
    npsn: '',
    headmasterName: '',
    headmasterNip: '',
    headTitleLabel: 'Kepala Madrasah',
  };

  if (!isSupabaseAdminConfigured()) return fallback;

  try {
    const mainDb = createSupabaseAdminClient();
    const { data } = await mainDb
      .from('institution_settings')
      .select(
        'name, short_name, logo_url, address, phone, email, website_url, nsm, npsn, headmaster_name, headmaster_nip, head_title_label'
      )
      .limit(1)
      .maybeSingle();

    if (!data) return fallback;
    const rawLogo = data.logo_url ? String(data.logo_url).trim() : '';
    const normalizedLogo = rawLogo ? toPublicMediaProxyUrl(rawLogo) || rawLogo : null;

    return {
      name: String(data.name || fallback.name),
      shortName: String(data.short_name || ''),
      logoUrl: normalizedLogo,
      address: String(data.address || ''),
      phone: String(data.phone || ''),
      email: String(data.email || ''),
      websiteUrl: String(data.website_url || ''),
      nsm: String(data.nsm || ''),
      npsn: String(data.npsn || ''),
      headmasterName: String(data.headmaster_name || ''),
      headmasterNip: String(data.headmaster_nip || ''),
      headTitleLabel: String(data.head_title_label || fallback.headTitleLabel),
    };
  } catch {
    return fallback;
  }
}
