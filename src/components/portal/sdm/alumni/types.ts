import {
  ACTIVITY_LABELS,
  ALL_ENTRY_PATHWAYS,
  ENTRY_PATHWAY_LABELS,
  type AlumniActivityType,
  type AlumniEntryPathway,
} from '@/lib/alumni/education-level';

export { ACTIVITY_LABELS, ALL_ENTRY_PATHWAYS, ENTRY_PATHWAY_LABELS };
export type { AlumniActivityType, AlumniEntryPathway };

export type SdmAlumniSection = 'lulusan' | 'tracer';

export type ActiveAccount = {
  id: string;
  full_name: string;
  email: string | null;
  phone: string | null;
};

export type AlumniGraduationDocsSummary = {
  SKL: boolean;
  IJAZAH: boolean;
  TRANSKRIP_NILAI: boolean;
};

export type AlumniStudent = {
  id: string;
  profile_id: string | null;
  nis: string | null;
  nisn: string | null;
  full_name: string;
  phone: string | null;
  email: string | null;
  birth_date?: string | null;
  mother_name?: string | null;
  graduation_year: number | null;
  can_access_graduation_docs?: boolean;
  graduation_docs?: AlumniGraduationDocsSummary;
  profile?: ActiveAccount | null;
};

export type ActiveStudent = {
  id: string;
  full_name: string;
  nis: string | null;
  nisn: string | null;
};

export type AlumniTracer = {
  id: string;
  student_id: string | null;
  full_name: string;
  nisn?: string | null;
  graduation_year: number;
  phone: string | null;
  email: string | null;
  current_activity: AlumniActivityType;
  institution_or_company: string | null;
  major_or_position: string | null;
  entry_pathway?: AlumniEntryPathway | null;
  city: string | null;
  testimonial: string | null;
  verification_status?: 'PENDING_VERIFICATION' | 'APPROVED' | 'REJECTED';
  verification_notes?: string | null;
  is_public_consent?: boolean;
  feedback_rating?: number | null;
  feedback_notes?: string | null;
};

export type WorkspaceMessage = {
  type: 'ok' | 'err';
  text: string;
};

export const EMPTY_TRACER_FORM = {
  student_id: '',
  full_name: '',
  graduation_year: String(new Date().getFullYear()),
  phone: '',
  email: '',
  current_activity: 'LANJUT_MA' as AlumniActivityType,
  institution_or_company: '',
  major_or_position: '',
  entry_pathway: '' as AlumniEntryPathway | '',
  city: '',
  testimonial: '',
  is_public_consent: true,
  feedback_rating: '' as string,
  feedback_notes: '',
};

export type TracerFormState = typeof EMPTY_TRACER_FORM;

export const PAGE_SIZE = 12;
