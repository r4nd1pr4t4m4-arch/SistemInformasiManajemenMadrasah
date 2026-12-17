import crypto from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import {
  createLayananSupabaseAdminClient,
  isLayananSupabaseConfigured,
  resolveLayananDbError,
} from '@/lib/supabase/layanan-admin';
import { resolveKelulusanPublicPhase } from '@/lib/layanan/wib';
import { buildVerificationUrl } from '@/lib/verification/document-verify';
import {
  getRequestClientIp,
  parseCaptchaHeader,
  verifyCaptchaToken,
} from '@/lib/security/captcha-server';
import { enforceProxyRateLimit } from '@/lib/storage/safe-file-proxy';

export async function POST(request: NextRequest) {
  if (!isLayananSupabaseConfigured()) {
    return NextResponse.json(
      { error: 'Database Layanan Publik belum dikonfigurasi.' },
      { status: 503 }
    );
  }

  // Rate limit ketat anti-scraping karena kunci pencarian hanya NISN (15 req / 10 menit / IP)
  const rateLimitRes = await enforceProxyRateLimit(request, 'pub-kelulusan-check', {
    ttlSeconds: 600,
    maxRequests: 15,
    lockoutMs: 5 * 60_000,
  });
  if (rateLimitRes) return rateLimitRes;

  let body: { nisn?: string; captcha?: unknown };
  try {
    body = (await request.json()) as { nisn?: string; captcha?: unknown };
  } catch {
    return NextResponse.json({ error: 'Format payload tidak valid.' }, { status: 400 });
  }

  // Smart CAPTCHA wajib setiap pencarian
  const captchaPayload = parseCaptchaHeader(request);
  const captchaResult = await verifyCaptchaToken(captchaPayload, request, {
    action: 'kelulusan',
  });
  if (!captchaResult.success) {
    return NextResponse.json(
      {
        error: captchaResult.error || 'Verifikasi keamanan (CAPTCHA) gagal.',
        turnstileUnavailable: Boolean(captchaResult.turnstileUnavailable),
      },
      { status: 403 }
    );
  }

  const nisn = String(body.nisn || '').replace(/\s+/g, '').trim();
  if (!/^\d{6,15}$/.test(nisn)) {
    return NextResponse.json(
      { error: 'Masukkan NISN yang valid (hanya angka, minimal 6 digit).' },
      { status: 400 }
    );
  }

  const db = createLayananSupabaseAdminClient();
  const { data: period, error: periodErr } = await db
    .from('kelulusan_periods')
    .select('*')
    .eq('is_active', true)
    .eq('is_archived', false)
    .maybeSingle();

  if (periodErr) {
    const resolved = resolveLayananDbError(periodErr, 'Gagal memeriksa jadwal pengumuman.');
    return NextResponse.json({ error: resolved.message }, { status: resolved.status });
  }

  const phase = resolveKelulusanPublicPhase({ period });
  if (phase === 'NO_PERIOD' || phase === 'CLOSED') {
    return NextResponse.json(
      { error: 'Saat ini belum ada jadwal pengumuman kelulusan yang aktif.' },
      { status: 403 }
    );
  }
  if (phase === 'COUNTDOWN') {
    return NextResponse.json(
      { error: 'Pengumuman kelulusan belum dibuka. Silakan tunggu hingga waktu resmi tiba.' },
      { status: 403 }
    );
  }

  const { data: student, error: stErr } = await db
    .from('kelulusan_students')
    .select('*')
    .eq('period_id', period.id)
    .eq('nisn', nisn)
    .maybeSingle();

  if (stErr) {
    const resolved = resolveLayananDbError(stErr, 'Gagal mencari data kelulusan.');
    return NextResponse.json({ error: resolved.message }, { status: resolved.status });
  }

  if (!student) {
    return NextResponse.json(
      {
        error:
          'Data dengan NISN tersebut tidak ditemukan pada periode pengumuman aktif. Pastikan NISN benar atau hubungi TU / Wali Kelas.',
      },
      { status: 404 }
    );
  }

  // Catat log pengecekan
  const nowIso = new Date().toISOString();
  const clientIp = getRequestClientIp(request) || 'unknown';
  const ipHash = crypto.createHash('sha256').update(clientIp).digest('hex').slice(0, 16);

  await Promise.all([
    db
      .from('kelulusan_students')
      .update({
        first_checked_at: student.first_checked_at || nowIso,
        last_checked_at: nowIso,
        check_count: (Number(student.check_count) || 0) + 1,
      })
      .eq('id', student.id),
    db.from('kelulusan_check_logs').insert({
      period_id: period.id,
      student_id: student.id,
      checked_at: nowIso,
      ip_hash: ipHash,
    }),
  ]);

  const isPending = student.status === 'DITUNDA';
  const isPass = student.status === 'LULUS';
  const origin = new URL(request.url).origin;
  const verificationUrl = !isPending
    ? buildVerificationUrl({
        ref: student.verification_code,
        type: 'PENGUMUMAN_KELULUSAN',
        origin,
      })
    : null;

  return NextResponse.json({
    ok: true,
    period: {
      title: period.title,
      academic_year_label: period.academic_year_label,
      announcement_notice: period.announcement_notice,
    },
    result: {
      id: student.id,
      full_name: student.full_name,
      nisn: student.nisn,
      nis: student.nis,
      exam_number: student.exam_number,
      class_name: student.class_name,
      photoProxyUrl: `/api/public/kelulusan/photo?id=${encodeURIComponent(student.id)}`,
      status: student.status,
      // Khusus DITUNDA: sembunyikan nilai, predikat, ucapan selamat, & kode verifikasi
      average_score: isPending ? null : student.average_score,
      predicate: isPending ? null : student.predicate,
      pending_reason: isPending ? student.pending_reason : null,
      student_note: student.student_note,
      statusMessage: isPending
        ? period.pending_intro_message
        : isPass
          ? period.pass_message
          : period.fail_message,
      canShareCard: !isPending,
      verificationCode: isPending ? null : student.verification_code,
      verificationUrl,
    },
  });
}
