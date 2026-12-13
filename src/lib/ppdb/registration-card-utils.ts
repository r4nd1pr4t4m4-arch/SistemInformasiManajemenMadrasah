export interface RegistrationCardData {
  registrationNumber: string;
  fullName: string;
  nisn?: string | null;
  pathway: string;
  previousSchool?: string | null;
  parentName?: string | null;
  parentPhone?: string | null;
  status: string;
  createdAt?: string | null;
  notes?: string | null;
  periodName?: string | null;
  targetGrade?: string | null;
  documents?: { label: string; verified?: boolean }[];
}

export type RegistrationStatusTone = 'approved' | 'rejected' | 'waitlist' | 'pending';

/**
 * Mengklasifikasikan status pendaftaran PPDB/Mutasi.
 * Penting: status negatif (TIDAK_LULUS / DITOLAK / GUGUR) harus diperiksa sebelum LULUS/DITERIMA
 * karena "TIDAK_LULUS" mengandung substring "LULUS".
 */
export function classifyRegistrationStatus(status: string): RegistrationStatusTone {
  const normalized = status.toUpperCase();
  if (
    normalized.includes('TIDAK') ||
    normalized.includes('DITOLAK') ||
    normalized.includes('GUGUR')
  ) {
    return 'rejected';
  }
  if (
    normalized.includes('DITERIMA') ||
    normalized.includes('LULUS') ||
    normalized.includes('TERVERIFIKASI')
  ) {
    return 'approved';
  }
  if (normalized.includes('CADANGAN')) {
    return 'waitlist';
  }
  return 'pending';
}

export function extractTargetGradeFromNotes(notes?: string | null): string | null {
  if (!notes) return null;
  const match = notes.match(/Kelas Tujuan:\s*([^|\n]+)/i);
  const value = match?.[1]?.trim();
  return value || null;
}

export function resolveTargetGrade(
  data: Pick<RegistrationCardData, 'pathway' | 'targetGrade' | 'notes'>
): string | null {
  if (data.pathway.toUpperCase() !== 'MUTASI') return null;
  if (data.targetGrade && data.targetGrade.trim()) {
    return data.targetGrade.trim();
  }
  return extractTargetGradeFromNotes(data.notes);
}

export function formatTargetGradeLabel(targetGrade: string): string {
  const clean = targetGrade.trim().replace(/^kelas\s+/i, '');
  return clean ? `Kelas ${clean}` : '-';
}

export function formatRegistrationDate(dateStr?: string | null): string {
  if (!dateStr) return 'Terdaftar Hari Ini';
  const parsed = new Date(dateStr);
  if (Number.isNaN(parsed.getTime())) return 'Terdaftar Hari Ini';
  return parsed.toLocaleDateString('id-ID', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });
}

/**
 * Membersihkan karakter non-WinAnsi (seperti emoji atau karakter kontrol) agar
 * font bawaan jsPDF (Helvetica/Courier) tidak menghasilkan teks rusak (mojibake).
 */
export function sanitizePdfText(text?: string | null): string {
  if (!text) return '';
  return text
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/[“”]/g, '"')
    .replace(/[‘’]/g, "'")
    .replace(/[–—]/g, '-')
    .replace(/[^\x20-\x7E\xA0-\xFF\u2022]/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

export function buildRegistrationPdfFileName(
  data: Pick<RegistrationCardData, 'pathway' | 'registrationNumber' | 'fullName'>
): string {
  const isMutasi = data.pathway.toUpperCase() === 'MUTASI';
  const prefix = isMutasi ? 'Bukti-Mutasi' : 'Kartu-Bukti-PPDB';
  const safeCode = data.registrationNumber.replace(/[^A-Za-z0-9_-]/g, '');
  const safeName = data.fullName
    .trim()
    .replace(/[^A-Za-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32);
  return `${prefix}-${safeCode}${safeName ? `-${safeName}` : ''}.pdf`;
}

export function buildStatusCheckUrl(
  data: Pick<RegistrationCardData, 'pathway' | 'registrationNumber'>,
  options?: { origin?: string | null; websiteUrl?: string | null }
): string {
  const isMutasi = data.pathway.toUpperCase() === 'MUTASI';
  const routePath = isMutasi ? '/ppdb/mutasi' : '/ppdb';

  let origin = options?.origin?.trim().replace(/\/$/, '') || '';
  if (!origin && typeof window !== 'undefined' && window.location?.origin) {
    origin = window.location.origin.replace(/\/$/, '');
  }
  if (!origin && options?.websiteUrl?.trim()) {
    const raw = options.websiteUrl.trim();
    origin = (/^https?:\/\//i.test(raw) ? raw : `https://${raw}`).replace(/\/$/, '');
  }

  if (origin) {
    return `${origin}${routePath}?code=${encodeURIComponent(data.registrationNumber)}`;
  }
  return data.registrationNumber;
}
