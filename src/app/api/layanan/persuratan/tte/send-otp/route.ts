import { NextResponse } from 'next/server';
import { requireApiRoles, PERMISSIONS } from '@/lib/auth/api-guard';
import { createSignedOtpToken, generateNumericOtp } from '@/lib/auth/otp-token';
import {
  formatWibDateTime,
  isGmailSmtpConfigured,
  sendInstitutionalEmail,
} from '@/lib/email/mailer';
import { createSupabaseAdminClient, isSupabaseAdminConfigured } from '@/lib/supabase/admin';
import { TTE_OTP_COOKIE_NAME } from '@/lib/tte/approval-auth';

export async function POST() {
  const guard = await requireApiRoles(PERMISSIONS.TTE_APPROVE_OR_REVOKE);
  if (guard.errorResponse) return guard.errorResponse;
  const session = guard.session!;

  if (!session.email) {
    return NextResponse.json(
      { error: 'Akun Anda belum memiliki alamat email untuk menerima OTP.' },
      { status: 400 }
    );
  }

  if (!isGmailSmtpConfigured()) {
    return NextResponse.json(
      {
        error:
          'Layanan email SMTP belum dikonfigurasi. Gunakan metode verifikasi lain (Kata Sandi, MFA, atau Passphrase TTE).',
      },
      { status: 503 }
    );
  }

  let institutionName = 'SIMMS';
  if (isSupabaseAdminConfigured()) {
    const supabase = createSupabaseAdminClient();
    const { data: inst } = await supabase
      .from('institution_settings')
      .select('name, short_name')
      .limit(1)
      .maybeSingle();
    if (inst?.short_name || inst?.name) {
      institutionName = inst.short_name || inst.name;
    }
  }

  const otp = generateNumericOtp();
  const token = createSignedOtpToken(session.userId, otp);
  const wibTime = formatWibDateTime(new Date());

  try {
    await sendInstitutionalEmail({
      senderLabel: `${institutionName} — TTE Digital`,
      to: session.email,
      subject: `Kode OTP Persetujuan TTE (${otp}) — ${institutionName}`,
      text: `Kode OTP Persetujuan TTE Anda adalah: ${otp}\nBerlaku selama 10 menit sejak ${wibTime}.\nJangan bagikan kode ini kepada siapa pun.`,
      html: `
        <div style="font-family: Arial, sans-serif; max-width: 520px; margin: 0 auto; padding: 20px; border: 1px solid #e2e8f0; border-radius: 12px;">
          <h2 style="margin: 0 0 12px; color: #065f46;">Verifikasi Persetujuan TTE</h2>
          <p style="color: #334155; font-size: 14px;">Halo <strong>${session.fullName || 'Pejabat Penandatangan'}</strong>,</p>
          <p style="color: #334155; font-size: 14px;">Gunakan kode OTP berikut untuk mengonfirmasi persetujuan & pembubuhan Tanda Tangan Elektronik (TTE):</p>
          <div style="margin: 20px 0; padding: 16px; background: #ecfdf5; border: 1px dashed #059669; border-radius: 10px; text-align: center; font-size: 28px; font-weight: bold; letter-spacing: 6px; color: #064e3b;">
            ${otp}
          </div>
          <p style="color: #64748b; font-size: 12px;">Kode berlaku selama 10 menit (dikirim pada ${wibTime}) dan hanya dapat digunakan satu kali.</p>
        </div>
      `,
    });
  } catch (err) {
    console.error('[TTE SendOTP] error:', err);
    return NextResponse.json(
      { error: 'Gagal mengirim kode OTP ke email Anda. Coba lagi atau pilih metode lain.' },
      { status: 500 }
    );
  }

  const response = NextResponse.json({
    ok: true,
    message: 'Kode OTP telah dikirim ke email akun Anda (berlaku 10 menit).',
  });
  response.cookies.set(TTE_OTP_COOKIE_NAME, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    maxAge: 600,
    path: '/',
  });
  return response;
}
