export type CbtExamCategory =
  | 'KUIS_HARIAN'
  | 'PH'
  | 'PTS_STS'
  | 'PAS_SAS'
  | 'UJIAN_MADRASAH'
  | 'TRYOUT';

export type CbtExamStatus = 'DRAFT' | 'ACTIVE' | 'CLOSED' | 'ARCHIVED';

export type CbtQuestionType =
  | 'PG'
  | 'PG_KOMPLEKS'
  | 'BENAR_SALAH'
  | 'MENJODOHKAN'
  | 'ISIAN_SINGKAT'
  | 'ESAI';

export type CbtCognitiveLevel = 'L1' | 'L2' | 'L3';
export type CbtDifficultyLevel = 'MUDAH' | 'SEDANG' | 'SULIT';

export const CBT_COGNITIVE_LEVEL_LABELS: Record<CbtCognitiveLevel, string> = {
  L1: 'L1 (Pemahaman / C1–C2)',
  L2: 'L2 (Aplikasi / C3)',
  L3: 'L3 (Penalaran / HOTS C4–C6)',
};

export type CbtAttemptStatus =
  | 'IN_PROGRESS'
  | 'LOCKED'
  | 'DISQUALIFIED'
  | 'SUBMITTED'
  | 'GRADED';

export type CbtAiProvider = 'NONE' | 'ANTHROPIC' | 'GEMINI';

export type CbtTimingMode = 'GLOBAL' | 'PER_TYPE';
export type CbtSemester = 'GANJIL' | 'GENAP';
export type CbtRemedialMode = 'SUSULAN' | 'REMEDIAL' | 'BOTH';

export interface CbtExamScheduleRow {
  id: string;
  name: string;
  category: CbtExamCategory;
  academic_year_id: string;
  academic_year_name: string;
  semester: CbtSemester;
  start_date: string;
  end_date: string;
  exam_period_id: string | null;
  parent_schedule_id: string | null;
  remedial_mode: CbtRemedialMode | null;
  created_by: string | null;
  created_by_name: string | null;
  created_at: string;
  updated_at: string;
}

export interface CbtAttemptSectionEntry {
  type: CbtQuestionType;
  base_duration_seconds: number;
  carry_over_seconds: number;
  effective_duration_seconds: number;
  started_at: string | null;
  ends_at: string | null;
  completed_at: string | null;
  locked: boolean;
}

export interface CbtAttemptSectionState {
  sections: CbtAttemptSectionEntry[];
  current_index: number;
}

export interface CbtConfigRow {
  id: string;
  app_title: string;
  app_subtitle: string;
  max_violations: number;
  show_exam_result: boolean;
  enable_essay_canvas: boolean;
  enable_portrait_lock: boolean;
  portrait_grace_seconds: number;
  question_input_start_at: string | null;
  question_input_end_at: string | null;
  enable_teacher_reminder: boolean;
  auto_activate_exams: boolean;
  auto_timeout_attempts: boolean;
  ai_provider: CbtAiProvider;
  ai_model: string | null;
  ai_api_key_encrypted?: string | null;
  has_ai_api_key?: boolean;
  allow_student_exam_card?: boolean;
  allow_qr_login?: boolean;
  require_exam_app?: boolean;
  exam_app_min_version?: string;
  exam_app_download_url?: string | null;
  exam_app_download_object_key?: string | null;
  exam_app_mirror_url?: string | null;
  exam_card_academic_year_id?: string | null;
  exam_card_semester?: CbtSemester | null;
  updated_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface CbtTypeQuotaRule {
  enabled: boolean;
  /** Maksimal jumlah soal untuk tipe ini (wajib >= 1 jika enabled). */
  max: number;
  /** Durasi pengerjaan per tipe soal dalam menit (minimal 2 menit pada mode PER_TYPE). */
  durationMinutes?: number;
  /** Maksimal jumlah opsi jawaban untuk PG & PG_KOMPLEKS (2..6). */
  optionCount?: number;
  /** Minimal pernyataan untuk BENAR_SALAH (default 2). */
  minStatements?: number;
  /** Maksimal pernyataan untuk BENAR_SALAH (default 5). */
  maxStatements?: number;
  /** Minimal pasangan untuk MENJODOHKAN (default 2). */
  minPairs?: number;
  /** Maksimal pasangan untuk MENJODOHKAN (default 6). */
  maxPairs?: number;
  /** Minimal pilihan pengecoh (distractor) kanan untuk MENJODOHKAN (default 0). */
  minDistractors?: number;
  defaultWeight: number;
}

export type CbtTypeQuotas = Record<CbtQuestionType, CbtTypeQuotaRule>;

export const CBT_QUESTION_TYPE_ORDER: readonly CbtQuestionType[] = [
  'PG',
  'PG_KOMPLEKS',
  'BENAR_SALAH',
  'MENJODOHKAN',
  'ISIAN_SINGKAT',
  'ESAI',
] as const;

export interface CbtShuffleConfig {
  shuffleQuestions: boolean;
  shuffleOptions: boolean;
  shuffleTrueFalseStatements?: boolean;
  shuffleMatchingPairs?: boolean;
  byType?: Partial<Record<CbtQuestionType, boolean>>;
}

export interface CbtAntiCheatConfig {
  detectTabSwitch: boolean;
  maxViolations: number;
  requireFullscreen: boolean;
  enablePortraitLock: boolean;
  blockCopyPaste: boolean;
}

export interface CbtStudentAccountRow {
  id: string;
  student_id: string;
  username: string;
  participant_number: string | null;
  is_active: boolean;
  is_blocked: boolean;
  block_reason: string | null;
  active_session_token: string | null;
  last_login_at: string | null;
  academic_year_id?: string | null;
  semester?: CbtSemester | null;
  can_view_exam_card?: boolean;
  created_at: string;
  updated_at: string;
}

export interface CbtAdminLogRow {
  id: string;
  actor_user_id: string | null;
  actor_name: string;
  actor_role: string;
  action: string;
  target_type: string;
  target_id: string | null;
  summary: string;
  metadata_json: Record<string, unknown>;
  created_at: string;
}

export const CBT_EXAM_CATEGORY_LABELS: Record<CbtExamCategory, string> = {
  KUIS_HARIAN: 'Kuis Harian',
  PH: 'Penilaian Harian (PH)',
  PTS_STS: 'PTS / STS',
  PAS_SAS: 'PAS / SAS',
  UJIAN_MADRASAH: 'Ujian Madrasah',
  TRYOUT: 'Tryout',
};

export const CBT_QUESTION_TYPE_LABELS: Record<CbtQuestionType, string> = {
  PG: 'Pilihan Ganda',
  PG_KOMPLEKS: 'PG Kompleks',
  BENAR_SALAH: 'Benar / Salah',
  MENJODOHKAN: 'Menjodohkan',
  ISIAN_SINGKAT: 'Isian Singkat',
  ESAI: 'Esai / Uraian',
};
