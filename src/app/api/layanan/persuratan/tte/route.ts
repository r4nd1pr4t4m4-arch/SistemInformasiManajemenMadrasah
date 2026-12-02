import crypto from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { createSupabaseAdminClient, isSupabaseAdminConfigured } from '@/lib/supabase/admin';
import { requireApiRoles, PERMISSIONS } from '@/lib/auth/api-guard';
import { mapDutyCodeToRole } from '@/lib/auth/rbac';
import { sanitizeApiError } from '@/lib/security/api-error';
import { dispatchNotification } from '@/lib/notifications/dispatcher';
import {
  canUserApproveTte,
  canUserRevokeMultiSignerTte,
  findMissingSignerIndices,
  generateTteReferenceCode,
  normalizeStampConfig,
  type TteSignatoryScope,
} from '@/lib/domain/tte';
import { getUserTteAuthCapabilities } from '@/lib/tte/approval-auth';
import { recordTteActivity } from '@/lib/tte/activity-log';
import {
  computeBufferSha256,
  inspectPdfPageCount,
  loadPdfBytesFromStorage,
  storeTtePdfBuffer,
} from '@/lib/tte/pdf-stamper';
import type { AppRole } from '@/types/database';

const MAX_PDF_SIZE_BYTES = 10 * 1024 * 1024; // 10 MB

const StampPlacementSchema = z.object({
  id: z.string().trim().min(1).max(48).optional(),
  signerIndex: z.number().int().min(0).max(9).optional().default(0),
  pageNumber: z.number().int().min(1).max(500).default(1),
  xPct: z.number().min(0).max(95).default(54),
  yPct: z.number().min(0).max(95).default(72),
  widthPct: z.number().min(15).max(75).default(38),
  heightPct: z.number().min(6).max(40).default(12),
});

const SignerInputSchema = z.object({
  signatoryScope: z.enum(['KEPALA_LEMBAGA', 'KEPALA_TU', 'PEJABAT_LAIN']),
  signatoryTeacherId: z.string().uuid().optional().nullable().or(z.literal('')),
  signatoryName: z.string().trim().min(1).max(160),
  signatoryTitle: z.string().trim().min(1).max(160),
  signatoryNip: z.string().trim().max(60).optional().nullable(),
});

const StampConfigSchema = z.object({
  pageNumber: z.number().int().min(1).max(500).default(1),
  xPct: z.number().min(0).max(95).default(54),
  yPct: z.number().min(0).max(95).default(72),
  widthPct: z.number().min(15).max(75).default(38),
  heightPct: z.number().min(6).max(40).default(12),
  showFooter: z.boolean().default(true),
  footerMode: z.enum(['STAMPED_PAGES', 'ALL_PAGES']).optional().default('STAMPED_PAGES'),
  verificationBaseUrl: z.string().trim().max(240).optional(),
  showLogo: z.boolean().default(true),
  placements: z.array(StampPlacementSchema).min(1).max(25).optional(),
});

const PatchTteSchema = z.object({
  id: z.string().uuid('ID dokumen TTE tidak valid.'),
  allowPublicPdfDownload: z.boolean().optional(),
  stampConfig: StampConfigSchema.optional(),
});

interface OfficialOption {
  id: string;
  scope: TteSignatoryScope;
  teacherId: string | null;
  name: string;
  title: string;
  nip: string | null;
  source: string;
}

function classifyScopeFromDuty(code?: string | null, name?: string | null): TteSignatoryScope {
  const mapped = mapDutyCodeToRole(code || name);
  if (mapped === 'KEPALA_LEMBAGA') return 'KEPALA_LEMBAGA';
  if (mapped === 'KEPALA_TU') return 'KEPALA_TU';
  const upper = `${code || ''} ${name || ''}`.toUpperCase();
  if (upper.includes('KEPALA MADRASAH') || upper.includes('KEPALA SEKOLAH') || upper.includes('KEPALA LEMBAGA')) {
    return 'KEPALA_LEMBAGA';
  }
  if (upper.includes('KEPALA TU') || upper.includes('KEPALA TATA USAHA')) {
    return 'KEPALA_TU';
  }
  return 'PEJABAT_LAIN';
}

async function fetchActiveOfficials(
  supabase: ReturnType<typeof createSupabaseAdminClient>,
  institution: { headmaster_name?: string | null; head_title_label?: string | null } | null
): Promise<OfficialOption[]> {
  const options: OfficialOption[] = [];
  const seen = new Set<string>();

  const pushOption = (opt: OfficialOption) => {
    const cleanName = opt.name.trim();
    const cleanTitle = opt.title.trim();
    if (!cleanName || !cleanTitle) return;
    const key = `${opt.scope}::${cleanName.toLowerCase()}::${cleanTitle.toLowerCase()}`;
    if (seen.has(key)) return;
    seen.add(key);
    options.push({
      ...opt,
      name: cleanName,
      title: cleanTitle,
      nip: opt.nip?.trim() || null,
    });
  };

  // 1. Kepala Lembaga dari institution_settings
  if (institution?.headmaster_name?.trim()) {
    pushOption({
      id: 'inst-headmaster',
      scope: 'KEPALA_LEMBAGA',
      teacherId: null,
      name: institution.headmaster_name,
      title: institution.head_title_label?.trim() || 'Kepala Lembaga',
      nip: null,
      source: 'Profil Lembaga',
    });
  }

  // 2. Pejabat dari tugas tambahan GTK yang aktif (teacher_additional_duties)
  const { data: dutyRows } = await supabase
    .from('teacher_additional_duties')
    .select(
      'id, teacher_id, teacher:teachers_staff(id, full_name, nip, is_active), duty_type:additional_duty_types(code, name)'
    )
    .eq('is_active', true);

  for (const row of dutyRows || []) {
    const teacher = Array.isArray(row.teacher) ? row.teacher[0] : row.teacher;
    const duty = Array.isArray(row.duty_type) ? row.duty_type[0] : row.duty_type;
    if (!teacher?.full_name || teacher.is_active === false || !duty?.name) continue;
    const scope = classifyScopeFromDuty(duty.code, duty.name);
    pushOption({
      id: `duty-${row.id}`,
      scope,
      teacherId: teacher.id || row.teacher_id || null,
      name: teacher.full_name,
      title: duty.name,
      nip: teacher.nip || null,
      source: 'Tugas Tambahan GTK',
    });
  }

  // 3. Fallback pejabat dari profiles/user_roles yang aktif (untuk KEPALA_LEMBAGA, KEPALA_TU, WAKA_*, dll.)
  const OFFICIAL_ROLE_LABELS: Partial<Record<AppRole, { title: string; scope: TteSignatoryScope }>> = {
    KEPALA_LEMBAGA: {
      title: institution?.head_title_label?.trim() || 'Kepala Lembaga',
      scope: 'KEPALA_LEMBAGA',
    },
    KEPALA_TU: { title: 'Kepala Tata Usaha', scope: 'KEPALA_TU' },
    WAKA_KURIKULUM: { title: 'Wakil Kepala Bidang Kurikulum', scope: 'PEJABAT_LAIN' },
    WAKA_KESISWAAN: { title: 'Wakil Kepala Bidang Kesiswaan', scope: 'PEJABAT_LAIN' },
    WAKA_HUMAS: { title: 'Wakil Kepala Bidang Humas', scope: 'PEJABAT_LAIN' },
    WAKA_SARPRAS: { title: 'Wakil Kepala Bidang Sarana & Prasarana', scope: 'PEJABAT_LAIN' },
    BENDAHARA: { title: 'Bendahara Lembaga', scope: 'PEJABAT_LAIN' },
    BENDAHARA_KOMITE: { title: 'Bendahara Komite', scope: 'PEJABAT_LAIN' },
    PUSTAKAWAN: { title: 'Kepala Perpustakaan', scope: 'PEJABAT_LAIN' },
    PEMBINA_OSIM: { title: 'Pembina OSIM / OSIS', scope: 'PEJABAT_LAIN' },
  };

  const targetRoles = Object.keys(OFFICIAL_ROLE_LABELS) as AppRole[];
  const [{ data: primaryProfiles }, { data: extraRoles }] = await Promise.all([
    supabase
      .from('profiles')
      .select('id, full_name, role')
      .eq('is_active', true)
      .in('role', targetRoles),
    supabase
      .from('user_roles')
      .select('user_id, role, profile:profiles(id, full_name, is_active)')
      .in('role', targetRoles),
  ]);

  for (const p of primaryProfiles || []) {
    const meta = OFFICIAL_ROLE_LABELS[p.role as AppRole];
    if (!meta || !p.full_name) continue;
    pushOption({
      id: `role-${p.id}-${p.role}`,
      scope: meta.scope,
      teacherId: null,
      name: p.full_name,
      title: meta.title,
      nip: null,
      source: 'Akun Pejabat Aktif',
    });
  }

  for (const r of extraRoles || []) {
    const profile = Array.isArray(r.profile) ? r.profile[0] : r.profile;
    const meta = OFFICIAL_ROLE_LABELS[r.role as AppRole];
    if (!meta || !profile?.full_name || profile.is_active === false) continue;
    pushOption({
      id: `urole-${r.user_id}-${r.role}`,
      scope: meta.scope,
      teacherId: null,
      name: profile.full_name,
      title: meta.title,
      nip: null,
      source: 'Akun Pejabat Aktif',
    });
  }

  // Urutkan: KEPALA_LEMBAGA → KEPALA_TU → PEJABAT_LAIN
  const order: Record<TteSignatoryScope, number> = {
    KEPALA_LEMBAGA: 0,
    KEPALA_TU: 1,
    PEJABAT_LAIN: 2,
  };
  return options.sort((a, b) => order[a.scope] - order[b.scope] || a.title.localeCompare(b.title));
}

export async function GET(request: NextRequest) {
  const guard = await requireApiRoles(PERMISSIONS.TTE_VIEW);
  if (guard.errorResponse) return guard.errorResponse;
  const session = guard.session!;

  if (!isSupabaseAdminConfigured()) {
    return NextResponse.json({
      documents: [],
      officials: [],
      archiveLetters: [],
      recentLogs: [],
      institution: null,
      authCapabilities: {
        hasPassphrase: false,
        hasMfa: false,
        hasEmail: Boolean(session.email),
        maskedEmail: null,
      },
      userRoles: session.roles,
    });
  }

  const supabase = createSupabaseAdminClient();
  const sp = request.nextUrl.searchParams;
  const statusFilter = sp.get('status')?.toUpperCase();
  const scopeFilter = sp.get('scope')?.toUpperCase();
  const q = sp.get('q')?.trim().toLowerCase() || '';

  let docQuery = supabase
    .from('tte_documents')
    .select('*')
    .order('created_at', { ascending: false })
    .limit(200);

  if (
    statusFilter &&
    ['PENDING_APPROVAL', 'SIGNED', 'REJECTED', 'REVOKED'].includes(statusFilter)
  ) {
    docQuery = docQuery.eq('status', statusFilter);
  }

  const [
    { data: docs, error: docErr },
    { data: inst },
    { data: archiveRows },
    { data: logs },
    authCapabilities,
  ] = await Promise.all([
    docQuery,
    supabase
      .from('institution_settings')
      .select('name, short_name, website_url, headmaster_name, head_title_label, logo_url')
      .limit(1)
      .maybeSingle(),
    supabase
      .from('letters')
      .select(
        'id, direction, category, letter_number, letter_date, subject, counterparty, summary, file_url, attachment_name, signatory_name, signatory_title'
      )
      .not('file_url', 'is', null)
      .order('letter_date', { ascending: false })
      .limit(100),
    supabase
      .from('tte_activity_logs')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(80),
    getUserTteAuthCapabilities(session),
  ]);

  if (docErr) {
    return NextResponse.json(
      { error: sanitizeApiError(docErr, 'Gagal memuat daftar dokumen TTE.') },
      { status: 500 }
    );
  }

  const officials = await fetchActiveOfficials(supabase, inst);

  const pdfArchiveLetters = (archiveRows || []).filter((l) => {
    const url = String(l.file_url || '').toLowerCase();
    const name = String(l.attachment_name || '').toLowerCase();
    return (
      url.endsWith('.pdf') ||
      url.includes('.pdf?') ||
      url.startsWith('data:application/pdf') ||
      name.endsWith('.pdf')
    );
  });

  const rawDocs = docs || [];

  // Muat daftar multi-penandatangan terlebih dahulu agar filter scope & q juga mencakup Pejabat #2, #3, dst.
  const signersByDocId = new Map<string, Array<Record<string, unknown>>>();
  const docIds = rawDocs.map((d) => d.id).filter(Boolean);
  if (docIds.length > 0) {
    const { data: signerRows, error: signerErr } = await supabase
      .from('tte_document_signers')
      .select('*')
      .in('tte_document_id', docIds)
      .order('signer_order', { ascending: true });

    if (!signerErr && signerRows) {
      for (const row of signerRows) {
        const key = String(row.tte_document_id);
        const list = signersByDocId.get(key) || [];
        list.push(row);
        signersByDocId.set(key, list);
      }
    }
  }

  let enrichedDocs = rawDocs.map((d) => ({
    ...d,
    signers: (signersByDocId.get(String(d.id)) || []) as Array<Record<string, unknown>>,
  }));

  if (
    scopeFilter &&
    ['KEPALA_LEMBAGA', 'KEPALA_TU', 'PEJABAT_LAIN'].includes(scopeFilter)
  ) {
    enrichedDocs = enrichedDocs.filter((d) => {
      if (d.signers.length > 0) {
        return d.signers.some((s: Record<string, unknown>) => String(s.signatory_scope) === scopeFilter);
      }
      return String(d.signatory_scope) === scopeFilter;
    });
  }

  if (q) {
    enrichedDocs = enrichedDocs.filter((d) =>
      [
        d.reference_code,
        d.letter_number,
        d.subject,
        d.signatory_name,
        d.signatory_title,
        d.counterparty,
        ...d.signers.flatMap((s: Record<string, unknown>) => [s.signatory_name, s.signatory_title]),
      ]
        .filter(Boolean)
        .some((v) => String(v).toLowerCase().includes(q))
    );
  }

  return NextResponse.json({
    documents: enrichedDocs,
    officials,
    archiveLetters: pdfArchiveLetters,
    recentLogs: logs || [],
    institution: inst || null,
    authCapabilities,
    userRoles: session.roles,
  });
}

export async function POST(request: NextRequest) {
  const guard = await requireApiRoles(PERMISSIONS.TTE_REQUEST);
  if (guard.errorResponse) return guard.errorResponse;
  const session = guard.session!;

  if (!isSupabaseAdminConfigured()) {
    return NextResponse.json({ error: 'Database belum dikonfigurasi.' }, { status: 503 });
  }

  try {
    const contentType = request.headers.get('content-type') || '';
    let sourceMode: 'UPLOAD' | 'ARCHIVE' = 'UPLOAD';
    let letterId: string | null = null;
    let syncToLetters = true;
    let letterNumber = '';
    let letterDate = '';
    let subject = '';
    let category = 'LAINNYA';
    let counterparty: string | null = null;
    let summary: string | null = null;
    let signatoryScope: TteSignatoryScope = 'KEPALA_LEMBAGA';
    let signatoryTeacherId: string | null = null;
    let signatoryName = '';
    let signatoryTitle = '';
    let signatoryNip: string | null = null;
    let rawSigners: unknown = null;
    let allowPublicPdfDownload = false;
    let requestNotes: string | null = null;
    let rawStampConfig: unknown = null;
    let uploadedFile: File | null = null;

    if (contentType.includes('multipart/form-data')) {
      const formData = await request.formData();
      sourceMode =
        String(formData.get('sourceMode') || 'UPLOAD').toUpperCase() === 'ARCHIVE'
          ? 'ARCHIVE'
          : 'UPLOAD';
      const rawLetterId = String(formData.get('letterId') || '').trim();
      letterId = rawLetterId || null;
      syncToLetters = String(formData.get('syncToLetters') ?? 'true') !== 'false';
      letterNumber = String(formData.get('letterNumber') || '').trim();
      letterDate = String(formData.get('letterDate') || '').trim();
      subject = String(formData.get('subject') || '').trim();
      category = String(formData.get('category') || 'LAINNYA').trim() || 'LAINNYA';
      counterparty = String(formData.get('counterparty') || '').trim() || null;
      summary = String(formData.get('summary') || '').trim() || null;
      const scopeRaw = String(formData.get('signatoryScope') || 'KEPALA_LEMBAGA').toUpperCase();
      if (
        scopeRaw === 'KEPALA_LEMBAGA' ||
        scopeRaw === 'KEPALA_TU' ||
        scopeRaw === 'PEJABAT_LAIN'
      ) {
        signatoryScope = scopeRaw;
      }
      signatoryTeacherId = String(formData.get('signatoryTeacherId') || '').trim() || null;
      signatoryName = String(formData.get('signatoryName') || '').trim();
      signatoryTitle = String(formData.get('signatoryTitle') || '').trim();
      signatoryNip = String(formData.get('signatoryNip') || '').trim() || null;
      const signersStr = String(formData.get('signers') || '');
      if (signersStr) {
        try {
          rawSigners = JSON.parse(signersStr);
        } catch {
          rawSigners = null;
        }
      }
      allowPublicPdfDownload =
        String(formData.get('allowPublicPdfDownload') ?? 'false') === 'true';
      requestNotes = String(formData.get('requestNotes') || '').trim() || null;
      const stampStr = String(formData.get('stampConfig') || '');
      if (stampStr) {
        try {
          rawStampConfig = JSON.parse(stampStr);
        } catch {
          rawStampConfig = null;
        }
      }
      const f = formData.get('file');
      if (f instanceof File && f.size > 0) {
        uploadedFile = f;
      }
    } else {
      const body = await request.json();
      sourceMode = body.sourceMode === 'ARCHIVE' ? 'ARCHIVE' : 'UPLOAD';
      letterId = body.letterId || null;
      syncToLetters = body.syncToLetters !== false;
      letterNumber = String(body.letterNumber || '').trim();
      letterDate = String(body.letterDate || '').trim();
      subject = String(body.subject || '').trim();
      category = String(body.category || 'LAINNYA').trim() || 'LAINNYA';
      counterparty = body.counterparty ? String(body.counterparty).trim() : null;
      summary = body.summary ? String(body.summary).trim() : null;
      if (
        body.signatoryScope === 'KEPALA_LEMBAGA' ||
        body.signatoryScope === 'KEPALA_TU' ||
        body.signatoryScope === 'PEJABAT_LAIN'
      ) {
        signatoryScope = body.signatoryScope;
      }
      signatoryTeacherId = body.signatoryTeacherId || null;
      signatoryName = String(body.signatoryName || '').trim();
      signatoryTitle = String(body.signatoryTitle || '').trim();
      signatoryNip = body.signatoryNip ? String(body.signatoryNip).trim() : null;
      rawSigners = body.signers || null;
      allowPublicPdfDownload = Boolean(body.allowPublicPdfDownload);
      requestNotes = body.requestNotes ? String(body.requestNotes).trim() : null;
      rawStampConfig = body.stampConfig || null;
    }

    // Parse daftar multi-penandatangan (atau fallback ke 1 penandatangan utama)
    const parsedSignersRes = z.array(SignerInputSchema).min(1).max(10).safeParse(rawSigners);
    const normalizedSigners = parsedSignersRes.success
      ? parsedSignersRes.data.map((s) => ({
          signatoryScope: s.signatoryScope as TteSignatoryScope,
          signatoryTeacherId: s.signatoryTeacherId ? s.signatoryTeacherId : null,
          signatoryName: s.signatoryName,
          signatoryTitle: s.signatoryTitle,
          signatoryNip: s.signatoryNip || null,
        }))
      : signatoryName && signatoryTitle
        ? [
            {
              signatoryScope,
              signatoryTeacherId,
              signatoryName,
              signatoryTitle,
              signatoryNip,
            },
          ]
        : [];

    if (normalizedSigners.length > 0) {
      signatoryScope = normalizedSigners[0].signatoryScope;
      signatoryTeacherId = normalizedSigners[0].signatoryTeacherId;
      signatoryName = normalizedSigners[0].signatoryName;
      signatoryTitle = normalizedSigners[0].signatoryTitle;
      signatoryNip = normalizedSigners[0].signatoryNip;
    }

    if (letterNumber.length < 2) {
      return NextResponse.json(
        { error: 'Nomor surat minimal 2 karakter.' },
        { status: 400 }
      );
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(letterDate)) {
      return NextResponse.json(
        { error: 'Tanggal surat wajib berformat YYYY-MM-DD.' },
        { status: 400 }
      );
    }
    if (subject.length < 3) {
      return NextResponse.json(
        { error: 'Perihal surat minimal 3 karakter.' },
        { status: 400 }
      );
    }
    if (!signatoryName || !signatoryTitle) {
      return NextResponse.json(
        { error: 'Nama dan jabatan pejabat penandatangan wajib dipilih.' },
        { status: 400 }
      );
    }

    const supabase = createSupabaseAdminClient();
    let pdfBuffer: Buffer;
    let sourcePdfName: string;
    let sourcePdfUrl: string;
    let sourcePdfKey: string | null = null;

    if (sourceMode === 'ARCHIVE') {
      if (!letterId) {
        return NextResponse.json(
          { error: 'Pilih surat dari arsip yang memiliki berkas PDF.' },
          { status: 400 }
        );
      }
      const { data: archiveLetter, error: archErr } = await supabase
        .from('letters')
        .select('id, file_url, attachment_name, letter_number')
        .eq('id', letterId)
        .maybeSingle();

      if (archErr || !archiveLetter?.file_url) {
        return NextResponse.json(
          { error: 'Surat arsip atau berkas PDF-nya tidak ditemukan.' },
          { status: 404 }
        );
      }

      const loadedBytes = await loadPdfBytesFromStorage({
        pdfUrl: archiveLetter.file_url,
      });
      pdfBuffer = Buffer.from(loadedBytes);
      sourcePdfName =
        archiveLetter.attachment_name ||
        `arsip-${archiveLetter.letter_number.replace(/[^a-zA-Z0-9_-]/g, '_')}.pdf`;
      sourcePdfUrl = archiveLetter.file_url;
      syncToLetters = false; // Sudah terhubung ke arsip yang dipilih
    } else {
      if (!uploadedFile) {
        return NextResponse.json(
          { error: 'Berkas PDF surat wajib diunggah.' },
          { status: 400 }
        );
      }
      if (
        uploadedFile.type !== 'application/pdf' &&
        !uploadedFile.name.toLowerCase().endsWith('.pdf')
      ) {
        return NextResponse.json(
          { error: 'Format berkas harus berupa file PDF (.pdf).' },
          { status: 400 }
        );
      }
      if (uploadedFile.size > MAX_PDF_SIZE_BYTES) {
        return NextResponse.json(
          { error: 'Ukuran berkas PDF maksimal 10 MB.' },
          { status: 400 }
        );
      }

      pdfBuffer = Buffer.from(await uploadedFile.arrayBuffer());
      // Verifikasi magic bytes %PDF
      if (pdfBuffer.subarray(0, 4).toString('ascii') !== '%PDF') {
        return NextResponse.json(
          { error: 'File yang diunggah bukan berkas PDF yang valid.' },
          { status: 400 }
        );
      }

      sourcePdfName = uploadedFile.name;
      const stored = await storeTtePdfBuffer({
        buffer: pdfBuffer,
        fileName: `source-${session.userId.slice(0, 8)}-${Date.now()}.pdf`,
        userId: session.userId,
      });
      sourcePdfUrl = stored.fileUrl;
      sourcePdfKey = stored.objectKey;
    }

    const pageCount = await inspectPdfPageCount(pdfBuffer);
    const sourcePdfSha256 = computeBufferSha256(pdfBuffer);
    const parsedStamp = StampConfigSchema.safeParse(rawStampConfig || {});
    const stampConfig = normalizeStampConfig(
      parsedStamp.success ? parsedStamp.data : undefined,
      pageCount
    );

    // Pastikan setiap signerIndex berada di rentang valid & setiap pejabat punya minimal 1 titik stempel
    if (normalizedSigners.length > 1) {
      const clampedPlacements = (stampConfig.placements || []).map((p) => ({
        ...p,
        signerIndex: Math.min(normalizedSigners.length - 1, Math.max(0, p.signerIndex ?? 0)),
      }));
      stampConfig.placements = clampedPlacements;

      const missingIndices = findMissingSignerIndices(
        stampConfig,
        normalizedSigners.length,
        pageCount
      );
      if (missingIndices.length > 0) {
        const missingLabels = missingIndices
          .map((i) => `Pejabat #${i + 1} (${normalizedSigners[i]?.signatoryName || '-'})`)
          .join(', ');
        return NextResponse.json(
          {
            error: `Setiap pejabat penandatangan wajib memiliki minimal 1 titik stempel di PDF. Belum ditempatkan: ${missingLabels}.`,
          },
          { status: 400 }
        );
      }
    }

    const referenceCode = generateTteReferenceCode(
      new Date(),
      crypto.randomBytes(3).toString('hex')
    );

    const { data: created, error: insertErr } = await supabase
      .from('tte_documents')
      .insert({
        reference_code: referenceCode,
        letter_id: letterId,
        source_mode: sourceMode,
        sync_to_letters: syncToLetters,
        letter_number: letterNumber,
        letter_date: letterDate,
        subject,
        category,
        counterparty,
        summary,
        signatory_scope: signatoryScope,
        signatory_teacher_id: signatoryTeacherId,
        signatory_name: signatoryName,
        signatory_title: signatoryTitle,
        signatory_nip: signatoryNip,
        source_pdf_url: sourcePdfUrl,
        source_pdf_key: sourcePdfKey,
        source_pdf_name: sourcePdfName,
        source_pdf_size: pdfBuffer.byteLength,
        source_pdf_sha256: sourcePdfSha256,
        page_count: pageCount,
        stamp_config: stampConfig,
        allow_public_pdf_download: allowPublicPdfDownload,
        status: 'PENDING_APPROVAL',
        requested_by: session.userId,
        requested_by_name: session.fullName || session.email || 'Admin',
        requested_by_email: session.email || null,
        request_notes: requestNotes,
      })
      .select('*')
      .single();

    if (insertErr || !created) {
      return NextResponse.json(
        { error: sanitizeApiError(insertErr, 'Gagal menyimpan pengajuan TTE.') },
        { status: 500 }
      );
    }

    // Simpan daftar penandatangan ke tte_document_signers (non-fatal jika tabel belum dimigrasi untuk mode 1 penandatangan)
    let insertedSigners: Array<Record<string, unknown>> = [];
    if (normalizedSigners.length > 0) {
      const signerPayload = normalizedSigners.map((s, idx) => ({
        tte_document_id: created.id,
        signer_order: idx + 1,
        signatory_scope: s.signatoryScope,
        signatory_teacher_id: s.signatoryTeacherId,
        signatory_name: s.signatoryName,
        signatory_title: s.signatoryTitle,
        signatory_nip: s.signatoryNip,
        status: 'PENDING',
      }));
      const { data: signerRows, error: signerInsertErr } = await supabase
        .from('tte_document_signers')
        .insert(signerPayload)
        .select('*')
        .order('signer_order', { ascending: true });

      if (signerInsertErr) {
        if (normalizedSigners.length > 1) {
          // Rollback dokumen jika multi-penandatangan gagal karena migrasi 0060 belum dijalankan
          await supabase.from('tte_documents').delete().eq('id', created.id);
          return NextResponse.json(
            {
              error:
                'Tabel multi-penandatangan (tte_document_signers) belum tersedia. Jalankan migrasi 0060_tte_multi_signers.sql terlebih dahulu.',
            },
            { status: 503 }
          );
        }
      } else {
        insertedSigners = signerRows || [];
      }
    }

    const signerSummaryText =
      normalizedSigners.length > 1
        ? normalizedSigners.map((s) => `${s.signatoryName} (${s.signatoryTitle})`).join(' & ')
        : `${signatoryName} (${signatoryTitle})`;

    await recordTteActivity({
      session,
      request,
      tteDocumentId: created.id,
      referenceCode: created.reference_code,
      action: 'REQUEST_CREATED',
      summary: `Mengajukan TTE (${created.reference_code}) untuk surat "${letterNumber}" — ${subject} atas nama ${signerSummaryText}.`,
      metadata: {
        sourceMode,
        letterId,
        syncToLetters,
        signatoryScope,
        signatoryName,
        signatoryTitle,
        signerCount: normalizedSigners.length,
        placementCount: stampConfig.placements?.length || 1,
        allowPublicPdfDownload,
        pageCount,
        sourcePdfSha256,
      },
    });

    // Notifikasi in-app ke seluruh pejabat penyetuju terkait (non-blocking)
    const targetRoleSet = new Set<AppRole>(['SUPERADMIN']);
    for (const s of normalizedSigners) {
      if (s.signatoryScope === 'KEPALA_LEMBAGA') {
        targetRoleSet.add('KEPALA_LEMBAGA');
      } else if (s.signatoryScope === 'KEPALA_TU') {
        targetRoleSet.add('KEPALA_TU');
      } else {
        targetRoleSet.add('KEPALA_LEMBAGA');
        targetRoleSet.add('KEPALA_TU');
      }
    }

    dispatchNotification({
      categoryKey: 'PERPUSTAKAAN_SURAT',
      title: 'Pengajuan Persetujuan TTE Baru',
      body: `${session.fullName || 'Admin'} mengajukan TTE untuk surat ${letterNumber} (${subject}) atas nama ${signerSummaryText}.`,
      url: '/portal/layanan/persuratan/tte',
      sourceType: 'SYSTEM_EVENT',
      createdBy: session.userId,
      target: { roles: Array.from(targetRoleSet) },
    }).catch(() => {});

    return NextResponse.json(
      { document: { ...created, signers: insertedSigners } },
      { status: 201 }
    );
  } catch (err) {
    console.error('[TTE POST] error:', err);
    return NextResponse.json(
      { error: sanitizeApiError(err, 'Gagal memproses pengajuan TTE.') },
      { status: 500 }
    );
  }
}

export async function PATCH(request: NextRequest) {
  const guard = await requireApiRoles(PERMISSIONS.TTE_REQUEST);
  if (guard.errorResponse) return guard.errorResponse;
  const session = guard.session!;

  if (!isSupabaseAdminConfigured()) {
    return NextResponse.json({ error: 'Database belum dikonfigurasi.' }, { status: 503 });
  }

  try {
    const body = await request.json();
    const parsed = PatchTteSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || 'Payload pembaruan tidak valid.' },
        { status: 400 }
      );
    }

    const supabase = createSupabaseAdminClient();
    const { data: doc, error: fetchErr } = await supabase
      .from('tte_documents')
      .select('*')
      .eq('id', parsed.data.id)
      .maybeSingle();

    if (fetchErr || !doc) {
      return NextResponse.json({ error: 'Dokumen TTE tidak ditemukan.' }, { status: 404 });
    }

    const { data: signerRows } = await supabase
      .from('tte_document_signers')
      .select('signatory_scope, status')
      .eq('tte_document_id', doc.id);

    const allScopes: TteSignatoryScope[] =
      signerRows && signerRows.length > 0
        ? signerRows.map((s) => s.signatory_scope as TteSignatoryScope)
        : [doc.signatory_scope as TteSignatoryScope];
    const hasAnyApprovedSigner = (signerRows || []).some((s) => s.status === 'APPROVED');

    const updateFields: Record<string, unknown> = {
      updated_at: new Date().toISOString(),
    };

    if (typeof parsed.data.allowPublicPdfDownload === 'boolean') {
      // Jika sudah SIGNED, terapkan aturan otoritas multi-penandatangan (Kepala TU tidak boleh ubah dokumen yg melibatkan Kepala Lembaga)
      if (
        doc.status === 'SIGNED' &&
        !canUserRevokeMultiSignerTte(session.roles, allScopes) &&
        !allScopes.every((sc) => canUserApproveTte(session.roles, sc))
      ) {
        return NextResponse.json(
          {
            error:
              'Anda tidak memiliki hak untuk mengubah visibilitas publik dokumen yang sudah ber-TTE.',
          },
          { status: 403 }
        );
      }
      updateFields.allow_public_pdf_download = parsed.data.allowPublicPdfDownload;
    }

    if (parsed.data.stampConfig) {
      if (doc.status !== 'PENDING_APPROVAL' || hasAnyApprovedSigner) {
        return NextResponse.json(
          {
            error: hasAnyApprovedSigner
              ? 'Posisi stempel terkunci karena sebagian pejabat sudah memberikan persetujuan.'
              : 'Posisi stempel hanya dapat diubah selama status masih Menunggu Persetujuan.',
          },
          { status: 400 }
        );
      }
      updateFields.stamp_config = normalizeStampConfig(
        parsed.data.stampConfig,
        Number(doc.page_count) || 1
      );
    }

    const { data: updated, error: updErr } = await supabase
      .from('tte_documents')
      .update(updateFields)
      .eq('id', doc.id)
      .select('*')
      .single();

    if (updErr || !updated) {
      return NextResponse.json(
        { error: sanitizeApiError(updErr, 'Gagal memperbarui dokumen TTE.') },
        { status: 500 }
      );
    }

    if (typeof parsed.data.allowPublicPdfDownload === 'boolean') {
      await recordTteActivity({
        session,
        request,
        tteDocumentId: doc.id,
        referenceCode: doc.reference_code,
        action: 'VISIBILITY_UPDATED',
        summary: `Mengubah akses publik PDF (${doc.reference_code}) menjadi ${
          parsed.data.allowPublicPdfDownload
            ? 'Pratinjau & Unduh PDF Diizinkan'
            : 'Hanya Metadata (PDF Disembunyikan)'
        }.`,
        metadata: {
          previous: Boolean(doc.allow_public_pdf_download),
          next: parsed.data.allowPublicPdfDownload,
        },
      });
    }

    if (parsed.data.stampConfig) {
      await recordTteActivity({
        session,
        request,
        tteDocumentId: doc.id,
        referenceCode: doc.reference_code,
        action: 'STAMP_UPDATED',
        summary: `Memperbarui posisi & konfigurasi stempel TTE (${doc.reference_code}).`,
        metadata: { stampConfig: updated.stamp_config },
      });
    }

    return NextResponse.json({ document: updated });
  } catch (err) {
    return NextResponse.json(
      { error: sanitizeApiError(err, 'Gagal memperbarui dokumen TTE.') },
      { status: 500 }
    );
  }
}
