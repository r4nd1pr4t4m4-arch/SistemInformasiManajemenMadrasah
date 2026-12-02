import { NextRequest, NextResponse } from 'next/server';
import { requireApiRoles, PERMISSIONS } from '@/lib/auth/api-guard';
import { apiErrorResponse } from '@/lib/security/api-error';
import {
  createCbtSupabaseAdminClient,
  diagnoseCbtSupabaseKey,
} from '@/lib/supabase/cbt-admin';

export async function GET(request: NextRequest) {
  const { errorResponse } = await requireApiRoles(PERMISSIONS.CBT_DASHBOARD_VIEW);
  if (errorResponse) return errorResponse;

  const diag = diagnoseCbtSupabaseKey();
  if (!diag.ok) {
    return NextResponse.json(
      { ok: false, configured: false, message: diag.message, logs: [], total: 0 },
      { status: 200 }
    );
  }

  try {
    const { searchParams } = new URL(request.url);
    const search = (searchParams.get('search') || '').trim();
    const action = (searchParams.get('action') || '').trim();
    const page = Math.max(1, Number(searchParams.get('page') || 1));
    const pageSize = Math.min(100, Math.max(10, Number(searchParams.get('pageSize') || 25)));
    const from = (page - 1) * pageSize;
    const to = from + pageSize - 1;

    const cbtDb = createCbtSupabaseAdminClient();
    let query = cbtDb
      .from('cbt_admin_logs')
      .select('*', { count: 'exact' })
      .order('created_at', { ascending: false })
      .range(from, to);

    if (action) {
      query = query.eq('action', action);
    }
    if (search) {
      const escaped = search.replace(/[%_]/g, '');
      query = query.or(
        `actor_name.ilike.%${escaped}%,summary.ilike.%${escaped}%,target_type.ilike.%${escaped}%`
      );
    }

    const { data, count, error } = await query;
    if (error) {
      return apiErrorResponse(error, 'Gagal memuat log aktivitas CBT.', 500, 'GET /api/cbt/logs');
    }

    return NextResponse.json({
      ok: true,
      configured: true,
      logs: data || [],
      total: count ?? 0,
      page,
      pageSize,
    });
  } catch (err) {
    return apiErrorResponse(err, 'Gagal memuat log aktivitas CBT.', 500, 'GET /api/cbt/logs');
  }
}
