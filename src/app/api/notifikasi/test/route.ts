import { NextResponse } from 'next/server';
import { getCurrentUserWithRoles } from '@/lib/auth/session';
import { dispatchNotification } from '@/lib/notifications/dispatcher';
import { isWebPushConfigured } from '@/lib/notifications/vapid';
import { getRateLimitState, incrementRateLimit } from '@/lib/security/rate-limit';

const TEST_PUSH_COOLDOWN_SECONDS = 30;
const TEST_PUSH_MAX_PER_WINDOW = 5;
const TEST_PUSH_WINDOW_SECONDS = 15 * 60;
const TEST_PUSH_LOCKOUT_MS = 15 * 60 * 1000;

export async function POST() {
  const session = await getCurrentUserWithRoles();
  if (!session) {
    return NextResponse.json({ error: 'Silakan login terlebih dahulu.' }, { status: 401 });
  }

  if (!isWebPushConfigured()) {
    return NextResponse.json(
      {
        error: 'Layanan Web Push belum diaktifkan oleh Administrator Madrasah.',
      },
      { status: 503 }
    );
  }

  const cooldownKey = `notif_test_cd:${session.userId}`;
  const windowKey = `notif_test_win:${session.userId}`;
  const [cooldownState, windowState] = await Promise.all([
    getRateLimitState(cooldownKey),
    getRateLimitState(windowKey),
  ]);

  if (windowState.lockedUntil && windowState.lockedUntil > Date.now()) {
    const waitMin = Math.max(1, Math.ceil((windowState.lockedUntil - Date.now()) / 60_000));
    return NextResponse.json(
      {
        error: `Terlalu banyak permintaan uji coba notifikasi. Silakan coba lagi dalam ${waitMin} menit.`,
      },
      { status: 429 }
    );
  }
  if (cooldownState.count > 0) {
    return NextResponse.json(
      {
        error: `Mohon tunggu ${TEST_PUSH_COOLDOWN_SECONDS} detik sebelum mengirim uji coba notifikasi kembali.`,
      },
      { status: 429 }
    );
  }

  const result = await dispatchNotification({
    categoryKey: 'PENGUMUMAN_BROADCAST',
    title: 'Uji Coba Notifikasi SiM-M',
    body: `Halo ${session.fullName}, notifikasi Web Push pada perangkat Anda telah aktif dan berfungsi dengan baik.`,
    url: '/portal/akun/notifikasi',
    sourceType: 'TEST',
    createdBy: session.userId,
    target: { userIds: [session.userId] },
    processImmediately: true,
  });

  if (!result.ok) {
    return NextResponse.json(
      { error: result.skippedReason || 'Gagal mengirim notifikasi uji coba.' },
      { status: 500 }
    );
  }

  await Promise.all([
    incrementRateLimit(cooldownKey, { ttlSeconds: TEST_PUSH_COOLDOWN_SECONDS }),
    incrementRateLimit(windowKey, {
      ttlSeconds: TEST_PUSH_WINDOW_SECONDS,
      lockoutThreshold: TEST_PUSH_MAX_PER_WINDOW,
      lockoutDurationMs: TEST_PUSH_LOCKOUT_MS,
    }),
  ]);

  if (result.pushQueuedCount === 0) {
    return NextResponse.json(
      {
        ...result,
        ok: true,
        warning:
          'Notifikasi in-app berhasil dibuat, tetapi belum ada perangkat Web Push aktif pada akun Anda.',
      },
      { status: 200 }
    );
  }

  return NextResponse.json({
    ...result,
    ok: true,
    message: `Notifikasi uji coba telah dikirim ke ${result.pushQueuedCount} perangkat aktif Anda.`,
  });
}
