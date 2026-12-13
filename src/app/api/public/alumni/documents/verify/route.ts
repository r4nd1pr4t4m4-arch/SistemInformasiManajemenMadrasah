import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { createSupabaseAdminClient, isSupabaseAdminConfigured } from '@/lib/supabase/admin';
import { verifyCaptchaToken } from '@/lib/security/captcha-server';
import type { CaptchaPayload } from '@/lib/security/captcha-types';
import { enforceProxyRateLimit } from '@/lib/storage/safe-file-proxy';
import { sanitizeApiError } from '@/lib/security/api-error';
import {
  ALUMNI_GRADUATION_DOC_LABELS,
  ALUMNI_GRADUATION_DOC_TYPES,
  normalizeAlumniIdentityText,
  signAlumniPublicDocToken,
  type AlumniGraduationDocType,
} from '@/lib/alumni/graduation-documents';

const VerifyAlumniPublicDocSchema = z.object({
  full_name: z.string().trim().min(2, 'Nama lengkap wajib diisi.').max(150),
  birth_date: z
    .string()
    .trim()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'Format tanggal lahir tidak valid (YYYY-MM-DD).'),
  mother_name: z.string().trim().min(2, 'Nama ibu kandung wajib diisi.').max(150),
  captcha: z.custom<CaptchaPayload>().optional(),
});

const UNIFORM_MISMATCH_MESSAGE =
  'Data tidak sesuai dengan catatan madrasah atau data induk belum lengkap. Pastikan Nama Lengkap, Tanggal Lahir, dan Nama Ibu Kandung sesuai data ijazah, atau hubungi Tata Usaha.';

/**
 * POST /api/public/alumni/documents/verify
 * Verifikasi identitas alumni tanpa login (Nama Lengkap + Tanggal Lahir + Nama Ibu Kandung + Captcha)
 * untuk melihat & mengunduh SKL, Ijazah, dan Transkrip Nilai apabila izin akses sudah dibuka admin.
 */
export async function POST(request: NextRequest) {
  const rateLimitResponse = await enforceProxyRateLimit(request, 'public-alumni-doc-verify', {
    ttlSeconds: 10 * 60, // 10 menit
    maxRequests: 12,
    lockoutMs: 10 * 60 * 1000,
  });
  if (rateLimitResponse) return rateLimitResponse;

  if (!isSupabaseAdminConfigured()) {
    return NextResponse.json(
      { error: 'Layanan verifikasi dokumen alumni belum tersedia.' },
      { status: 503 }
    );
  }

  try {
    const body = await request.json();
    const parsed = VerifyAlumniPublicDocSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || 'Data verifikasi tidak valid.' },
        { status: 400 }
      );
    }

    const captchaCheck = await verifyCaptchaToken(parsed.data.captcha, request, {
      action: 'alumni_doc_verify',
    });
    if (!captchaCheck.success) {
      return NextResponse.json(
        {
          error: captchaCheck.error || 'Verifikasi keamanan (CAPTCHA) gagal. Silakan coba lagi.',
          turnstileUnavailable: Boolean(captchaCheck.turnstileUnavailable),
        },
        { status: 403 }
      );
    }

    const inputName = normalizeAlumniIdentityText(parsed.data.full_name);
    const inputMother = normalizeAlumniIdentityText(parsed.data.mother_name);
    const inputBirthDate = parsed.data.birth_date;

    const supabase = createSupabaseAdminClient();
    const { data: candidates, error: candErr } = await supabase
      .from('students')
      .select('id, full_name, graduation_year, birth_date, mother_name, can_access_graduation_docs')
      .eq('status', 'LULUS')
      .eq('birth_date', inputBirthDate)
      .limit(50);

    if (candErr) {
      return NextResponse.json({ error: sanitizeApiError(candErr) }, { status: 500 });
    }

    const exactMatches = (candidates || []).filter((row) => {
      const dbName = normalizeAlumniIdentityText(row.full_name);
      const dbMother = normalizeAlumniIdentityText(row.mother_name);
      if (!dbName || !dbMother) return false;
      return dbName === inputName && dbMother === inputMother;
    });

    // Jika tidak cocok, data induk kosong, atau ambigu (>1 kecocokan) -> tolak dengan pesan seragam
    if (exactMatches.length !== 1) {
      return NextResponse.json({ error: UNIFORM_MISMATCH_MESSAGE }, { status: 404 });
    }

    const matched = exactMatches[0];

    if (!matched.can_access_graduation_docs) {
      return NextResponse.json({
        ok: true,
        verified: true,
        accessAllowed: false,
        message:
          'Akses lihat & unduh dokumen kelulusan Anda belum dibuka oleh Tata Usaha/Admin. Silakan hubungi Tata Usaha madrasah.',
        student: {
          full_name: matched.full_name,
          graduation_year: matched.graduation_year,
        },
        documents: [],
      });
    }

    const { data: docs, error: docsErr } = await supabase
      .from('student_documents')
      .select('id, document_type, document_title, document_number, file_name, mime_type, file_size, updated_at')
      .eq('student_id', matched.id)
      .in('document_type', [...ALUMNI_GRADUATION_DOC_TYPES])
      .order('updated_at', { ascending: false });

    if (docsErr) {
      return NextResponse.json({ error: sanitizeApiError(docsErr) }, { status: 500 });
    }

    const { token, expiresAt } = signAlumniPublicDocToken(String(matched.id));

    const formatted = (docs || []).map((d) => ({
      id: d.id,
      document_type: d.document_type as AlumniGraduationDocType,
      document_title:
        d.document_title ||
        ALUMNI_GRADUATION_DOC_LABELS[d.document_type as AlumniGraduationDocType] ||
        d.document_type,
      document_number: d.document_number ?? null,
      file_name: d.file_name,
      mime_type: d.mime_type ?? null,
      file_size: d.file_size ?? null,
      updated_at: d.updated_at,
    }));

    return NextResponse.json(
      {
        ok: true,
        verified: true,
        accessAllowed: true,
        token,
        expiresAt,
        student: {
          full_name: matched.full_name,
          graduation_year: matched.graduation_year,
        },
        documents: formatted,
      },
      { headers: { 'Cache-Control': 'private, no-store' } }
    );
  } catch (err) {
    return NextResponse.json(
      { error: sanitizeApiError(err, 'Gagal memverifikasi akses dokumen kelulusan.') },
      { status: 500 }
    );
  }
}
