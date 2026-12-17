import crypto from 'node:crypto';
import {
  BUKU_TAMU_MAX_TOTAL_GUESTS,
  BUKU_TAMU_MIN_ROMBONGAN_TOTAL,
  DAY_LABELS_ID,
  DEFAULT_PREDICATE_RULES,
  DEFAULT_SERVICE_HOURS,
  type BukuTamuClosedDate,
  type BukuTamuVisitMember,
  type BukuTamuVisitType,
  type KelulusanPublicPhase,
  type PredicateRule,
  type ServiceHoursMap,
} from './types';

export interface WibNowParts {
  dateStr: string; // YYYY-MM-DD
  compactDate: string; // YYMMDD
  dayOfWeek: string; // '1' (Senin) .. '7' (Minggu)
  minutesOfDay: number; // 0 .. 1439
  timeStr: string; // HH:MM
  isoUtc: string;
}

export function getWibNowParts(now: Date = new Date()): WibNowParts {
  const wibMs = now.getTime() + 7 * 60 * 60 * 1000;
  const wib = new Date(wibMs);
  const yyyy = wib.getUTCFullYear();
  const mm = String(wib.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(wib.getUTCDate()).padStart(2, '0');
  const hh = wib.getUTCHours();
  const min = wib.getUTCMinutes();
  const rawDay = wib.getUTCDay(); // 0=Sun..6=Sat
  const dayOfWeek = String(rawDay === 0 ? 7 : rawDay);

  return {
    dateStr: `${yyyy}-${mm}-${dd}`,
    compactDate: `${String(yyyy).slice(-2)}${mm}${dd}`,
    dayOfWeek,
    minutesOfDay: hh * 60 + min,
    timeStr: `${String(hh).padStart(2, '0')}:${String(min).padStart(2, '0')}`,
    isoUtc: now.toISOString(),
  };
}

export function parseTimeToMinutes(hhmm: string): number | null {
  const match = /^(\d{1,2}):(\d{2})$/.exec(String(hhmm || '').trim());
  if (!match) return null;
  const h = Number(match[1]);
  const m = Number(match[2]);
  if (!Number.isInteger(h) || !Number.isInteger(m) || h < 0 || h > 23 || m < 0 || m > 59) {
    return null;
  }
  return h * 60 + m;
}

export interface ServiceWindowCheckResult {
  isOpen: boolean;
  reason: string | null;
  todayDateWib: string;
  todayTimeWib: string;
  todayDayLabel: string;
  todaySchedule: { enabled: boolean; open: string; close: string };
  activeClosure: BukuTamuClosedDate | null;
}

export function checkBukuTamuServiceWindow(params: {
  serviceHours?: ServiceHoursMap | null;
  closedDates?: BukuTamuClosedDate[] | null;
  now?: Date;
}): ServiceWindowCheckResult {
  const parts = getWibNowParts(params.now);
  const hours = params.serviceHours || DEFAULT_SERVICE_HOURS;
  const daySchedule = hours[parts.dayOfWeek] ||
    DEFAULT_SERVICE_HOURS[parts.dayOfWeek] || { enabled: false, open: '07:00', close: '15:00' };
  const todayDayLabel = DAY_LABELS_ID[parts.dayOfWeek] || 'Hari Ini';

  // 1. Cek daftar tanggal tutup / rentang libur khusus
  const activeClosure =
    (params.closedDates || []).find(
      (c) => c.is_active && parts.dateStr >= c.start_date && parts.dateStr <= c.end_date
    ) || null;

  if (activeClosure) {
    return {
      isOpen: false,
      reason: activeClosure.reason?.trim() || 'Layanan buku tamu sedang ditutup pada tanggal ini.',
      todayDateWib: parts.dateStr,
      todayTimeWib: parts.timeStr,
      todayDayLabel,
      todaySchedule: daySchedule,
      activeClosure,
    };
  }

  // 2. Cek hari aktif
  if (!daySchedule.enabled) {
    return {
      isOpen: false,
      reason: `Layanan buku tamu tidak dibuka pada hari ${todayDayLabel}.`,
      todayDateWib: parts.dateStr,
      todayTimeWib: parts.timeStr,
      todayDayLabel,
      todaySchedule: daySchedule,
      activeClosure: null,
    };
  }

  // 3. Cek jam buka-tutup WIB
  const openMin = parseTimeToMinutes(daySchedule.open);
  const closeMin = parseTimeToMinutes(daySchedule.close);
  if (openMin === null || closeMin === null || closeMin <= openMin) {
    return {
      isOpen: false,
      reason: 'Jadwal jam layanan hari ini belum diatur dengan benar.',
      todayDateWib: parts.dateStr,
      todayTimeWib: parts.timeStr,
      todayDayLabel,
      todaySchedule: daySchedule,
      activeClosure: null,
    };
  }

  if (parts.minutesOfDay < openMin || parts.minutesOfDay > closeMin) {
    return {
      isOpen: false,
      reason: `Layanan buku tamu hari ${todayDayLabel} hanya dibuka pukul ${daySchedule.open} – ${daySchedule.close} WIB (saat ini ${parts.timeStr} WIB).`,
      todayDateWib: parts.dateStr,
      todayTimeWib: parts.timeStr,
      todayDayLabel,
      todaySchedule: daySchedule,
      activeClosure: null,
    };
  }

  return {
    isOpen: true,
    reason: null,
    todayDateWib: parts.dateStr,
    todayTimeWib: parts.timeStr,
    todayDayLabel,
    todaySchedule: daySchedule,
    activeClosure: null,
  };
}

const SAFE_ALPHANUM = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function randomSafeCode(length: number): string {
  const bytes = crypto.randomBytes(length);
  let out = '';
  for (let i = 0; i < length; i++) {
    out += SAFE_ALPHANUM[bytes[i] % SAFE_ALPHANUM.length];
  }
  return out;
}

/** Format: BT-YYMMDD-XXXX (akhiran acak 4 karakter agar tidak bisa ditebak berurutan) */
export function generateVisitCode(now: Date = new Date()): string {
  const parts = getWibNowParts(now);
  return `BT-${parts.compactDate}-${randomSafeCode(4)}`;
}

/** Format: KLS-YYYY-XXXXXXXX */
export function generateGraduationVerificationCode(yearHint?: string | number): string {
  const year =
    String(yearHint || '').match(/\d{4}/)?.[0] || String(new Date().getUTCFullYear());
  return `KLS-${year}-${randomSafeCode(8)}`;
}

export function validateVisitMembers(params: {
  visitType: BukuTamuVisitType;
  leaderInstitution: string;
  members?: BukuTamuVisitMember[] | null;
}):
  | { ok: true; totalGuests: number; normalizedMembers: BukuTamuVisitMember[] }
  | { ok: false; error: string } {
  if (params.visitType === 'INDIVIDU') {
    return { ok: true, totalGuests: 1, normalizedMembers: [] };
  }

  const rawMembers = Array.isArray(params.members) ? params.members : [];
  const totalGuests = 1 + rawMembers.length;

  if (totalGuests < BUKU_TAMU_MIN_ROMBONGAN_TOTAL) {
    return {
      ok: false,
      error: `Kunjungan rombongan minimal terdiri dari ${BUKU_TAMU_MIN_ROMBONGAN_TOTAL} orang (ketua + minimal 1 anggota).`,
    };
  }

  if (totalGuests > BUKU_TAMU_MAX_TOTAL_GUESTS) {
    return {
      ok: false,
      error: `Kunjungan rombongan maksimal ${BUKU_TAMU_MAX_TOTAL_GUESTS} orang termasuk ketua/perwakilan rombongan.`,
    };
  }

  const normalizedMembers: BukuTamuVisitMember[] = [];
  for (let i = 0; i < rawMembers.length; i++) {
    const m = rawMembers[i];
    const fullName = String(m?.full_name || '').trim();
    if (!fullName) {
      return { ok: false, error: `Nama lengkap anggota rombongan ke-${i + 1} wajib diisi.` };
    }
    const sameInstitution = m?.same_institution_as_leader !== false;
    const customInstitution = String(m?.institution_name || '').trim();
    if (!sameInstitution && !customInstitution) {
      return {
        ok: false,
        error: `Asal instansi anggota rombongan "${fullName}" wajib diisi jika berbeda dengan ketua.`,
      };
    }

    normalizedMembers.push({
      full_name: fullName.slice(0, 120),
      role_or_note: m?.role_or_note ? String(m.role_or_note).trim().slice(0, 120) : null,
      phone_number: m?.phone_number ? String(m.phone_number).trim().slice(0, 30) : null,
      same_institution_as_leader: sameInstitution,
      institution_name: sameInstitution
        ? params.leaderInstitution.trim().slice(0, 160)
        : customInstitution.slice(0, 160),
      sort_order: i + 1,
    });
  }

  return { ok: true, totalGuests, normalizedMembers };
}

export function normalizePhoneForCompare(phone: string): string {
  return String(phone || '').replace(/[^0-9+]/g, '').trim();
}

export function computeGraduationPredicate(
  score: number | null | undefined,
  rules?: PredicateRule[] | null
): string | null {
  if (score === null || score === undefined || !Number.isFinite(Number(score))) {
    return null;
  }
  const numericScore = Number(score);
  const activeRules =
    Array.isArray(rules) && rules.length > 0 ? rules : DEFAULT_PREDICATE_RULES;

  for (const rule of activeRules) {
    if (numericScore >= Number(rule.min) && numericScore <= Number(rule.max)) {
      return rule.label;
    }
  }
  return null;
}

export function resolveKelulusanPublicPhase(params: {
  period: { is_active: boolean; is_archived: boolean; open_at: string; close_at: string | null } | null;
  now?: Date;
}): KelulusanPublicPhase {
  if (!params.period || !params.period.is_active || params.period.is_archived) {
    return 'NO_PERIOD';
  }
  const nowMs = (params.now || new Date()).getTime();
  const openMs = new Date(params.period.open_at).getTime();
  const closeMs = params.period.close_at ? new Date(params.period.close_at).getTime() : null;

  if (Number.isNaN(openMs)) return 'NO_PERIOD';
  if (nowMs < openMs) return 'COUNTDOWN';
  if (closeMs !== null && !Number.isNaN(closeMs) && nowMs > closeMs) return 'CLOSED';
  return 'OPEN';
}
