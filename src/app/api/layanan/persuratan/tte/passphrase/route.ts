import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { createSupabaseAdminClient, isSupabaseAdminConfigured } from '@/lib/supabase/admin';
import { requireApiRoles, PERMISSIONS } from '@/lib/auth/api-guard';
import { sanitizeApiError } from '@/lib/security/api-error';
import {
  hashTtePassphrase,
  verifyTteApprovalFactor,
} from '@/lib/tte/approval-auth';
import { recordTteActivity } from '@/lib/tte/activity-log';

const SetPassphraseSchema = z.object({
  currentPassword: z.string().min(1, 'Kata sandi akun saat ini wajib diisi untuk keamanan.'),
  newPassphrase: z
    .string()
    .min(6, 'Passphrase TTE minimal 6 karakter.')
    .max(64, 'Passphrase TTE maksimal 64 karakter.'),
});

export async function POST(request: NextRequest) {
  const guard = await requireApiRoles(PERMISSIONS.TTE_APPROVE_OR_REVOKE);
  if (guard.errorResponse) return guard.errorResponse;
  const session = guard.session!;

  if (!isSupabaseAdminConfigured()) {
    return NextResponse.json({ error: 'Database belum dikonfigurasi.' }, { status: 503 });
  }

  try {
    const body = await request.json();
    const parsed = SetPassphraseSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || 'Input passphrase tidak valid.' },
        { status: 400 }
      );
    }

    // Verifikasi kata sandi akun terlebih dahulu
    const passwordCheck = await verifyTteApprovalFactor({
      session,
      method: 'PASSWORD',
      credential: parsed.data.currentPassword,
    });
    if (!passwordCheck.ok) {
      return NextResponse.json(
        { error: passwordCheck.error || 'Kata sandi akun tidak sesuai.' },
        { status: 401 }
      );
    }

    const { hash, salt } = hashTtePassphrase(parsed.data.newPassphrase.trim());
    const supabase = createSupabaseAdminClient();
    const { error } = await supabase.from('user_tte_passphrases').upsert(
      {
        user_id: session.userId,
        passphrase_hash: hash,
        salt,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'user_id' }
    );

    if (error) {
      return NextResponse.json(
        { error: sanitizeApiError(error, 'Gagal menyimpan Passphrase TTE.') },
        { status: 500 }
      );
    }

    await recordTteActivity({
      session,
      request,
      action: 'PASSPHRASE_UPDATED',
      summary: `${session.fullName || session.email} mengatur/memperbarui Passphrase TTE pribadi.`,
    });

    return NextResponse.json({
      ok: true,
      message: 'Passphrase TTE berhasil disimpan dan siap digunakan untuk menyetujui TTE.',
    });
  } catch (err) {
    return NextResponse.json(
      { error: sanitizeApiError(err, 'Gagal memperbarui Passphrase TTE.') },
      { status: 500 }
    );
  }
}
