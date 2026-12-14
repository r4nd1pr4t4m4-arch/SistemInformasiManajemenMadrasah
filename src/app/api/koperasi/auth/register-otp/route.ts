import crypto from 'node:crypto';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { createSupabaseAdminClient, isSupabaseAdminConfigured } from '@/lib/supabase/admin';
import {
  createKoperasiSupabaseAdminClient,
  isKoperasiSupabaseConfigured,
} from '@/lib/supabase/koperasi-admin';
import { getKoperasiConfig } from '@/lib/koperasi/config';
import { isGmailSmtpConfigured, sendInstitutionalEmail } from '@/lib/email/mailer';
import { getRequestClientIp } from '@/lib/security/captcha-server';

const SendOtpSchema = z.object({
  action: z.literal('SEND'),
  email: z.string().trim().email('Format email tidak valid.').max(160),
});

const VerifyOtpSchema = z.object({
  action: z.literal('VERIFY'),
  email: z.string().trim().email('Format email tidak valid.').max(160),
  code: z.string().trim().regex(/^\d{6}$/, 'Kode OTP harus 6 digit angka.'),
});

const OtpPayloadSchema = z.discriminatedUnion('action', [SendOtpSchema, VerifyOtpSchema]);

function jsonNoStore(body: unknown, init?: { status?: number }) {
  const res = NextResponse.json(body, init);
  res.headers.set('Cache-Control', 'no-store, private');
  return res;
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function resolveOtpSecret(): string | null {
  const secret = process.env.KOPERASI_SESSION_SECRET?.trim();
  if (secret) return secret;
  if (process.env.NODE_ENV === 'production') return null;
  return 'dev-koperasi-otp-secret';
}

function hashOtp(email: string, code: string, secret: string): string {
  return crypto
    .createHmac('sha256', secret)
    .update(`${email.toLowerCase()}:${code}`)
    .digest('hex');
}

export async function POST(request: Request) {
  if (!isKoperasiSupabaseConfigured() || !isSupabaseAdminConfigured()) {
    return jsonNoStore({ error: 'Layanan pendaftaran belum dikonfigurasi.' }, { status: 503 });
  }

  const otpSecret = resolveOtpSecret();
  if (!otpSecret) {
    return jsonNoStore({ error: 'Konfigurasi keamanan OTP server belum lengkap.' }, { status: 503 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonNoStore({ error: 'Payload tidak valid.' }, { status: 400 });
  }

  const parsed = OtpPayloadSchema.safeParse(body);
  if (!parsed.success) {
    return jsonNoStore(
      { error: parsed.error.issues[0]?.message || 'Permintaan OTP tidak valid.' },
      { status: 400 }
    );
  }

  const db5 = createKoperasiSupabaseAdminClient();
  const db1 = createSupabaseAdminClient();

  if (parsed.data.action === 'VERIFY') {
    const email = parsed.data.email.toLowerCase();
    const { data: otpRow } = await db5
      .from('koperasi_registration_otps')
      .select('*')
      .eq('email', email)
      .is('verified_at', null)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    if (!otpRow) {
      return jsonNoStore(
        { error: 'Kode OTP tidak ditemukan. Silakan kirim ulang.' },
        { status: 400 }
      );
    }
    if (new Date(otpRow.expires_at).getTime() <= Date.now()) {
      return jsonNoStore(
        { error: 'Kode OTP sudah kedaluwarsa. Silakan kirim ulang.' },
        { status: 400 }
      );
    }
    if (Number(otpRow.attempts || 0) >= 5) {
      return jsonNoStore(
        { error: 'Terlalu banyak percobaan salah. Silakan minta kode OTP baru.' },
        { status: 429 }
      );
    }

    const expectedHash = hashOtp(email, parsed.data.code, otpSecret);
    const a = Buffer.from(String(otpRow.otp_hash));
    const b = Buffer.from(expectedHash);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      await db5
        .from('koperasi_registration_otps')
        .update({ attempts: Number(otpRow.attempts || 0) + 1 })
        .eq('id', otpRow.id);
      return jsonNoStore({ error: 'Kode OTP salah.' }, { status: 400 });
    }

    const verifiedAt = new Date().toISOString();
    await db5
      .from('koperasi_registration_otps')
      .update({ verified_at: verifiedAt })
      .eq('id', otpRow.id);

    return jsonNoStore({ ok: true, otpId: otpRow.id, message: 'Email berhasil diverifikasi.' });
  }

  // Action: SEND OTP
  const email = parsed.data.email.toLowerCase();

  // Cek apakah email sudah terdaftar di DB-1
  const { data: existingProfile } = await db1
    .from('profiles')
    .select('id')
    .ilike('email', email)
    .maybeSingle();

  if (existingProfile) {
    return jsonNoStore(
      { error: 'Email sudah terdaftar di sistem madrasah. Silakan langsung login.' },
      { status: 409 }
    );
  }

  // Rate limit: maks 3 pengiriman per 15 menit per email
  const fifteenMinAgo = new Date(Date.now() - 15 * 60 * 1000).toISOString();
  const { count } = await db5
    .from('koperasi_registration_otps')
    .select('id', { count: 'exact', head: true })
    .eq('email', email)
    .gte('created_at', fifteenMinAgo);

  if ((count ?? 0) >= 3) {
    return jsonNoStore(
      { error: 'Batas pengiriman OTP tercapai (maks. 3 kali per 15 menit). Coba lagi nanti.' },
      { status: 429 }
    );
  }

  const code = String(crypto.randomInt(100000, 1000000));
  const expiresAt = new Date(Date.now() + 5 * 60 * 1000).toISOString();
  const ip = getRequestClientIp(request) || '';

  const { data: insertedOtp, error: insertErr } = await db5
    .from('koperasi_registration_otps')
    .insert({
      email,
      otp_hash: hashOtp(email, code, otpSecret),
      expires_at: expiresAt,
      ip_address: ip,
    })
    .select('id')
    .single();

  if (insertErr || !insertedOtp) {
    return jsonNoStore({ error: 'Gagal membuat kode OTP.' }, { status: 500 });
  }

  const config = await getKoperasiConfig();

  if (isGmailSmtpConfigured()) {
    try {
      const safeName = escapeHtml(config.nama_koperasi);
      await sendInstitutionalEmail({
        senderLabel: config.nama_koperasi,
        to: email,
        subject: `Kode OTP Pendaftaran Anggota — ${config.nama_koperasi}`,
        text: `Kode OTP verifikasi pendaftaran Anda adalah ${code}. Berlaku selama 5 menit. Jangan berikan kode ini kepada siapa pun.`,
        html: `<div style="font-family:sans-serif;max-width:480px;margin:0 auto;padding:24px;border:1px solid #e2e8f0;border-radius:12px;">
          <h2 style="margin:0 0 12px;color:#0f172a;">Verifikasi Email Pendaftaran</h2>
          <p style="color:#475569;font-size:14px;">Gunakan kode OTP berikut untuk mendaftar sebagai Anggota Masyarakat di <b>${safeName}</b>:</p>
          <div style="font-size:32px;font-weight:700;letter-spacing:8px;text-align:center;padding:16px;background:#f0fdf4;color:#15803d;border-radius:8px;margin:16px 0;">${code}</div>
          <p style="color:#64748b;font-size:12px;">Kode berlaku selama <b>5 menit</b>. Abaikan email ini jika Anda tidak merasa mendaftar.</p>
        </div>`,
      });
    } catch (mailErr) {
      console.error('[koperasi/register-otp] mail error:', mailErr);
      // Hapus OTP yang gagal terkirim agar tidak memakan kuota rate limit user
      await db5.from('koperasi_registration_otps').delete().eq('id', insertedOtp.id);
      return jsonNoStore(
        { error: 'Gagal mengirim email OTP. Coba beberapa saat lagi.' },
        { status: 500 }
      );
    }
  } else if (process.env.NODE_ENV !== 'production') {
    return jsonNoStore({
      ok: true,
      message: 'Mode dev (SMTP belum diatur): kode OTP tersedia di devCode.',
      devCode: code,
    });
  } else {
    await db5.from('koperasi_registration_otps').delete().eq('id', insertedOtp.id);
    return jsonNoStore({ error: 'Layanan email SMTP belum dikonfigurasi.' }, { status: 503 });
  }

  return jsonNoStore({
    ok: true,
    message: 'Kode OTP 6 digit telah dikirim ke email Anda (berlaku 5 menit).',
  });
}
