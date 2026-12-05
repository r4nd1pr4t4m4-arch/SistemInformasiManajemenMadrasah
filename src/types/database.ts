export type InstitutionType = 'MADRASAH' | 'SEKOLAH';
export type EducationLevel = 'MI' | 'SD' | 'MTS' | 'SMP' | 'MA' | 'SMA' | 'SMK' | 'MAK';

export type AppRole =
  | 'SUPERADMIN'
  | 'OPERATOR'
  | 'KEPALA_LEMBAGA'
  | 'WAKA_KESISWAAN'
  | 'WAKA_KURIKULUM'
  | 'WAKA_HUMAS'
  | 'WAKA_SARPRAS'
  | 'KEPALA_TU'
  | 'STAF_TU'
  | 'GURU'
  | 'WALI_KELAS'
  | 'GURU_WALI'
  | 'GURU_BK'
  | 'BENDAHARA'
  | 'BENDAHARA_KOMITE'
  | 'PENGELOLA_TABUNGAN'
  | 'PEMBINA_OSIM'
  | 'PEMBINA_EKSTRAKURIKULER'
  | 'PUSTAKAWAN'
  | 'SISWA'
  | 'ORANG_TUA'
  | 'ALUMNI'
  | 'UMUM';

export interface InstitutionSettings {
  id: string;
  institution_type: InstitutionType;
  education_level?: EducationLevel;
  name: string;
  short_name: string | null;
  npsn: string | null;
  nsm: string | null;
  accreditation: string | null;
  accreditation_year: number | null;
  student_org_label: string;
  head_title_label: string;
  logo_url: string | null;
  hero_image_url: string | null;
  history: string | null;
  vision: string | null;
  mission: string[];
  org_structure_url: string | null;
  headmaster_name: string | null;
  headmaster_photo_url: string | null;
  headmaster_greeting: string | null;
  address: string | null;
  phone: string | null;
  whatsapp: string | null;
  email: string | null;
  website_url: string | null;
  google_maps_embed_url: string | null;
  geofence_enabled?: boolean;
  geofence_lat: number | null;
  geofence_lng: number | null;
  geofence_radius_meters: number;
  social_links: {
    youtube?: string;
    instagram?: string;
    facebook?: string;
    tiktok?: string;
  };
}

export interface AdditionalDutyType {
  id: string;
  code: string;
  name: string;
  receives_allowance: boolean;
  monthly_allowance: number;
  description: string | null;
  is_active: boolean;
}

export type PostWorkflowStatus =
  | 'DRAFT'
  | 'PENDING_COACH_REVIEW'
  | 'PENDING_HUMAS_REVIEW'
  | 'REVISION_REQUESTED'
  | 'SCHEDULED'
  | 'PUBLISHED'
  | 'PENDING_COACH_ARCHIVE'
  | 'PENDING_HUMAS_ARCHIVE'
  | 'ARCHIVED';

export interface PostCollaboratorItem {
  id: string;
  post_id: string;
  user_id: string | null;
  student_id: string | null;
  display_name: string | null;
  role: 'LEADER' | 'MEMBER';
}

export interface PostItem {
  id: string;
  title: string;
  slug: string;
  category: 'BERITA' | 'ARTIKEL' | 'PENGUMUMAN' | 'KARYA_GURU' | 'KARYA_SISWA';
  excerpt: string | null;
  content: string;
  cover_image_url: string | null;
  author_id?: string | null;
  author_user_id?: string | null;
  author_display_name: string | null;
  extracurricular_id?: string | null;
  team_id?: string | null;
  status: PostWorkflowStatus;
  submitted_at?: string | null;
  coach_reviewed_by?: string | null;
  coach_reviewed_at?: string | null;
  coach_reviewer_name?: string | null;
  humas_reviewed_by?: string | null;
  humas_reviewed_at?: string | null;
  humas_reviewer_name?: string | null;
  review_notes?: string | null;
  archive_reason?: string | null;
  archive_requested_by?: string | null;
  archive_requested_at?: string | null;
  featured_alumni_id?: string | null;
  scheduled_publish_at?: string | null;
  is_featured?: boolean;
  tags?: string[];
  featured_alumni?: {
    id: string;
    full_name: string;
    graduation_year: number;
    current_activity: string;
    institution_or_company: string | null;
    major_or_position: string | null;
    city: string | null;
  } | null;
  collaborators?: PostCollaboratorItem[];
  published_at: string | null;
  created_at?: string | null;
}

export interface Student {
  id: string;
  nis: string | null;
  nisn: string | null;
  nik: string | null;
  full_name: string;
  gender: 'L' | 'P' | null;
  birth_place: string | null;
  birth_date: string | null;
  address: string | null;
  phone: string | null;
  father_name: string | null;
  mother_name: string | null;
  status: 'AKTIF' | 'MUTASI' | 'LULUS' | 'NONAKTIF';
  qr_token: string | null;
}
