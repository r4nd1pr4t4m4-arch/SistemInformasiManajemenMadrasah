import { NextResponse } from 'next/server';
import {
  getKoperasiR2Object,
  isKoperasiR2Configured,
  KOPERASI_PUBLIC_FOLDERS,
  type KoperasiStorageFolder,
} from '@/lib/storage/koperasi-r2';
import { getCurrentKoperasiSession } from '@/lib/koperasi/session';
import { createKoperasiSupabaseAdminClient, isKoperasiSupabaseConfigured } from '@/lib/supabase/koperasi-admin';

const ALLOWED_FOLDERS: ReadonlySet<KoperasiStorageFolder> = new Set([
  'koperasi-logos',
  'koperasi-products',
  'koperasi-qris',
  'koperasi-avatars',
  'koperasi-payment-proofs',
  'koperasi-agreements',
  'koperasi-backups',
]);

export async function GET(
  _request: Request,
  context: { params: Promise<{ key: string[] }> }
) {
  if (!isKoperasiR2Configured()) {
    return NextResponse.json({ error: 'R2 Koperasi belum dikonfigurasi.' }, { status: 503 });
  }

  const { key: rawSegments } = await context.params;
  if (!Array.isArray(rawSegments) || rawSegments.length < 2) {
    return NextResponse.json({ error: 'Path media tidak valid.' }, { status: 400 });
  }

  const segments = rawSegments.map((s) => decodeURIComponent(s));
  if (segments.some((s) => !s || s.includes('..') || s.includes('\\') || s.includes('\0'))) {
    return NextResponse.json({ error: 'Path media tidak valid.' }, { status: 400 });
  }

  const folder = segments[0] as KoperasiStorageFolder;
  if (!ALLOWED_FOLDERS.has(folder)) {
    return NextResponse.json({ error: 'Folder media tidak diizinkan.' }, { status: 403 });
  }

  const objectKey = segments.join('/');
  const isPublicFolder = KOPERASI_PUBLIC_FOLDERS.has(folder);

  if (!isPublicFolder) {
    const session = await getCurrentKoperasiSession();
    if (!session) {
      return NextResponse.json({ error: 'Autentikasi Koperasi diperlukan.' }, { status: 401 });
    }

    if (folder === 'koperasi-backups') {
      if (!session.permissions.includes('backup_data')) {
        return NextResponse.json({ error: 'Akses ditolak.' }, { status: 403 });
      }
    } else if (!session.permissions.includes('approve_cicilan')) {
      // Anti-IDOR: anggota biasa hanya boleh mengakses bukti bayar / PDF perjanjian miliknya sendiri
      if (!isKoperasiSupabaseConfigured()) {
        return NextResponse.json({ error: 'Akses ditolak.' }, { status: 403 });
      }
      const db5 = createKoperasiSupabaseAdminClient();
      let ownsFile = false;

      if (folder === 'koperasi-payment-proofs') {
        const [{ data: trx }, { data: sched }] = await Promise.all([
          db5
            .from('koperasi_transactions')
            .select('id')
            .eq('payment_proof_key', objectKey)
            .eq('member_id', session.memberId)
            .limit(1)
            .maybeSingle(),
          db5
            .from('koperasi_installment_schedules')
            .select('installment_id')
            .eq('payment_proof_key', objectKey)
            .limit(1)
            .maybeSingle(),
        ]);

        if (trx) {
          ownsFile = true;
        } else if (sched?.installment_id) {
          const { data: inst } = await db5
            .from('koperasi_installments')
            .select('id')
            .eq('id', sched.installment_id)
            .eq('member_id', session.memberId)
            .maybeSingle();
          ownsFile = Boolean(inst);
        }
      } else if (folder === 'koperasi-agreements') {
        const { data: inst } = await db5
          .from('koperasi_installments')
          .select('id')
          .eq('agreement_pdf_key', objectKey)
          .eq('member_id', session.memberId)
          .limit(1)
          .maybeSingle();
        ownsFile = Boolean(inst);
      }

      if (!ownsFile) {
        return NextResponse.json({ error: 'Anda tidak berhak mengakses berkas privat ini.' }, { status: 403 });
      }
    }
  }

  try {
    const { body, contentType } = await getKoperasiR2Object(objectKey);

    return new NextResponse(Buffer.from(body), {
      status: 200,
      headers: {
        'Content-Type': contentType,
        'Cache-Control': isPublicFolder ? 'public, max-age=3600' : 'private, no-store',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  } catch {
    return NextResponse.json({ error: 'Berkas media tidak ditemukan.' }, { status: 404 });
  }
}
