import { NextRequest, NextResponse } from 'next/server';
import { requireApiRoles, PERMISSIONS } from '@/lib/auth/api-guard';
import { hasAnyRole } from '@/lib/auth/session';
import { apiErrorResponse } from '@/lib/security/api-error';
import {
  createCbtSupabaseAdminClient,
  diagnoseCbtSupabaseKey,
} from '@/lib/supabase/cbt-admin';
import {
  parseLogsPaginationParams,
  sanitizeLogsSearchQuery,
} from '@/lib/cbt/pengaturan-helpers';

const NO_STORE_HEADERS = {
  'Cache-Control': 'no-store, private',
};

function jsonNoStore(body: unknown, status = 200): NextResponse {
  return NextResponse.json(body, { status, headers: NO_STORE_HEADERS });
}

function withNoStore(res: NextResponse): NextResponse {
  res.headers.set('Cache-Control', 'no-store, private');
  return res;
}

const VALID_ACTION_CODE_REGEX = /^[A-Z0-9_]{1,64}$/;

export async function GET(request: NextRequest) {
  const { session, errorResponse } = await requireApiRoles(PERMISSIONS.CBT_DASHBOARD_VIEW);
  if (errorResponse || !session) {
    return errorResponse ? withNoStore(errorResponse) : jsonNoStore({ error: 'Unauthorized' }, 401);
  }

  const canManageConfig = hasAnyRole(session, PERMISSIONS.CBT_CONFIG_MANAGE);
  const diag = diagnoseCbtSupabaseKey();
  if (!diag.ok) {
    return jsonNoStore(
      {
        ok: false,
        configured: false,
        message: canManageConfig
          ? diag.message
          : 'Database CBT belum dikonfigurasi. Hubungi administrator.',
        logs: [],
        total: 0,
      },
      200
    );
  }

  try {
    const { searchParams } = new URL(request.url);
    const search = sanitizeLogsSearchQuery(searchParams.get('search') || '');
    const rawAction = (searchParams.get('action') || '').trim().toUpperCase();
    const { page, pageSize, from, to } = parseLogsPaginationParams(
      searchParams.get('page'),
      searchParams.get('pageSize')
    );

    if (rawAction && !VALID_ACTION_CODE_REGEX.test(rawAction)) {
      return jsonNoStore({
        ok: true,
        configured: true,
        logs: [],
        total: 0,
        page,
        pageSize,
      });
    }

    const cbtDb = createCbtSupabaseAdminClient();
    let query = cbtDb
      .from('cbt_admin_logs')
      .select('*', { count: 'exact' })
      .order('created_at', { ascending: false })
      .range(from, to);

    if (rawAction) {
      query = query.eq('action', rawAction);
    }
    if (search) {
      query = query.or(
        `actor_name.ilike.%${search}%,summary.ilike.%${search}%,target_type.ilike.%${search}%`
      );
    }

    const { data, count, error } = await query;
    if (error) {
      return withNoStore(
        apiErrorResponse(error, 'Gagal memuat log aktivitas CBT.', 500, 'GET /api/cbt/logs')
      );
    }

    return jsonNoStore({
      ok: true,
      configured: true,
      logs: data || [],
      total: count ?? 0,
      page,
      pageSize,
    });
  } catch (err) {
    return withNoStore(
      apiErrorResponse(err, 'Gagal memuat log aktivitas CBT.', 500, 'GET /api/cbt/logs')
    );
  }
}
