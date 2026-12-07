import { NextResponse } from 'next/server';
import { z } from 'zod';
import { createSupabaseAdminClient, isSupabaseAdminConfigured } from '@/lib/supabase/admin';
import { getCurrentUserWithRoles, hasAnyRole } from '@/lib/auth/session';
import { sanitizeApiError } from '@/lib/security/api-error';
import { dispatchNotification } from '@/lib/notifications/dispatcher';

const BOARD_STAFF_ROLES = [
  'SUPERADMIN',
  'OPERATOR',
  'WAKA_HUMAS',
  'GURU_BK',
  'KEPALA_TU',
  'STAF_TU',
] as const;

const BOARD_CATEGORIES = [
  'BEASISWA',
  'REUNI',
  'LOWONGAN',
  'MENTORING',
  'INFO_ALUMNI',
] as const;

const CreateBoardSchema = z.object({
  title: z.string().trim().min(4, 'Judul info minimal 4 karakter.'),
  category: z.enum(BOARD_CATEGORIES),
  content: z.string().trim().min(10, 'Isi informasi minimal 10 karakter.'),
  event_date: z
    .string()
    .trim()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'Format tanggal acara tidak valid.')
    .optional()
    .nullable()
    .or(z.literal('')),
  location_or_url: z.string().trim().optional().nullable(),
  target_audience: z.enum(['UMUM', 'ALUMNI', 'SISWA_KELAS_AKHIR']).optional().default('UMUM'),
});

const PatchBoardSchema = z.object({
  id: z.string().uuid(),
  status: z.enum(['PENDING_REVIEW', 'PUBLISHED', 'ARCHIVED']).optional(),
  review_notes: z.string().trim().optional().nullable(),
  title: z.string().trim().min(4).optional(),
  category: z.enum(BOARD_CATEGORIES).optional(),
  content: z.string().trim().min(10).optional(),
  event_date: z.string().trim().optional().nullable(),
  location_or_url: z.string().trim().optional().nullable(),
  target_audience: z.enum(['UMUM', 'ALUMNI', 'SISWA_KELAS_AKHIR']).optional(),
});

export async function GET() {
  if (!isSupabaseAdminConfigured()) {
    return NextResponse.json({ posts: [], isStaff: false });
  }

  const session = await getCurrentUserWithRoles();
  const isStaff = Boolean(session && hasAnyRole(session, [...BOARD_STAFF_ROLES]));

  const supabase = createSupabaseAdminClient();
  let query = supabase
    .from('alumni_board_posts')
    .select('*')
    .order('created_at', { ascending: false })
    .limit(100);

  if (!isStaff) {
    if (session) {
      query = query.or(`status.eq.PUBLISHED,submitted_by.eq.${session.userId}`);
    } else {
      query = query.eq('status', 'PUBLISHED');
    }
  }

  const { data, error } = await query;
  if (error) return NextResponse.json({ error: sanitizeApiError(error) }, { status: 500 });
  return NextResponse.json({ posts: data || [], isStaff });
}

export async function POST(request: Request) {
  if (!isSupabaseAdminConfigured()) {
    return NextResponse.json({ error: 'Supabase belum dikonfigurasi.' }, { status: 503 });
  }

  const session = await getCurrentUserWithRoles();
  if (!session) {
    return NextResponse.json(
      { error: 'Silakan login terlebih dahulu untuk mengirim informasi.' },
      { status: 401 }
    );
  }

  const isStaff = hasAnyRole(session, [...BOARD_STAFF_ROLES]);
  const isAlumni = session.roles.includes('ALUMNI');
  if (!isStaff && !isAlumni) {
    return NextResponse.json(
      { error: 'Hanya Staf (Admin/Humas/BK) atau akun Alumni yang dapat mengirim papan info.' },
      { status: 403 }
    );
  }

  try {
    const body = await request.json();
    const parsed = CreateBoardSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || 'Data papan info tidak valid.' },
        { status: 400 }
      );
    }

    const nowIso = new Date().toISOString();
    const status = isStaff ? 'PUBLISHED' : 'PENDING_REVIEW';
    const supabase = createSupabaseAdminClient();

    const { data, error } = await supabase
      .from('alumni_board_posts')
      .insert({
        ...parsed.data,
        event_date: parsed.data.event_date || null,
        location_or_url: parsed.data.location_or_url || null,
        status,
        submitted_by: session.userId,
        submitted_by_name: session.fullName,
        approved_by: isStaff ? session.userId : null,
        approved_at: isStaff ? nowIso : null,
      })
      .select('*')
      .single();

    if (error || !data) {
      return NextResponse.json({ error: sanitizeApiError(error) }, { status: 500 });
    }

    if (!isStaff) {
      await dispatchNotification({
        categoryKey: 'PERPUSTAKAAN_SURAT',
        title: 'Pengajuan Papan Info Alumni Baru',
        body: `${session.fullName} mengajukan info "${data.title}" (${data.category}) dan menunggu kurasi Admin/Humas/BK.`,
        url: '/portal/layanan/alumni',
        sourceType: 'SYSTEM_EVENT',
        createdBy: session.userId,
        dedupeKey: `alumni-board-${data.id}`,
        target: { roles: ['SUPERADMIN', 'OPERATOR', 'WAKA_HUMAS', 'GURU_BK'] },
      }).catch(() => null);
    }

    return NextResponse.json(
      {
        post: data,
        message: isStaff
          ? 'Informasi berhasil diterbitkan ke Papan Info Alumni.'
          : 'Pengajuan info berhasil dikirim dan sedang menunggu persetujuan Admin/Humas/BK.',
      },
      { status: 201 }
    );
  } catch {
    return NextResponse.json({ error: 'Gagal menyimpan papan info alumni.' }, { status: 500 });
  }
}

export async function PATCH(request: Request) {
  if (!isSupabaseAdminConfigured()) {
    return NextResponse.json({ error: 'Supabase belum dikonfigurasi.' }, { status: 503 });
  }

  const session = await getCurrentUserWithRoles();
  if (!session) {
    return NextResponse.json({ error: 'Silakan login terlebih dahulu.' }, { status: 401 });
  }
  if (!hasAnyRole(session, [...BOARD_STAFF_ROLES])) {
    return NextResponse.json(
      { error: 'Hanya Admin/Humas/Guru BK yang dapat memoderasi papan info alumni.' },
      { status: 403 }
    );
  }

  try {
    const body = await request.json();
    const parsed = PatchBoardSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: 'Data pembaruan tidak valid.' }, { status: 400 });
    }

    const { id, ...rest } = parsed.data;
    const nowIso = new Date().toISOString();
    const updates: Record<string, unknown> = {
      ...rest,
      updated_at: nowIso,
    };
    if (rest.status === 'PUBLISHED') {
      updates.approved_by = session.userId;
      updates.approved_at = nowIso;
    }

    const supabase = createSupabaseAdminClient();
    const { data, error } = await supabase
      .from('alumni_board_posts')
      .update(updates)
      .eq('id', id)
      .select('*')
      .single();

    if (error) return NextResponse.json({ error: sanitizeApiError(error) }, { status: 500 });
    return NextResponse.json({ post: data });
  } catch {
    return NextResponse.json({ error: 'Gagal memperbarui papan info alumni.' }, { status: 500 });
  }
}

export async function DELETE(request: Request) {
  if (!isSupabaseAdminConfigured()) {
    return NextResponse.json({ error: 'Supabase belum dikonfigurasi.' }, { status: 503 });
  }

  const session = await getCurrentUserWithRoles();
  if (!session) {
    return NextResponse.json({ error: 'Silakan login terlebih dahulu.' }, { status: 401 });
  }

  const { searchParams } = new URL(request.url);
  const id = searchParams.get('id')?.trim() || '';
  if (!z.string().uuid().safeParse(id).success) {
    return NextResponse.json({ error: 'ID tidak valid.' }, { status: 400 });
  }

  const supabase = createSupabaseAdminClient();
  const isStaff = hasAnyRole(session, [...BOARD_STAFF_ROLES]);

  if (!isStaff) {
    const { data: existing } = await supabase
      .from('alumni_board_posts')
      .select('id, submitted_by, status')
      .eq('id', id)
      .maybeSingle();

    if (!existing || existing.submitted_by !== session.userId || existing.status !== 'PENDING_REVIEW') {
      return NextResponse.json(
        { error: 'Anda hanya dapat menghapus pengajuan Anda sendiri yang masih menunggu review.' },
        { status: 403 }
      );
    }
  }

  const { error } = await supabase.from('alumni_board_posts').delete().eq('id', id);
  if (error) return NextResponse.json({ error: sanitizeApiError(error) }, { status: 500 });
  return NextResponse.json({ deleted: true });
}
