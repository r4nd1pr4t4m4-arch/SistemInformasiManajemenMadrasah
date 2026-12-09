export interface ParticipantUpsertValidationResult {
  valid: boolean;
  errors: {
    username?: string;
    participantNumber?: string;
    password?: string;
  };
}

export function validateParticipantUpsertInput(params: {
  expectedUsername: string | null | undefined;
  participantNumber: string;
  password: string;
}): ParticipantUpsertValidationResult {
  const errors: ParticipantUpsertValidationResult['errors'] = {};

  if (!params.expectedUsername?.trim()) {
    errors.username = 'NISN siswa belum diisi di data induk siswa.';
  }

  const trimmedPartNo = params.participantNumber.trim();
  if (trimmedPartNo.length > 50) {
    errors.participantNumber = 'Nomor peserta maksimal 50 karakter.';
  }

  const trimmedPwd = params.password.trim();
  if (trimmedPwd.length > 0 && (trimmedPwd.length < 4 || trimmedPwd.length > 32)) {
    errors.password = 'Password kustom harus 4–32 karakter (atau kosongkan untuk otomatis).';
  }

  return {
    valid: Object.keys(errors).length === 0,
    errors,
  };
}

export interface ParticipantStatsSummary {
  total: number;
  withAcc: number;
  expired: number;
  withoutAcc: number;
  blocked: number;
  loggedIn: number;
}

export function computeParticipantStats(
  rows: ReadonlyArray<{
    has_account: boolean;
    is_expired?: boolean;
    is_blocked: boolean;
    is_logged_in: boolean;
  }>
): ParticipantStatsSummary {
  let withAcc = 0;
  let expired = 0;
  let withoutAcc = 0;
  let blocked = 0;
  let loggedIn = 0;

  for (const r of rows) {
    if (r.has_account) {
      withAcc += 1;
    } else if (r.is_expired) {
      expired += 1;
    } else {
      withoutAcc += 1;
    }
    if (r.is_blocked) blocked += 1;
    if (r.is_logged_in) loggedIn += 1;
  }

  return {
    total: rows.length,
    withAcc,
    expired,
    withoutAcc,
    blocked,
    loggedIn,
  };
}

export function pruneSelectedStudentIds(
  selectedIds: ReadonlySet<string>,
  validIds: ReadonlySet<string>
): Set<string> {
  const next = new Set<string>();
  for (const id of selectedIds) {
    if (validIds.has(id)) {
      next.add(id);
    }
  }
  return next;
}
