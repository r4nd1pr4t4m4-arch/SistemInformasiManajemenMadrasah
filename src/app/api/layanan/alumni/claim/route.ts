import { NextResponse } from 'next/server';
import { z } from 'zod';
import { createSupabaseAdminClient, isSupabaseAdminConfigured } from '@/lib/supabase/admin';
import { requireApiRoles } from '@/lib/auth/api-guard';
import { sanitizeApiError } from '@/lib/security/api-error';

const ClaimSchema = z.object({
  nisn: z.string().trim().min(8, 'NISN minimal 8 digit.'),
  graduation_year: z.coerce.number().int().min(1980).max(2100),
});

export async function POST(request: Request) {
  const guard = await requireApiRoles(['ALUMNI', 'SUPERADMIN', 'OPERATOR']);
  if (guard.errorResponse) return guard.errorResponse;

  if (!isSupabaseAdminConfigured()) {
    return NextResponse.json({ error: 'Supabase belum dikonfigurasi.' }, { status: 503 });
  }

  try {
    const body = await request.json();
    const parsed = ClaimSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || 'Data klaim profil alumni tidak valid.' },
        { status: 400 }
      );
    }

    const supabase = createSupabaseAdminClient();
    const { nisn, graduation_year } = parsed.data;

    // 1. Cari tracer existing berdasarkan NISN & tahun lulus
    const { data: existingTracer } = await supabase
      .from('alumni_tracers')
      .select('*')
      .eq('nisn', nisn)
      .eq('graduation_year', graduation_year)
      .maybeSingle();

    if (existingTracer) {
      if (
        existingTracer.claimed_by_user_id &&
        existingTracer.claimed_by_user_id !== guard.session.userId
      ) {
        return NextResponse.json(
          { error: 'Profil alumni dengan NISN tersebut sudah diklaim oleh akun lain.' },
          { status: 409 }
        );
      }

      const { data: updated, error } = await supabase
        .from('alumni_tracers')
        .update({
          claimed_by_user_id: guard.session.userId,
          email: existingTracer.email || guard.session.email || null,
          updated_at: new Date().toISOString(),
        })
        .eq('id', existingTracer.id)
        .select('*')
        .single();

      if (error) return NextResponse.json({ error: sanitizeApiError(error) }, { status: 500 });
      return NextResponse.json({
        alumni: updated,
        message: 'Profil tracer alumni Anda berhasil diklaim dan ditautkan ke akun ini.',
      });
    }

    // 2. Jika belum ada di alumni_tracers, cek di tabel students (status LULUS)
    const { data: studentRow } = await supabase
      .from('students')
      .select('id, full_name, nisn, graduation_year')
      .eq('nisn', nisn)
      .eq('status', 'LULUS')
      .maybeSingle();

    if (!studentRow) {
      return NextResponse.json(
        {
          error:
            'Data lulusan dengan NISN dan tahun lulus tersebut tidak ditemukan. Silakan isi form tracer study baru atau hubungi Operator.',
        },
        { status: 404 }
      );
    }

    if (studentRow.graduation_year && Number(studentRow.graduation_year) !== graduation_year) {
      return NextResponse.json(
        {
          error:
            'Tahun kelulusan tidak cocok dengan data lulusan untuk NISN tersebut.',
        },
        { status: 404 }
      );
    }

    const { data: existingClaimedByStudent } = await supabase
      .from('alumni_tracers')
      .select('id, claimed_by_user_id')
      .eq('student_id', studentRow.id)
      .not('claimed_by_user_id', 'is', null)
      .neq('claimed_by_user_id', guard.session.userId)
      .limit(1)
      .maybeSingle();

    if (existingClaimedByStudent) {
      return NextResponse.json(
        { error: 'Profil lulusan dengan NISN tersebut sudah diklaim oleh akun lain.' },
        { status: 409 }
      );
    }

    const { data: created, error } = await supabase
      .from('alumni_tracers')
      .insert({
        student_id: studentRow.id,
        full_name: studentRow.full_name,
        nisn: studentRow.nisn,
        graduation_year: studentRow.graduation_year || graduation_year,
        email: guard.session.email || null,
        current_activity: 'LAINNYA',
        claimed_by_user_id: guard.session.userId,
        verification_status: 'APPROVED',
        is_public_consent: true,
      })
      .select('*')
      .single();

    if (error) return NextResponse.json({ error: sanitizeApiError(error) }, { status: 500 });
    return NextResponse.json({
      alumni: created,
      message: 'Data lulusan ditemukan! Profil alumni berhasil dibuat dan ditautkan ke akun Anda.',
    });
  } catch {
    return NextResponse.json({ error: 'Gagal mengklaim profil alumni.' }, { status: 500 });
  }
}
