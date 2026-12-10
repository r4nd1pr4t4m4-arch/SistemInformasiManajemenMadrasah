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

const NO_STORE_HEADERS = { 'Cache-Control': 'no-store, private' } as const;

const SetPassphraseSchema = z.object({
  currentPassword: z
    .string()
    .min(1, 'Kata sandi akun saat ini wajib diisi untuk keamanan.')
    .max(128, 'Kata sandi terlalu panjang.'),
  newPassphrase: z
    .string()
    .trim()
    .min(6, 'Passphrase TTE minimal 6 karakter.')
    .max(64, 'Passphrase TTE maksimal 64 karakter.'),
});

export async function POST(request: NextRequest) {
  const guard = await requireApiRoles(PERMISSIONS.TTE_APPROVE_OR_REVOKE);
  if (guard.errorResponse) return guard.errorResponse;
  const session = guard.session!;

  if (!isSupabaseAdminConfigured()) {
    return NextResponse.json(
      { error: 'Database belum dikonfigurasi.' },
      { status: 503, headers: NO_STORE_HEADERS }
    );
  }

  try {
    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json(
        { error: 'Format payload JSON tidak valid.' },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }
    const parsed = SetPassphraseSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || 'Input passphrase tidak valid.' },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }

    // Verifikasi kata sandi akun terlebih dahulu
    const passwordCheck = await verifyTteApprovalFactor({
      session,
      method: 'PASSWORD',
      credential: parsed.data.currentPassword,
    });
    if (!passwordCheck.ok) {
      if (passwordCheck.rateLimited) {
        return NextResponse.json(
          { error: passwordCheck.error || 'Terlalu banyak percobaan gagal.' },
          {
            status: 429,
            headers: {
              ...NO_STORE_HEADERS,
              ...(passwordCheck.retryAfterSeconds
                ? { 'Retry-After': String(passwordCheck.retryAfterSeconds) }
                : {}),
            },
          }
        );
      }
      return NextResponse.json(
        { error: passwordCheck.error || 'Kata sandi akun tidak sesuai.' },
        { status: 401, headers: NO_STORE_HEADERS }
      );
    }

    const { hash, salt } = await hashTtePassphrase(parsed.data.newPassphrase);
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
        { status: 500, headers: NO_STORE_HEADERS }
      );
    }

    await recordTteActivity({
      session,
      request,
      action: 'PASSPHRASE_UPDATED',
      summary: `${session.fullName || session.email} mengatur/memperbarui Passphrase TTE pribadi.`,
    });

    return NextResponse.json(
      {
        ok: true,
        message: 'Passphrase TTE berhasil disimpan dan siap digunakan untuk menyetujui TTE.',
      },
      { headers: NO_STORE_HEADERS }
    );
  } catch (err) {
    return NextResponse.json(
      { error: sanitizeApiError(err, 'Gagal memperbarui Passphrase TTE.') },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }
}
