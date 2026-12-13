import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { createSupabaseAdminClient, isSupabaseAdminConfigured } from '@/lib/supabase/admin';
import { parseCaptchaHeader, verifyCaptchaToken } from '@/lib/security/captcha-server';
import { sanitizeApiError } from '@/lib/security/api-error';
import { dispatchNotification } from '@/lib/notifications/dispatcher';
import { PERMISSIONS } from '@/lib/auth/rbac';
import { getCurrentUserWithRoles, hasAnyRole } from '@/lib/auth/session';
import { enforceProxyRateLimit } from '@/lib/storage/safe-file-proxy';

const ALLOWED_DATA_URL_REGEX =
  /^data:(application\/pdf|image\/jpeg|image\/jpg|image\/png|image\/webp);base64,([A-Za-z0-9+/=]+)$/i;
const MAX_PUBLIC_ATTACHMENT_BYTES = 1.5 * 1024 * 1024; // 1.5 MB
const RECEIPT_TICKET_REGEX = /^SM-\d{8}-[A-Z0-9]{4,}$/i;

const PublicIncomingLetterSchema = z.object({
  sender_organization: z
    .string()
    .trim()
    .min(3, 'Nama pengirim / instansi asal minimal 3 karakter.')
    .max(160, 'Nama pengirim / instansi terlalu panjang.'),
  sender_contact: z
    .string()
    .trim()
    .min(5, 'Kontak (WhatsApp / Email) pengirim wajib diisi.')
    .max(120, 'Kontak pengirim terlalu panjang.'),
  letter_number: z
    .string()
    .trim()
    .min(2, 'Nomor surat asal minimal 2 karakter.')
    .max(100, 'Nomor surat asal terlalu panjang.'),
  letter_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Tanggal surat tidak valid.'),
  category: z
    .enum([
      'SURAT_UNDANGAN',
      'SURAT_PENGANTAR',
      'SURAT_IZIN',
      'SURAT_REKOMENDASI',
      'SURAT_EDARAN',
      'LAINNYA',
    ])
    .default('SURAT_PENGANTAR'),
  subject: z
    .string()
    .trim()
    .min(4, 'Perihal surat minimal 4 karakter.')
    .max(240, 'Perihal surat terlalu panjang.'),
  summary: z
    .string()
    .trim()
    .min(5, 'Ringkasan maksud / keperluan surat wajib diisi.')
    .max(2000, 'Ringkasan surat maksimal 2000 karakter.'),
  file_data_url: z.string().trim().optional().nullable(),
  file_name: z.string().trim().max(200).optional().nullable(),
});

function extractReceiptTicketFromSummary(summary?: string | null): string | null {
  if (!summary) return null;
  const match = summary.match(/\[Resi:\s*(SM-\d{8}-[A-Z0-9]+)\b/i);
  return match?.[1] ? match[1].toUpperCase() : null;
}

function stripReceiptMetaPrefix(summary?: string | null): string {
  if (!summary) return '';
  return summary.replace(/^\[Resi:[^\]]+\]\s*/i, '').trim();
}

function sanitizePostgrestFilterToken(raw: string): string {
  return raw
    .replace(/[\\%_]/g, '\\$&')
    .replace(/[(),.'"`:;]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function hasValidAttachmentMagicBytes(mime: string, buf: Buffer): boolean {
  const m = mime.toLowerCase();
  if (m === 'application/pdf') {
    return (
      buf.length >= 5 &&
      buf[0] === 0x25 &&
      buf[1] === 0x50 &&
      buf[2] === 0x44 &&
      buf[3] === 0x46 &&
      buf[4] === 0x2d
    );
  }
  if (m === 'image/jpeg' || m === 'image/jpg') {
    return buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  }
  if (m === 'image/png') {
    return (
      buf.length >= 8 &&
      buf[0] === 0x89 &&
      buf[1] === 0x50 &&
      buf[2] === 0x4e &&
      buf[3] === 0x47 &&
      buf[4] === 0x0d &&
      buf[5] === 0x0a &&
      buf[6] === 0x1a &&
      buf[7] === 0x0a
    );
  }
  if (m === 'image/webp') {
    return (
      buf.length >= 12 &&
      buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
      buf.subarray(8, 12).toString('ascii') === 'WEBP'
    );
  }
  return false;
}

function validatePublicAttachmentDataUrl(rawDataUrl: string): string | null {
  if (rawDataUrl.length > 2.2 * 1024 * 1024) {
    return 'Ukuran berkas lampiran maksimal 1.5 MB untuk pengiriman publik.';
  }
  const match = ALLOWED_DATA_URL_REGEX.exec(rawDataUrl);
  if (!match) {
    return 'Format berkas lampiran tidak valid. Gunakan file PDF, JPG, PNG, atau WEBP.';
  }
  const mime = match[1];
  const base64Body = match[2];
  const decoded = Buffer.from(base64Body, 'base64');
  if (decoded.byteLength === 0 || decoded.byteLength > MAX_PUBLIC_ATTACHMENT_BYTES) {
    return 'Ukuran berkas lampiran maksimal 1.5 MB untuk pengiriman publik.';
  }
  if (!hasValidAttachmentMagicBytes(mime, decoded)) {
    return 'Isi berkas lampiran tidak sesuai dengan format PDF/gambar yang dipilih.';
  }
  return null;
}

export async function GET(request: NextRequest) {
  if (!isSupabaseAdminConfigured()) {
    return NextResponse.json({
      circulars: [],
      trackedLetter: null,
      institution: null,
      viewer: { isAuthenticated: false, canManagePersuratan: false },
    });
  }

  const ticket = request.nextUrl.searchParams.get('ticket')?.trim() || '';
  const trackOnly = request.nextUrl.searchParams.get('track_only') === '1';

  if (ticket) {
    const rateLimitRes = await enforceProxyRateLimit(request, 'pub-letter-track', {
      ttlSeconds: 60,
      maxRequests: 30,
      lockoutMs: 60_000,
    });
    if (rateLimitRes) return rateLimitRes;

    if (ticket.length < 4) {
      return NextResponse.json(
        { error: 'Masukkan minimal 4 karakter Nomor Resi (SM-...) atau Nomor Surat lengkap.' },
        { status: 400 }
      );
    }
  }

  const supabase = createSupabaseAdminClient();

  let circulars: Array<Record<string, unknown>> = [];
  let institution: Record<string, unknown> | null = null;
  let viewer = { isAuthenticated: false, canManagePersuratan: false };

  // 1. Ambil daftar Surat Edaran Resmi & identitas lembaga (dilewati jika track_only=1)
  if (!trackOnly) {
    const [circularRes, instRes, session] = await Promise.all([
      supabase
        .from('letters')
        .select(
          'id, direction, category, letter_number, letter_date, subject, counterparty, summary, file_url, attachment_name, signatory_name, signatory_title, status, priority, classification_code'
        )
        .eq('direction', 'KELUAR')
        .eq('category', 'SURAT_EDARAN')
        .order('letter_date', { ascending: false })
        .limit(50),
      supabase
        .from('institution_settings')
        .select(
          'institution_type, name, short_name, address, phone, email, website_url, headmaster_name, head_title_label, nsm, npsn, accreditation, logo_url'
        )
        .limit(1)
        .maybeSingle(),
      getCurrentUserWithRoles(),
    ]);

    viewer = {
      isAuthenticated: Boolean(session),
      canManagePersuratan: session ? hasAnyRole(session, PERMISSIONS.PERSURATAN_VIEW) : false,
    };

    let rawCirculars: Array<Record<string, unknown>> = [];
    if (!circularRes.error && circularRes.data) {
      rawCirculars = circularRes.data as Array<Record<string, unknown>>;
    } else {
      const fallbackCirculars = await supabase
        .from('letters')
        .select(
          'id, direction, category, letter_number, letter_date, subject, counterparty, summary, file_url'
        )
        .eq('direction', 'KELUAR')
        .eq('category', 'SURAT_EDARAN')
        .order('letter_date', { ascending: false })
        .limit(50);
      rawCirculars = (fallbackCirculars.data || []) as Array<Record<string, unknown>>;
    }

    // Filter hanya surat edaran berstatus TERBIT / DIARSIPKAN dan arahkan file_url lewat proxy aman
    circulars = rawCirculars
      .filter((c) => {
        const st = String(c.status || 'TERBIT').toUpperCase();
        return st !== 'DRAFT' && st !== 'DIBATALKAN';
      })
      .map((c) => ({
        ...c,
        file_url:
          typeof c.file_url === 'string' && c.file_url.trim()
            ? `/api/public/persuratan/attachment?id=${encodeURIComponent(String(c.id))}`
            : null,
      }));

    institution = (instRes.data as Record<string, unknown> | null) || null;
  }

  // 2. Pelacakan Surat Masuk berdasarkan Nomor Resi (SM-...) atau Nomor Surat Asal (exact match)
  let trackedLetter: Record<string, unknown> | null = null;
  if (ticket.length >= 4) {
    const safeTicket = sanitizePostgrestFilterToken(ticket);
    if (safeTicket.length >= 4) {
      const isReceiptFormat = RECEIPT_TICKET_REGEX.test(ticket);

      const enrichedTrack = await supabase
        .from('letters')
        .select(
          'id, direction, category, letter_number, letter_date, subject, counterparty, summary, status, priority, receipt_ticket, created_at'
        )
        .eq('direction', 'MASUK')
        .or(
          isReceiptFormat
            ? `receipt_ticket.ilike.${safeTicket},summary.ilike.%[Resi: ${safeTicket} |%,summary.ilike.%[Resi: ${safeTicket}]%`
            : `receipt_ticket.ilike.${safeTicket},letter_number.ilike.${safeTicket}`
        )
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle();

      let foundLetter: Record<string, unknown> | null = null;
      if (!enrichedTrack.error && enrichedTrack.data) {
        foundLetter = enrichedTrack.data as Record<string, unknown>;
      } else if (enrichedTrack.error) {
        const fallbackTrack = await supabase
          .from('letters')
          .select(
            'id, direction, category, letter_number, letter_date, subject, counterparty, summary, created_at'
          )
          .eq('direction', 'MASUK')
          .or(
            isReceiptFormat
              ? `summary.ilike.%[Resi: ${safeTicket} |%,summary.ilike.%[Resi: ${safeTicket}]%`
              : `letter_number.ilike.${safeTicket}`
          )
          .order('created_at', { ascending: false })
          .limit(1)
          .maybeSingle();

        if (fallbackTrack.data) {
          foundLetter = fallbackTrack.data as Record<string, unknown>;
        }
      }

      if (foundLetter) {
        const { data: disps } = await supabase
          .from('letter_dispositions')
          .select(
            'id, instruction, status, priority, due_date, completion_notes, completed_at, created_at, assignee:teachers_staff(full_name)'
          )
          .eq('letter_id', String(foundLetter.id))
          .order('created_at', { ascending: false });

        const rawSummary = foundLetter.summary as string | null;
        const resolvedTicket =
          (foundLetter.receipt_ticket as string | null) ||
          extractReceiptTicketFromSummary(rawSummary) ||
          null;

        // Jangan pernah mengekspos `summary` mentah yang memuat `[Resi: ... | Kontak: ...]` (PII)
        trackedLetter = {
          id: foundLetter.id,
          letter_number: foundLetter.letter_number,
          letter_date: foundLetter.letter_date,
          category: foundLetter.category,
          subject: foundLetter.subject,
          counterparty: foundLetter.counterparty,
          status: foundLetter.status ?? null,
          priority: foundLetter.priority ?? null,
          created_at: foundLetter.created_at,
          receipt_ticket: resolvedTicket,
          clean_summary: stripReceiptMetaPrefix(rawSummary),
          dispositions: disps || [],
        };
      }
    }
  }

  return NextResponse.json({
    circulars,
    trackedLetter,
    institution,
    viewer,
  });
}

export async function POST(request: NextRequest) {
  const rateLimitRes = await enforceProxyRateLimit(request, 'pub-letter-submit', {
    ttlSeconds: 300,
    maxRequests: 10,
    lockoutMs: 300_000,
  });
  if (rateLimitRes) return rateLimitRes;

  const captchaPayload = parseCaptchaHeader(request);
  const captchaResult = await verifyCaptchaToken(captchaPayload, request, {
    action: 'persuratan',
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

  if (!isSupabaseAdminConfigured()) {
    return NextResponse.json({ error: 'Database belum dikonfigurasi.' }, { status: 503 });
  }

  try {
    const body = await request.json();
    const parsed = PublicIncomingLetterSchema.safeParse(body);
    if (!parsed.success) {
      const firstIssue = parsed.error.issues[0]?.message || 'Data pengiriman surat tidak valid.';
      return NextResponse.json({ error: firstIssue }, { status: 400 });
    }

    const rawDataUrl = parsed.data.file_data_url?.trim() || '';
    if (rawDataUrl) {
      const attachmentError = validatePublicAttachmentDataUrl(rawDataUrl);
      if (attachmentError) {
        return NextResponse.json({ error: attachmentError }, { status: 400 });
      }
    }

    const supabase = createSupabaseAdminClient();
    const todayCompact = new Date().toISOString().slice(0, 10).replace(/-/g, '');
    const randomCode = crypto.randomUUID().replace(/-/g, '').slice(0, 4).toUpperCase();
    const receiptTicket = `SM-${todayCompact}-${randomCode}`;

    const summaryWithMeta = `[Resi: ${receiptTicket} | Kontak: ${parsed.data.sender_contact}] ${parsed.data.summary}`;

    let { data: inserted, error } = await supabase
      .from('letters')
      .insert({
        direction: 'MASUK',
        category: parsed.data.category,
        letter_number: parsed.data.letter_number,
        letter_date: parsed.data.letter_date,
        subject: parsed.data.subject,
        counterparty: parsed.data.sender_organization,
        summary: summaryWithMeta,
        file_url: rawDataUrl || null,
        attachment_name: parsed.data.file_name?.trim() || null,
        receipt_ticket: receiptTicket,
        sender_contact: parsed.data.sender_contact,
        status: 'TERBIT',
        priority: 'BIASA',
      })
      .select('id, letter_number, subject, counterparty, letter_date, receipt_ticket')
      .single();

    if (error) {
      // Fallback jika kolom migrasi 0046/0048 belum diaplikasikan pada DB remote
      const fallbackCategory = ['SURAT_UNDANGAN', 'SURAT_EDARAN', 'LAINNYA'].includes(
        parsed.data.category
      )
        ? parsed.data.category
        : 'LAINNYA';
      const fallbackRes = await supabase
        .from('letters')
        .insert({
          direction: 'MASUK',
          category: fallbackCategory,
          letter_number: parsed.data.letter_number,
          letter_date: parsed.data.letter_date,
          subject: parsed.data.subject,
          counterparty: parsed.data.sender_organization,
          summary: summaryWithMeta,
          file_url: rawDataUrl || null,
        })
        .select('id, letter_number, subject, counterparty, letter_date')
        .single();
      inserted = fallbackRes.data
        ? { ...fallbackRes.data, receipt_ticket: receiptTicket }
        : null;
      error = fallbackRes.error;
    }

    if (error || !inserted) {
      return NextResponse.json(
        { error: sanitizeApiError(error) || 'Gagal mengirim surat masuk.' },
        { status: 500 }
      );
    }

    try {
      await dispatchNotification({
        categoryKey: 'PERPUSTAKAAN_SURAT',
        title: `Surat Masuk Eksternal Baru (${receiptTicket})`,
        body: `Dari ${parsed.data.sender_organization}: "${parsed.data.subject}" (No: ${parsed.data.letter_number}).`,
        url: '/portal/layanan/persuratan',
        sourceType: 'SYSTEM_EVENT',
        dedupeKey: `pub-letter-${inserted.id}`,
        target: { roles: PERMISSIONS.PERSURATAN_VIEW },
      });
    } catch {
      // Abaikan jika push gagal
    }

    return NextResponse.json({
      submitted: true,
      receiptTicket,
      letter: inserted,
    });
  } catch {
    return NextResponse.json({ error: 'Gagal memproses pengiriman surat masuk.' }, { status: 500 });
  }
}
