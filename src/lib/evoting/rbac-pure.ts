import type { AppRole } from '@/types/database';
import type { EvotingCommitteeRole, EvotingEffectiveRole } from '@/lib/evoting/types';

export const EVOTING_SUPERADMIN_ROLES: readonly AppRole[] = ['SUPERADMIN'];
export const EVOTING_GLOBAL_ADMIN_ROLES: readonly AppRole[] = [
  'SUPERADMIN',
  'OPERATOR',
  'WAKA_KESISWAAN',
  'PEMBINA_OSIM',
];
export const EVOTING_GLOBAL_VIEWER_ROLES: readonly AppRole[] = ['KEPALA_LEMBAGA'];

export interface EvotingAccessContextBase {
  isSuperAdmin: boolean;
  isGlobalAdmin: boolean;
  isGlobalViewer: boolean;
  assignedRoles: Record<string, EvotingCommitteeRole>;
  canEnterModule: boolean;
  canManageGlobal: boolean;
  canSuperManage: boolean;
}

const ROLE_WEIGHT: Record<EvotingEffectiveRole, number> = {
  viewer: 1,
  panitia: 2,
  ketua_panitia: 3,
  admin: 4,
  superadmin: 5,
};

export function resolveEffectiveRoleForElection(
  ctx: EvotingAccessContextBase,
  electionId: string
): EvotingEffectiveRole | null {
  let best: EvotingEffectiveRole | null = null;
  const pick = (candidate: EvotingEffectiveRole) => {
    if (!best || ROLE_WEIGHT[candidate] > ROLE_WEIGHT[best]) {
      best = candidate;
    }
  };

  if (ctx.isSuperAdmin) pick('superadmin');
  else if (ctx.isGlobalAdmin) pick('admin');
  else if (ctx.isGlobalViewer) pick('viewer');

  const assigned = ctx.assignedRoles[electionId];
  if (assigned) pick(assigned);

  return best;
}

export function canManageElection(role: EvotingEffectiveRole | null): boolean {
  return role === 'superadmin' || role === 'admin' || role === 'ketua_panitia';
}

export function canViewResultsVotes(role: EvotingEffectiveRole | null): boolean {
  return role !== null && role !== 'panitia';
}

export function requiresPanitiaVoterPin(role: EvotingEffectiveRole | null): boolean {
  return role === 'panitia';
}

export function getScopedElectionIds(ctx: EvotingAccessContextBase): string[] | null {
  if (ctx.isSuperAdmin || ctx.isGlobalAdmin || ctx.isGlobalViewer) {
    return null;
  }
  return Object.keys(ctx.assignedRoles);
}
