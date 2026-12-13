import crypto from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { createSupabaseAdminClient, isSupabaseAdminConfigured } from '@/lib/supabase/admin';
import { DEFAULT_PATHWAY_QUOTAS } from '@/lib/ppdb/pathways';
import { extractTargetGradeFromNotes } from '@/lib/ppdb/registration-card-utils';
import {
  loadPpdbPathwayDocuments,
  syncPpdbPeriodsBySchedule,
} from '@/lib/ppdb/period-sync';
import { verifyCaptchaToken } from '@/lib/security/captcha-server';
import type { CaptchaPayload } from '@/lib/security/captcha-types';
import { sanitizeApiError } from '@/lib/security/api-error';
import { notifyPpdbNewRegistration } from '@/lib/notifications/event-hooks';
import { enforceProxyRateLimit } from '@/lib/storage/safe-file-proxy';

const ALLOWED_DATA_DOC_URL_REGEX =
  /^data:(application\/pdf|image\/jpeg|image\/jpg|image\/png);base64,[A-Za-z0-9+/=]+$/i;
const MAX_BASE64_DOC_URL_LEN = 3 * 1024 * 1024; // ~2 MB file binary

function isSafeDocumentUrl(rawUrl: string): boolean {
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > 2000) return false;
  if (trimmed.startsWith('/api/') && !trimmed.startsWith('//')) return true;
  if (/^ppdb\/[A-Za-z0-9/_\-.]+$/.test(trimmed) && !trimmed.includes('..')) return true;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

function isSafeUploadOrDataDocUrl(rawUrl: string): boolean {
  const trimmed = rawUrl.trim();
  if (!trimmed) return false;
  if (trimmed.startsWith('data:')) {
    return trimmed.length <= MAX_BASE64_DOC_URL_LEN && ALLOWED_DATA_DOC_URL_REGEX.test(trimmed);
  }
  return isSafeDocumentUrl(trimmed);
}

const SafeDocUrlSchema = z
  .string()
  .trim()
  .min(4, 'URL berkas tidak valid.')
  .max(2000, 'URL berkas terlalu panjang.')
  .refine(isSafeDocumentUrl, 'URL berkas harus berupa tautan HTTPS yang valid.');

const SafeUploadDocUrlSchema = z
  .string()
  .trim()
  .min(4, 'Berkas dokumen tidak valid.')
  .refine(
    isSafeUploadOrDataDocUrl,
    'Berkas dokumen harus berupa tautan HTTPS atau data PDF/JPG/PNG maksimal 2 MB.'
  );

const PpdbDocumentInput = z.object({
  documentType: z.enum([
    'KK',
    'AKTA_KELAHIRAN',
    'IJAZAH_SKL',
    'PAS_FOTO',
    'SERTIFIKAT_PRESTASI',
    'LAINNYA',
  ]),
  fileUrl: SafeUploadDocUrlSchema,
  fileName: z.string().trim().min(1).max(240),
});

const PpdbRegisterSchema = z.object({
  fullName: z.string().min(2),
  nisn: z.string().regex(/^\d{10}$/, 'NISN harus berupa 10 digit angka.'),
  nik: z.string().regex(/^\d{16}$/, 'NIK harus berupa 16 digit angka.'),
  gender: z.enum(['L', 'P']),
  birthPlace: z.string().min(2),
  birthDate: z.string().min(4),
  previousSchool: z.string().min(2),
  address: z.string().min(6),
  parentName: z.string().min(2),
  parentPhone: z
    .string()
    .regex(/^\d{10,13}$/, 'No. WhatsApp Orang Tua / Wali harus berupa 10 hingga 13 digit angka.'),
  pathway: z.enum(['DOMISILI', 'AFIRMASI', 'PRESTASI', 'MUTASI', 'REGULER']).default('DOMISILI'),
  targetGrade: z.string().optional().default(''),
  mutationReason: z.string().optional().default(''),
  documents: z.array(PpdbDocumentInput).optional().default([]),
  captcha: z.custom<CaptchaPayload>().optional(),
});

export async function GET(request: NextRequest) {
  if (!isSupabaseAdminConfigured()) {
    return NextResponse.json(
      { error: 'Supabase belum dikonfigurasi.' },
      { status: 503 }
    );
  }

  const searchParams = request.nextUrl.searchParams;
  const info = searchParams.get('info');
  const supabase = createSupabaseAdminClient();

  if (info === 'active') {
    const [{ activePeriod, announcementPeriod, todayWib }, pathwayDocuments, { data: classroomRows }] =
      await Promise.all([
        syncPpdbPeriodsBySchedule(supabase),
        loadPpdbPathwayDocuments(supabase),
        supabase.from('classrooms').select('grade_level').order('grade_level'),
      ]);

    const pathwayCounts: Record<string, number> = {
      DOMISILI: 0,
      AFIRMASI: 0,
      PRESTASI: 0,
      MUTASI: 0,
    };
    if (activePeriod?.id) {
      const { data: regRows } = await supabase
        .from('ppdb_registrations')
        .select('pathway')
        .eq('period_id', activePeriod.id);
      for (const r of regRows || []) {
        const key = String(r.pathway || '').toUpperCase();
        if (key in pathwayCounts) pathwayCounts[key] += 1;
      }
    }

    const dbGrades = Array.from(
      new Set((classroomRows || []).map((c) => String(c.grade_level).trim()).filter(Boolean))
    );
    const gradeLevels = dbGrades.length > 0 ? dbGrades : ['VII', 'VIII', 'IX'];

    return NextResponse.json({
      period: activePeriod
        ? {
            ...activePeriod,
            pathway_quotas: activePeriod.pathway_quotas || DEFAULT_PATHWAY_QUOTAS,
            pathway_counts: pathwayCounts,
          }
        : null,
      announcementPeriod: announcementPeriod
        ? {
            id: announcementPeriod.id,
            name: announcementPeriod.name,
            open_date: announcementPeriod.open_date,
            close_date: announcementPeriod.close_date,
            announcement_date: announcementPeriod.announcement_date,
            is_announcement_open: announcementPeriod.is_announcement_open,
          }
        : null,
      pathwayDocuments,
      todayWib,
      gradeLevels,
    });
  }

  const rateLimitRes = await enforceProxyRateLimit(request, 'ppdb-status-check', {
    ttlSeconds: 60,
    maxRequests: 30,
    lockoutMs: 60_000,
  });
  if (rateLimitRes) return rateLimitRes;

  const code = searchParams.get('code')?.trim().toUpperCase();

  if (!code) {
    return NextResponse.json(
      { error: 'Masukkan nomor pendaftaran PPDB.' },
      { status: 400 }
    );
  }
  const { data, error } = await supabase
    .from('ppdb_registrations')
    .select(
      'period_id, registration_number, full_name, nisn, pathway, previous_school, parent_name, parent_phone, status, admin_notes, created_at, ppdb_documents(document_type, file_name, is_verified)'
    )
    .eq('registration_number', code)
    .maybeSingle();

  if (error) {
    return NextResponse.json({ error: sanitizeApiError(error) }, { status: 500 });
  }

  if (!data) {
    return NextResponse.json(
      { error: `Nomor pendaftaran ${code} tidak ditemukan.` },
      { status: 404 }
    );
  }

  let periodName: string | null = null;
  if (data.period_id) {
    const { data: periodRow } = await supabase
      .from('ppdb_periods')
      .select('name')
      .eq('id', data.period_id)
      .maybeSingle();
    periodName = periodRow?.name ?? null;
  }

  const targetGrade =
    data.pathway === 'MUTASI' ? extractTargetGradeFromNotes(data.admin_notes) : null;

  return NextResponse.json(
    {
      registration: {
        ...data,
        period_name: periodName,
        target_grade: targetGrade,
      },
    },
    { headers: { 'Cache-Control': 'private, no-store' } }
  );
}

export async function POST(request: NextRequest) {
  const rateLimitRes = await enforceProxyRateLimit(request, 'ppdb-register', {
    ttlSeconds: 300,
    maxRequests: 10,
    lockoutMs: 300_000,
  });
  if (rateLimitRes) return rateLimitRes;

  if (!isSupabaseAdminConfigured()) {
    return NextResponse.json(
      { error: 'Supabase belum dikonfigurasi.' },
      { status: 503 }
    );
  }

  try {
    const body = await request.json();
    const parsed = PpdbRegisterSchema.safeParse(body);

    if (!parsed.success) {
      return NextResponse.json(
        { error: 'Data formulir PPDB belum lengkap atau tidak valid.', details: parsed.error.flatten() },
        { status: 400 }
      );
    }

    const captchaResult = await verifyCaptchaToken(parsed.data.captcha, request, {
      action: 'ppdb',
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

    const supabase = createSupabaseAdminClient();

    // Sinkronkan status periode secara otomatis berdasarkan tanggal buka & tutup (WIB)
    // Mutasi Masuk tetap dibuka sepanjang tahun, tetapi kelas tingkat akhir ditolak server-side
    const isMutasi = parsed.data.pathway === 'MUTASI';
    if (isMutasi) {
      const normalizedGrade = parsed.data.targetGrade.trim().toUpperCase();
      if (!normalizedGrade) {
        return NextResponse.json(
          { error: 'Kelas / tingkat tujuan wajib diisi untuk pengajuan mutasi masuk.' },
          { status: 400 }
        );
      }
      if (
        ['VI', 'IX', 'XII', '6', '9', '12'].includes(normalizedGrade) ||
        /\b(VI|IX|XII|6|9|12)\b/.test(normalizedGrade)
      ) {
        return NextResponse.json(
          { error: 'Mutasi masuk pada kelas tingkat akhir tidak diperkenankan.' },
          { status: 400 }
        );
      }
    }
    const { activePeriod } = await syncPpdbPeriodsBySchedule(supabase);

    if (!activePeriod && !isMutasi) {
      return NextResponse.json(
        { error: 'Saat ini tidak ada periode pendaftaran PPDB yang aktif.' },
        { status: 400 }
      );
    }

    const currentYear = new Date().getFullYear();
    const prefix = isMutasi ? `MUTASI-${currentYear}` : `PPDB-${currentYear}`;
    const extraMutationNote = isMutasi
      ? [
          parsed.data.targetGrade ? `Kelas Tujuan: ${parsed.data.targetGrade}` : '',
          parsed.data.mutationReason ? `Alasan Mutasi: ${parsed.data.mutationReason}` : '',
        ]
          .filter(Boolean)
          .join(' | ')
      : null;

    let inserted: { id: string; registration_number: string } | null = null;
    let insertErr: { code?: string; message?: string } | null = null;

    for (let attempt = 0; attempt < 5; attempt++) {
      const registrationNumber = `${prefix}-${crypto.randomInt(100000, 1000000)}`;
      const res = await supabase
        .from('ppdb_registrations')
        .insert({
          period_id: activePeriod?.id ?? null,
          registration_number: registrationNumber,
          full_name: parsed.data.fullName,
          nisn: parsed.data.nisn || null,
          nik: parsed.data.nik,
          gender: parsed.data.gender,
          birth_place: parsed.data.birthPlace,
          birth_date: parsed.data.birthDate,
          previous_school: parsed.data.previousSchool,
          address: parsed.data.address,
          parent_name: parsed.data.parentName,
          parent_phone: parsed.data.parentPhone,
          pathway: parsed.data.pathway,
          status: 'MENUNGGU_VERIFIKASI',
          admin_notes: extraMutationNote,
        })
        .select('id, registration_number')
        .single();

      inserted = res.data;
      insertErr = res.error;
      if (!insertErr || insertErr.code !== '23505') {
        break;
      }
    }

    if (insertErr || !inserted) {
      return NextResponse.json(
        { error: sanitizeApiError(insertErr) || 'Gagal menyimpan pendaftaran.' },
        { status: 500 }
      );
    }

    if (parsed.data.documents.length > 0) {
      const docsPayload = parsed.data.documents.map((d) => ({
        registration_id: inserted.id,
        document_type: d.documentType,
        file_url: d.fileUrl,
        file_name: d.fileName,
      }));
      await supabase.from('ppdb_documents').insert(docsPayload);
    }

    await notifyPpdbNewRegistration({
      registrationId: inserted.id,
      applicantName: parsed.data.fullName,
      registrationNumber: inserted.registration_number,
    });

    return NextResponse.json({
      registrationNumber: inserted.registration_number,
      registration: {
        registration_number: inserted.registration_number,
        full_name: parsed.data.fullName,
        nisn: parsed.data.nisn || null,
        pathway: parsed.data.pathway,
        previous_school: parsed.data.previousSchool,
        parent_name: parsed.data.parentName,
        parent_phone: parsed.data.parentPhone,
        status: 'MENUNGGU_VERIFIKASI',
        admin_notes: extraMutationNote,
        period_name: activePeriod?.name ?? null,
        target_grade: isMutasi ? parsed.data.targetGrade.trim() || null : null,
        created_at: new Date().toISOString(),
        documents: parsed.data.documents.map((d) => ({
          label: d.fileName,
          verified: false,
        })),
      },
      message: 'Pendaftaran PPDB berhasil disimpan.',
    });
  } catch {
    return NextResponse.json(
      { error: 'Terjadi kesalahan saat memproses pendaftaran PPDB.' },
      { status: 500 }
    );
  }
}

const PpdbRevisionSchema = z.object({
  registrationNumber: z.string().trim().min(5),
  nik: z.string().regex(/^\d{16}$/, 'NIK konfirmasi harus berupa 16 digit angka.'),
  documentType: z.enum([
    'KK',
    'AKTA_KELAHIRAN',
    'IJAZAH_SKL',
    'PAS_FOTO',
    'SERTIFIKAT_PRESTASI',
    'LAINNYA',
  ]),
  fileUrl: SafeDocUrlSchema,
  fileName: z.string().trim().min(2).max(240),
});

export async function PATCH(request: NextRequest) {
  const rateLimitRes = await enforceProxyRateLimit(request, 'ppdb-revision', {
    ttlSeconds: 300,
    maxRequests: 10,
    lockoutMs: 300_000,
  });
  if (rateLimitRes) return rateLimitRes;

  if (!isSupabaseAdminConfigured()) {
    return NextResponse.json({ error: 'Supabase belum dikonfigurasi.' }, { status: 503 });
  }

  try {
    const body = await request.json();
    const parsed = PpdbRevisionSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || 'Data berkas perbaikan tidak valid.' },
        { status: 400 }
      );
    }

    const supabase = createSupabaseAdminClient();
    const { data: reg } = await supabase
      .from('ppdb_registrations')
      .select('id, status, nik')
      .eq('registration_number', parsed.data.registrationNumber.toUpperCase())
      .maybeSingle();

    if (!reg || reg.nik !== parsed.data.nik) {
      return NextResponse.json(
        { error: 'Nomor pendaftaran atau NIK tidak cocok.' },
        { status: 403 }
      );
    }
    if (reg.status !== 'PERLU_PERBAIKAN') {
      return NextResponse.json(
        { error: 'Upload berkas perbaikan hanya tersedia untuk pendaftar berstatus PERLU PERBAIKAN.' },
        { status: 400 }
      );
    }

    const { error: docInsertErr } = await supabase.from('ppdb_documents').insert({
      registration_id: reg.id,
      document_type: parsed.data.documentType,
      file_url: parsed.data.fileUrl,
      file_name: parsed.data.fileName,
      is_verified: false,
    });
    if (docInsertErr) {
      return NextResponse.json(
        { error: sanitizeApiError(docInsertErr) || 'Gagal menyimpan berkas perbaikan.' },
        { status: 500 }
      );
    }

    const { error: statusUpdateErr } = await supabase
      .from('ppdb_registrations')
      .update({
        status: 'MENUNGGU_VERIFIKASI',
        updated_at: new Date().toISOString(),
      })
      .eq('id', reg.id);
    if (statusUpdateErr) {
      return NextResponse.json(
        { error: sanitizeApiError(statusUpdateErr) || 'Gagal memperbarui status pendaftaran.' },
        { status: 500 }
      );
    }

    return NextResponse.json({
      ok: true,
      message: 'Berkas perbaikan berhasil dikirim. Status kembali ke MENUNGGU VERIFIKASI.',
    });
  } catch {
    return NextResponse.json({ error: 'Gagal mengirim berkas perbaikan.' }, { status: 500 });
  }
}
