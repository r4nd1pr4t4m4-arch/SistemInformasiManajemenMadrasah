import { NextRequest, NextResponse } from 'next/server';
import { PERMISSIONS, requireApiRoles } from '@/lib/auth/api-guard';
import { apiErrorResponse } from '@/lib/security/api-error';
import {
  canShowAggregatedSegment,
  classifySurveyQualityScore,
} from '@/lib/domain/survei';
import {
  createSurveySupabaseAdminClient,
  isSurveySupabaseConfigured,
} from '@/lib/supabase/survey-admin';
import {
  fetchAllSupabaseRows,
  UUID_REGEX,
} from '@/lib/survei/server-service';

const PEER_CODES = ['G-P01', 'G-P02', 'G-P03', 'G-P04', 'G-P05'] as const;

function avg(vals: number[]): number | null {
  if (vals.length === 0) return null;
  return Number((vals.reduce((s, v) => s + v, 0) / vals.length).toFixed(2));
}

/**
 * GET /api/survei/reports/peer-gtk?periodId=<uuid>&mode=clean|raw
 * Khusus KEPALA_LEMBAGA, SUPERADMIN, dan OPERATOR.
 * Hanya menampilkan skor rata-rata agregat per Guru + masukan anonim G-P06 (tanpa skor satuan / nama penilai).
 */
export async function GET(request: NextRequest) {
  const { errorResponse } = await requireApiRoles(
    PERMISSIONS.SURVEI_REPORT_PEER_SENSITIVE
  );
  if (errorResponse) return errorResponse;

  if (!isSurveySupabaseConfigured()) {
    return NextResponse.json({ configured: false, items: [] });
  }

  try {
    const periodId = request.nextUrl.searchParams.get('periodId');
    if (!periodId || !UUID_REGEX.test(periodId)) {
      return NextResponse.json(
        { error: 'Parameter periodId wajib berupa UUID yang valid.' },
        { status: 400 }
      );
    }

    const mode =
      request.nextUrl.searchParams.get('mode') === 'raw' ? 'raw' : 'clean';
    const surveyDb = createSurveySupabaseAdminClient();

    const { data: period, error: periodErr } = await surveyDb
      .from('survey_periods')
      .select('id, min_respondents_k_anonymity')
      .eq('id', periodId)
      .single();

    if (periodErr && periodErr.code !== 'PGRST116') {
      return apiErrorResponse(
        periodErr,
        'Gagal memuat metadata periode survei.',
        503,
        'GET /api/survei/reports/peer-gtk (period)'
      );
    }

    if (!period) {
      return NextResponse.json(
        { error: 'Periode survei tidak ditemukan.' },
        { status: 404 }
      );
    }

    type PeerResponseRow = {
      target_gtk_id: string | null;
      target_gtk_name_snapshot: string | null;
      answers: Record<string, unknown> | null;
    };

    const { data: rows, error } = await fetchAllSupabaseRows<PeerResponseRow>(
      (from, to) => {
        let query = surveyDb
          .from('survey_responses')
          .select('target_gtk_id, target_gtk_name_snapshot, answers')
          .eq('period_id', periodId)
          .eq('module_code', 'GTK_SEJAWAT')
          .order('id', { ascending: true })
          .range(from, to);

        if (mode === 'clean') {
          query = query.eq('quality_status', 'VALID');
        }
        return query;
      }
    );
    if (error) {
      return apiErrorResponse(
        error,
        'Gagal memuat rekap penilaian rekan sejawat.',
        500,
        'GET /api/survei/reports/peer-gtk'
      );
    }

    const kMin = period.min_respondents_k_anonymity ?? 5;
    const grouped = new Map<
      string,
      {
        teacherId: string;
        teacherName: string;
        answersList: Array<Record<string, unknown>>;
      }
    >();

    for (const r of rows) {
      if (!r.target_gtk_id) continue;
      const existing = grouped.get(r.target_gtk_id) ?? {
        teacherId: r.target_gtk_id,
        teacherName: r.target_gtk_name_snapshot || 'Guru',
        answersList: [] as Array<Record<string, unknown>>,
      };
      existing.answersList.push(r.answers ?? {});
      grouped.set(r.target_gtk_id, existing);
    }

    const items = Array.from(grouped.values())
      .map((entry) => {
        const count = entry.answersList.length;
        const allowed = canShowAggregatedSegment(count, kMin);

        if (!allowed) {
          return {
            teacherId: entry.teacherId,
            teacherName: entry.teacherName,
            raterCount: count,
            kAnonymityHidden: true,
            overallAvg: null,
            aspectAverages: null,
            quality: null,
            feedbacks: [] as string[],
          };
        }

        const aspectAverages: Record<string, number | null> = {};
        const allScores: number[] = [];

        for (const code of PEER_CODES) {
          const vals = entry.answersList
            .map((a) => a[code])
            .filter((v): v is number => typeof v === 'number');
          aspectAverages[code] = avg(vals);
          allScores.push(...vals);
        }

        const overallAvg = avg(allScores);
        const feedbacks = entry.answersList
          .map((a) => (typeof a['G-P06'] === 'string' ? a['G-P06'].trim() : ''))
          .filter((t) => t.length > 0);

        return {
          teacherId: entry.teacherId,
          teacherName: entry.teacherName,
          raterCount: count,
          kAnonymityHidden: false,
          overallAvg,
          aspectAverages,
          quality:
            overallAvg !== null ? classifySurveyQualityScore(overallAvg) : null,
          feedbacks,
        };
      })
      .sort((a, b) => (b.overallAvg ?? -1) - (a.overallAvg ?? -1));

    return NextResponse.json({
      configured: true,
      kAnonymityThreshold: kMin,
      items,
    });
  } catch (err) {
    return apiErrorResponse(
      err,
      'Gagal memuat laporan rekan sejawat.',
      500,
      'GET /api/survei/reports/peer-gtk'
    );
  }
}
