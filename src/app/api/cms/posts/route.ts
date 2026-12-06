import { NextResponse } from 'next/server';
import { z } from 'zod';
import { createSupabaseAdminClient, isSupabaseAdminConfigured } from '@/lib/supabase/admin';
import { getCurrentUserWithRoles } from '@/lib/auth/session';
import { sanitizeApiError } from '@/lib/security/api-error';
import { sanitizeRichTextHtml, stripHtmlToPlainText } from '@/lib/security/rich-text';
import {
  notifyCmsEditorialEvent,
  notifyCmsPostPublished,
} from '@/lib/notifications/event-hooks';
import { toPublicMediaProxyUrl } from '@/lib/storage/r2-url-helper';
import {
  canCancelSubmissionWithinWindow,
  resolveJournalismAccess,
  STUDENT_ALLOWED_POST_CATEGORIES,
} from '@/lib/cms/journalism-auth';
import {
  normalizeCmsTags,
  promoteDueScheduledPosts,
} from '@/lib/cms/scheduled-publisher';
import type { PostWorkflowStatus } from '@/types/database';

function isValidCoverUrl(val: string | null | undefined): boolean {
  if (!val) return true;
  const trimmed = val.trim();
  if (!trimmed) return true;
  return (
    /^https?:\/\//i.test(trimmed) ||
    (trimmed.startsWith('/') && !trimmed.startsWith('//'))
  );
}

const CreatePostSchema = z.object({
  title: z
    .string()
    .max(1000, 'Judul artikel terlalu panjang.')
    .refine((val) => stripHtmlToPlainText(val).length >= 4, {
      message: 'Judul artikel minimal 4 karakter teks.',
    }),
  category: z.enum(['BERITA', 'ARTIKEL', 'PENGUMUMAN', 'KARYA_GURU', 'KARYA_SISWA']),
  excerpt: z.string().max(5000, 'Ringkasan terlalu panjang.').optional().default(''),
  content: z
    .string()
    .max(200000, 'Isi konten artikel terlalu panjang.')
    .refine((val) => stripHtmlToPlainText(val).length >= 10, {
      message: 'Isi konten artikel minimal 10 karakter teks.',
    }),
  cover_image_url: z
    .string()
    .max(2048, 'URL gambar sampul terlalu panjang.')
    .optional()
    .nullable()
    .refine((val) => isValidCoverUrl(val), {
      message: 'URL gambar sampul harus diawali http://, https://, atau /.',
    }),
  author_display_name: z
    .string()
    .max(150, 'Nama penulis terlalu panjang.')
    .optional()
    .default('Tim Redaksi'),
  status: z
    .enum([
      'DRAFT',
      'PENDING_COACH_REVIEW',
      'PENDING_HUMAS_REVIEW',
      'SCHEDULED',
      'PUBLISHED',
      'ARCHIVED',
    ])
    .default('DRAFT'),
  scheduled_publish_at: z.string().max(64).optional().nullable(),
  is_featured: z.boolean().optional().default(false),
  tags: z.array(z.string().max(40)).max(10).optional().default([]),
  extracurricular_id: z.string().uuid().optional().nullable(),
  team_id: z.string().uuid().optional().nullable(),
  collaborator_student_ids: z.array(z.string().uuid()).max(30).optional().default([]),
  featured_alumni_id: z.string().uuid().optional().nullable(),
});

const PatchActionEnum = z.enum([
  'SAVE_DRAFT',
  'SUBMIT_FOR_REVIEW',
  'CANCEL_SUBMISSION',
  'COACH_APPROVE',
  'COACH_REQUEST_REVISION',
  'HUMAS_PUBLISH',
  'HUMAS_SCHEDULE',
  'HUMAS_REQUEST_REVISION',
  'REQUEST_ARCHIVE',
  'COACH_APPROVE_ARCHIVE',
  'COACH_REJECT_ARCHIVE',
  'HUMAS_APPROVE_ARCHIVE',
  'HUMAS_REJECT_ARCHIVE',
  'ADMIN_UPDATE',
]);

const UpdatePostSchema = z.object({
  id: z.string().uuid(),
  action: PatchActionEnum.optional().default('SAVE_DRAFT'),
  title: z
    .string()
    .max(1000, 'Judul artikel terlalu panjang.')
    .refine((val) => stripHtmlToPlainText(val).length >= 4, {
      message: 'Judul artikel minimal 4 karakter teks.',
    })
    .optional(),
  category: z
    .enum(['BERITA', 'ARTIKEL', 'PENGUMUMAN', 'KARYA_GURU', 'KARYA_SISWA'])
    .optional(),
  excerpt: z.string().max(5000, 'Ringkasan terlalu panjang.').optional(),
  content: z
    .string()
    .max(200000, 'Isi konten artikel terlalu panjang.')
    .refine((val) => stripHtmlToPlainText(val).length >= 10, {
      message: 'Isi konten artikel minimal 10 karakter teks.',
    })
    .optional(),
  cover_image_url: z
    .string()
    .max(2048, 'URL gambar sampul terlalu panjang.')
    .optional()
    .nullable()
    .refine((val) => isValidCoverUrl(val), {
      message: 'URL gambar sampul harus diawali http://, https://, atau /.',
    }),
  author_display_name: z.string().max(150, 'Nama penulis terlalu panjang.').optional(),
  status: z
    .enum([
      'DRAFT',
      'PENDING_COACH_REVIEW',
      'PENDING_HUMAS_REVIEW',
      'REVISION_REQUESTED',
      'SCHEDULED',
      'PUBLISHED',
      'PENDING_COACH_ARCHIVE',
      'PENDING_HUMAS_ARCHIVE',
      'ARCHIVED',
    ])
    .optional(),
  team_id: z.string().uuid().optional().nullable(),
  collaborator_student_ids: z.array(z.string().uuid()).max(30).optional(),
  featured_alumni_id: z.string().uuid().optional().nullable(),
  scheduled_publish_at: z.string().max(64).optional().nullable(),
  is_featured: z.boolean().optional(),
  tags: z.array(z.string().max(40)).max(10).optional(),
  review_notes: z.string().max(2000, 'Catatan revisi terlalu panjang.').optional().nullable(),
  archive_reason: z.string().max(2000, 'Alasan pengarsipan terlalu panjang.').optional().nullable(),
});

function toSlug(title: string): string {
  const base = stripHtmlToPlainText(title)
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, '')
    .trim()
    .replace(/\s+/g, '-')
    .slice(0, 60);
  return `${base || 'artikel'}-${Date.now().toString().slice(-5)}`;
}

async function getJournalismCoachUserIds(
  supabase: ReturnType<typeof createSupabaseAdminClient>,
  extracurricularId?: string | null,
  activeYearId?: string | null
): Promise<string[]> {
  let termId = activeYearId || null;
  if (!termId) {
    const { data: activeTerm } = await supabase
      .from('academic_years')
      .select('id')
      .eq('is_active', true)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    termId = activeTerm?.id ? String(activeTerm.id) : null;
  }
  if (!termId) return [];

  let query = supabase
    .from('extracurricular_coaches')
    .select(
      'coach_teacher_id, coach:teachers_staff(profile_id), extracurricular:extracurriculars!inner(is_journalism, is_active)'
    )
    .eq('academic_year_id', termId)
    .eq('extracurricular.is_journalism', true)
    .eq('extracurricular.is_active', true);

  if (extracurricularId) {
    query = query.eq('extracurricular_id', extracurricularId);
  }

  const { data } = await query;
  const ids = new Set<string>();
  for (const row of data || []) {
    const coach = row.coach as { profile_id?: string | null } | Array<{ profile_id?: string | null }> | null;
    const profileId = Array.isArray(coach) ? coach[0]?.profile_id : coach?.profile_id;
    if (profileId) ids.add(profileId);
  }
  return Array.from(ids);
}

async function getPostCollaboratorUserIds(
  supabase: ReturnType<typeof createSupabaseAdminClient>,
  postId: string,
  authorUserId?: string | null
): Promise<string[]> {
  const { data } = await supabase
    .from('post_collaborators')
    .select('user_id')
    .eq('post_id', postId);
  const ids = new Set<string>();
  if (authorUserId) ids.add(authorUserId);
  for (const row of data || []) {
    if (row.user_id) ids.add(String(row.user_id));
  }
  return Array.from(ids);
}

async function syncPostCollaborators(params: {
  supabase: ReturnType<typeof createSupabaseAdminClient>;
  postId: string;
  creatorUserId: string;
  creatorStudentId: string | null;
  creatorName: string;
  teamId?: string | null;
  collaboratorStudentIds?: string[];
}) {
  const { supabase, postId, creatorUserId, creatorStudentId, creatorName, teamId, collaboratorStudentIds } = params;

  const entries: Array<{
    post_id: string;
    user_id: string | null;
    student_id: string | null;
    display_name: string;
    role: 'LEADER' | 'MEMBER';
  }> = [];

  if (teamId) {
    const { data: teamMembers } = await supabase
      .from('extracurricular_team_members')
      .select('student_id, role, student:students(id, full_name, profile_id)')
      .eq('team_id', teamId);

    for (const tm of teamMembers || []) {
      const st = tm.student as
        | { id: string; full_name: string; profile_id: string | null }
        | Array<{ id: string; full_name: string; profile_id: string | null }>
        | null;
      const stObj = Array.isArray(st) ? st[0] : st;
      if (stObj) {
        entries.push({
          post_id: postId,
          user_id: stObj.profile_id || null,
          student_id: stObj.id,
          display_name: stObj.full_name,
          role: tm.role === 'LEADER' ? 'LEADER' : 'MEMBER',
        });
      }
    }
  } else {
    const memberIds = Array.from(
      new Set((collaboratorStudentIds || []).filter((sid) => sid && sid !== creatorStudentId))
    );

    if (creatorStudentId) {
      entries.push({
        post_id: postId,
        user_id: creatorUserId,
        student_id: creatorStudentId,
        display_name: creatorName,
        role: 'LEADER',
      });
    } else {
      entries.push({
        post_id: postId,
        user_id: creatorUserId,
        student_id: null,
        display_name: creatorName,
        role: 'LEADER',
      });
    }

    if (memberIds.length > 0) {
      const { data: students } = await supabase
        .from('students')
        .select('id, full_name, profile_id')
        .in('id', memberIds);

      for (const st of students || []) {
        entries.push({
          post_id: postId,
          user_id: st.profile_id ? String(st.profile_id) : null,
          student_id: String(st.id),
          display_name: String(st.full_name),
          role: 'MEMBER',
        });
      }
    }
  }

  if (entries.length > 0) {
    await supabase.from('post_collaborators').delete().eq('post_id', postId);
    await supabase.from('post_collaborators').insert(entries);
  }
}

export async function GET() {
  if (!isSupabaseAdminConfigured()) {
    return NextResponse.json({ posts: [] });
  }

  const supabase = createSupabaseAdminClient();
  await promoteDueScheduledPosts(supabase).catch(() => null);
  const session = await getCurrentUserWithRoles();
  const access = await resolveJournalismAccess(supabase, session);

  let query = supabase
    .from('posts')
    .select('*')
    .order('created_at', { ascending: false })
    .limit(100);

  if (!access.canAccessCmsBerita) {
    query = query.eq('status', 'PUBLISHED');
  }

  const { data: rawPosts, error } = await query;
  if (error) return NextResponse.json({ error: sanitizeApiError(error) }, { status: 500 });

  const postRows = rawPosts || [];
  const postIds = postRows.map((p) => String(p.id));

  // Fetch collaborators & reviewer names
  const collaboratorsByPost = new Map<
    string,
    Array<{
      id: string;
      post_id: string;
      user_id: string | null;
      student_id: string | null;
      display_name: string | null;
      role: 'LEADER' | 'MEMBER';
    }>
  >();
  if (postIds.length > 0) {
    const { data: collabRows } = await supabase
      .from('post_collaborators')
      .select('id, post_id, user_id, student_id, display_name, role')
      .in('post_id', postIds);

    for (const c of collabRows || []) {
      const pid = String(c.post_id);
      const list = collaboratorsByPost.get(pid) || [];
      list.push({
        id: String(c.id),
        post_id: pid,
        user_id: c.user_id ? String(c.user_id) : null,
        student_id: c.student_id ? String(c.student_id) : null,
        display_name: c.display_name ? String(c.display_name) : null,
        role: c.role === 'LEADER' ? 'LEADER' : 'MEMBER',
      });
      collaboratorsByPost.set(pid, list);
    }
  }

  // Filter visibility for journalism students (only own/team drafts + all published)
  const visiblePosts = postRows.filter((post) => {
    if (post.status === 'PUBLISHED') return true;
    if (access.isHumasOrAdmin || access.isCmsViewer || access.isJournalismCoach) return true;
    if (access.isJournalismStudent && session) {
      if (post.author_user_id === session.userId) return true;
      const collabs = collaboratorsByPost.get(String(post.id)) || [];
      return collabs.some(
        (c) =>
          c.user_id === session.userId ||
          (access.studentId && c.student_id === access.studentId)
      );
    }
    return false;
  });

  // Resolve reviewer names
  const reviewerIds = new Set<string>();
  for (const p of visiblePosts) {
    if (p.coach_reviewed_by) reviewerIds.add(String(p.coach_reviewed_by));
    if (p.humas_reviewed_by) reviewerIds.add(String(p.humas_reviewed_by));
  }
  const reviewerNameMap = new Map<string, string>();
  if (reviewerIds.size > 0) {
    const { data: profiles } = await supabase
      .from('profiles')
      .select('id, full_name')
      .in('id', Array.from(reviewerIds));
    for (const pr of profiles || []) {
      reviewerNameMap.set(String(pr.id), String(pr.full_name));
    }
  }

  const posts = visiblePosts.map((post) => ({
    ...post,
    cover_image_url: post.cover_image_url ? toPublicMediaProxyUrl(post.cover_image_url) : null,
    collaborators: collaboratorsByPost.get(String(post.id)) || [],
    coach_reviewer_name: post.coach_reviewed_by
      ? reviewerNameMap.get(String(post.coach_reviewed_by)) || null
      : null,
    humas_reviewer_name: post.humas_reviewed_by
      ? reviewerNameMap.get(String(post.humas_reviewed_by)) || null
      : null,
  }));

  if (!access.canAccessCmsBerita) {
    return NextResponse.json({ posts });
  }

  // Also load journalism members, teams, and approved alumni for the editor UI
  const journalismMembers: Array<{ id: string; full_name: string; nis: string | null }> = [];
  let journalismTeams: Array<{
    id: string;
    name: string;
    extracurricular_id: string;
    leader_student_id: string | null;
    members: Array<{ student_id: string; role: 'LEADER' | 'MEMBER'; full_name: string }>;
  }> = [];

  if (access.journalismEkskulIds.length > 0 && access.activeAcademicYear?.id) {
    const [memRes, teamRes] = await Promise.all([
      supabase
        .from('extracurricular_members')
        .select('student:students(id, full_name, nis)')
        .eq('academic_year_id', access.activeAcademicYear.id)
        .in('extracurricular_id', access.journalismEkskulIds),
      supabase
        .from('extracurricular_teams')
        .select(
          'id, name, extracurricular_id, leader_student_id, members:extracurricular_team_members(student_id, role, student:students(full_name))'
        )
        .eq('academic_year_id', access.activeAcademicYear.id)
        .in('extracurricular_id', access.journalismEkskulIds)
        .eq('is_active', true),
    ]);

    const seenStudents = new Set<string>();
    for (const row of memRes.data || []) {
      const st = row.student as
        | { id: string; full_name: string; nis: string | null }
        | Array<{ id: string; full_name: string; nis: string | null }>
        | null;
      const stObj = Array.isArray(st) ? st[0] : st;
      if (stObj && !seenStudents.has(stObj.id)) {
        seenStudents.add(stObj.id);
        journalismMembers.push(stObj);
      }
    }

    journalismTeams = (teamRes.data || []).map((t) => ({
      id: String(t.id),
      name: String(t.name),
      extracurricular_id: String(t.extracurricular_id),
      leader_student_id: t.leader_student_id ? String(t.leader_student_id) : null,
      members: ((t.members as Array<{ student_id: string; role: string; student?: { full_name?: string } | Array<{ full_name?: string }> }>) || []).map(
        (m) => {
          const stObj = Array.isArray(m.student) ? m.student[0] : m.student;
          return {
            student_id: String(m.student_id),
            role: m.role === 'LEADER' ? 'LEADER' : 'MEMBER',
            full_name: stObj?.full_name || 'Siswa',
          };
        }
      ),
    }));
  }

  const { data: approvedAlumni } = await supabase
    .from('alumni_tracers')
    .select('id, full_name, graduation_year, institution_or_company')
    .eq('verification_status', 'APPROVED')
    .eq('is_public_consent', true)
    .order('graduation_year', { ascending: false })
    .limit(100);

  return NextResponse.json(
    {
      posts,
      access,
      journalismMembers,
      journalismTeams,
      approvedAlumni: approvedAlumni || [],
    },
    {
      headers: {
        'Cache-Control': 'private, no-store',
      },
    }
  );
}

export async function POST(request: Request) {
  if (!isSupabaseAdminConfigured()) {
    return NextResponse.json({ error: 'Supabase belum dikonfigurasi.' }, { status: 503 });
  }

  const session = await getCurrentUserWithRoles();
  if (!session) {
    return NextResponse.json(
      { error: 'Silakan login terlebih dahulu untuk mengakses fitur ini.' },
      { status: 401 }
    );
  }

  const supabase = createSupabaseAdminClient();
  const access = await resolveJournalismAccess(supabase, session);

  if (!access.isHumasOrAdmin && !access.isJournalismCoach && !access.isJournalismStudent) {
    return NextResponse.json(
      { error: 'Akses ditolak. Fitur ini hanya untuk Tim CMS, Pembina, atau Anggota Ekskul Jurnalistik.' },
      { status: 403 }
    );
  }

  try {
    const body = await request.json();
    const parsed = CreatePostSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: 'Data artikel tidak valid.', details: parsed.error.flatten() },
        { status: 400 }
      );
    }

    const input = parsed.data;
    const studentOnly = access.isJournalismStudent && !access.isJournalismCoach && !access.isHumasOrAdmin;

    if (
      studentOnly &&
      !STUDENT_ALLOWED_POST_CATEGORIES.includes(
        input.category as (typeof STUDENT_ALLOWED_POST_CATEGORIES)[number]
      )
    ) {
      return NextResponse.json(
        { error: 'Siswa Jurnalistik hanya dapat membuat kategori Berita, Artikel, atau Karya Siswa.' },
        { status: 403 }
      );
    }

    let targetStatus: PostWorkflowStatus = input.status;
    if (studentOnly) {
      targetStatus =
        input.status === 'PENDING_COACH_REVIEW' ? 'PENDING_COACH_REVIEW' : 'DRAFT';
      if (targetStatus === 'PENDING_COACH_REVIEW' && input.team_id) {
        const { data: teamRow } = await supabase
          .from('extracurricular_teams')
          .select('leader_student_id')
          .eq('id', input.team_id)
          .maybeSingle();
        if (!teamRow || teamRow.leader_student_id !== access.studentId) {
          targetStatus = 'DRAFT';
        }
      }
    } else if (access.isJournalismCoach && !access.isHumasOrAdmin) {
      targetStatus =
        input.status === 'PUBLISHED' || input.status === 'PENDING_HUMAS_REVIEW'
          ? 'PENDING_HUMAS_REVIEW'
          : 'DRAFT';
    }

    const sanitizedTitle = sanitizeRichTextHtml(input.title, 'inline-single');
    const sanitizedExcerpt = sanitizeRichTextHtml(input.excerpt, 'inline');
    const sanitizedContent = sanitizeRichTextHtml(input.content, 'block');

    const defaultEkskulId =
      input.extracurricular_id ||
      access.memberJournalismEkskulIds[0] ||
      access.coachedJournalismEkskulIds[0] ||
      null;

    let scheduledIso: string | null = null;
    if (targetStatus === 'SCHEDULED') {
      if (!access.isHumasOrAdmin) {
        targetStatus = 'DRAFT';
      } else {
        const parsedSchedule = input.scheduled_publish_at
          ? new Date(input.scheduled_publish_at)
          : null;
        if (!parsedSchedule || Number.isNaN(parsedSchedule.getTime())) {
          return NextResponse.json(
            { error: 'Tanggal & waktu penjadwalan terbit tidak valid.' },
            { status: 400 }
          );
        }
        scheduledIso = parsedSchedule.toISOString();
      }
    }

    const nowIso = new Date().toISOString();
    const { data, error } = await supabase
      .from('posts')
      .insert({
        title: sanitizedTitle,
        slug: toSlug(sanitizedTitle),
        category: input.category,
        excerpt: sanitizedExcerpt,
        content: sanitizedContent,
        cover_image_url: input.cover_image_url || null,
        author_id: session.userId,
        author_user_id: session.userId,
        author_display_name: input.author_display_name || session.fullName,
        extracurricular_id: defaultEkskulId,
        team_id: input.team_id || null,
        featured_alumni_id: input.featured_alumni_id || null,
        is_featured: access.isHumasOrAdmin ? Boolean(input.is_featured) : false,
        tags: normalizeCmsTags(input.tags),
        status: targetStatus,
        scheduled_publish_at: scheduledIso,
        submitted_at: targetStatus === 'PENDING_COACH_REVIEW' ? nowIso : null,
        published_at: targetStatus === 'PUBLISHED' ? nowIso : null,
        humas_reviewed_by:
          targetStatus === 'PUBLISHED' || targetStatus === 'SCHEDULED' ? session.userId : null,
        humas_reviewed_at:
          targetStatus === 'PUBLISHED' || targetStatus === 'SCHEDULED' ? nowIso : null,
      })
      .select('*')
      .single();

    if (error || !data) {
      return NextResponse.json({ error: sanitizeApiError(error) }, { status: 500 });
    }

    // Sync collaborators for student/team posts
    if (studentOnly || input.team_id || input.collaborator_student_ids.length > 0) {
      await syncPostCollaborators({
        supabase,
        postId: String(data.id),
        creatorUserId: session.userId,
        creatorStudentId: access.studentId,
        creatorName: access.studentName || session.fullName,
        teamId: input.team_id,
        collaboratorStudentIds: input.collaborator_student_ids,
      });
    }

    await supabase.from('post_review_logs').insert({
      post_id: data.id,
      actor_user_id: session.userId,
      actor_name: session.fullName,
      actor_role_label: access.isHumasOrAdmin
        ? 'Admin/Humas'
        : access.isJournalismCoach
        ? 'Pembina Jurnalistik'
        : 'Siswa Jurnalistik',
      from_status: null,
      to_status: targetStatus,
      notes: 'Naskah dibuat',
    });

    if (targetStatus === 'PENDING_COACH_REVIEW') {
      const coachUserIds = await getJournalismCoachUserIds(
        supabase,
        defaultEkskulId,
        access.activeAcademicYear?.id
      );
      await notifyCmsEditorialEvent({
        postId: String(data.id),
        title: 'Naskah Jurnalistik Baru Menunggu Kurasi',
        body: `"${stripHtmlToPlainText(data.title)}" diajukan oleh ${session.fullName} untuk dikurasi Pembina.`,
        userIds: coachUserIds,
        createdBy: session.userId,
        dedupeSuffix: 'submit-coach',
      });
    } else if (targetStatus === 'PENDING_HUMAS_REVIEW') {
      await notifyCmsEditorialEvent({
        postId: String(data.id),
        title: 'Naskah Menunggu Persetujuan Humas',
        body: `"${stripHtmlToPlainText(data.title)}" diteruskan oleh Pembina Jurnalistik untuk persetujuan terbit.`,
        roles: ['SUPERADMIN', 'OPERATOR', 'WAKA_HUMAS'],
        createdBy: session.userId,
        dedupeSuffix: 'submit-humas',
      });
    } else if (targetStatus === 'PUBLISHED') {
      await notifyCmsPostPublished({
        postId: data.id,
        title: stripHtmlToPlainText(data.title),
        slug: data.slug,
        category: data.category,
        createdBy: session.userId,
      });
    }

    const normalizedPost = {
      ...data,
      cover_image_url: data.cover_image_url
        ? toPublicMediaProxyUrl(data.cover_image_url)
        : null,
    };
    return NextResponse.json({ post: normalizedPost });
  } catch {
    return NextResponse.json({ error: 'Gagal menyimpan artikel.' }, { status: 500 });
  }
}

export async function PATCH(request: Request) {
  if (!isSupabaseAdminConfigured()) {
    return NextResponse.json({ error: 'Supabase belum dikonfigurasi.' }, { status: 503 });
  }

  const session = await getCurrentUserWithRoles();
  if (!session) {
    return NextResponse.json(
      { error: 'Silakan login terlebih dahulu untuk mengakses fitur ini.' },
      { status: 401 }
    );
  }

  const supabase = createSupabaseAdminClient();
  const access = await resolveJournalismAccess(supabase, session);

  if (!access.isHumasOrAdmin && !access.isJournalismCoach && !access.isJournalismStudent) {
    return NextResponse.json(
      { error: 'Akses ditolak. Peran akun Anda tidak memiliki izin untuk modul ini.' },
      { status: 403 }
    );
  }

  try {
    const body = await request.json();
    const parsed = UpdatePostSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: 'Data pembaruan artikel tidak valid.', details: parsed.error.flatten() },
        { status: 400 }
      );
    }

    const input = parsed.data;
    const { data: existing, error: fetchErr } = await supabase
      .from('posts')
      .select('*')
      .eq('id', input.id)
      .maybeSingle();

    if (fetchErr || !existing) {
      return NextResponse.json({ error: 'Artikel tidak ditemukan.' }, { status: 404 });
    }

    const { data: collabRows } = await supabase
      .from('post_collaborators')
      .select('user_id, student_id, role')
      .eq('post_id', input.id);

    const collabs = collabRows || [];
    const isCreator = existing.author_user_id === session.userId;
    const myCollab = collabs.find(
      (c) =>
        c.user_id === session.userId ||
        (access.studentId && c.student_id === access.studentId)
    );
    const isCollaborator = isCreator || Boolean(myCollab);
    const isTeamLeader =
      (myCollab && myCollab.role === 'LEADER') ||
      (collabs.length === 0 && isCreator);

    const studentOnly =
      access.isJournalismStudent && !access.isJournalismCoach && !access.isHumasOrAdmin;
    const isCoachOrHumas = access.isJournalismCoach || access.isHumasOrAdmin;

    if (studentOnly && !isCollaborator) {
      return NextResponse.json(
        { error: 'Anda tidak terdaftar sebagai penulis atau anggota tim artikel ini.' },
        { status: 403 }
      );
    }

    const currentStatus = existing.status as PostWorkflowStatus;
    const nowIso = new Date().toISOString();
    const updates: Record<string, unknown> = { updated_at: nowIso };
    let nextStatus: PostWorkflowStatus = currentStatus;
    let logNote = '';

    // Apply content updates if allowed
    const hasContentFields =
      input.title !== undefined ||
      input.content !== undefined ||
      input.excerpt !== undefined ||
      input.category !== undefined ||
      input.cover_image_url !== undefined ||
      input.author_display_name !== undefined ||
      input.featured_alumni_id !== undefined ||
      input.tags !== undefined ||
      input.is_featured !== undefined;

    if (hasContentFields) {
      const studentEditableStatuses: PostWorkflowStatus[] = ['DRAFT', 'REVISION_REQUESTED'];
      if (studentOnly && !studentEditableStatuses.includes(currentStatus)) {
        return NextResponse.json(
          {
            error:
              'Naskah sedang dalam proses kurasi atau sudah terbit, sehingga tidak dapat diedit saat ini.',
          },
          { status: 403 }
        );
      }

      if (
        studentOnly &&
        input.category &&
        !STUDENT_ALLOWED_POST_CATEGORIES.includes(
          input.category as (typeof STUDENT_ALLOWED_POST_CATEGORIES)[number]
        )
      ) {
        return NextResponse.json(
          { error: 'Kategori tersebut hanya dapat digunakan oleh Pembina atau Admin/Humas.' },
          { status: 403 }
        );
      }

      if (input.title !== undefined) {
        updates.title = sanitizeRichTextHtml(input.title, 'inline-single');
      }
      if (input.excerpt !== undefined) {
        updates.excerpt = sanitizeRichTextHtml(input.excerpt, 'inline');
      }
      if (input.content !== undefined) {
        updates.content = sanitizeRichTextHtml(input.content, 'block');
      }
      if (input.category !== undefined) updates.category = input.category;
      if (input.cover_image_url !== undefined) {
        updates.cover_image_url = input.cover_image_url || null;
      }
      if (input.author_display_name !== undefined) {
        updates.author_display_name = input.author_display_name;
      }
      if (input.featured_alumni_id !== undefined) {
        updates.featured_alumni_id = input.featured_alumni_id || null;
      }
      if (input.team_id !== undefined) {
        updates.team_id = input.team_id || null;
      }
      if (input.tags !== undefined) {
        updates.tags = normalizeCmsTags(input.tags);
      }
      if (input.is_featured !== undefined && access.isHumasOrAdmin) {
        updates.is_featured = Boolean(input.is_featured);
      }
    }

    // Workflow state transitions
    switch (input.action) {
      case 'SAVE_DRAFT': {
        if (studentOnly && !['DRAFT', 'REVISION_REQUESTED'].includes(currentStatus)) {
          return NextResponse.json(
            { error: 'Hanya draf atau naskah revisi yang dapat disimpan.' },
            { status: 400 }
          );
        }
        break;
      }

      case 'SUBMIT_FOR_REVIEW': {
        if (!isTeamLeader && !isCoachOrHumas) {
          return NextResponse.json(
            { error: 'Hanya Ketua Tim atau penulis tunggal yang dapat mengajukan kurasi.' },
            { status: 403 }
          );
        }
        if (!['DRAFT', 'REVISION_REQUESTED'].includes(currentStatus)) {
          return NextResponse.json(
            { error: 'Artikel hanya dapat diajukan dari status Draf atau Perlu Revisi.' },
            { status: 400 }
          );
        }
        nextStatus = 'PENDING_COACH_REVIEW';
        updates.status = nextStatus;
        updates.submitted_at = nowIso;
        updates.review_notes = null;
        logNote = 'Diajukan untuk kurasi Pembina Jurnalistik';
        break;
      }

      case 'CANCEL_SUBMISSION': {
        if (!isTeamLeader && !isCoachOrHumas) {
          return NextResponse.json(
            { error: 'Hanya Ketua Tim atau penulis tunggal yang dapat membatalkan ajuan.' },
            { status: 403 }
          );
        }
        if (currentStatus !== 'PENDING_COACH_REVIEW') {
          return NextResponse.json(
            { error: 'Ajuan sudah diproses atau tidak berada pada tahap menunggu kurasi Pembina.' },
            { status: 400 }
          );
        }
        if (!canCancelSubmissionWithinWindow(existing.submitted_at)) {
          return NextResponse.json(
            {
              error:
                'Batas waktu 15 menit untuk membatalkan ajuan kurasi telah berakhir.',
            },
            { status: 400 }
          );
        }
        nextStatus = 'DRAFT';
        updates.status = nextStatus;
        updates.submitted_at = null;
        logNote = 'Ajuan kurasi dibatalkan oleh penulis (< 15 menit)';
        break;
      }

      case 'COACH_APPROVE': {
        if (!isCoachOrHumas) {
          return NextResponse.json(
            { error: 'Hanya Pembina Jurnalistik atau Admin/Humas yang dapat menyetujui kurasi tahap 1.' },
            { status: 403 }
          );
        }
        if (currentStatus !== 'PENDING_COACH_REVIEW') {
          return NextResponse.json(
            { error: 'Artikel tidak sedang menunggu kurasi Pembina.' },
            { status: 400 }
          );
        }
        nextStatus = 'PENDING_HUMAS_REVIEW';
        updates.status = nextStatus;
        updates.coach_reviewed_by = session.userId;
        updates.coach_reviewed_at = nowIso;
        if (input.review_notes !== undefined) updates.review_notes = input.review_notes;
        logNote = input.review_notes || 'Disetujui Pembina, diteruskan ke Waka Humas/Admin';
        break;
      }

      case 'COACH_REQUEST_REVISION': {
        if (!isCoachOrHumas) {
          return NextResponse.json(
            { error: 'Hanya Pembina Jurnalistik atau Admin/Humas yang dapat meminta revisi.' },
            { status: 403 }
          );
        }
        if (currentStatus !== 'PENDING_COACH_REVIEW') {
          return NextResponse.json(
            { error: 'Artikel tidak sedang menunggu kurasi Pembina.' },
            { status: 400 }
          );
        }
        const notes = (input.review_notes || '').trim();
        if (notes.length < 3) {
          return NextResponse.json(
            { error: 'Mohon isi catatan revisi minimal 3 karakter.' },
            { status: 400 }
          );
        }
        nextStatus = 'REVISION_REQUESTED';
        updates.status = nextStatus;
        updates.coach_reviewed_by = session.userId;
        updates.coach_reviewed_at = nowIso;
        updates.review_notes = notes;
        logNote = `Revisi dari Pembina: ${notes}`;
        break;
      }

      case 'HUMAS_PUBLISH': {
        if (!access.isHumasOrAdmin) {
          return NextResponse.json(
            { error: 'Hanya Waka Humas / Admin CMS yang dapat menerbitkan artikel.' },
            { status: 403 }
          );
        }
        nextStatus = 'PUBLISHED';
        updates.status = nextStatus;
        updates.scheduled_publish_at = null;
        updates.humas_reviewed_by = session.userId;
        updates.humas_reviewed_at = nowIso;
        updates.published_at = existing.published_at || nowIso;
        if (input.review_notes !== undefined) updates.review_notes = input.review_notes;
        logNote = 'Disetujui dan diterbitkan oleh Waka Humas/Admin';
        break;
      }

      case 'HUMAS_SCHEDULE': {
        if (!access.isHumasOrAdmin) {
          return NextResponse.json(
            { error: 'Hanya Waka Humas / Admin CMS yang dapat menjadwalkan terbit artikel.' },
            { status: 403 }
          );
        }
        const parsedSchedule = input.scheduled_publish_at
          ? new Date(input.scheduled_publish_at)
          : null;
        if (!parsedSchedule || Number.isNaN(parsedSchedule.getTime())) {
          return NextResponse.json(
            { error: 'Tanggal & waktu penjadwalan terbit wajib diisi dengan format valid.' },
            { status: 400 }
          );
        }
        nextStatus = 'SCHEDULED';
        updates.status = nextStatus;
        updates.scheduled_publish_at = parsedSchedule.toISOString();
        updates.humas_reviewed_by = session.userId;
        updates.humas_reviewed_at = nowIso;
        logNote = `Dijadwalkan terbit otomatis pada ${parsedSchedule.toISOString()}`;
        break;
      }

      case 'HUMAS_REQUEST_REVISION': {
        if (!access.isHumasOrAdmin) {
          return NextResponse.json(
            { error: 'Hanya Waka Humas / Admin CMS yang dapat mengembalikan naskah dari tahap ini.' },
            { status: 403 }
          );
        }
        if (!['PENDING_HUMAS_REVIEW', 'PENDING_COACH_REVIEW', 'SCHEDULED'].includes(currentStatus)) {
          return NextResponse.json(
            { error: 'Artikel tidak sedang dalam tahap kurasi atau penjadwalan terbit.' },
            { status: 400 }
          );
        }
        const notes = (input.review_notes || '').trim();
        if (notes.length < 3) {
          return NextResponse.json(
            { error: 'Mohon isi catatan revisi minimal 3 karakter.' },
            { status: 400 }
          );
        }
        nextStatus = 'REVISION_REQUESTED';
        updates.status = nextStatus;
        updates.humas_reviewed_by = session.userId;
        updates.humas_reviewed_at = nowIso;
        updates.review_notes = notes;
        logNote = `Revisi dari Humas/Admin: ${notes}`;
        break;
      }

      case 'REQUEST_ARCHIVE': {
        if (!isTeamLeader && !isCoachOrHumas) {
          return NextResponse.json(
            { error: 'Hanya Ketua Tim atau penulis tunggal yang dapat mengajukan pengarsipan.' },
            { status: 403 }
          );
        }
        if (currentStatus !== 'PUBLISHED') {
          return NextResponse.json(
            { error: 'Hanya artikel yang sudah terbit yang dapat diajukan pengarsipan.' },
            { status: 400 }
          );
        }
        const reason = (input.archive_reason || '').trim();
        if (reason.length < 5) {
          return NextResponse.json(
            { error: 'Mohon isi alasan pengarsipan minimal 5 karakter.' },
            { status: 400 }
          );
        }
        nextStatus = 'PENDING_COACH_ARCHIVE';
        updates.status = nextStatus;
        updates.archive_reason = reason;
        updates.archive_requested_by = session.userId;
        updates.archive_requested_at = nowIso;
        logNote = `Pengajuan arsip: ${reason}`;
        break;
      }

      case 'COACH_APPROVE_ARCHIVE': {
        if (!isCoachOrHumas) {
          return NextResponse.json(
            { error: 'Hanya Pembina Jurnalistik atau Admin/Humas yang dapat menyetujui tahap ini.' },
            { status: 403 }
          );
        }
        if (currentStatus !== 'PENDING_COACH_ARCHIVE') {
          return NextResponse.json(
            { error: 'Artikel tidak sedang menunggu persetujuan arsip Pembina.' },
            { status: 400 }
          );
        }
        nextStatus = 'PENDING_HUMAS_ARCHIVE';
        updates.status = nextStatus;
        logNote = 'Pengajuan arsip disetujui Pembina, diteruskan ke Admin/Humas';
        break;
      }

      case 'COACH_REJECT_ARCHIVE': {
        if (!isCoachOrHumas) {
          return NextResponse.json(
            { error: 'Hanya Pembina Jurnalistik atau Admin/Humas yang dapat menolak pengajuan arsip.' },
            { status: 403 }
          );
        }
        if (currentStatus !== 'PENDING_COACH_ARCHIVE') {
          return NextResponse.json(
            { error: 'Artikel tidak sedang menunggu persetujuan arsip Pembina.' },
            { status: 400 }
          );
        }
        nextStatus = 'PUBLISHED';
        updates.status = nextStatus;
        updates.review_notes = input.review_notes || 'Pengajuan arsip ditolak oleh Pembina.';
        logNote = `Pengajuan arsip ditolak Pembina: ${updates.review_notes}`;
        break;
      }

      case 'HUMAS_APPROVE_ARCHIVE': {
        if (!access.isHumasOrAdmin) {
          return NextResponse.json(
            { error: 'Hanya Waka Humas / Admin CMS yang dapat menyetujui pengarsipan final.' },
            { status: 403 }
          );
        }
        if (!['PENDING_HUMAS_ARCHIVE', 'PENDING_COACH_ARCHIVE'].includes(currentStatus)) {
          return NextResponse.json(
            { error: 'Artikel tidak sedang menunggu persetujuan pengarsipan.' },
            { status: 400 }
          );
        }
        nextStatus = 'ARCHIVED';
        updates.status = nextStatus;
        logNote = 'Pengajuan arsip disetujui Admin/Humas, status menjadi Arsip';
        break;
      }

      case 'HUMAS_REJECT_ARCHIVE': {
        if (!access.isHumasOrAdmin) {
          return NextResponse.json(
            { error: 'Hanya Waka Humas / Admin CMS yang dapat menolak pengarsipan final.' },
            { status: 403 }
          );
        }
        if (!['PENDING_HUMAS_ARCHIVE', 'PENDING_COACH_ARCHIVE'].includes(currentStatus)) {
          return NextResponse.json(
            { error: 'Artikel tidak sedang menunggu persetujuan pengarsipan.' },
            { status: 400 }
          );
        }
        nextStatus = 'PUBLISHED';
        updates.status = nextStatus;
        updates.review_notes = input.review_notes || 'Pengajuan arsip ditolak oleh Admin/Humas.';
        logNote = `Pengajuan arsip ditolak Admin/Humas: ${updates.review_notes}`;
        break;
      }

      case 'ADMIN_UPDATE': {
        if (!access.isHumasOrAdmin) {
          return NextResponse.json(
            { error: 'Hanya Admin/Humas yang dapat melakukan pembaruan langsung.' },
            { status: 403 }
          );
        }
        if (input.status) {
          nextStatus = input.status;
          updates.status = nextStatus;
          if (nextStatus === 'PUBLISHED') {
            updates.published_at = existing.published_at || nowIso;
            updates.scheduled_publish_at = null;
            updates.humas_reviewed_by = existing.humas_reviewed_by || session.userId;
            updates.humas_reviewed_at = existing.humas_reviewed_at || nowIso;
          } else if (nextStatus === 'SCHEDULED') {
            const parsedSchedule = input.scheduled_publish_at
              ? new Date(input.scheduled_publish_at)
              : null;
            if (!parsedSchedule || Number.isNaN(parsedSchedule.getTime())) {
              return NextResponse.json(
                { error: 'Tanggal & waktu penjadwalan terbit wajib diisi dengan format valid.' },
                { status: 400 }
              );
            }
            updates.scheduled_publish_at = parsedSchedule.toISOString();
          }
        }
        if (input.is_featured !== undefined) {
          updates.is_featured = Boolean(input.is_featured);
        }
        if (input.tags !== undefined) {
          updates.tags = normalizeCmsTags(input.tags);
        }
        logNote = 'Diperbarui oleh Admin/Humas';
        break;
      }
    }

    const { data, error } = await supabase
      .from('posts')
      .update(updates)
      .eq('id', input.id)
      .select('*')
      .single();

    if (error || !data) {
      return NextResponse.json({ error: sanitizeApiError(error) }, { status: 500 });
    }

    // Update collaborators if provided while editable
    if (
      (input.team_id !== undefined || input.collaborator_student_ids !== undefined) &&
      (isCoachOrHumas || ['DRAFT', 'REVISION_REQUESTED'].includes(currentStatus))
    ) {
      await syncPostCollaborators({
        supabase,
        postId: String(data.id),
        creatorUserId: existing.author_user_id || session.userId,
        creatorStudentId: access.studentId,
        creatorName: access.studentName || session.fullName,
        teamId: input.team_id,
        collaboratorStudentIds: input.collaborator_student_ids,
      });
    }

    if (nextStatus !== currentStatus || logNote) {
      await supabase.from('post_review_logs').insert({
        post_id: data.id,
        actor_user_id: session.userId,
        actor_name: session.fullName,
        actor_role_label: access.isHumasOrAdmin
          ? 'Admin/Humas'
          : access.isJournalismCoach
          ? 'Pembina Jurnalistik'
          : 'Siswa Jurnalistik',
        from_status: currentStatus,
        to_status: nextStatus,
        notes: logNote || null,
      });
    }

    // Notifications
    const plainTitle = stripHtmlToPlainText(data.title);
    const becomingPublished = nextStatus === 'PUBLISHED' && currentStatus !== 'PUBLISHED';

    if (becomingPublished) {
      await notifyCmsPostPublished({
        postId: data.id,
        title: plainTitle,
        slug: data.slug,
        category: data.category,
        createdBy: session.userId,
      });
    }

    if (nextStatus === 'PENDING_COACH_REVIEW' && currentStatus !== 'PENDING_COACH_REVIEW') {
      const coachIds = await getJournalismCoachUserIds(
        supabase,
        data.extracurricular_id,
        access.activeAcademicYear?.id
      );
      await notifyCmsEditorialEvent({
        postId: String(data.id),
        title: 'Naskah Menunggu Kurasi Pembina',
        body: `"${plainTitle}" diajukan oleh ${session.fullName} untuk dikurasi.`,
        userIds: coachIds,
        createdBy: session.userId,
        dedupeSuffix: `coach-review-${Date.now()}`,
      });
    } else if (nextStatus === 'PENDING_HUMAS_REVIEW' && currentStatus !== 'PENDING_HUMAS_REVIEW') {
      await notifyCmsEditorialEvent({
        postId: String(data.id),
        title: 'Naskah Lolos Pembina — Menunggu Humas',
        body: `"${plainTitle}" telah disetujui Pembina Jurnalistik dan menunggu persetujuan terbit.`,
        roles: ['SUPERADMIN', 'OPERATOR', 'WAKA_HUMAS'],
        createdBy: session.userId,
        dedupeSuffix: `humas-review-${Date.now()}`,
      });
    } else if (nextStatus === 'REVISION_REQUESTED') {
      const collabIds = await getPostCollaboratorUserIds(supabase, String(data.id), data.author_user_id);
      const coachIds = await getJournalismCoachUserIds(
        supabase,
        data.extracurricular_id,
        access.activeAcademicYear?.id
      );
      await notifyCmsEditorialEvent({
        postId: String(data.id),
        title: 'Naskah Perlu Revisi',
        body: `"${plainTitle}" dikembalikan untuk revisi: ${data.review_notes || '-'}`,
        userIds: Array.from(new Set([...collabIds, ...coachIds])),
        createdBy: session.userId,
        dedupeSuffix: `revision-${Date.now()}`,
      });
    } else if (nextStatus === 'PENDING_COACH_ARCHIVE') {
      const coachIds = await getJournalismCoachUserIds(
        supabase,
        data.extracurricular_id,
        access.activeAcademicYear?.id
      );
      await notifyCmsEditorialEvent({
        postId: String(data.id),
        title: 'Pengajuan Arsip Artikel',
        body: `"${plainTitle}" diajukan untuk diarsipkan dengan alasan: ${data.archive_reason || '-'}`,
        userIds: coachIds,
        createdBy: session.userId,
        dedupeSuffix: `coach-archive-${Date.now()}`,
      });
    } else if (nextStatus === 'PENDING_HUMAS_ARCHIVE') {
      await notifyCmsEditorialEvent({
        postId: String(data.id),
        title: 'Persetujuan Arsip Menunggu Admin/Humas',
        body: `Pembina menyetujui pengajuan arsip untuk "${plainTitle}". Menunggu persetujuan final.`,
        roles: ['SUPERADMIN', 'OPERATOR', 'WAKA_HUMAS'],
        createdBy: session.userId,
        dedupeSuffix: `humas-archive-${Date.now()}`,
      });
    } else if (
      (currentStatus === 'PENDING_COACH_ARCHIVE' || currentStatus === 'PENDING_HUMAS_ARCHIVE') &&
      (nextStatus === 'ARCHIVED' || nextStatus === 'PUBLISHED')
    ) {
      const collabIds = await getPostCollaboratorUserIds(supabase, String(data.id), data.author_user_id);
      await notifyCmsEditorialEvent({
        postId: String(data.id),
        title:
          nextStatus === 'ARCHIVED'
            ? 'Pengajuan Arsip Disetujui'
            : 'Pengajuan Arsip Ditolak',
        body:
          nextStatus === 'ARCHIVED'
            ? `"${plainTitle}" resmi diarsipkan.`
            : `Pengajuan arsip "${plainTitle}" ditolak (${data.review_notes || '-'}). Artikel tetap tayang.`,
        userIds: collabIds,
        createdBy: session.userId,
        dedupeSuffix: `archive-result-${Date.now()}`,
      });
    }

    const normalizedPost = {
      ...data,
      cover_image_url: data.cover_image_url
        ? toPublicMediaProxyUrl(data.cover_image_url)
        : null,
    };
    return NextResponse.json({ post: normalizedPost });
  } catch {
    return NextResponse.json({ error: 'Gagal memperbarui artikel.' }, { status: 500 });
  }
}

export async function DELETE(request: Request) {
  if (!isSupabaseAdminConfigured()) {
    return NextResponse.json({ error: 'Supabase belum dikonfigurasi.' }, { status: 503 });
  }

  const session = await getCurrentUserWithRoles();
  if (!session) {
    return NextResponse.json(
      { error: 'Silakan login terlebih dahulu untuk mengakses fitur ini.' },
      { status: 401 }
    );
  }

  const supabase = createSupabaseAdminClient();
  const access = await resolveJournalismAccess(supabase, session);

  const { searchParams } = new URL(request.url);
  const id = searchParams.get('id')?.trim() || '';
  if (!z.string().uuid().safeParse(id).success) {
    return NextResponse.json({ error: 'ID artikel tidak valid.' }, { status: 400 });
  }

  if (!access.isHumasOrAdmin) {
    const { data: existing } = await supabase
      .from('posts')
      .select('id, status, author_user_id')
      .eq('id', id)
      .maybeSingle();

    if (!existing) {
      return NextResponse.json({ error: 'Artikel tidak ditemukan.' }, { status: 404 });
    }

    const { data: leaderCollab } = await supabase
      .from('post_collaborators')
      .select('id')
      .eq('post_id', id)
      .eq('role', 'LEADER')
      .or(
        access.studentId
          ? `user_id.eq.${session.userId},student_id.eq.${access.studentId}`
          : `user_id.eq.${session.userId}`
      )
      .maybeSingle();

    const canStudentDelete =
      access.isJournalismStudent &&
      ['DRAFT', 'REVISION_REQUESTED'].includes(existing.status) &&
      (existing.author_user_id === session.userId || Boolean(leaderCollab));

    if (!canStudentDelete) {
      return NextResponse.json(
        { error: 'Hanya Admin/Humas atau Ketua Tim pada status Draf yang dapat menghapus artikel.' },
        { status: 403 }
      );
    }
  }

  const { error } = await supabase.from('posts').delete().eq('id', id);
  if (error) return NextResponse.json({ error: sanitizeApiError(error) }, { status: 500 });
  return NextResponse.json({ deleted: true });
}
