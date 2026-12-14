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
  'koperasi-reports',
  'koperasi-backups',
]);

const NO_STORE_HEADERS = { 'Cache-Control': 'private, no-store' };

export async function GET(
  _request: Request,
  context: { params: Promise<{ key: string[] }> }
) {
  if (!isKoperasiR2Configured()) {
    return NextResponse.json(
      { error: 'R2 Koperasi belum dikonfigurasi.' },
      { status: 503, headers: NO_STORE_HEADERS }
    );
  }

  const { key: rawSegments } = await context.params;
  if (!Array.isArray(rawSegments) || rawSegments.length < 2) {
    return NextResponse.json(
      { error: 'Path media tidak valid.' },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  let segments: string[];
  try {
    segments = rawSegments.map((s) => decodeURIComponent(s));
  } catch {
    return NextResponse.json(
      { error: 'Encoding path media tidak valid.' },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  if (segments.some((s) => !s || s.includes('..') || s.includes('\\') || s.includes('\0'))) {
    return NextResponse.json(
      { error: 'Path media tidak valid.' },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const folder = segments[0] as KoperasiStorageFolder;
  if (!ALLOWED_FOLDERS.has(folder)) {
    return NextResponse.json(
      { error: 'Folder media tidak diizinkan.' },
      { status: 403, headers: NO_STORE_HEADERS }
    );
  }

  const objectKey = segments.join('/');
  const isPublicFolder = KOPERASI_PUBLIC_FOLDERS.has(folder);

  if (!isPublicFolder) {
    const session = await getCurrentKoperasiSession();
    if (!session) {
      return NextResponse.json(
        { error: 'Autentikasi Koperasi diperlukan.' },
        { status: 401, headers: NO_STORE_HEADERS }
      );
    }

    if (folder === 'koperasi-backups') {
      if (!session.permissions.includes('backup_data')) {
        return NextResponse.json(
          { error: 'Akses ditolak.' },
          { status: 403, headers: NO_STORE_HEADERS }
        );
      }
    } else if (folder === 'koperasi-reports') {
      if (!session.permissions.includes('lihat_laporan')) {
        return NextResponse.json(
          { error: 'Anda tidak berhak mengakses dokumen laporan koperasi.' },
          { status: 403, headers: NO_STORE_HEADERS }
        );
      }
    } else if (!session.permissions.includes('approve_cicilan')) {
      // Anti-IDOR: anggota biasa hanya boleh mengakses bukti bayar / PDF perjanjian miliknya sendiri
      if (!isKoperasiSupabaseConfigured()) {
        return NextResponse.json(
          { error: 'Akses ditolak.' },
          { status: 403, headers: NO_STORE_HEADERS }
        );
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
        return NextResponse.json(
          { error: 'Anda tidak berhak mengakses berkas privat ini.' },
          { status: 403, headers: NO_STORE_HEADERS }
        );
      }
    }
  }

  try {
    const { body, contentType } = await getKoperasiR2Object(objectKey);
    const headers: Record<string, string> = {
      'Content-Type': contentType,
      'Cache-Control': isPublicFolder ? 'public, max-age=3600' : 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
    };

    if (folder === 'koperasi-backups') {
      const safeName = segments[segments.length - 1]?.replace(/[^a-zA-Z0-9._-]/g, '_') || 'backup.json';
      headers['Content-Disposition'] = `attachment; filename="${safeName}"`;
    }

    return new NextResponse(Buffer.from(body), {
      status: 200,
      headers,
    });
  } catch {
    return NextResponse.json(
      { error: 'Berkas media tidak ditemukan.' },
      { status: 404, headers: NO_STORE_HEADERS }
    );
  }
}
