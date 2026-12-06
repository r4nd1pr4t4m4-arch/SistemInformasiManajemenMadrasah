import { NextRequest, NextResponse } from 'next/server';
import { createSupabaseAdminClient, isSupabaseAdminConfigured } from '@/lib/supabase/admin';
import { loadPdfBytesFromStorage } from '@/lib/tte/pdf-stamper';
import { recordPublicTteActivity } from '@/lib/tte/activity-log';
import { enforceProxyRateLimit } from '@/lib/storage/safe-file-proxy';

const TTE_REF_REGEX = /^TTE-[A-Z0-9-]+$/i;

export async function GET(request: NextRequest) {
  const rateLimitRes = await enforceProxyRateLimit(request, 'pub-tte-pdf', {
    ttlSeconds: 60,
    maxRequests: 30,
    lockoutMs: 60_000,
  });
  if (rateLimitRes) return rateLimitRes;

  const ref = (request.nextUrl.searchParams.get('ref') || '').trim().toUpperCase();
  const isDownload = request.nextUrl.searchParams.get('download') === '1';

  if (!ref || !TTE_REF_REGEX.test(ref)) {
    return NextResponse.json({ error: 'Kode referensi TTE tidak valid.' }, { status: 400 });
  }

  if (!isSupabaseAdminConfigured()) {
    return NextResponse.json({ error: 'Database belum dikonfigurasi.' }, { status: 503 });
  }

  const supabase = createSupabaseAdminClient();
  const safeRef = ref.replace(/[\\%_]/g, '\\$&');
  const { data: doc, error } = await supabase
    .from('tte_documents')
    .select(
      'id, reference_code, status, allow_public_pdf_download, signed_pdf_url, signed_pdf_key'
    )
    .ilike('reference_code', safeRef)
    .maybeSingle();

  if (error || !doc) {
    return NextResponse.json({ error: 'Dokumen TTE tidak ditemukan.' }, { status: 404 });
  }

  if (doc.status !== 'SIGNED') {
    return NextResponse.json(
      { error: 'Dokumen ini tidak berstatus TTE SAH atau telah dicabut.' },
      { status: 403 }
    );
  }

  if (!doc.allow_public_pdf_download || !doc.signed_pdf_url) {
    return NextResponse.json(
      { error: 'Pratinjau dan unduhan PDF publik tidak diaktifkan untuk dokumen ini.' },
      { status: 403 }
    );
  }

  try {
    const bytes = await loadPdfBytesFromStorage({
      pdfUrl: doc.signed_pdf_url,
      objectKey: doc.signed_pdf_key,
    });

    if (isDownload) {
      await recordPublicTteActivity({
        request,
        tteDocumentId: doc.id,
        referenceCode: doc.reference_code,
        action: 'PUBLIC_PDF_DOWNLOADED',
        summary: `Publik mengunduh salinan resmi PDF ber-TTE (${doc.reference_code}) melalui halaman verifikasi.`,
      });
    }

    const safeName = `${String(doc.reference_code).replace(/[^a-zA-Z0-9_-]/g, '')}-resmi.pdf`;
    return new NextResponse(Buffer.from(bytes), {
      status: 200,
      headers: {
        'Content-Type': 'application/pdf',
        'Content-Disposition': `${isDownload ? 'attachment' : 'inline'}; filename="${safeName}"`,
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
        'X-Robots-Tag': 'noindex, nofollow',
      },
    });
  } catch {
    return NextResponse.json(
      { error: 'Gagal memuat berkas PDF resmi.' },
      { status: 500 }
    );
  }
}
