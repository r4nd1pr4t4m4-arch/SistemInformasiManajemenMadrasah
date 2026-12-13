export type EvotingElectionStatus = 'draft' | 'upcoming' | 'active' | 'ended';
export type EvotingCandidateMode = 'pair' | 'single';
export type EvotingCommitteeRole = 'ketua_panitia' | 'panitia' | 'viewer';
export type EvotingEffectiveRole = 'superadmin' | 'admin' | 'ketua_panitia' | 'panitia' | 'viewer';
export type EvotingVoterSourceType = 'simms_student' | 'simms_gtk' | 'manual' | 'excel';
export type EvotingIdentifierType = 'nisn' | 'nip_nuptk' | 'custom';
export type EvotingLogLevel = 'INFO' | 'WARN' | 'ERROR';
export type EvotingLoginField = 'birthPlace' | 'birthDate';
export type EvotingCardLogoLayout = 'inst_left_sec_right' | 'sec_left_inst_right' | 'inst_left_only';

export interface EvotingGlobalConfig {
  APP_TITLE: string;
  APP_SUBTITLE: string;
  VOTER_LOGIN_FIELDS: EvotingLoginField[];
  ALLOW_PUBLIC_RESULT: boolean;
  MAINTENANCE_MODE: boolean;
  MAX_LOGIN_ATTEMPTS: number;
  PDF_KOP_TOP_LINES: string;
  PDF_SECONDARY_LOGO_URL: string;
  PDF_CARD_LOGO_LAYOUT: EvotingCardLogoLayout;
}

export interface EvotingElectionRow {
  id: string;
  title: string;
  description: string;
  start_date: string;
  end_date: string;
  status: EvotingElectionStatus;
  is_active: boolean;
  show_result_public: boolean;
  candidate_mode: EvotingCandidateMode;
  use_class_points: boolean;
  class_points: Record<string, number>;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface EvotingCommitteeRow {
  id: string;
  election_id: string;
  user_id: string;
  user_name_snapshot: string;
  user_role_snapshot: string;
  role: EvotingCommitteeRole;
  is_active: boolean;
  assigned_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface EvotingCandidateRow {
  id: string;
  election_id: string;
  order_number: number;
  is_empty_box: boolean;
  name: string;
  photo_url: string;
  photo_r2_key: string;
  class_name: string;
  pair_name: string;
  pair_photo_url: string;
  pair_photo_r2_key: string;
  pair_class_name: string;
  vision: string;
  mission: string;
  programs: string;
  additional_info: string;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

export interface EvotingVoterRow {
  id: string;
  election_id: string;
  source_type: EvotingVoterSourceType;
  source_ref_id: string | null;
  identifier: string;
  identifier_type: EvotingIdentifierType;
  name: string;
  class_name: string;
  birth_place: string;
  birth_date: string | null;
  pin_hash: string;
  pin_encrypted: string;
  pin_fingerprint: string;
  has_voted: boolean;
  voted_at: string | null;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

export interface EvotingCandidateResultItem {
  candidateId: string;
  orderNumber: number;
  isEmptyBox: boolean;
  name: string;
  className: string;
  photoUrl: string;
  pairName: string;
  pairClassName: string;
  pairPhotoUrl: string;
  voteCount: number;
  votePercentage: number;
  pointTotal: number;
  pointPercentage: number;
  rank: number;
}

export interface EvotingClassBreakdownItem {
  className: string;
  totalVoters: number;
  votedCount: number;
  notVotedCount: number;
  participationRate: number;
  pointWeight: number;
  totalPoints: number;
  candidateVotes: Record<string, number>;
  candidatePoints: Record<string, number>;
}

export interface EvotingElectionResultSummary {
  election: {
    id: string;
    title: string;
    description: string;
    startDate: string;
    endDate: string;
    status: EvotingElectionStatus;
    isActive: boolean;
    showResultPublic: boolean;
    candidateMode: EvotingCandidateMode;
    useClassPoints: boolean;
    classPoints: Record<string, number>;
  };
  stats: {
    totalVoters: number;
    votedCount: number;
    notVotedCount: number;
    participationRate: number;
    totalVotes: number;
    totalPoints: number;
  };
  candidates: EvotingCandidateResultItem[];
  winner: EvotingCandidateResultItem | null;
  isTie: boolean;
  tiedCandidates: EvotingCandidateResultItem[];
  classBreakdown: EvotingClassBreakdownItem[];
  updatedAt: string;
}
