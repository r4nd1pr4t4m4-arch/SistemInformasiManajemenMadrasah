import { NextRequest, NextResponse } from 'next/server';
import {
  createKoperasiSupabaseAdminClient,
  isKoperasiSupabaseConfigured,
} from '@/lib/supabase/koperasi-admin';
import { getKoperasiR2Object, isKoperasiR2Configured } from '@/lib/storage/koperasi-r2';
import { enforceProxyRateLimit } from '@/lib/storage/safe-file-proxy';

/**
 * Endpoint publik khusus untuk mengunduh/melihat salinan resmi 4 Laporan PDF Koperasi
 * yang terverifikasi di halaman `/verifikasi`.
 * Secara ketat menolak dokumen selain `KOPERASI_LAPORAN` dan menolak dokumen berstatus `REVOKED`.
 */
export async function GET(request: NextRequest) {
  const rateLimitRes = await enforceProxyRateLimit(request, 'pub-kop-pdf', {
    ttlSeconds: 60,
    maxRequests: 25,
    lockoutMs: 60_000,
  });
  if (rateLimitRes) return rateLimitRes;

  const ref = (request.nextUrl.searchParams.get('ref') || '').trim().toUpperCase();
  const download = request.nextUrl.searchParams.get('download') === '1';

  if (!ref) {
    return NextResponse.json({ error: 'Kode referensi dokumen wajib diisi.' }, { status: 400 });
  }
  if (!isKoperasiSupabaseConfigured() || !isKoperasiR2Configured()) {
    return NextResponse.json(
      { error: 'Layanan penyimpanan dokumen Koperasi belum dikonfigurasi.' },
      { status: 503 }
    );
  }

  try {
    const db5 = createKoperasiSupabaseAdminClient();
    const { data: docRow, error } = await db5
      .from('koperasi_document_verifications')
      .select('reference_code, doc_type, status, pdf_key, title')
      .eq('reference_code', ref)
      .eq('doc_type', 'KOPERASI_LAPORAN')
      .maybeSingle();

    if (error || !docRow) {
      return NextResponse.json(
        { error: 'Dokumen laporan Koperasi tidak ditemukan.' },
        { status: 404 }
      );
    }

    if (docRow.status === 'REVOKED') {
      return NextResponse.json(
        { error: 'Dokumen ini telah dicabut dan tidak lagi tersedia untuk diunduh.' },
        { status: 410 }
      );
    }

    if (!docRow.pdf_key) {
      return NextResponse.json(
        { error: 'Berkas PDF laporan tidak tersedia.' },
        { status: 404 }
      );
    }

    const r2Obj = await getKoperasiR2Object(String(docRow.pdf_key));
    const safeName = `${String(docRow.reference_code).replace(/[^A-Za-z0-9._-]/g, '_')}.pdf`;

    return new NextResponse(Buffer.from(r2Obj.body), {
      status: 200,
      headers: {
        'Content-Type': 'application/pdf',
        'Content-Disposition': `${download ? 'attachment' : 'inline'}; filename="${safeName}"`,
        'Cache-Control': 'private, max-age=60',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  } catch {
    return NextResponse.json(
      { error: 'Gagal memuat berkas PDF laporan Koperasi.' },
      { status: 500 }
    );
  }
}
