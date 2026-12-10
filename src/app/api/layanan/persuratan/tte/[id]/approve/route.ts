import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { createSupabaseAdminClient, isSupabaseAdminConfigured } from '@/lib/supabase/admin';
import { requireApiRoles, PERMISSIONS } from '@/lib/auth/api-guard';
import { sanitizeApiError } from '@/lib/security/api-error';
import { escapeLikePattern } from '@/lib/sdm/sync';
import { dispatchNotification } from '@/lib/notifications/dispatcher';
import {
  buildTteVerificationLink,
  canUserApproveTte,
  getApprovalMethodLabel,
  getSignatoryScopeLabel,
  normalizeStampConfig,
  type TteApprovalMethod,
  type TteSignatoryScope,
  type TteStampConfig,
} from '@/lib/domain/tte';
import { TTE_OTP_COOKIE_NAME, verifyTteApprovalFactor } from '@/lib/tte/approval-auth';
import { recordTteActivity } from '@/lib/tte/activity-log';
import {
  loadPdfBytesFromStorage,
  stampPdfWithTte,
  storeTtePdfBuffer,
  type StampSignerDescriptor,
} from '@/lib/tte/pdf-stamper';

const NO_STORE_HEADERS = { 'Cache-Control': 'no-store, private' } as const;

const ApproveSchema = z
  .object({
    method: z.enum(['PASSWORD', 'OTP', 'MFA', 'PASSPHRASE']),
    credential: z
      .string()
      .min(1, 'Kredensial verifikasi wajib diisi.')
      .max(128, 'Kredensial verifikasi terlalu panjang.'),
    approvalNotes: z.string().trim().max(500).optional().nullable(),
    allowPublicPdfDownload: z.boolean().optional(),
    signerId: z.string().uuid().optional().nullable(),
  })
  .superRefine((val, ctx) => {
    if (val.method === 'OTP' && !/^\d{6}$/.test(val.credential.trim())) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['credential'],
        message: 'Kode OTP harus berupa 6 digit angka.',
      });
    }
    if (val.method === 'MFA' && !/^\d{6}$/.test(val.credential.replace(/\s+/g, ''))) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['credential'],
        message: 'Kode MFA Authenticator harus berupa 6 digit angka.',
      });
    }
  });

interface SignerRow {
  id: string;
  tte_document_id: string;
  signer_order: number;
  signatory_scope: TteSignatoryScope;
  signatory_name: string;
  signatory_title: string;
  signatory_nip: string | null;
  status: 'PENDING' | 'APPROVED' | 'REJECTED';
  approved_at: string | null;
  approved_by_name: string | null;
}

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const guard = await requireApiRoles(PERMISSIONS.TTE_APPROVE_OR_REVOKE);
  if (guard.errorResponse) return guard.errorResponse;
  const session = guard.session!;

  if (!isSupabaseAdminConfigured()) {
    return NextResponse.json({ error: 'Database belum dikonfigurasi.' }, { status: 503 });
  }

  const { id } = await context.params;
  if (!id || !/^[0-9a-f-]{36}$/i.test(id)) {
    return NextResponse.json({ error: 'ID dokumen TTE tidak valid.' }, { status: 400 });
  }

  try {
    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json(
        { error: 'Format payload JSON tidak valid.' },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }
    const parsed = ApproveSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || 'Input persetujuan tidak valid.' },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }

    const supabase = createSupabaseAdminClient();
    const { data: doc, error: fetchErr } = await supabase
      .from('tte_documents')
      .select('*')
      .eq('id', id)
      .maybeSingle();

    if (fetchErr || !doc) {
      return NextResponse.json({ error: 'Dokumen TTE tidak ditemukan.' }, { status: 404 });
    }

    if (doc.status !== 'PENDING_APPROVAL') {
      return NextResponse.json(
        { error: `Dokumen ini sudah berstatus ${doc.status} dan tidak dapat disetujui lagi.` },
        { status: 409 }
      );
    }

    // Cek daftar multi-penandatangan di tte_document_signers (fail closed jika query gagal)
    const { data: signerRowsRaw, error: signerFetchErr } = await supabase
      .from('tte_document_signers')
      .select('*')
      .eq('tte_document_id', doc.id)
      .order('signer_order', { ascending: true });

    if (signerFetchErr) {
      return NextResponse.json(
        { error: sanitizeApiError(signerFetchErr, 'Gagal memuat daftar penandatangan dokumen TTE.') },
        { status: 500, headers: NO_STORE_HEADERS }
      );
    }

    const signersList: SignerRow[] = Array.isArray(signerRowsRaw)
      ? (signerRowsRaw as SignerRow[])
      : [];

    let targetSigner: SignerRow | null = null;
    if (signersList.length > 0) {
      const pendingSigners = signersList.filter((s) => s.status === 'PENDING');
      if (pendingSigners.length === 0) {
        return NextResponse.json(
          { error: 'Seluruh pejabat pada dokumen ini sudah memberikan persetujuan.' },
          { status: 409 }
        );
      }

      if (parsed.data.signerId) {
        const chosen = signersList.find((s) => s.id === parsed.data.signerId);
        if (!chosen) {
          return NextResponse.json(
            { error: 'Slot penandatangan yang dipilih tidak ditemukan pada dokumen ini.' },
            { status: 404 }
          );
        }
        if (chosen.status !== 'PENDING') {
          return NextResponse.json(
            { error: `Slot penandatangan ${chosen.signatory_name} sudah berstatus ${chosen.status}.` },
            { status: 409 }
          );
        }
        if (!canUserApproveTte(session.roles, chosen.signatory_scope)) {
          return NextResponse.json(
            {
              error: `Anda tidak memiliki kewenangan untuk menyetujui TTE atas nama ${getSignatoryScopeLabel(chosen.signatory_scope)}.`,
            },
            { status: 403 }
          );
        }
        targetSigner = chosen;
      } else {
        const eligiblePending = pendingSigners.filter((s) =>
          canUserApproveTte(session.roles, s.signatory_scope)
        );
        if (eligiblePending.length === 0) {
          return NextResponse.json(
            {
              error:
                'Anda tidak memiliki kewenangan untuk menyetujui slot penandatangan yang masih menunggu pada dokumen ini.',
            },
            { status: 403 }
          );
        }
        if (eligiblePending.length > 1) {
          return NextResponse.json(
            {
              error:
                'Dokumen ini memiliki lebih dari satu slot pejabat yang dapat Anda setujui. Pilih pejabat yang akan disetujui terlebih dahulu.',
            },
            { status: 400 }
          );
        }
        targetSigner = eligiblePending[0];
      }
    } else {
      // Fallback dokumen lama (1 penandatangan tanpa tabel tte_document_signers)
      const scope = doc.signatory_scope as TteSignatoryScope;
      if (!canUserApproveTte(session.roles, scope)) {
        return NextResponse.json(
          {
            error: `Anda tidak memiliki kewenangan untuk menyetujui TTE atas nama ${getSignatoryScopeLabel(scope)}.`,
          },
          { status: 403 }
        );
      }
    }

    // Verifikasi faktor tambahan (Password / OTP / MFA / Passphrase)
    const verifyResult = await verifyTteApprovalFactor({
      session,
      method: parsed.data.method as TteApprovalMethod,
      credential: parsed.data.credential,
    });

    if (!verifyResult.ok) {
      if (verifyResult.rateLimited) {
        return NextResponse.json(
          { error: verifyResult.error || 'Terlalu banyak percobaan verifikasi gagal.' },
          {
            status: 429,
            headers: {
              ...NO_STORE_HEADERS,
              ...(verifyResult.retryAfterSeconds
                ? { 'Retry-After': String(verifyResult.retryAfterSeconds) }
                : {}),
            },
          }
        );
      }
      await recordTteActivity({
        session,
        request,
        tteDocumentId: doc.id,
        referenceCode: doc.reference_code,
        action: 'APPROVAL_VERIFY_FAILED',
        summary: `Verifikasi persetujuan TTE (${doc.reference_code}) gagal menggunakan metode ${getApprovalMethodLabel(parsed.data.method)}.`,
        metadata: {
          method: parsed.data.method,
          signerId: targetSigner?.id || null,
          reason: verifyResult.error || 'Gagal',
        },
      });
      return NextResponse.json(
        { error: verifyResult.error || 'Verifikasi identitas gagal.' },
        { status: 401, headers: NO_STORE_HEADERS }
      );
    }

    const signedAt = new Date();
    const finalAllowPublic =
      typeof parsed.data.allowPublicPdfDownload === 'boolean'
        ? parsed.data.allowPublicPdfDownload
        : Boolean(doc.allow_public_pdf_download);

    // Jika menggunakan tabel tte_document_signers, tandai slot targetSigner sebagai APPROVED secara atomik
    let latestSigners: SignerRow[] = signersList;
    if (targetSigner) {
      const { data: claimedSignerRows, error: signerUpdErr } = await supabase
        .from('tte_document_signers')
        .update({
          status: 'APPROVED',
          approved_by: session.userId,
          approved_by_name: session.fullName || session.email || 'Pejabat',
          approved_by_email: session.email || null,
          approved_at: signedAt.toISOString(),
          approval_method: parsed.data.method,
          approval_notes: parsed.data.approvalNotes || null,
          updated_at: signedAt.toISOString(),
        })
        .eq('id', targetSigner.id)
        .eq('status', 'PENDING')
        .select('id');

      if (signerUpdErr) {
        return NextResponse.json(
          { error: sanitizeApiError(signerUpdErr, 'Gagal menyimpan persetujuan pejabat.') },
          { status: 500 }
        );
      }
      if (!claimedSignerRows || claimedSignerRows.length === 0) {
        return NextResponse.json(
          {
            error: `Slot persetujuan ${targetSigner.signatory_name} baru saja diproses oleh sesi lain.`,
          },
          { status: 409 }
        );
      }

      const { data: refreshedSigners } = await supabase
        .from('tte_document_signers')
        .select('*')
        .eq('tte_document_id', doc.id)
        .order('signer_order', { ascending: true });

      latestSigners = (refreshedSigners || []) as SignerRow[];
      const remainingPending = latestSigners.filter((s) => s.status !== 'APPROVED');

      // Jika masih ada pejabat lain yang belum menyetujui -> persetujuan parsial (paralel)
      if (remainingPending.length > 0) {
        if (typeof parsed.data.allowPublicPdfDownload === 'boolean') {
          await supabase
            .from('tte_documents')
            .update({
              allow_public_pdf_download: finalAllowPublic,
              updated_at: signedAt.toISOString(),
            })
            .eq('id', doc.id);
        }

        const approvedCount = latestSigners.length - remainingPending.length;
        await recordTteActivity({
          session,
          request,
          tteDocumentId: doc.id,
          referenceCode: doc.reference_code,
          action: 'SIGNER_APPROVED',
          summary: `Menyetujui bagian TTE atas nama ${targetSigner.signatory_name} (${targetSigner.signatory_title}) pada surat "${doc.letter_number}" (${approvedCount}/${latestSigners.length} pejabat selesai) menggunakan ${getApprovalMethodLabel(parsed.data.method)}.`,
          metadata: {
            signerId: targetSigner.id,
            signerName: targetSigner.signatory_name,
            signerTitle: targetSigner.signatory_title,
            approvalMethod: parsed.data.method,
            approvedCount,
            totalSigners: latestSigners.length,
          },
        });

        if (doc.requested_by && doc.requested_by !== session.userId) {
          dispatchNotification({
            categoryKey: 'PERPUSTAKAAN_SURAT',
            title: `Persetujuan TTE Parsial (${approvedCount}/${latestSigners.length})`,
            body: `${session.fullName || 'Pejabat'} menyetujui slot ${targetSigner.signatory_name} pada surat ${doc.letter_number}. Menunggu ${remainingPending.length} pejabat lainnya.`,
            url: '/portal/layanan/persuratan/tte',
            sourceType: 'SYSTEM_EVENT',
            createdBy: session.userId,
            target: { userIds: [doc.requested_by] },
          }).catch(() => {});
        }

        const partialRes = NextResponse.json({
          document: {
            ...doc,
            allow_public_pdf_download: finalAllowPublic,
            signers: latestSigners,
          },
          partiallyApproved: true,
          approvedCount,
          totalSigners: latestSigners.length,
        });
        if (parsed.data.method === 'OTP') {
          partialRes.cookies.delete(TTE_OTP_COOKIE_NAME);
        }
        return partialRes;
      }
    }

    // SEMUA pejabat sudah menyetujui -> bubuhkan seluruh stempel TTE ke PDF final!
    const { data: inst } = await supabase
      .from('institution_settings')
      .select('name, short_name, website_url, logo_url')
      .limit(1)
      .maybeSingle();

    const normalizedStampForUrl = normalizeStampConfig(
      (doc.stamp_config || {}) as Partial<TteStampConfig>,
      Number(doc.page_count) || 1
    );

    const verificationUrl = buildTteVerificationLink(
      doc.reference_code,
      normalizedStampForUrl.verificationBaseUrl
    );

    const sourcePdfBytes = await loadPdfBytesFromStorage({
      pdfUrl: doc.source_pdf_url,
      objectKey: doc.source_pdf_key,
    });

    const signerDescriptors: StampSignerDescriptor[] | undefined =
      latestSigners.length > 0
        ? latestSigners.map((s) => ({
            signatoryName: s.signatory_name,
            signatoryTitle: s.signatory_title,
            signatoryNip: s.signatory_nip || null,
            signedAt: s.approved_at ? new Date(s.approved_at) : signedAt,
          }))
        : undefined;

    const stamped = await stampPdfWithTte({
      sourcePdfBytes,
      referenceCode: doc.reference_code,
      verificationUrl,
      institutionName: inst?.name || inst?.short_name || 'SiM-M',
      institutionLogoUrl: inst?.logo_url || null,
      signatoryName: doc.signatory_name,
      signatoryTitle: doc.signatory_title,
      signatoryNip: doc.signatory_nip || null,
      signedAt,
      signers: signerDescriptors,
      stampConfig: (doc.stamp_config || {}) as Partial<TteStampConfig>,
    });

    const safeRefSlug = String(doc.reference_code).replace(/[^a-zA-Z0-9_-]/g, '');
    const storedSigned = await storeTtePdfBuffer({
      buffer: Buffer.from(stamped.signedPdfBytes),
      fileName: `signed-${safeRefSlug}-${Date.now()}.pdf`,
      userId: session.userId,
    });

    // Sinkronisasi ke tabel arsip surat (letters) jika dicentang atau sudah terhubung
    let linkedLetterId: string | null = doc.letter_id || null;
    const combinedSignatoryName =
      latestSigners.length > 1
        ? latestSigners.map((s) => s.signatory_name).join(' & ')
        : doc.signatory_name;
    const combinedSignatoryTitle =
      latestSigners.length > 1
        ? latestSigners.map((s) => s.signatory_title).join(' & ')
        : doc.signatory_title;

    if (linkedLetterId) {
      await supabase
        .from('letters')
        .update({
          file_url: storedSigned.fileUrl,
          attachment_name: `${safeRefSlug}-TTE.pdf`,
          signatory_name: combinedSignatoryName,
          signatory_title: combinedSignatoryTitle,
          status: 'TERBIT',
        })
        .eq('id', linkedLetterId);
    } else if (doc.sync_to_letters) {
      const { data: existingLetter } = await supabase
        .from('letters')
        .select('id')
        .eq('direction', 'KELUAR')
        .ilike('letter_number', escapeLikePattern(doc.letter_number))
        .maybeSingle();

      if (existingLetter?.id) {
        linkedLetterId = existingLetter.id;
        await supabase
          .from('letters')
          .update({
            file_url: storedSigned.fileUrl,
            attachment_name: `${safeRefSlug}-TTE.pdf`,
            signatory_name: combinedSignatoryName,
            signatory_title: combinedSignatoryTitle,
            status: 'TERBIT',
          })
          .eq('id', linkedLetterId);
      } else {
        const { data: createdLetter } = await supabase
          .from('letters')
          .insert({
            direction: 'KELUAR',
            category: doc.category || 'LAINNYA',
            letter_number: doc.letter_number,
            letter_date: doc.letter_date,
            subject: doc.subject,
            counterparty: doc.counterparty || null,
            summary: doc.summary || `Dokumen ber-TTE (${doc.reference_code})`,
            file_url: storedSigned.fileUrl,
            attachment_name: `${safeRefSlug}-TTE.pdf`,
            signatory_name: combinedSignatoryName,
            signatory_title: combinedSignatoryTitle,
            status: 'TERBIT',
            priority: 'BIASA',
            created_by: doc.requested_by || session.userId,
          })
          .select('id')
          .maybeSingle();

        if (createdLetter?.id) {
          linkedLetterId = createdLetter.id;
        }
      }
    }

    const { data: updated, error: updateErr } = await supabase
      .from('tte_documents')
      .update({
        status: 'SIGNED',
        letter_id: linkedLetterId,
        allow_public_pdf_download: finalAllowPublic,
        stamp_config: stamped.appliedConfig,
        signed_pdf_url: storedSigned.fileUrl,
        signed_pdf_key: storedSigned.objectKey,
        signed_pdf_sha256: stamped.signedPdfSha256,
        approved_by: session.userId,
        approved_by_name: session.fullName || session.email || 'Pejabat',
        approved_by_email: session.email || null,
        approved_at: signedAt.toISOString(),
        approval_method: parsed.data.method,
        approval_notes: parsed.data.approvalNotes || null,
        updated_at: signedAt.toISOString(),
      })
      .eq('id', doc.id)
      .eq('status', 'PENDING_APPROVAL')
      .select('*')
      .maybeSingle();

    if (updateErr) {
      return NextResponse.json(
        { error: sanitizeApiError(updateErr, 'Gagal menyimpan status persetujuan TTE.') },
        { status: 500 }
      );
    }
    if (!updated) {
      return NextResponse.json(
        { error: 'Dokumen ini baru saja selesai disetujui oleh sesi lain.' },
        { status: 409 }
      );
    }

    await supabase
      .from('document_verification_ledger')
      .upsert(
        {
          reference_code: doc.reference_code,
          document_type: 'TTE',
          title: doc.subject,
          issued_by: session.userId,
          issued_at: signedAt.toISOString(),
          is_revoked: false,
          metadata: {
            letterNumber: doc.letter_number,
            letterDate: doc.letter_date,
            signatoryName: combinedSignatoryName,
            signatoryTitle: combinedSignatoryTitle,
            signatoryScope: doc.signatory_scope,
            signerCount: Math.max(1, latestSigners.length),
            signedPdfSha256: stamped.signedPdfSha256,
          },
        },
        { onConflict: 'reference_code' }
      );

    await recordTteActivity({
      session,
      request,
      tteDocumentId: doc.id,
      referenceCode: doc.reference_code,
      action: 'APPROVED_AND_SIGNED',
      summary: `Menyetujui & menyelesaikan pembubuhan TTE (${doc.reference_code}) untuk surat "${doc.letter_number}" atas nama ${combinedSignatoryName} menggunakan verifikasi ${getApprovalMethodLabel(parsed.data.method)}.`,
      metadata: {
        approvalMethod: parsed.data.method,
        approvalNotes: parsed.data.approvalNotes || null,
        signerId: targetSigner?.id || null,
        signerCount: Math.max(1, latestSigners.length),
        placementCount: stamped.appliedConfig.placements?.length || 1,
        signedPdfSha256: stamped.signedPdfSha256,
        allowPublicPdfDownload: finalAllowPublic,
        linkedLetterId,
      },
    });

    if (doc.requested_by && doc.requested_by !== session.userId) {
      dispatchNotification({
        categoryKey: 'PERPUSTAKAAN_SURAT',
        title: 'Dokumen TTE Selesai & Sah',
        body: `Surat ${doc.letter_number} (${doc.subject}) telah selesai disetujui seluruh pejabat dan dibubuhi TTE resmi.`,
        url: '/portal/layanan/persuratan/tte',
        sourceType: 'SYSTEM_EVENT',
        createdBy: session.userId,
        target: { userIds: [doc.requested_by] },
      }).catch(() => {});
    }

    const response = NextResponse.json(
      {
        document: { ...updated, signers: latestSigners },
        partiallyApproved: false,
        verificationUrl,
      },
      { headers: NO_STORE_HEADERS }
    );
    if (parsed.data.method === 'OTP') {
      response.cookies.delete(TTE_OTP_COOKIE_NAME);
    }
    return response;
  } catch (err) {
    console.error('[TTE Approve] error:', err);
    return NextResponse.json(
      { error: sanitizeApiError(err, 'Gagal memproses persetujuan & pembubuhan TTE.') },
      { status: 500 }
    );
  }
}
