import type { InstitutionType } from '@/types/database';
import { NPK_LENGTH, NUPTK_LENGTH, PEG_ID_LENGTH } from '@/lib/validation/identity';

export interface GtkIdentityFields {
  nip?: string | null;
  npk?: string | null;
  peg_id?: string | null;
  nuptk?: string | null;
}

export function isMadrasahInstitution(institutionType?: InstitutionType | string | null): boolean {
  return institutionType === 'MADRASAH';
}

/**
 * Format baris NPK / NUPTK pada tampilan ringkas (Kartu Digital, Surat Resmi PDF, Verifikasi Publik).
 * - Madrasah: tampilkan NPK, dan jika NUPTK juga terisi tampilkan "NPK / NUPTK".
 * - Sekolah Umum: tampilkan NUPTK saja.
 */
export function formatGtkNpkNuptkRow(
  teacher: Pick<GtkIdentityFields, 'npk' | 'nuptk'>,
  institutionType?: InstitutionType | string | null
): { label: string; value: string } {
  if (isMadrasahInstitution(institutionType)) {
    const npk = teacher.npk?.trim() || '';
    const nuptk = teacher.nuptk?.trim() || '';
    if (nuptk) {
      return {
        label: 'NPK / NUPTK',
        value: `${npk || '-'} / ${nuptk}`,
      };
    }
    return {
      label: 'NPK',
      value: npk || '-',
    };
  }

  return {
    label: 'NUPTK',
    value: teacher.nuptk?.trim() || '-',
  };
}

/**
 * Menyusun baris identitas GTK terstruktur untuk Kartu Digital, Surat Resmi, dan Verifikasi Publik.
 */
export function buildGtkIdentityRows(
  teacher: GtkIdentityFields,
  institutionType?: InstitutionType | string | null
): Array<[string, string]> {
  const nip = teacher.nip?.trim() || '-';
  if (isMadrasahInstitution(institutionType)) {
    const npkRow = formatGtkNpkNuptkRow(teacher, institutionType);
    return [
      ['NIP', nip],
      ['PegID', teacher.peg_id?.trim() || '-'],
      [npkRow.label, npkRow.value],
    ];
  }
  return [
    ['NIP', nip],
    ['NUPTK', teacher.nuptk?.trim() || '-'],
  ];
}

/**
 * Teks footer pada sisi belakang ID Card Digital GTK.
 */
export function formatGtkCardFooterIdentity(
  teacher: GtkIdentityFields,
  institutionType?: InstitutionType | string | null
): string {
  const nip = teacher.nip?.trim() || '-';
  if (isMadrasahInstitution(institutionType)) {
    const npkRow = formatGtkNpkNuptkRow(teacher, institutionType);
    return `NIP: ${nip} • PegID: ${teacher.peg_id?.trim() || '-'} • ${npkRow.label}: ${npkRow.value}`;
  }
  return `NIP / NUPTK: ${nip} / ${teacher.nuptk?.trim() || '-'}`;
}

/**
 * Validasi client-side untuk input PegID (14 digit), NPK (13 digit), dan NUPTK (16 digit).
 * Mengembalikan pesan error atau null jika semua valid / kosong.
 */
export function validateGtkIdentityInput(input: {
  peg_id?: string | null;
  npk?: string | null;
  nuptk?: string | null;
  isMadrasah: boolean;
}): string | null {
  const pegId = (input.peg_id || '').trim();
  const npk = (input.npk || '').trim();
  const nuptk = (input.nuptk || '').trim();

  if (input.isMadrasah && pegId && !new RegExp(`^\\d{${PEG_ID_LENGTH}}$`).test(pegId)) {
    return `PegID harus terdiri dari tepat ${PEG_ID_LENGTH} digit angka.`;
  }
  if (input.isMadrasah && npk && !new RegExp(`^\\d{${NPK_LENGTH}}$`).test(npk)) {
    return `NPK harus terdiri dari tepat ${NPK_LENGTH} digit angka.`;
  }
  if (nuptk && !new RegExp(`^\\d{${NUPTK_LENGTH}}$`).test(nuptk)) {
    return `NUPTK harus terdiri dari tepat ${NUPTK_LENGTH} digit angka.`;
  }
  return null;
}

/**
 * Prioritas referensi QR Kartu Digital GTK:
 * - Madrasah (default): NIP -> NPK -> PegID -> NUPTK -> ID
 * - Sekolah Umum: NIP -> NUPTK -> ID (tidak mengekspos NPK/PegID tersembunyi)
 */
export function resolveGtkQrReference(
  teacher: { id: string } & GtkIdentityFields,
  institutionType?: InstitutionType | string | null
): string {
  if (institutionType === 'SEKOLAH') {
    return teacher.nip?.trim() || teacher.nuptk?.trim() || teacher.id;
  }
  return (
    teacher.nip?.trim() ||
    teacher.npk?.trim() ||
    teacher.peg_id?.trim() ||
    teacher.nuptk?.trim() ||
    teacher.id
  );
}
