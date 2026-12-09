import { NextRequest, NextResponse } from 'next/server';
import { PERMISSIONS, requireApiRoles } from '@/lib/auth/api-guard';
import { hasAnyRole } from '@/lib/auth/session';
import { apiErrorResponse } from '@/lib/security/api-error';
import {
  canShowAggregatedSegment,
  classifySurveyQualityScore,
  type SurveyQuestionItem,
} from '@/lib/domain/survei';
import {
  createSurveySupabaseAdminClient,
  diagnoseSurveySupabaseKey,
} from '@/lib/supabase/survey-admin';
import {
  fetchAllSupabaseRows,
  syncSurveyPeriodSchedules,
  UUID_REGEX,
} from '@/lib/survei/server-service';

function avgNumbers(values: number[]): number | null {
  if (values.length === 0) return null;
  return Number(
    (values.reduce((s, v) => s + v, 0) / values.length).toFixed(2)
  );
}

function extractCodesAvg(
  rows: Array<{ answers: Record<string, unknown> }>,
  codes: readonly string[]
): { avg: number | null; responseCount: number } {
  const vals: number[] = [];
  let rowHits = 0;
  for (const row of rows) {
    let hit = false;
    for (const code of codes) {
      const v = row.answers?.[code];
      if (typeof v === 'number' && v >= 1 && v <= 4) {
        vals.push(v);
        hit = true;
      }
    }
    if (hit) rowHits++;
  }
  return { avg: avgNumbers(vals), responseCount: rowHits };
}

/**
 * GET /api/survei/reports/summary?periodId=<uuid>&mode=clean|raw
 * Menyajikan Ringkasan Mutu, Data Health Summary, Pemisahan Kegiatan Rutin Mingguan,
 * Triangulasi Sarpras & Layanan Administrasi, serta Evaluasi Mapel (dengan K-Anonymity).
 */
export async function GET(request: NextRequest) {
  const { session, errorResponse } = await requireApiRoles(
    PERMISSIONS.SURVEI_REPORT_VIEW
  );
  if (errorResponse) return errorResponse;

  const canViewPeerSensitive = hasAnyRole(
    session,
    PERMISSIONS.SURVEI_REPORT_PEER_SENSITIVE
  );
  const canReviewQc = hasAnyRole(session, PERMISSIONS.SURVEI_QC_REVIEW);

  const keyDiag = diagnoseSurveySupabaseKey();
  if (!keyDiag.ok) {
    return NextResponse.json({
      configured: false,
      configError: keyDiag.message,
      periods: [],
      selectedPeriod: null,
      canViewPeerSensitive,
      canReviewQc,
    });
  }

  try {
    const surveyDb = createSurveySupabaseAdminClient();
    await syncSurveyPeriodSchedules(surveyDb);
    const mode =
      request.nextUrl.searchParams.get('mode') === 'raw' ? 'raw' : 'clean';

    const { data: periodsData, error: periodsErr } = await surveyDb
      .from('survey_periods')
      .select(
        'id, academic_year_label, semester, title, status, min_respondents_k_anonymity'
      )
      .order('created_at', { ascending: false });

    if (periodsErr) {
      return apiErrorResponse(
        periodsErr,
        'Gagal memuat daftar periode survei.',
        503,
        'GET /api/survei/reports/summary'
      );
    }

    const periods = periodsData ?? [];
    const rawPeriodId = request.nextUrl.searchParams.get('periodId');
    const reqPeriodId =
      rawPeriodId && UUID_REGEX.test(rawPeriodId) ? rawPeriodId : null;
    const selectedPeriod =
      (reqPeriodId ? periods.find((p) => p.id === reqPeriodId) : null) ??
      periods.find((p) => p.status === 'OPEN') ??
      periods[0] ??
      null;

    if (!selectedPeriod) {
      return NextResponse.json({
        configured: true,
        periods: [],
        selectedPeriod: null,
        mode,
        canViewPeerSensitive,
        canReviewQc,
      });
    }

    type SummaryResponseRow = {
      id: string;
      respondent_group: 'SISWA' | 'GTK' | 'ORANG_TUA';
      module_code: string;
      target_subject_id: string | null;
      target_subject_name_snapshot: string | null;
      target_gtk_id: string | null;
      target_gtk_name_snapshot: string | null;
      answers: Record<string, unknown>;
      numeric_avg: number | string | null;
      quality_status: 'VALID' | 'SUSPECT' | 'EXCLUDED';
    };
    type SummaryCompletionRow = {
      respondent_group: 'SISWA' | 'GTK' | 'ORANG_TUA';
      status: 'PROGRES' | 'TUNTAS';
    };

    const [bankRes, responsesRes, completionsRes] = await Promise.all([
      surveyDb
        .from('survey_question_bank')
        .select('code, respondent_group, module_code, dimension, question_type, item_role')
        .eq('is_active', true),
      fetchAllSupabaseRows<SummaryResponseRow>((from, to) =>
        surveyDb
          .from('survey_responses')
          .select(
            'id, respondent_group, module_code, target_subject_id, target_subject_name_snapshot, target_gtk_id, target_gtk_name_snapshot, answers, numeric_avg, quality_status'
          )
          .eq('period_id', selectedPeriod.id)
          .order('id', { ascending: true })
          .range(from, to)
      ),
      fetchAllSupabaseRows<SummaryCompletionRow>((from, to) =>
        surveyDb
          .from('survey_completion_status')
          .select('respondent_group, status')
          .eq('period_id', selectedPeriod.id)
          .order('id', { ascending: true })
          .range(from, to)
      ),
    ]);

    if (bankRes.error || responsesRes.error || completionsRes.error) {
      return apiErrorResponse(
        bankRes.error ?? responsesRes.error ?? completionsRes.error,
        'Gagal memuat data laporan dari DB Survei.',
        503,
        'GET /api/survei/reports/summary (queries)'
      );
    }

    const allResponses = responsesRes.data;

    const bank = (bankRes.data ?? []) as Array<
      Pick<
        SurveyQuestionItem,
        | 'code'
        | 'respondent_group'
        | 'module_code'
        | 'dimension'
        | 'question_type'
        | 'item_role'
      >
    >;

    // 1. Data Health Summary (Selalu dihitung dari seluruh data masuk)
    const totalResponses = allResponses.length;
    const validCount = allResponses.filter((r) => r.quality_status === 'VALID').length;
    const suspectCount = allResponses.filter((r) => r.quality_status === 'SUSPECT').length;
    const excludedCount = allResponses.filter((r) => r.quality_status === 'EXCLUDED').length;

    const completionCounts = { siswaTuntas: 0, gtkTuntas: 0, ortuTuntas: 0 };
    for (const c of completionsRes.data) {
      if (c.status === 'TUNTAS') {
        if (c.respondent_group === 'SISWA') completionCounts.siswaTuntas++;
        else if (c.respondent_group === 'GTK') completionCounts.gtkTuntas++;
        else if (c.respondent_group === 'ORANG_TUA') completionCounts.ortuTuntas++;
      }
    }

    // 2. Terapkan filter mode ('clean' = hanya VALID, 'raw' = semua)
    const filtered =
      mode === 'clean'
        ? allResponses.filter((r) => r.quality_status === 'VALID')
        : allResponses;

    // 3. Indeks Mutu Keseluruhan (mendukung numeric PostgreSQL baik number maupun string)
    const allAvgs = filtered
      .map((r) => {
        if (r.numeric_avg === null || r.numeric_avg === undefined) return null;
        const n = Number(r.numeric_avg);
        return Number.isFinite(n) ? n : null;
      })
      .filter((v): v is number => v !== null);
    const overallAvg = avgNumbers(allAvgs);

    // 4. Skor per Dimensi (Modul 1 per kelompok responden, hanya butir STANDARD)
    const standardQuestions = bank.filter(
      (q) =>
        q.question_type === 'LIKERT_4' &&
        (q.item_role ?? 'STANDARD') === 'STANDARD' &&
        (q.module_code === 'SISWA_UMUM' ||
          q.module_code === 'GTK_UMUM' ||
          q.module_code === 'ORTU_UMUM')
    );

    const dimensionGroups = new Map<
      string,
      { respondentGroup: string; dimension: string; codes: string[] }
    >();
    for (const q of standardQuestions) {
      const key = `${q.respondent_group}::${q.dimension}`;
      const existing = dimensionGroups.get(key) ?? {
        respondentGroup: q.respondent_group,
        dimension: q.dimension,
        codes: [],
      };
      existing.codes.push(q.code);
      dimensionGroups.set(key, existing);
    }

    const dimensionScores = Array.from(dimensionGroups.values()).map((grp) => {
      const groupRows = filtered.filter(
        (r) =>
          r.respondent_group === grp.respondentGroup &&
          (r.module_code === 'SISWA_UMUM' ||
            r.module_code === 'GTK_UMUM' ||
            r.module_code === 'ORTU_UMUM')
      );
      const { avg, responseCount } = extractCodesAvg(groupRows, grp.codes);
      return {
        respondentGroup: grp.respondentGroup,
        dimension: grp.dimension,
        avg,
        responseCount,
        quality: avg !== null ? classifySurveyQualityScore(avg) : null,
      };
    });

    // 5. Pemisahan Skor Kegiatan Rutin Mingguan (Upacara Senin, Rohis Jumat, Senam Sabtu)
    const rutinRows = filtered.filter((r) => r.module_code === 'SISWA_RUTIN');
    const upacara = extractCodesAvg(rutinRows, ['S-K01', 'S-K02', 'S-K03', 'S-K04']);
    const rohis = extractCodesAvg(rutinRows, ['S-K05', 'S-K06', 'S-K07', 'S-K08']);
    const senam = extractCodesAvg(rutinRows, ['S-K09', 'S-K10', 'S-K11', 'S-K12']);
    const weeklySuggestions = rutinRows
      .map((r) => (typeof r.answers?.['S-K13'] === 'string' ? r.answers['S-K13'].trim() : ''))
      .filter((t) => t.length > 0);

    const weeklyActivities = {
      upacaraSenin: {
        ...upacara,
        quality: upacara.avg !== null ? classifySurveyQualityScore(upacara.avg) : null,
      },
      rohisJumat: {
        ...rohis,
        quality: rohis.avg !== null ? classifySurveyQualityScore(rohis.avg) : null,
      },
      senamSabtu: {
        ...senam,
        quality: senam.avg !== null ? classifySurveyQualityScore(senam.avg) : null,
      },
      suggestions: weeklySuggestions,
    };

    // 6. Triangulasi Lintas Responden (Sarpras & Layanan Administrasi/TU)
    const siswaUmumRows = filtered.filter((r) => r.module_code === 'SISWA_UMUM');
    const gtkUmumRows = filtered.filter((r) => r.module_code === 'GTK_UMUM');
    const ortuUmumRows = filtered.filter((r) => r.module_code === 'ORTU_UMUM');

    const triangulation = {
      sarpras: {
        siswa: extractCodesAvg(siswaUmumRows, [
          'S-U06', 'S-U07', 'S-U08', 'S-U09', 'S-U10', 'S-U11',
        ]),
        gtk: extractCodesAvg(gtkUmumRows, [
          'G-U11', 'G-U12', 'G-U13', 'G-U14', 'G-U15',
        ]),
        orangTua: extractCodesAvg(ortuUmumRows, ['OT-U14']),
      },
      administrasi: {
        siswa: extractCodesAvg(siswaUmumRows, ['S-U01']),
        orangTua: extractCodesAvg(ortuUmumRows, [
          'OT-U05', 'OT-U06', 'OT-U07', 'OT-U08',
        ]),
        gtk: extractCodesAvg(gtkUmumRows, [
          'G-U06', 'G-U07', 'G-U08', 'G-U09', 'G-U10',
        ]),
      },
    };

    // 7. Evaluasi Mapel Rombel (dengan K-Anonymity)
    const kMin = selectedPeriod.min_respondents_k_anonymity ?? 5;
    const mapelMap = new Map<
      string,
      {
        subjectId: string;
        subjectName: string;
        teacherId: string;
        teacherName: string;
        rows: Array<{ answers: Record<string, unknown> }>;
      }
    >();

    for (const r of filtered) {
      if (r.module_code !== 'SISWA_MAPEL' || !r.target_subject_id || !r.target_gtk_id) {
        continue;
      }
      const key = `${r.target_subject_id}::${r.target_gtk_id}`;
      const existing = mapelMap.get(key) ?? {
        subjectId: r.target_subject_id,
        subjectName: r.target_subject_name_snapshot || 'Mapel',
        teacherId: r.target_gtk_id,
        teacherName: r.target_gtk_name_snapshot || 'Guru',
        rows: [],
      };
      existing.rows.push(r);
      mapelMap.set(key, existing);
    }

    const subjectEvaluations = Array.from(mapelMap.values())
      .map((entry) => {
        const count = entry.rows.length;
        const allowed = canShowAggregatedSegment(count, kMin);
        const score = allowed
          ? extractCodesAvg(entry.rows, [
              'S-M01', 'S-M02', 'S-M03', 'S-M04', 'S-M05', 'S-M06',
            ]).avg
          : null;
        const suggestions = allowed
          ? entry.rows
              .map((r) =>
                typeof r.answers?.['S-M07'] === 'string'
                  ? r.answers['S-M07'].trim()
                  : ''
              )
              .filter((t) => t.length > 0)
          : [];
        return {
          subjectId: entry.subjectId,
          subjectName: entry.subjectName,
          teacherId: entry.teacherId,
          teacherName: entry.teacherName,
          respondentCount: count,
          kAnonymityHidden: !allowed,
          avgScore: score,
          quality: score !== null ? classifySurveyQualityScore(score) : null,
          suggestions,
        };
      })
      .sort((a, b) => (b.avgScore ?? -1) - (a.avgScore ?? -1));

    return NextResponse.json({
      configured: true,
      periods,
      selectedPeriod,
      mode,
      canViewPeerSensitive,
      canReviewQc,
      dataHealth: {
        totalResponses,
        validCount,
        suspectCount,
        excludedCount,
        validPct:
          totalResponses > 0
            ? Number(((validCount / totalResponses) * 100).toFixed(1))
            : 0,
        suspectPct:
          totalResponses > 0
            ? Number(((suspectCount / totalResponses) * 100).toFixed(1))
            : 0,
        excludedPct:
          totalResponses > 0
            ? Number(((excludedCount / totalResponses) * 100).toFixed(1))
            : 0,
        completionCounts,
      },
      overallQuality: {
        avgScore: overallAvg,
        meta: overallAvg !== null ? classifySurveyQualityScore(overallAvg) : null,
        filteredResponseCount: filtered.length,
      },
      dimensionScores,
      weeklyActivities,
      triangulation,
      subjectEvaluations,
    });
  } catch (err) {
    return apiErrorResponse(
      err,
      'Gagal memuat ringkasan laporan survei.',
      500,
      'GET /api/survei/reports/summary'
    );
  }
}
