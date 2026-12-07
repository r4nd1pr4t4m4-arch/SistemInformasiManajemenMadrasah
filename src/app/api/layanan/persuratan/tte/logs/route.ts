import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { createSupabaseAdminClient, isSupabaseAdminConfigured } from '@/lib/supabase/admin';
import { requireApiRoles, PERMISSIONS } from '@/lib/auth/api-guard';
import { sanitizeApiError } from '@/lib/security/api-error';

export async function GET(request: NextRequest) {
  const guard = await requireApiRoles(PERMISSIONS.TTE_VIEW);
  if (guard.errorResponse) return guard.errorResponse;

  if (!isSupabaseAdminConfigured()) {
    return NextResponse.json({ logs: [] });
  }

  const supabase = createSupabaseAdminClient();
  const sp = request.nextUrl.searchParams;
  const documentId = sp.get('documentId')?.trim();
  const action = sp.get('action')?.trim().toUpperCase();
  const rawLimit = Number(sp.get('limit') || 100);
  const limit = Number.isFinite(rawLimit) ? Math.min(200, Math.max(10, Math.trunc(rawLimit))) : 100;

  if (documentId && !z.string().uuid().safeParse(documentId).success) {
    return NextResponse.json({ error: 'ID dokumen TTE tidak valid.' }, { status: 400 });
  }

  let query = supabase
    .from('tte_activity_logs')
    .select('*')
    .order('created_at', { ascending: false })
    .limit(limit);

  if (documentId) {
    query = query.eq('tte_document_id', documentId);
  }
  if (action && action !== 'ALL') {
    query = query.eq('action', action);
  }

  const { data, error } = await query;
  if (error) {
    return NextResponse.json(
      { error: sanitizeApiError(error, 'Gagal memuat log aktivitas TTE.') },
      { status: 500 }
    );
  }

  return NextResponse.json({ logs: data || [] });
}
