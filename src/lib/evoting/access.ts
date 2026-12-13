import { NextResponse } from 'next/server';
import { getCurrentUserWithRoles, hasAnyRole, type AuthenticatedSession } from '@/lib/auth/session';
import { createEvotingSupabaseAdminClient, isEvotingSupabaseConfigured } from '@/lib/supabase/evoting-admin';
import type { EvotingCommitteeRole } from '@/lib/evoting/types';
import {
  EVOTING_GLOBAL_ADMIN_ROLES,
  EVOTING_GLOBAL_VIEWER_ROLES,
  EVOTING_SUPERADMIN_ROLES,
  canManageElection,
  canViewResultsVotes,
  getScopedElectionIds,
  requiresPanitiaVoterPin,
  resolveEffectiveRoleForElection,
  type EvotingAccessContextBase,
} from '@/lib/evoting/rbac-pure';

export {
  EVOTING_GLOBAL_ADMIN_ROLES,
  EVOTING_GLOBAL_VIEWER_ROLES,
  EVOTING_SUPERADMIN_ROLES,
  canManageElection,
  canViewResultsVotes,
  getScopedElectionIds,
  requiresPanitiaVoterPin,
  resolveEffectiveRoleForElection,
};

export interface EvotingAccessContext extends EvotingAccessContextBase {
  session: AuthenticatedSession;
}

/**
 * Mengambil konteks akses eVoting lengkap untuk user Portal SIMMS aktif.
 */
export async function resolveEvotingAccess(
  existingSession?: AuthenticatedSession | null
): Promise<EvotingAccessContext | null> {
  const session = existingSession === undefined ? await getCurrentUserWithRoles() : existingSession;
  if (!session) return null;

  const isSuperAdmin = hasAnyRole(session, EVOTING_SUPERADMIN_ROLES);
  const isGlobalAdmin = hasAnyRole(session, EVOTING_GLOBAL_ADMIN_ROLES);
  const isGlobalViewer = hasAnyRole(session, EVOTING_GLOBAL_VIEWER_ROLES);

  const assignedRoles: Record<string, EvotingCommitteeRole> = {};
  if (isEvotingSupabaseConfigured()) {
    try {
      const db = createEvotingSupabaseAdminClient();
      const { data } = await db
        .from('evoting_committee_assignments')
        .select('election_id, role')
        .eq('user_id', session.userId)
        .eq('is_active', true);

      for (const row of data || []) {
        const electionId = String(row.election_id);
        const role = row.role as EvotingCommitteeRole;
        if (role === 'ketua_panitia' || role === 'panitia' || role === 'viewer') {
          assignedRoles[electionId] = role;
        }
      }
    } catch {
      // Abaikan jika DB-4 belum diinisialisasi
    }
  }

  const hasAnyAssignment = Object.keys(assignedRoles).length > 0;
  const canEnterModule = isSuperAdmin || isGlobalAdmin || isGlobalViewer || hasAnyAssignment;

  return {
    session,
    isSuperAdmin,
    isGlobalAdmin,
    isGlobalViewer,
    assignedRoles,
    canEnterModule,
    canManageGlobal: isSuperAdmin || isGlobalAdmin,
    canSuperManage: isSuperAdmin,
  };
}

/**
 * Ringan untuk sidebar Portal SIMMS: cek apakah user (mis. SISWA pengurus OSIM / GURU)
 * memiliki penugasan panitia eVoting aktif.
 */
export async function hasActiveEvotingAssignment(userId: string): Promise<boolean> {
  if (!isEvotingSupabaseConfigured()) return false;
  try {
    const db = createEvotingSupabaseAdminClient();
    const { count } = await db
      .from('evoting_committee_assignments')
      .select('id', { count: 'exact', head: true })
      .eq('user_id', userId)
      .eq('is_active', true);
    return (count ?? 0) > 0;
  } catch {
    return false;
  }
}

export async function requireEvotingApiAccess(): Promise<
  | { ctx: EvotingAccessContext; errorResponse: null }
  | { ctx: null; errorResponse: NextResponse }
> {
  if (!isEvotingSupabaseConfigured()) {
    return {
      ctx: null,
      errorResponse: NextResponse.json(
        { error: 'Database eVoting (DB-4) belum dikonfigurasi pada server.' },
        { status: 503 }
      ),
    };
  }

  const ctx = await resolveEvotingAccess();
  if (!ctx) {
    return {
      ctx: null,
      errorResponse: NextResponse.json(
        { error: 'Silakan login terlebih dahulu ke Portal SIMMS.' },
        { status: 401 }
      ),
    };
  }

  if (!ctx.canEnterModule) {
    return {
      ctx: null,
      errorResponse: NextResponse.json(
        { error: 'Anda tidak memiliki izin untuk mengakses modul eVoting.' },
        { status: 403 }
      ),
    };
  }

  return { ctx, errorResponse: null };
}
