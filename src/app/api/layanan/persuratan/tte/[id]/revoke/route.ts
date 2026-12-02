import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { createSupabaseAdminClient, isSupabaseAdminConfigured } from '@/lib/supabase/admin';
import { requireApiRoles, PERMISSIONS } from '@/lib/auth/api-guard';
import { sanitizeApiError } from '@/lib/security/api-error';
import { dispatchNotification } from '@/lib/notifications/dispatcher';
import {
  canUserRevokeMultiSignerTte,
  type TteSignatoryScope,
} from '@/lib/domain/tte';
import { recordTteActivity } from '@/lib/tte/activity-log';

const RevokeSchema = z.object({
  reason: z.string().trim().min(5, 'Alasan pencabutan TTE minimal 5 karakter.').max(500),
});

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
    const body = await request.json();
    const parsed = RevokeSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || 'Alasan pencabutan tidak valid.' },
        { status: 400 }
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

    if (doc.status !== 'SIGNED') {
      return NextResponse.json(
        { error: 'Hanya dokumen yang sudah berstatus TTE SAH yang dapat dicabut.' },
        { status: 409 }
      );
    }

    const { data: signerRows } = await supabase
      .from('tte_document_signers')
      .select('signatory_scope')
      .eq('tte_document_id', doc.id);

    const allScopes: TteSignatoryScope[] =
      signerRows && signerRows.length > 0
        ? signerRows.map((s) => s.signatory_scope as TteSignatoryScope)
        : [doc.signatory_scope as TteSignatoryScope];

    if (!canUserRevokeMultiSignerTte(session.roles, allScopes)) {
      return NextResponse.json(
        {
          error: allScopes.includes('KEPALA_LEMBAGA')
            ? 'Dokumen ini melibatkan TTE Kepala Lembaga sehingga tidak dapat dicabut oleh Kepala TU.'
            : 'Anda tidak memiliki kewenangan untuk mencabut TTE dokumen ini.',
        },
        { status: 403 }
      );
    }

    const now = new Date().toISOString();
    const { data: updated, error: updErr } = await supabase
      .from('tte_documents')
      .update({
        status: 'REVOKED',
        revoked_by: session.userId,
        revoked_by_name: session.fullName || session.email || 'Pejabat',
        revoked_at: now,
        revocation_reason: parsed.data.reason,
        updated_at: now,
      })
      .eq('id', doc.id)
      .select('*')
      .single();

    if (updErr || !updated) {
      return NextResponse.json(
        { error: sanitizeApiError(updErr, 'Gagal mencabut TTE dokumen.') },
        { status: 500 }
      );
    }

    await supabase
      .from('document_verification_ledger')
      .update({ is_revoked: true })
      .eq('reference_code', doc.reference_code);

    await recordTteActivity({
      session,
      request,
      tteDocumentId: doc.id,
      referenceCode: doc.reference_code,
      action: 'REVOKED',
      summary: `Mencabut TTE (${doc.reference_code}) untuk surat "${doc.letter_number}" atas nama ${doc.signatory_name}. Alasan: ${parsed.data.reason}`,
      metadata: {
        reason: parsed.data.reason,
        signatoryScope: doc.signatory_scope,
      },
    });

    const notifyIds = [doc.requested_by, doc.approved_by].filter(
      (uid): uid is string => Boolean(uid && uid !== session.userId)
    );
    if (notifyIds.length > 0) {
      dispatchNotification({
        categoryKey: 'PERPUSTAKAAN_SURAT',
        title: 'TTE Dokumen Dicabut',
        body: `TTE untuk surat ${doc.letter_number} (${doc.reference_code}) telah dicabut oleh ${session.fullName || 'Pejabat'}: ${parsed.data.reason}`,
        url: '/portal/layanan/persuratan/tte',
        sourceType: 'SYSTEM_EVENT',
        createdBy: session.userId,
        target: { userIds: Array.from(new Set(notifyIds)) },
      }).catch(() => {});
    }

    return NextResponse.json({ document: updated });
  } catch (err) {
    return NextResponse.json(
      { error: sanitizeApiError(err, 'Gagal mencabut TTE dokumen.') },
      { status: 500 }
    );
  }
}
