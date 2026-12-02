import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { createSupabaseAdminClient, isSupabaseAdminConfigured } from '@/lib/supabase/admin';
import { requireApiRoles, PERMISSIONS } from '@/lib/auth/api-guard';
import { sanitizeApiError } from '@/lib/security/api-error';
import { dispatchNotification } from '@/lib/notifications/dispatcher';
import {
  canUserApproveTte,
  getSignatoryScopeLabel,
  type TteSignatoryScope,
} from '@/lib/domain/tte';
import { recordTteActivity } from '@/lib/tte/activity-log';

const RejectSchema = z.object({
  reason: z.string().trim().min(5, 'Alasan penolakan minimal 5 karakter.').max(500),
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
    const parsed = RejectSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || 'Alasan penolakan tidak valid.' },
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

    if (doc.status !== 'PENDING_APPROVAL') {
      return NextResponse.json(
        { error: `Dokumen berstatus ${doc.status} tidak dapat ditolak.` },
        { status: 409 }
      );
    }

    const { data: signerRows } = await supabase
      .from('tte_document_signers')
      .select('id, signatory_scope, status')
      .eq('tte_document_id', doc.id);

    const pendingSigners = (signerRows || []).filter((s) => s.status === 'PENDING');
    if (pendingSigners.length > 0) {
      const eligible = pendingSigners.filter((s) =>
        canUserApproveTte(session.roles, s.signatory_scope as TteSignatoryScope)
      );
      if (eligible.length === 0) {
        return NextResponse.json(
          {
            error:
              'Anda tidak memiliki kewenangan untuk menolak pengajuan TTE pada slot pejabat yang sedang menunggu.',
          },
          { status: 403 }
        );
      }
      await supabase
        .from('tte_document_signers')
        .update({
          status: 'REJECTED',
          rejected_by: session.userId,
          rejected_by_name: session.fullName || session.email || 'Pejabat',
          rejected_at: new Date().toISOString(),
          rejection_reason: parsed.data.reason,
          updated_at: new Date().toISOString(),
        })
        .in(
          'id',
          eligible.map((s) => s.id)
        );
    } else {
      const scope = doc.signatory_scope as TteSignatoryScope;
      if (!canUserApproveTte(session.roles, scope)) {
        return NextResponse.json(
          {
            error: `Anda tidak memiliki kewenangan untuk menolak pengajuan TTE atas nama ${getSignatoryScopeLabel(scope)}.`,
          },
          { status: 403 }
        );
      }
    }

    const now = new Date().toISOString();
    const { data: updated, error: updErr } = await supabase
      .from('tte_documents')
      .update({
        status: 'REJECTED',
        rejected_by: session.userId,
        rejected_by_name: session.fullName || session.email || 'Pejabat',
        rejected_at: now,
        rejection_reason: parsed.data.reason,
        updated_at: now,
      })
      .eq('id', doc.id)
      .select('*')
      .single();

    if (updErr || !updated) {
      return NextResponse.json(
        { error: sanitizeApiError(updErr, 'Gagal menolak pengajuan TTE.') },
        { status: 500 }
      );
    }

    await recordTteActivity({
      session,
      request,
      tteDocumentId: doc.id,
      referenceCode: doc.reference_code,
      action: 'REJECTED',
      summary: `Menolak pengajuan TTE (${doc.reference_code}) untuk surat "${doc.letter_number}". Alasan: ${parsed.data.reason}`,
      metadata: { reason: parsed.data.reason },
    });

    if (doc.requested_by && doc.requested_by !== session.userId) {
      dispatchNotification({
        categoryKey: 'PERPUSTAKAAN_SURAT',
        title: 'Pengajuan TTE Ditolak',
        body: `Pengajuan TTE untuk surat ${doc.letter_number} ditolak oleh ${session.fullName || 'Pejabat'}: ${parsed.data.reason}`,
        url: '/portal/layanan/persuratan/tte',
        sourceType: 'SYSTEM_EVENT',
        createdBy: session.userId,
        target: { userIds: [doc.requested_by] },
      }).catch(() => {});
    }

    return NextResponse.json({ document: updated });
  } catch (err) {
    return NextResponse.json(
      { error: sanitizeApiError(err, 'Gagal menolak pengajuan TTE.') },
      { status: 500 }
    );
  }
}
