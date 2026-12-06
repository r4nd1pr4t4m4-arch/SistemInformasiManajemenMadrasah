import { NextResponse } from 'next/server';
import { z } from 'zod';
import { createSupabaseAdminClient, isSupabaseAdminConfigured } from '@/lib/supabase/admin';
import { requireApiRoles, PERMISSIONS } from '@/lib/auth/api-guard';
import { hasAnyRole } from '@/lib/auth/session';
import { calculateLateJtm } from '@/lib/domain/jtm-late-penalty';
import { sanitizeApiError } from '@/lib/security/api-error';

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_HM_RE = /^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/;

const GLOBAL_EVENT_ADMIN_ROLES = [
  'SUPERADMIN',
  'OPERATOR',
  'WAKA_KURIKULUM',
  'WAKA_KESISWAAN',
  'KEPALA_TU',
  'STAF_TU',
] as const;

const CreateEventSchema = z.object({
  action: z.literal('CREATE_EVENT'),
  title: z
    .string()
    .trim()
    .min(3, 'Judul acara minimal 3 karakter.')
    .max(160, 'Judul acara maksimal 160 karakter.'),
  description: z.string().trim().max(1000, 'Deskripsi maksimal 1000 karakter.').optional().nullable(),
  event_type: z.enum(['RUTIN_MINGGUAN', 'INSIDENTAL']),
  day_of_week: z.number().int().min(1).max(7).optional().nullable(),
  start_date: z
    .string()
    .regex(ISO_DATE_RE, 'Format tanggal mulai tidak valid (YYYY-MM-DD).')
    .optional()
    .nullable(),
  end_date: z
    .string()
    .regex(ISO_DATE_RE, 'Format tanggal selesai tidak valid (YYYY-MM-DD).')
    .optional()
    .nullable(),
  start_time: z
    .string()
    .regex(TIME_HM_RE, 'Format jam mulai tidak valid (HH:MM).')
    .optional()
    .nullable(),
  end_time: z
    .string()
    .regex(TIME_HM_RE, 'Format jam selesai tidak valid (HH:MM).')
    .optional()
    .nullable(),
  location: z.string().trim().max(160, 'Lokasi maksimal 160 karakter.').optional().nullable(),
  jtm_allocated: z
    .number()
    .int('Alokasi JTM harus berupa bilangan bulat.')
    .min(1, 'Alokasi JTM minimal 1.')
    .max(24, 'Alokasi JTM maksimal 24.')
    .default(2),
});

const ToggleEventSchema = z.object({
  action: z.literal('TOGGLE_EVENT'),
  event_id: z.string().uuid(),
  is_active: z.boolean(),
});

const ConfirmEventAttendanceSchema = z.object({
  action: z.literal('CONFIRM_EVENT_ATTENDANCE'),
  event_id: z.string().uuid('ID acara tidak valid.'),
  teacher_id: z.string().uuid('ID guru tidak valid.'),
  event_date: z.string().regex(ISO_DATE_RE, 'Format tanggal acara tidak valid (YYYY-MM-DD).'),
  picket_attendance_id: z.string().uuid('ID presensi guru piket tidak valid.').optional().nullable(),
  notes: z.string().trim().max(500, 'Catatan maksimal 500 karakter.').optional().nullable(),
});

const SubmitEventJournalSchema = z.object({
  action: z.literal('SUBMIT_EVENT_JOURNAL'),
  confirmation_id: z.string().uuid('ID konfirmasi kehadiran tidak valid.'),
  summary: z
    .string()
    .trim()
    .min(5, 'Ringkasan kegiatan acara minimal 5 karakter.')
    .max(2000, 'Ringkasan kegiatan acara maksimal 2000 karakter.'),
  outcomes: z
    .string()
    .trim()
    .max(1000, 'Catatan tindak lanjut maksimal 1000 karakter.')
    .optional()
    .nullable(),
});

const CreateCeremonySchema = z.object({
  action: z.literal('CREATE_CEREMONY'),
  ceremony_date: z.string().regex(ISO_DATE_RE, 'Format tanggal upacara tidak valid (YYYY-MM-DD).'),
  teacher_id: z.string().uuid('ID guru pembina tidak valid.'),
  jtm_allocated: z
    .number()
    .int('Alokasi JTM harus berupa bilangan bulat.')
    .min(1, 'Alokasi JTM minimal 1.')
    .max(12, 'Alokasi JTM maksimal 12.')
    .default(2),
  notes: z.string().trim().max(500, 'Catatan maksimal 500 karakter.').optional().nullable(),
});

const SubstituteCeremonyLeaderSchema = z.object({
  action: z.literal('SUBSTITUTE_CEREMONY_LEADER'),
  ceremony_id: z.string().uuid('ID jadwal upacara tidak valid.'),
  substitute_teacher_id: z.string().uuid('ID guru pembina pengganti tidak valid.'),
  picket_attendance_id: z.string().uuid('ID presensi guru piket tidak valid.').optional().nullable(),
  reason: z.string().trim().max(500, 'Alasan maksimal 500 karakter.').optional().nullable(),
});

const ConfirmCeremonySchema = z.object({
  action: z.literal('CONFIRM_CEREMONY'),
  ceremony_id: z.string().uuid('ID jadwal upacara tidak valid.'),
  picket_attendance_id: z.string().uuid('ID presensi guru piket tidak valid.').optional().nullable(),
});

function getIsoDayOfWeek(dateStr: string): number {
  const d = new Date(`${dateStr}T00:00:00Z`);
  const day = d.getUTCDay(); // 0=Minggu .. 6=Sabtu
  return day === 0 ? 7 : day; // 1=Senin .. 7=Minggu
}

const ACARA_OR_JURNAL_VIEW_ROLES = Array.from(
  new Set([...PERMISSIONS.ACARA_VIEW, ...PERMISSIONS.JURNAL_ACARA_VIEW])
);

export async function GET() {
  const guard = await requireApiRoles(ACARA_OR_JURNAL_VIEW_ROLES);
  if (guard.errorResponse) return guard.errorResponse;

  const canManageEvents = hasAnyRole(guard.session, PERMISSIONS.ACARA_MANAGE);
  const isGlobalEventAdmin = hasAnyRole(guard.session, GLOBAL_EVENT_ADMIN_ROLES);
  const canViewJurnalAcara = hasAnyRole(guard.session, PERMISSIONS.JURNAL_ACARA_VIEW);
  const canSubmitEventJournal = hasAnyRole(guard.session, PERMISSIONS.JURNAL_ACARA_SUBMIT);

  if (!isSupabaseAdminConfigured()) {
    return NextResponse.json({
      events: [],
      confirmations: [],
      journals: [],
      ceremonies: [],
      confirmedPicketAttendances: [],
      teachers: [],
      currentTeacher: null,
      canManageEvents,
      isGlobalEventAdmin,
      currentUserId: guard.session.userId,
      canViewJurnalAcara,
      canSubmitEventJournal,
      isPicketTeacher: Boolean(guard.session.teacherAssignments?.isPicketTeacher),
    });
  }

  const supabase = createSupabaseAdminClient();
  const [
    { data: events, error: eventsError },
    { data: confirmations },
    { data: journals },
    { data: confirmedPicketAttendances },
    { data: ceremonies },
    { data: teachers },
    { data: currentTeacher },
  ] = await Promise.all([
    supabase.from('school_events').select('*').order('created_at', { ascending: false }).limit(100),
    supabase
      .from('event_teacher_confirmations')
      .select(
        '*, event:school_events(id, title, event_type, day_of_week, start_date, end_date, start_time, end_time, location, jtm_allocated), teacher:teachers_staff(id, full_name)'
      )
      .order('event_date', { ascending: false })
      .limit(150),
    supabase
      .from('event_journals')
      .select(
        '*, event:school_events(title, event_type), teacher:teachers_staff(full_name)'
      )
      .order('created_at', { ascending: false })
      .limit(150),
    supabase
      .from('teacher_attendances')
      .select('id, teacher_id, attendance_date, teacher:teachers_staff(full_name)')
      .eq('attendance_type', 'PIKET')
      .eq('is_within_geofence', true)
      .eq('admin_confirmed', true)
      .order('attendance_date', { ascending: false })
      .limit(50),
    supabase
      .from('ceremony_schedules')
      .select(
        '*, teacher:teachers_staff!ceremony_schedules_teacher_id_fkey(full_name), original_teacher:teachers_staff!ceremony_schedules_original_teacher_id_fkey(full_name)'
      )
      .order('ceremony_date', { ascending: false })
      .limit(60),
    supabase.from('teachers_staff').select('id, full_name').order('full_name').limit(200),
    supabase
      .from('teachers_staff')
      .select('id, full_name')
      .eq('profile_id', guard.session.userId)
      .maybeSingle(),
  ]);

  if (eventsError) {
    return NextResponse.json({ error: sanitizeApiError(eventsError) }, { status: 500 });
  }

  const isPicketTeacher = Boolean(guard.session.teacherAssignments?.isPicketTeacher);
  const canConfirmOrManage = canManageEvents || isPicketTeacher;

  const filteredConfirmations =
    !canConfirmOrManage
      ? currentTeacher
        ? (confirmations || []).filter((c) => c.teacher_id === currentTeacher.id)
        : []
      : confirmations || [];

  const filteredJournals =
    !canConfirmOrManage
      ? currentTeacher
        ? (journals || []).filter((j) => j.teacher_id === currentTeacher.id)
        : []
      : journals || [];

  const filteredTeachers =
    !canConfirmOrManage
      ? currentTeacher
        ? (teachers || []).filter((t) => t.id === currentTeacher.id)
        : []
      : teachers || [];

  const currentTeacherId =
    guard.session.teacherAssignments?.teacherId || currentTeacher?.id || null;

  const filteredPickets = canManageEvents
    ? confirmedPicketAttendances || []
    : isPicketTeacher && currentTeacherId
      ? (confirmedPicketAttendances || []).filter((p) => p.teacher_id === currentTeacherId)
      : [];

  return NextResponse.json({
    events: events || [],
    confirmations: filteredConfirmations,
    journals: filteredJournals,
    ceremonies: ceremonies || [],
    confirmedPicketAttendances: filteredPickets,
    teachers: filteredTeachers,
    currentTeacher: currentTeacher || null,
    canManageEvents,
    isGlobalEventAdmin,
    currentUserId: guard.session.userId,
    canViewJurnalAcara,
    canSubmitEventJournal,
    isPicketTeacher,
  });
}

export async function POST(request: Request) {
  const guard = await requireApiRoles(ACARA_OR_JURNAL_VIEW_ROLES);
  if (guard.errorResponse) return guard.errorResponse;

  if (!isSupabaseAdminConfigured()) {
    return NextResponse.json({ error: 'Supabase belum dikonfigurasi.' }, { status: 503 });
  }

  try {
    const body = await request.json();
    const supabase = createSupabaseAdminClient();
    const isAdmin = hasAnyRole(guard.session, PERMISSIONS.ACARA_MANAGE);
    const canAccessAcara = hasAnyRole(guard.session, PERMISSIONS.ACARA_VIEW);

    if (body?.action !== 'SUBMIT_EVENT_JOURNAL' && !canAccessAcara) {
      return NextResponse.json(
        { error: 'Akses ditolak. Peran akun Anda tidak memiliki izin untuk aksi manajemen acara ini.' },
        { status: 403 }
      );
    }

    if (body.action === 'CREATE_EVENT') {
      if (!isAdmin) {
        return NextResponse.json(
          { error: 'Hanya Admin / Kurikulum / Kesiswaan / TU yang dapat membuat acara/kegiatan.' },
          { status: 403 }
        );
      }

      const parsed = CreateEventSchema.safeParse(body);
      if (!parsed.success) {
        return NextResponse.json(
          { error: parsed.error.issues[0]?.message || 'Data acara tidak valid.' },
          { status: 400 }
        );
      }

      const d = parsed.data;
      if (d.event_type === 'RUTIN_MINGGUAN' && !d.day_of_week) {
        return NextResponse.json(
          { error: 'Pilih hari pelaksanaan untuk acara rutin mingguan.' },
          { status: 400 }
        );
      }
      if (d.event_type === 'INSIDENTAL') {
        if (!d.start_date) {
          return NextResponse.json(
            { error: 'Tanggal mulai wajib diisi untuk acara insidental.' },
            { status: 400 }
          );
        }
        const endDate = d.end_date || d.start_date;
        if (endDate < d.start_date) {
          return NextResponse.json(
            { error: 'Tanggal selesai tidak boleh lebih awal dari tanggal mulai.' },
            { status: 400 }
          );
        }
      }

      if (d.start_time && d.end_time && d.end_time.slice(0, 5) <= d.start_time.slice(0, 5)) {
        return NextResponse.json(
          { error: 'Jam selesai harus lebih besar dari jam mulai.' },
          { status: 400 }
        );
      }

      const { data, error } = await supabase
        .from('school_events')
        .insert({
          title: d.title,
          description: d.description || null,
          event_type: d.event_type,
          day_of_week: d.event_type === 'RUTIN_MINGGUAN' ? d.day_of_week : null,
          start_date: d.event_type === 'INSIDENTAL' ? d.start_date : null,
          end_date: d.event_type === 'INSIDENTAL' ? d.end_date || d.start_date : null,
          start_time: d.start_time || null,
          end_time: d.end_time || null,
          location: d.location || null,
          jtm_allocated: d.jtm_allocated,
          is_active: true,
          created_by: guard.session.userId,
        })
        .select('*')
        .single();

      if (error) return NextResponse.json({ error: sanitizeApiError(error) }, { status: 500 });
      return NextResponse.json({ event: data });
    }

    if (body.action === 'TOGGLE_EVENT') {
      if (!isAdmin) {
        return NextResponse.json({ error: 'Tidak memiliki izin mengubah status acara.' }, { status: 403 });
      }
      const parsed = ToggleEventSchema.safeParse(body);
      if (!parsed.success) {
        return NextResponse.json({ error: 'Permintaan tidak valid.' }, { status: 400 });
      }
      const isGlobalEventAdmin = hasAnyRole(guard.session, GLOBAL_EVENT_ADMIN_ROLES);
      const { data: ev, error: evErr } = await supabase
        .from('school_events')
        .select('id, created_by')
        .eq('id', parsed.data.event_id)
        .maybeSingle();

      if (evErr) {
        return NextResponse.json({ error: sanitizeApiError(evErr) }, { status: 500 });
      }
      if (!ev) {
        return NextResponse.json(
          { error: 'Acara/kegiatan tidak ditemukan.' },
          { status: 404 }
        );
      }
      if (!isGlobalEventAdmin && (!ev.created_by || ev.created_by !== guard.session.userId)) {
        return NextResponse.json(
          { error: 'Anda hanya dapat mengubah status acara/kegiatan yang Anda buat.' },
          { status: 403 }
        );
      }
      const { data, error } = await supabase
        .from('school_events')
        .update({ is_active: parsed.data.is_active })
        .eq('id', parsed.data.event_id)
        .select('*')
        .single();

      if (error) return NextResponse.json({ error: sanitizeApiError(error) }, { status: 500 });
      return NextResponse.json({ event: data });
    }

    if (body.action === 'CONFIRM_EVENT_ATTENDANCE') {
      const parsed = ConfirmEventAttendanceSchema.safeParse(body);
      if (!parsed.success) {
        return NextResponse.json(
          { error: parsed.error.issues[0]?.message || 'Data konfirmasi kehadiran acara tidak valid.' },
          { status: 400 }
        );
      }

      const { event_id, teacher_id, event_date, picket_attendance_id, notes } = parsed.data;

      let confirmedByRole: 'ADMIN' | 'GURU_PIKET' = 'ADMIN';
      if (picket_attendance_id) {
        const { data: picketAtt } = await supabase
          .from('teacher_attendances')
          .select('id, teacher_id, attendance_type, attendance_date, is_within_geofence, admin_confirmed')
          .eq('id', picket_attendance_id)
          .maybeSingle();

        if (
          !picketAtt ||
          picketAtt.attendance_type !== 'PIKET' ||
          !picketAtt.is_within_geofence ||
          !picketAtt.admin_confirmed
        ) {
          return NextResponse.json(
            { error: 'Presensi Guru Piket belum valid atau belum dikonfirmasi Admin.' },
            { status: 403 }
          );
        }
        if (!isAdmin && picketAtt.teacher_id !== guard.session.teacherAssignments?.teacherId) {
          return NextResponse.json(
            { error: 'Presensi Guru Piket bukan milik akun Anda.' },
            { status: 403 }
          );
        }
        if (picketAtt.attendance_date !== event_date) {
          return NextResponse.json(
            { error: `Guru Piket hanya dapat mengonfirmasi acara pada tanggal piketnya (${picketAtt.attendance_date}).` },
            { status: 400 }
          );
        }
        confirmedByRole = 'GURU_PIKET';
      } else if (!isAdmin) {
        return NextResponse.json(
          { error: 'Pilih presensi Guru Piket hari ini yang sudah dikonfirmasi Admin, atau login sebagai Admin.' },
          { status: 403 }
        );
      }

      const [{ data: event, error: eventErr }, { data: teacherRow, error: teacherErr }] =
        await Promise.all([
          supabase.from('school_events').select('*').eq('id', event_id).maybeSingle(),
          supabase.from('teachers_staff').select('id').eq('id', teacher_id).maybeSingle(),
        ]);

      if (eventErr) {
        return NextResponse.json({ error: sanitizeApiError(eventErr) }, { status: 500 });
      }
      if (!event || !event.is_active) {
        return NextResponse.json(
          { error: 'Acara tidak ditemukan atau sedang nonaktif.' },
          { status: 404 }
        );
      }

      if (teacherErr) {
        return NextResponse.json({ error: sanitizeApiError(teacherErr) }, { status: 500 });
      }
      if (!teacherRow) {
        return NextResponse.json(
          { error: 'Data guru tidak ditemukan di Buku Induk.' },
          { status: 404 }
        );
      }

      if (event.event_type === 'RUTIN_MINGGUAN') {
        const dayOfWeek = getIsoDayOfWeek(event_date);
        if (event.day_of_week !== dayOfWeek) {
          return NextResponse.json(
            { error: 'Tanggal yang dipilih tidak sesuai dengan hari pelaksanaan acara rutin mingguan ini.' },
            { status: 400 }
          );
        }
      } else {
        if (
          (event.start_date && event_date < event.start_date) ||
          (event.end_date && event_date > event.end_date)
        ) {
          return NextResponse.json(
            { error: 'Tanggal yang dipilih berada di luar rentang tanggal acara insidental ini.' },
            { status: 400 }
          );
        }
      }

      const { data: confirmation, error: confErr } = await supabase
        .from('event_teacher_confirmations')
        .insert({
          event_id,
          teacher_id,
          event_date,
          confirmed_by_role: confirmedByRole,
          confirmed_by_profile_id: guard.session.userId,
          picket_attendance_id: picket_attendance_id || null,
          notes: notes || null,
        })
        .select('*')
        .single();

      if (confErr) {
        if (confErr.code === '23505') {
          return NextResponse.json(
            { error: 'Kehadiran guru pada acara dan tanggal tersebut sudah dikonfirmasi.' },
            { status: 400 }
          );
        }
        return NextResponse.json({ error: sanitizeApiError(confErr) }, { status: 500 });
      }

      return NextResponse.json({ confirmation });
    }

    if (body.action === 'SUBMIT_EVENT_JOURNAL') {
      if (!hasAnyRole(guard.session, PERMISSIONS.JURNAL_ACARA_SUBMIT)) {
        return NextResponse.json(
          { error: 'Peran akun Anda tidak memiliki izin untuk mengirim Jurnal Acara.' },
          { status: 403 }
        );
      }

      const parsed = SubmitEventJournalSchema.safeParse(body);
      if (!parsed.success) {
        return NextResponse.json(
          { error: parsed.error.issues[0]?.message || 'Data jurnal acara tidak valid.' },
          { status: 400 }
        );
      }

      const { data: confirmation, error: confErr } = await supabase
        .from('event_teacher_confirmations')
        .select('*, event:school_events(id, title, jtm_allocated)')
        .eq('id', parsed.data.confirmation_id)
        .maybeSingle();

      if (confErr) {
        return NextResponse.json({ error: sanitizeApiError(confErr) }, { status: 500 });
      }
      if (!confirmation) {
        return NextResponse.json(
          {
            error:
              'Kehadiran Anda pada acara ini belum dikonfirmasi oleh Guru Piket atau Admin.',
          },
          { status: 403 }
        );
      }

      if (
        confirmation.confirmed_by_role !== 'ADMIN' &&
        confirmation.confirmed_by_role !== 'GURU_PIKET'
      ) {
        return NextResponse.json(
          {
            error:
              'Kehadiran acara harus dikonfirmasi oleh Guru Piket atau Admin terlebih dahulu.',
          },
          { status: 403 }
        );
      }

      if (confirmation.confirmed_by_role === 'GURU_PIKET') {
        const { data: picketAtt } = confirmation.picket_attendance_id
          ? await supabase
              .from('teacher_attendances')
              .select('id, attendance_type, is_within_geofence, admin_confirmed')
              .eq('id', confirmation.picket_attendance_id)
              .maybeSingle()
          : { data: null };

        if (
          !picketAtt ||
          picketAtt.attendance_type !== 'PIKET' ||
          !picketAtt.is_within_geofence ||
          !picketAtt.admin_confirmed
        ) {
          return NextResponse.json(
            {
              error:
                'Konfirmasi Guru Piket tidak valid atau kehadiran Guru Piket belum dikonfirmasi Admin.',
            },
            { status: 403 }
          );
        }
      }

      if (!isAdmin) {
        const { data: currentTeacher } = await supabase
          .from('teachers_staff')
          .select('id')
          .eq('profile_id', guard.session.userId)
          .maybeSingle();

        if (!currentTeacher) {
          return NextResponse.json(
            {
              error:
                'Akun Anda belum terhubung dengan data GTK di Buku Induk. Hubungi Admin untuk menautkan akun.',
            },
            { status: 403 }
          );
        }

        if (currentTeacher.id !== confirmation.teacher_id) {
          return NextResponse.json(
            { error: 'Anda hanya dapat mengisi Jurnal Acara untuk kehadiran Anda sendiri.' },
            { status: 403 }
          );
        }
      }

      const { data: existingJournal } = await supabase
        .from('event_journals')
        .select('id')
        .eq('confirmation_id', confirmation.id)
        .maybeSingle();

      if (existingJournal) {
        return NextResponse.json(
          { error: 'Jurnal Acara untuk jadwal kehadiran ini sudah pernah diisi.' },
          { status: 400 }
        );
      }

      const eventObj = Array.isArray(confirmation.event) ? confirmation.event[0] : confirmation.event;
      const baseJtm = Number(eventObj?.jtm_allocated ?? 2);
      const lateCalc = calculateLateJtm(baseJtm, confirmation.event_date);
      if (!lateCalc.allowed) {
        return NextResponse.json({ error: lateCalc.reason }, { status: 400 });
      }

      const jtmCredited = lateCalc.creditedJtm;

      const { data: journal, error: journalErr } = await supabase
        .from('event_journals')
        .insert({
          confirmation_id: confirmation.id,
          event_id: confirmation.event_id,
          teacher_id: confirmation.teacher_id,
          journal_date: confirmation.event_date,
          summary: parsed.data.summary,
          outcomes: parsed.data.outcomes || null,
          jtm_credited: jtmCredited,
          delay_days: lateCalc.delayDays,
          jtm_percentage: lateCalc.percentage,
          submitted_by: guard.session.userId,
        })
        .select('*')
        .single();

      if (journalErr || !journal) {
        if (journalErr?.code === '23505') {
          return NextResponse.json(
            { error: 'Jurnal Acara untuk jadwal kehadiran ini sudah pernah diisi.' },
            { status: 400 }
          );
        }
        return NextResponse.json(
          { error: journalErr ? sanitizeApiError(journalErr) : 'Gagal menyimpan Jurnal Acara.' },
          { status: 500 }
        );
      }

      return NextResponse.json({
        journal,
        jtmCredited,
        delayDays: lateCalc.delayDays,
        percentage: lateCalc.percentage,
      });
    }

    if (body.action === 'CREATE_CEREMONY') {
      if (!isAdmin) {
        return NextResponse.json(
          { error: 'Hanya Admin / Kurikulum / Kesiswaan / TU yang dapat menjadwalkan Pembina Upacara.' },
          { status: 403 }
        );
      }
      const parsed = CreateCeremonySchema.safeParse(body);
      if (!parsed.success) {
        return NextResponse.json(
          { error: parsed.error.issues[0]?.message || 'Data jadwal upacara tidak valid.' },
          { status: 400 }
        );
      }
      if (getIsoDayOfWeek(parsed.data.ceremony_date) !== 1) {
        return NextResponse.json(
          { error: 'Jadwal Upacara Bendera harus pada hari Senin.' },
          { status: 400 }
        );
      }

      const { data: teacherRow, error: teacherErr } = await supabase
        .from('teachers_staff')
        .select('id')
        .eq('id', parsed.data.teacher_id)
        .maybeSingle();

      if (teacherErr) {
        return NextResponse.json({ error: sanitizeApiError(teacherErr) }, { status: 500 });
      }
      if (!teacherRow) {
        return NextResponse.json(
          { error: 'Data guru pembina tidak ditemukan di Buku Induk.' },
          { status: 404 }
        );
      }

      const { data, error } = await supabase
        .from('ceremony_schedules')
        .insert({
          ceremony_date: parsed.data.ceremony_date,
          teacher_id: parsed.data.teacher_id,
          jtm_allocated: parsed.data.jtm_allocated,
          notes: parsed.data.notes || null,
          status: 'TERJADWAL',
          created_by: guard.session.userId,
        })
        .select('*')
        .single();

      if (error) {
        if (error.code === '23505') {
          return NextResponse.json(
            { error: 'Jadwal upacara untuk tanggal Senin tersebut sudah ada.' },
            { status: 400 }
          );
        }
        return NextResponse.json({ error: sanitizeApiError(error) }, { status: 500 });
      }
      return NextResponse.json({ ceremony: data });
    }

    if (body.action === 'SUBSTITUTE_CEREMONY_LEADER') {
      const parsed = SubstituteCeremonyLeaderSchema.safeParse(body);
      if (!parsed.success) {
        return NextResponse.json(
          { error: parsed.error.issues[0]?.message || 'Data pembina upacara pengganti tidak valid.' },
          { status: 400 }
        );
      }

      const [{ data: ceremony, error: cerErr }, { data: subTeacher, error: subTeacherErr }] =
        await Promise.all([
          supabase
            .from('ceremony_schedules')
            .select('*')
            .eq('id', parsed.data.ceremony_id)
            .maybeSingle(),
          supabase
            .from('teachers_staff')
            .select('id')
            .eq('id', parsed.data.substitute_teacher_id)
            .maybeSingle(),
        ]);

      if (cerErr) {
        return NextResponse.json({ error: sanitizeApiError(cerErr) }, { status: 500 });
      }
      if (!ceremony) {
        return NextResponse.json({ error: 'Jadwal upacara tidak ditemukan.' }, { status: 404 });
      }
      if (subTeacherErr) {
        return NextResponse.json({ error: sanitizeApiError(subTeacherErr) }, { status: 500 });
      }
      if (!subTeacher) {
        return NextResponse.json(
          { error: 'Data guru pembina pengganti tidak ditemukan di Buku Induk.' },
          { status: 404 }
        );
      }
      if (ceremony.status !== 'TERJADWAL') {
        return NextResponse.json(
          { error: 'Pembina pengganti hanya dapat ditunjuk untuk jadwal yang belum terlaksana.' },
          { status: 400 }
        );
      }
      if (ceremony.teacher_id === parsed.data.substitute_teacher_id) {
        return NextResponse.json(
          { error: 'Pembina pengganti tidak boleh sama dengan pembina saat ini.' },
          { status: 400 }
        );
      }

      let substitutedByRole: 'ADMIN' | 'GURU_PIKET' = 'ADMIN';
      if (parsed.data.picket_attendance_id) {
        const { data: picketAtt } = await supabase
          .from('teacher_attendances')
          .select('id, teacher_id, attendance_type, attendance_date, is_within_geofence, admin_confirmed')
          .eq('id', parsed.data.picket_attendance_id)
          .maybeSingle();

        if (
          !picketAtt ||
          picketAtt.attendance_type !== 'PIKET' ||
          !picketAtt.is_within_geofence ||
          !picketAtt.admin_confirmed
        ) {
          return NextResponse.json(
            {
              error:
                'Guru Piket / Piket Pengganti wajib presensi geofencing dan dikonfirmasi Admin terlebih dahulu.',
            },
            { status: 403 }
          );
        }
        if (!isAdmin && picketAtt.teacher_id !== guard.session.teacherAssignments?.teacherId) {
          return NextResponse.json(
            { error: 'Presensi Guru Piket bukan milik akun Anda.' },
            { status: 403 }
          );
        }
        if (picketAtt.attendance_date !== ceremony.ceremony_date) {
          return NextResponse.json(
            {
              error: `Guru Piket hanya dapat menunjuk pembina pengganti pada tanggal piketnya (${ceremony.ceremony_date}).`,
            },
            { status: 400 }
          );
        }
        substitutedByRole = 'GURU_PIKET';
      } else if (!isAdmin) {
        return NextResponse.json(
          {
            error:
              'Hanya Admin atau Guru Piket/Piket Pengganti terkonfirmasi Admin yang dapat menunjuk Pembina Upacara Pengganti.',
          },
          { status: 403 }
        );
      }

      const { data: updated, error: updErr } = await supabase
        .from('ceremony_schedules')
        .update({
          original_teacher_id: ceremony.original_teacher_id || ceremony.teacher_id,
          teacher_id: parsed.data.substitute_teacher_id,
          substituted_by_role: substitutedByRole,
          substituted_by_profile_id: guard.session.userId,
          picket_attendance_id: parsed.data.picket_attendance_id || null,
          substitution_reason: parsed.data.reason || null,
          substituted_at: new Date().toISOString(),
        })
        .eq('id', ceremony.id)
        .select('*')
        .single();

      if (updErr) return NextResponse.json({ error: sanitizeApiError(updErr) }, { status: 500 });
      return NextResponse.json({ ceremony: updated });
    }

    if (body.action === 'CONFIRM_CEREMONY') {
      const parsed = ConfirmCeremonySchema.safeParse(body);
      if (!parsed.success) {
        return NextResponse.json(
          { error: parsed.error.issues[0]?.message || 'Data konfirmasi upacara tidak valid.' },
          { status: 400 }
        );
      }

      const { data: ceremony, error: cerErr } = await supabase
        .from('ceremony_schedules')
        .select('*')
        .eq('id', parsed.data.ceremony_id)
        .maybeSingle();

      if (cerErr) {
        return NextResponse.json({ error: sanitizeApiError(cerErr) }, { status: 500 });
      }
      if (!ceremony) {
        return NextResponse.json({ error: 'Jadwal upacara tidak ditemukan.' }, { status: 404 });
      }
      if (ceremony.status === 'TERLAKSANA') {
        return NextResponse.json(
          { error: 'Pelaksanaan upacara ini sudah dikonfirmasi sebelumnya.' },
          { status: 400 }
        );
      }
      if (ceremony.status !== 'TERJADWAL') {
        return NextResponse.json(
          { error: 'Hanya jadwal upacara berstatus TERJADWAL yang dapat dikonfirmasi terlaksana.' },
          { status: 400 }
        );
      }

      if (parsed.data.picket_attendance_id) {
        const { data: picketAtt } = await supabase
          .from('teacher_attendances')
          .select('id, teacher_id, attendance_type, attendance_date, is_within_geofence, admin_confirmed')
          .eq('id', parsed.data.picket_attendance_id)
          .maybeSingle();

        if (
          !picketAtt ||
          picketAtt.attendance_type !== 'PIKET' ||
          !picketAtt.is_within_geofence ||
          !picketAtt.admin_confirmed ||
          picketAtt.attendance_date !== ceremony.ceremony_date ||
          (!isAdmin && picketAtt.teacher_id !== guard.session.teacherAssignments?.teacherId)
        ) {
          return NextResponse.json(
            { error: 'Presensi Guru Piket pada tanggal upacara belum valid/terkonfirmasi Admin atau bukan milik Anda.' },
            { status: 403 }
          );
        }
      } else if (!isAdmin) {
        return NextResponse.json(
          { error: 'Hanya Admin atau Guru Piket terkonfirmasi Admin yang dapat mengonfirmasi pelaksanaan upacara.' },
          { status: 403 }
        );
      }

      const { data: updated, error: updErr } = await supabase
        .from('ceremony_schedules')
        .update({
          status: 'TERLAKSANA',
          confirmed_by_profile_id: guard.session.userId,
          confirmed_at: new Date().toISOString(),
        })
        .eq('id', ceremony.id)
        .select('*')
        .single();

      if (updErr) return NextResponse.json({ error: sanitizeApiError(updErr) }, { status: 500 });
      return NextResponse.json({ ceremony: updated });
    }

    return NextResponse.json({ error: 'Aksi acara tidak dikenal.' }, { status: 400 });
  } catch {
    return NextResponse.json({ error: 'Gagal memproses data acara.' }, { status: 500 });
  }
}
