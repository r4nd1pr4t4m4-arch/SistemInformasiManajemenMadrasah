import { NextRequest, NextResponse } from 'next/server';
import { createSupabaseAdminClient, isSupabaseAdminConfigured } from '@/lib/supabase/admin';
import { requireApiRoles, PERMISSIONS } from '@/lib/auth/api-guard';
import { loadPdfBytesFromStorage } from '@/lib/tte/pdf-stamper';
import { recordTteActivity } from '@/lib/tte/activity-log';

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const guard = await requireApiRoles(PERMISSIONS.TTE_VIEW);
  if (guard.errorResponse) return guard.errorResponse;
  const session = guard.session!;

  if (!isSupabaseAdminConfigured()) {
    return NextResponse.json({ error: 'Database belum dikonfigurasi.' }, { status: 503 });
  }

  const { id } = await context.params;
  if (!id || !/^[0-9a-f-]{36}$/i.test(id)) {
    return NextResponse.json({ error: 'ID dokumen TTE tidak valid.' }, { status: 400 });
  }

  const variant = request.nextUrl.searchParams.get('variant') === 'source' ? 'source' : 'signed';
  const isDownload = request.nextUrl.searchParams.get('download') === '1';

  const supabase = createSupabaseAdminClient();
  const { data: doc, error } = await supabase
    .from('tte_documents')
    .select('id, reference_code, letter_number, status, source_pdf_url, source_pdf_key, signed_pdf_url, signed_pdf_key')
    .eq('id', id)
    .maybeSingle();

  if (error || !doc) {
    return NextResponse.json({ error: 'Dokumen TTE tidak ditemukan.' }, { status: 404 });
  }

  const targetUrl = variant === 'signed' ? doc.signed_pdf_url : doc.source_pdf_url;
  const targetKey = variant === 'signed' ? doc.signed_pdf_key : doc.source_pdf_key;

  if (!targetUrl) {
    return NextResponse.json(
      { error: variant === 'signed' ? 'PDF bertanda tangan belum tersedia.' : 'PDF sumber tidak tersedia.' },
      { status: 404 }
    );
  }

  try {
    const bytes = await loadPdfBytesFromStorage({
      pdfUrl: targetUrl,
      objectKey: targetKey,
    });

    if (isDownload && variant === 'signed') {
      await recordTteActivity({
        session,
        request,
        tteDocumentId: doc.id,
        referenceCode: doc.reference_code,
        action: 'SIGNED_PDF_DOWNLOADED',
        summary: `Mengunduh file PDF ber-TTE (${doc.reference_code}) dari portal persuratan.`,
      });
    }

    const safeFileName = `${String(doc.reference_code).replace(/[^a-zA-Z0-9_-]/g, '')}-${variant}.pdf`;
    return new NextResponse(Buffer.from(bytes), {
      status: 200,
      headers: {
        'Content-Type': 'application/pdf',
        'Content-Disposition': `${isDownload ? 'attachment' : 'inline'}; filename="${safeFileName}"`,
        'Cache-Control': 'private, no-store',
      },
    });
  } catch (err) {
    console.error('[TTE File Proxy] error:', err);
    return NextResponse.json(
      { error: 'Gagal memuat berkas PDF dari penyimpanan.' },
      { status: 500 }
    );
  }
}
