const CANONICAL_UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isValidUuid(value: string): boolean {
  return typeof value === 'string' && CANONICAL_UUID_REGEX.test(value.trim());
}

export function canExposeCbtExamPin(params: {
  requirePin: boolean;
  examPin: string | null | undefined;
  status: string;
  canManageExam: boolean;
}): string | null {
  if (!params.requirePin) return null;
  const trimmedPin = typeof params.examPin === 'string' ? params.examPin.trim() : '';
  if (!trimmedPin) return null;
  if (params.status === 'ACTIVE' || params.canManageExam) {
    return trimmedPin;
  }
  return null;
}

export type CbtInputPeriodState = 'UPCOMING' | 'OPEN' | 'ENDED';

export function getCbtInputPeriodStatus(
  startIso: string | null | undefined,
  endIso: string | null | undefined,
  referenceNowMs?: number
): { label: string; badgeClass: string; state: CbtInputPeriodState } | null {
  if (!startIso || !endIso) return null;
  const start = new Date(startIso).getTime();
  const end = new Date(endIso).getTime();
  if (Number.isNaN(start) || Number.isNaN(end)) return null;

  const now =
    typeof referenceNowMs === 'number' && Number.isFinite(referenceNowMs)
      ? referenceNowMs
      : Date.now();

  if (now < start) {
    return {
      label: 'Akan Datang',
      badgeClass: 'bg-sky-100 text-sky-800 border-sky-200',
      state: 'UPCOMING',
    };
  }
  if (now > end) {
    return {
      label: 'Berakhir',
      badgeClass: 'bg-slate-200 text-slate-700 border-slate-300',
      state: 'ENDED',
    };
  }
  return {
    label: 'Sedang Dibuka',
    badgeClass: 'bg-emerald-100 text-emerald-800 border-emerald-200',
    state: 'OPEN',
  };
}

export function getCbtExamStatusMeta(status: string): {
  label: string;
  badgeClass: string;
} {
  switch (status) {
    case 'ACTIVE':
      return {
        label: 'Aktif',
        badgeClass: 'bg-emerald-100 text-emerald-800 border-emerald-200',
      };
    case 'DRAFT':
      return {
        label: 'Draf',
        badgeClass: 'bg-amber-100 text-amber-800 border-amber-200',
      };
    case 'CLOSED':
      return {
        label: 'Selesai',
        badgeClass: 'bg-slate-100 text-slate-700 border-slate-200',
      };
    case 'ARCHIVED':
      return {
        label: 'Diarsipkan',
        badgeClass: 'bg-slate-200 text-slate-600 border-slate-300',
      };
    default:
      return {
        label: status || 'Tidak Diketahui',
        badgeClass: 'bg-slate-100 text-slate-700 border-slate-200',
      };
  }
}
