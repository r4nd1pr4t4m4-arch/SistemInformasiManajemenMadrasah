import { PERMISSIONS, hasRolePermission } from '@/lib/auth/rbac';
import type { AppRole } from '@/types/database';

export interface MonitorExamOption {
  id: string;
  title: string;
  subject_name?: string | null;
  schedule_name?: string | null;
  exam_pin?: string | null;
  status?: string;
}

export interface MonitorLogItem {
  id: string;
  event_type: string;
  created_at: string;
  actor_name?: string | null;
  detail_json?: Record<string, unknown> | null;
}

export interface MonitorRow {
  student_id: string;
  full_name: string;
  nis: string | null;
  classroom_name: string;
  exam_room_name?: string | null;
  seat_number?: string | null;
  username: string | null;
  is_logged_in: boolean;
  monitor_status: 'BELUM_LOGIN' | 'LOGIN' | 'MENGERJAKAN' | 'SELESAI' | 'CURANG';
  attempt_id: string | null;
  attempt_status?: string | null;
  answered_count: number;
  total_questions: number;
  violation_count: number;
  unlock_count?: number;
  unlocked_at?: string | null;
  resumed_at?: string | null;
  final_score: number | null;
  client_app_name?: string | null;
  client_app_version?: string | null;
  logs: MonitorLogItem[];
}

export interface MonitorExamMeta {
  title?: string | null;
  subject_name?: string | null;
  exam_period_name?: string | null;
}

export interface MonitorInstitutionMeta {
  name?: string | null;
  address?: string | null;
  headmaster_name?: string | null;
  head_title_label?: string | null;
}

export type MonitorStatusFilter = 'ALL' | MonitorRow['monitor_status'];
export type MonitorClientAppFilter = 'ALL' | 'UJIANGUARD' | 'BROWSER';

export interface PendingConfirmAction {
  type: 'RESET_ATTEMPT' | 'FORCE_SUBMIT';
  studentIds: string[];
  label: string;
}

/**
 * Mengizinkan aksi pengawasan (unlock, paksa selesai, reset login, reset ujian, kirim pesan)
 * untuk admin/TU/panitia/guru/wali kelas; Kepala Lembaga murni bersifat read-only observer.
 */
export function canExecuteMonitoringActions(roles: readonly AppRole[]): boolean {
  return (
    hasRolePermission(roles, PERMISSIONS.CBT_ADMIN_MANAGE) ||
    hasRolePermission(roles, PERMISSIONS.CBT_TEACHER_MANAGE)
  );
}

/**
 * Siaran global ("Semua Peserta CBT Aktif") dibatasi bagi Admin CBT atau Panitia Ujian resmi.
 */
export function canBroadcastToAllExams(
  roles: readonly AppRole[],
  isExamCommittee?: boolean
): boolean {
  return hasRolePermission(roles, PERMISSIONS.CBT_ADMIN_MANAGE) || Boolean(isExamCommittee);
}

export function filterMonitorRows(
  rows: readonly MonitorRow[],
  statusTab: MonitorStatusFilter,
  search: string,
  appFilter: MonitorClientAppFilter = 'ALL'
): MonitorRow[] {
  const q = search.trim().toLowerCase();
  return rows.filter((r) => {
    if (statusTab !== 'ALL' && r.monitor_status !== statusTab) return false;
    if (appFilter === 'UJIANGUARD' && r.client_app_name !== 'UjianGuard') return false;
    if (appFilter === 'BROWSER' && r.client_app_name !== 'Browser') return false;
    if (!q) return true;
    return (
      r.full_name.toLowerCase().includes(q) ||
      r.classroom_name.toLowerCase().includes(q) ||
      (r.username || '').toLowerCase().includes(q) ||
      (r.nis || '').toLowerCase().includes(q) ||
      (r.exam_room_name || '').toLowerCase().includes(q) ||
      (r.client_app_name || '').toLowerCase().includes(q)
    );
  });
}

export function computeMonitorCounts(
  rows: readonly MonitorRow[]
): Record<MonitorStatusFilter, number> {
  const counts: Record<MonitorStatusFilter, number> = {
    ALL: rows.length,
    BELUM_LOGIN: 0,
    LOGIN: 0,
    MENGERJAKAN: 0,
    SELESAI: 0,
    CURANG: 0,
  };
  for (const r of rows) {
    counts[r.monitor_status] += 1;
  }
  return counts;
}

export function pruneSelectedMonitorIds(
  selectedIds: ReadonlySet<string>,
  rows: readonly MonitorRow[]
): Set<string> {
  const valid = new Set(rows.map((r) => r.student_id));
  const next = new Set<string>();
  for (const id of selectedIds) {
    if (valid.has(id)) next.add(id);
  }
  return next;
}

export function groupRowsIntoSeatMap(
  rows: readonly MonitorRow[]
): Array<{ room: string; students: MonitorRow[] }> {
  const map = new Map<string, MonitorRow[]>();
  for (const r of rows) {
    const roomLabel = (r.exam_room_name || '').trim() || 'Belum Ditempatkan ke Ruang';
    const list = map.get(roomLabel) || [];
    list.push(r);
    map.set(roomLabel, list);
  }
  return Array.from(map.entries())
    .sort(([a], [b]) => a.localeCompare(b, 'id', { numeric: true }))
    .map(([room, list]) => ({
      room,
      students: [...list].sort((a, b) => {
        const sa = (a.seat_number || '').trim();
        const sb = (b.seat_number || '').trim();
        if (sa && sb) return sa.localeCompare(sb, 'id', { numeric: true });
        if (sa) return -1;
        if (sb) return 1;
        return a.full_name.localeCompare(b.full_name, 'id');
      }),
    }));
}

export function computeAvailableRooms(
  rows: readonly MonitorRow[]
): Array<[string, number]> {
  const map = new Map<string, number>();
  for (const r of rows) {
    const label = (r.exam_room_name || '').trim() || 'Belum Ditempatkan ke Ruang';
    map.set(label, (map.get(label) || 0) + 1);
  }
  return Array.from(map.entries()).sort(([a], [b]) =>
    a.localeCompare(b, 'id', { numeric: true })
  );
}

export function validateBroadcastPayload(params: {
  scope: 'ALL' | 'EXAM' | 'STUDENTS';
  examId: string;
  studentIds: readonly string[];
  message: string;
  canBroadcastAll: boolean;
}): string | null {
  const cleanedMsg = params.message.trim();
  if (cleanedMsg.length < 2 || cleanedMsg.length > 500) {
    return 'Pesan siaran wajib diisi (2–500 karakter).';
  }
  if (params.scope === 'ALL' && !params.canBroadcastAll) {
    return 'Hanya Admin CBT atau Panitia Ujian resmi yang dapat mengirim siaran ke seluruh ujian aktif.';
  }
  if ((params.scope === 'EXAM' || params.scope === 'STUDENTS') && !params.examId) {
    return 'Pilih jadwal ujian terlebih dahulu untuk mengirim pesan siaran.';
  }
  if (params.scope === 'STUDENTS' && params.studentIds.length === 0) {
    return 'Pilih minimal 1 peserta ujian untuk target siswa terpilih.';
  }
  return null;
}
