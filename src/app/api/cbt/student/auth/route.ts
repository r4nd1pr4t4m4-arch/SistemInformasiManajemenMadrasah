import crypto from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { apiErrorResponse } from '@/lib/security/api-error';
import {
  createCbtSupabaseAdminClient,
  diagnoseCbtSupabaseKey,
} from '@/lib/supabase/cbt-admin';
import { createSupabaseAdminClient, isSupabaseAdminConfigured } from '@/lib/supabase/admin';
import { verifyCbtPassword } from '@/lib/cbt/crypto';
import {
  CBT_SESSION_COOKIE,
  CBT_SESSION_TTL_SECONDS,
  getCurrentCbtStudent,
  signCbtStudentSession,
} from '@/lib/cbt/session';

const LoginSchema = z.object({
  username: z.string().trim().min(2).max(60),
  password: z.string().min(2).max(60),
});

export async function GET() {
  const diag = diagnoseCbtSupabaseKey();
  if (!diag.ok) {
    return NextResponse.json({
      authenticated: false,
      configured: false,
      branding: {
        app_title: 'CBT SiM-M',
        app_subtitle: 'Sistem Ujian Berbasis Komputer',
      },
    });
  }

  try {
    const cbtDb = createCbtSupabaseAdminClient();
    const [student, { data: config }, instRes] = await Promise.all([
      getCurrentCbtStudent(),
      cbtDb.from('cbt_config').select('app_title, app_subtitle, show_exam_result').eq('id', 'default').maybeSingle(),
      isSupabaseAdminConfigured()
        ? createSupabaseAdminClient()
            .from('institution_settings')
            .select('name, short_name, logo_url')
            .limit(1)
            .maybeSingle()
        : Promise.resolve({ data: null }),
    ]);

    const inst = instRes?.data as { name?: string; short_name?: string; logo_url?: string } | null;

    return NextResponse.json({
      authenticated: Boolean(student),
      configured: true,
      student,
      branding: {
        app_title: config?.app_title || (inst?.short_name ? `CBT ${inst.short_name}` : 'CBT SiM-M'),
        app_subtitle: config?.app_subtitle || inst?.name || 'Sistem Ujian Berbasis Komputer',
        institution_name: inst?.name || null,
        logo_url: inst?.logo_url || null,
        show_exam_result: config?.show_exam_result ?? true,
      },
    });
  } catch (err) {
    return apiErrorResponse(err, 'Gagal memeriksa sesi CBT siswa.', 500, 'GET /api/cbt/student/auth');
  }
}

export async function POST(request: NextRequest) {
  const diag = diagnoseCbtSupabaseKey();
  if (!diag.ok) {
    return NextResponse.json({ error: 'Layanan CBT belum dikonfigurasi.' }, { status: 503 });
  }

  try {
    const body = await request.json();
    const parsed = LoginSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: 'Username dan password wajib diisi.' }, { status: 400 });
    }

    const { username, password } = parsed.data;
    const cbtDb = createCbtSupabaseAdminClient();

    const { data: account } = await cbtDb
      .from('cbt_student_accounts')
      .select('id, student_id, username, password_hash, is_active, is_blocked, block_reason, active_session_token, academic_year_id, semester')
      .ilike('username', username)
      .maybeSingle();

    if (!account || !verifyCbtPassword(password, String(account.password_hash || ''))) {
      return NextResponse.json(
        { error: 'Username atau password CBT tidak sesuai.' },
        { status: 401 }
      );
    }

    if (!account.is_active) {
      return NextResponse.json(
        { error: 'Akun CBT Anda saat ini tidak aktif. Hubungi operator sekolah.' },
        { status: 403 }
      );
    }

    if (account.is_blocked) {
      return NextResponse.json(
        {
          error: `Akun CBT Anda diblokir${account.block_reason ? `: ${account.block_reason}` : ''}. Hubungi operator/pengawas.`,
        },
        { status: 403 }
      );
    }

    if (isSupabaseAdminConfigured()) {
      const { data: activeYear } = await createSupabaseAdminClient()
        .from('academic_years')
        .select('id, semester')
        .eq('is_active', true)
        .limit(1)
        .maybeSingle();

      if (activeYear?.id) {
        const activeSemester = String(activeYear.semester || 'GANJIL').toUpperCase();
        const accSemester = String(account.semester || '').toUpperCase();
        if (account.academic_year_id !== activeYear.id || accSemester !== activeSemester) {
          return NextResponse.json(
            {
              error:
                'Kartu/akun ujian CBT Anda dari semester sebelumnya sudah tidak berlaku. Hubungi operator untuk generate kartu ujian semester aktif.',
            },
            { status: 403 }
          );
        }
      }
    }

    // Single-Session Lock: tolak jika sedang login DAN ada ujian IN_PROGRESS
    if (account.active_session_token) {
      const { count: activeAttemptCount } = await cbtDb
        .from('cbt_attempts')
        .select('id', { count: 'exact', head: true })
        .eq('student_id', account.student_id)
        .eq('status', 'IN_PROGRESS');

      if ((activeAttemptCount ?? 0) > 0) {
        return NextResponse.json(
          {
            error:
              'Akun Anda sedang aktif mengerjakan ujian di perangkat lain. Minta Pengawas/Operator menekan "Reset Login" jika Anda berganti perangkat.',
          },
          { status: 409 }
        );
      }
    }

    const sessionToken = crypto.randomBytes(24).toString('hex');
    const ip = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || null;
    const ua = request.headers.get('user-agent')?.slice(0, 200) || null;

    await cbtDb
      .from('cbt_student_accounts')
      .update({
        active_session_token: sessionToken,
        last_login_at: new Date().toISOString(),
        last_login_ip: ip,
        last_user_agent: ua,
      })
      .eq('id', account.id);

    const signedCookie = signCbtStudentSession({
      accountId: account.id as string,
      studentId: account.student_id as string,
      username: account.username as string,
      sessionToken,
    });

    const response = NextResponse.json({ ok: true, username: account.username });
    response.cookies.set(CBT_SESSION_COOKIE, signedCookie, {
      httpOnly: true,
      sameSite: 'lax',
      secure: process.env.NODE_ENV === 'production',
      path: '/',
      maxAge: CBT_SESSION_TTL_SECONDS,
    });

    return response;
  } catch (err) {
    return apiErrorResponse(err, 'Gagal memproses login CBT.', 500, 'POST /api/cbt/student/auth');
  }
}

export async function DELETE() {
  try {
    const student = await getCurrentCbtStudent();
    if (student && diagnoseCbtSupabaseKey().ok) {
      const cbtDb = createCbtSupabaseAdminClient();
      await cbtDb
        .from('cbt_student_accounts')
        .update({ active_session_token: null })
        .eq('id', student.accountId);
    }
  } catch {
    // Tetap hapus cookie walau DB gagal
  }

  const response = NextResponse.json({ ok: true });
  response.cookies.delete(CBT_SESSION_COOKIE);
  return response;
}
