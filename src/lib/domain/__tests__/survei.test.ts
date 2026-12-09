import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  PERMISSIONS,
  canAccessPortalPath,
  hasRolePermission,
} from '../../auth/rbac';
import {
  buildSafeExportFilename,
  sanitizeExcelCell,
} from '../survei-export';
import {
  SURVEY_PERIOD_SLUG_REGEX,
  buildSurveyAnonymousGroupId,
  buildSurveyRespondentToken,
  buildSurveySubjectTargetKey,
  calculateRequiredSurveyItemCount,
  calculateSubjectSamplingQuota,
  canShowAggregatedSegment,
  checkSurveyTextClientQuality,
  classifySurveyGtkCategory,
  classifySurveyQualityScore,
  classifySurveyQualityStatus,
  computeTextNonAlphaRatio,
  computeTextSimilarity,
  convertReverseCodedScore,
  createSurveyQcStartToken,
  detectPatternedResponse,
  detectStraightLining,
  evaluateCrossItemStraightLining,
  evaluateModuleQualityControl,
  evaluateSurveyPeriodScheduleTransition,
  evaluateSurveyReportAccessGate,
  filterSurveyQuestionsForRespondent,
  isEligiblePeerReviewTarget,
  selectBalancedSubjectsForStudent,
  shouldTriggerGlobalExclusion,
  validateSurveyModuleAnswers,
  validateSurveyPeriodStatusTransition,
  verifySurveyQcStartToken,
  type SurveySubjectCandidate,
} from '../survei';

const TEST_PEPPER = 'test-pepper-super-rahasia-minimal-32-karakter-123456';

describe('Domain: Survei Evaluasi 360° (survei.ts)', () => {
  it('menghitung kuota sampling mapel 50%+1 dengan pembulatan FLOOR (default) dan CEIL', () => {
    assert.equal(calculateSubjectSamplingQuota(14, 'FLOOR'), 8);
    assert.equal(calculateSubjectSamplingQuota(15, 'FLOOR'), 8);
    assert.equal(calculateSubjectSamplingQuota(15, 'CEIL'), 9);
    assert.equal(calculateSubjectSamplingQuota(1, 'FLOOR'), 1);
    assert.equal(calculateSubjectSamplingQuota(0, 'FLOOR'), 0);
  });

  it('memilih mapel secara seimbang (memprioritaskan count terkecil) dan deterministik', () => {
    const candidates: SurveySubjectCandidate[] = [
      { subjectId: 's1', subjectName: 'Matematika', teacherId: 't1', teacherName: 'Pak Budi' },
      { subjectId: 's2', subjectName: 'IPA', teacherId: 't2', teacherName: 'Bu Sari' },
      { subjectId: 's3', subjectName: 'IPS', teacherId: 't3', teacherName: 'Pak Andi' },
      { subjectId: 's4', subjectName: 'Bahasa Indonesia', teacherId: 't4', teacherName: 'Bu Lina' },
      { subjectId: 's5', subjectName: 'Fiqih', teacherId: 't5', teacherName: 'Pak Hasan' },
    ];

    const existingCounts: Record<string, number> = {
      [buildSurveySubjectTargetKey('s1', 't1')]: 10,
      [buildSurveySubjectTargetKey('s2', 't2')]: 10,
      [buildSurveySubjectTargetKey('s3', 't3')]: 1,
      [buildSurveySubjectTargetKey('s4', 't4')]: 0,
      [buildSurveySubjectTargetKey('s5', 't5')]: 2,
    };

    const selected1 = selectBalancedSubjectsForStudent({
      periodId: 'period-1',
      studentId: 'student-1',
      candidates,
      existingCounts,
      rounding: 'FLOOR',
    });

    const selected2 = selectBalancedSubjectsForStudent({
      periodId: 'period-1',
      studentId: 'student-1',
      candidates,
      existingCounts,
      rounding: 'FLOOR',
    });

    assert.equal(selected1.length, 3);
    assert.deepEqual(
      selected1.map((s) => s.subjectId),
      ['s4', 's3', 's5']
    );
    assert.deepEqual(selected1, selected2);
  });

  it('mengklasifikasikan GTK sesuai aturan peran rangkap (Guru+Tendik, Tendik Murni, Kepala Lembaga)', () => {
    assert.equal(
      classifySurveyGtkCategory({
        staffType: 'GURU',
        roles: ['GURU', 'OPERATOR', 'BENDAHARA'],
        hasActiveTeachingSchedule: true,
      }),
      'GURU'
    );
    assert.equal(
      classifySurveyGtkCategory({
        staffType: 'TATA_USAHA',
        roles: ['STAF_TU'],
        hasActiveTeachingSchedule: true,
      }),
      'GURU'
    );
    assert.equal(
      classifySurveyGtkCategory({
        staffType: 'TATA_USAHA',
        roles: ['STAF_TU', 'OPERATOR'],
        hasActiveTeachingSchedule: false,
      }),
      'TENDIK'
    );
    assert.equal(
      classifySurveyGtkCategory({
        staffType: 'GURU',
        roles: ['GURU', 'KEPALA_LEMBAGA'],
        hasActiveTeachingSchedule: true,
      }),
      'KEPALA_LEMBAGA'
    );

    assert.equal(isEligiblePeerReviewTarget('GURU'), true);
    assert.equal(isEligiblePeerReviewTarget('TENDIK'), false);
    assert.equal(isEligiblePeerReviewTarget('KEPALA_LEMBAGA'), false);
  });

  it('menyaring butir [Guru] untuk Tendik dan butir kepemimpinan untuk Kepala Lembaga (Opsi A)', () => {
    const sampleQuestions = [
      { code: 'G-U01', guru_only: false, exclude_for_headmaster: false, is_active: true },
      { code: 'G-U02', guru_only: true, exclude_for_headmaster: false, is_active: true },
      { code: 'G-U21', guru_only: false, exclude_for_headmaster: true, is_active: true },
      { code: 'G-R03', guru_only: false, exclude_for_headmaster: true, is_active: true },
    ];

    assert.deepEqual(
      filterSurveyQuestionsForRespondent(sampleQuestions, {
        respondentGroup: 'GTK',
        gtkCategory: 'GURU',
      }).map((q) => q.code),
      ['G-U01', 'G-U02', 'G-U21', 'G-R03']
    );
    assert.deepEqual(
      filterSurveyQuestionsForRespondent(sampleQuestions, {
        respondentGroup: 'GTK',
        gtkCategory: 'TENDIK',
      }).map((q) => q.code),
      ['G-U01', 'G-U21', 'G-R03']
    );
    assert.deepEqual(
      filterSurveyQuestionsForRespondent(sampleQuestions, {
        respondentGroup: 'GTK',
        gtkCategory: 'KEPALA_LEMBAGA',
      }).map((q) => q.code),
      ['G-U01', 'G-U02']
    );
  });

  it('menghitung jumlah item wajib tuntas dengan akurat untuk Siswa, GTK, dan Orang Tua', () => {
    assert.equal(
      calculateRequiredSurveyItemCount({
        respondentGroup: 'SISWA',
        assignedSubjectCount: 8,
      }),
      11
    );
    assert.equal(
      calculateRequiredSurveyItemCount({
        respondentGroup: 'GTK',
        gtkCategory: 'TENDIK',
        targetPeerTeacherCount: 10,
      }),
      2
    );
    assert.equal(
      calculateRequiredSurveyItemCount({
        respondentGroup: 'GTK',
        gtkCategory: 'GURU',
        targetPeerTeacherCount: 10,
      }),
      12
    );
    assert.equal(
      calculateRequiredSurveyItemCount({
        respondentGroup: 'ORANG_TUA',
      }),
      2
    );
  });

  it('memvalidasi skala Likert 1-4 (mengecualikan AC/RC dari numericAvg) dan kualitas teks Lapis 4', () => {
    const questions = [
      { code: 'S-U01', question_type: 'LIKERT_4' as const, is_required: true, min_chars: 0, item_role: 'STANDARD' as const },
      { code: 'S-U02', question_type: 'LIKERT_4' as const, is_required: true, min_chars: 0, item_role: 'STANDARD' as const },
      { code: 'S-AC01', question_type: 'LIKERT_4' as const, is_required: true, min_chars: 0, item_role: 'ATTENTION_CHECK' as const },
      { code: 'S-RC01', question_type: 'LIKERT_4' as const, is_required: true, min_chars: 0, item_role: 'REVERSE_CODED' as const },
      { code: 'S-M07', question_type: 'TEXT' as const, is_required: true, min_chars: 10, item_role: 'STANDARD' as const },
    ];

    const validResult = validateSurveyModuleAnswers(questions, {
      'S-U01': 4,
      'S-U02': 3,
      'S-AC01': 2, // Tidak masuk numericAvg
      'S-RC01': 1, // Tidak masuk numericAvg
      'S-M07': 'Penjelasan guru sangat jelas dan mudah dipahami.',
    });
    assert.equal(validResult.valid, true);
    assert.equal(validResult.numericAvg, 3.5);

    // Lapis 4 client checks: pengulangan >= 4, kata < 3, huruf unik < 6
    assert.equal(checkSurveyTextClientQuality('bagusssss sekali ini').ok, false);
    assert.equal(checkSurveyTextClientQuality('bagus sekali').ok, false); // < 3 kata
    assert.equal(checkSurveyTextClientQuality('aba bab aba bab').ok, false); // < 6 huruf unik
    assert.equal(checkSurveyTextClientQuality('Pembelajaran sangat menyenangkan sekali').ok, true);
  });

  it('menghasilkan token HMAC terpisah antara respondent_token dan anonymous_group_id', () => {
    const respToken = buildSurveyRespondentToken('p1', 'GTK', 'entity-1', TEST_PEPPER);
    const anonGroup = buildSurveyAnonymousGroupId('p1', 'GTK', 'entity-1', TEST_PEPPER);
    const ortuToken = buildSurveyRespondentToken('p1', 'ORANG_TUA', 'entity-1', TEST_PEPPER);

    assert.equal(respToken.length, 64);
    assert.equal(anonGroup.length, 64);
    assert.notEqual(respToken, anonGroup);
    assert.notEqual(respToken, ortuToken);
  });

  it('mengklasifikasikan mutu skor 1-4 dan K-anonymity sesuai standar dokumen', () => {
    assert.equal(classifySurveyQualityScore(3.26).category, 'SANGAT_BAIK');
    assert.equal(classifySurveyQualityScore(3.25).category, 'BAIK');
    assert.equal(classifySurveyQualityScore(2.51).category, 'BAIK');
    assert.equal(classifySurveyQualityScore(2.5).category, 'PERLU_PERBAIKAN');
    assert.equal(classifySurveyQualityScore(1.76).category, 'PERLU_PERBAIKAN');
    assert.equal(classifySurveyQualityScore(1.75).category, 'KRITIS');

    assert.equal(canShowAggregatedSegment(4, 5), false);
    assert.equal(canShowAggregatedSegment(5, 5), true);
  });

  it('menerapkan gerbang blokir sementara nilai/rapor untuk Portal Siswa dan Portal Orang Tua', () => {
    assert.equal(
      evaluateSurveyReportAccessGate({
        isPeriodOpen: true,
        requireCompletionForReport: true,
        viewerGroup: 'SISWA',
        isStudentCompleted: false,
        isParentCompleted: false,
      }).blocked,
      true
    );
    assert.equal(
      evaluateSurveyReportAccessGate({
        isPeriodOpen: true,
        requireCompletionForReport: true,
        viewerGroup: 'SISWA',
        isStudentCompleted: true,
        isParentCompleted: false,
      }).blocked,
      false
    );
    assert.equal(
      evaluateSurveyReportAccessGate({
        isPeriodOpen: true,
        requireCompletionForReport: true,
        viewerGroup: 'ORANG_TUA',
        isStudentCompleted: true,
        isParentCompleted: false,
      }).blocked,
      true
    );
    assert.equal(
      evaluateSurveyReportAccessGate({
        isPeriodOpen: true,
        requireCompletionForReport: true,
        viewerGroup: 'ORANG_TUA',
        isStudentCompleted: true,
        isParentCompleted: true,
      }).blocked,
      false
    );
  });
});

describe('Domain: Quality Control Engine 4-Lapis (survei.ts)', () => {
  it('menerbitkan dan memverifikasi qc_start_token HMAC anti-manipulasi jam perangkat', () => {
    const startMs = 1_700_000_000_000;
    const token = createSurveyQcStartToken({
      periodId: 'p1',
      moduleCode: 'SISWA_UMUM',
      targetKey: 'GENERAL',
      startedAtMs: startMs,
      pepper: TEST_PEPPER,
    });

    const verified = verifySurveyQcStartToken(token, {
      periodId: 'p1',
      moduleCode: 'SISWA_UMUM',
      targetKey: 'GENERAL',
      pepper: TEST_PEPPER,
      nowMs: startMs + 42_000,
    });
    assert.equal(verified.valid, true);
    assert.equal(verified.durationSeconds, 42);

    // Konteks modul berbeda ditolak
    const wrongContext = verifySurveyQcStartToken(token, {
      periodId: 'p1',
      moduleCode: 'SISWA_RUTIN',
      targetKey: 'GENERAL',
      pepper: TEST_PEPPER,
      nowMs: startMs + 42_000,
    });
    assert.equal(wrongContext.valid, false);

    // Token dimanipulasi ditolak
    const tampered = verifySurveyQcStartToken(`${token}x`, {
      periodId: 'p1',
      moduleCode: 'SISWA_UMUM',
      targetKey: 'GENERAL',
      pepper: TEST_PEPPER,
      nowMs: startMs + 42_000,
    });
    assert.equal(tampered.valid, false);
  });

  it('mendeteksi Straight-Lining, Patterned Response (>=12 butir), dan Cross-Item Straight-Lining', () => {
    assert.equal(detectStraightLining([4, 4, 4, 4]), true);
    assert.equal(detectStraightLining([4, 4, 3, 4]), false);

    // Pola 1-2-3-4 berulang & zig-zag 3-4-3-4 (12 butir)
    assert.equal(detectPatternedResponse([1, 2, 3, 4, 1, 2, 3, 4, 1, 2, 3, 4]), true);
    assert.equal(detectPatternedResponse([3, 4, 3, 4, 3, 4, 3, 4, 3, 4, 3, 4]), true);
    // Kurang dari 12 butir tidak memicu patterned response
    assert.equal(detectPatternedResponse([3, 4, 3, 4, 3, 4]), false);
    // Jawaban wajar bervariasi
    assert.equal(detectPatternedResponse([3, 4, 3, 3, 4, 2, 3, 4, 4, 3, 3, 4]), false);

    // Anti-false positive lintas mapel/rekan
    assert.equal(
      evaluateCrossItemStraightLining([
        [4, 4, 4, 4, 4, 4],
        [4, 4, 4, 4, 4, 4],
      ]),
      true
    );
    assert.equal(
      evaluateCrossItemStraightLining([
        [4, 4, 4, 4, 4, 4],
        [3, 4, 4, 3, 4, 4],
      ]),
      false
    );
  });

  it('mengevaluasi 4 Lapis QC: Attention Check, Reverse-Coded, Speeding, Text Duplicate & Penalty Status', () => {
    assert.equal(convertReverseCodedScore(4), 1);
    assert.equal(convertReverseCodedScore(1), 4);
    assert.equal(classifySurveyQualityStatus(40), 'VALID');
    assert.equal(classifySurveyQualityStatus(50), 'SUSPECT');
    assert.equal(classifySurveyQualityStatus(89), 'SUSPECT');
    assert.equal(classifySurveyQualityStatus(90), 'EXCLUDED');

    const modul1Questions = [
      { code: 'S-U06', question_type: 'LIKERT_4' as const, item_role: 'STANDARD' as const },
      { code: 'S-U12', question_type: 'LIKERT_4' as const, item_role: 'STANDARD' as const },
      { code: 'S-AC01', question_type: 'LIKERT_4' as const, item_role: 'ATTENTION_CHECK' as const, expected_answer: 2 },
      { code: 'S-RC01', question_type: 'LIKERT_4' as const, item_role: 'REVERSE_CODED' as const, reverse_pair_code: 'S-U12' },
      { code: 'S-RC02', question_type: 'LIKERT_4' as const, item_role: 'REVERSE_CODED' as const, reverse_pair_code: 'S-U06' },
    ];

    // 1) Hanya STRAIGHT_LINING (+40) dengan waktu wajar, AC lulus, RC konsisten -> tetap VALID
    const honestStraight = evaluateModuleQualityControl({
      moduleCode: 'SISWA_UMUM',
      questions: modul1Questions,
      sanitizedAnswers: {
        'S-U06': 4,
        'S-U12': 4,
        'S-AC01': 2,
        'S-RC01': 1, // konsisten (5-1=4)
        'S-RC02': 1, // konsisten (5-1=4)
      },
      durationSeconds: 60,
    });
    assert.deepEqual(honestStraight.flags, ['STRAIGHT_LINING']);
    assert.equal(honestStraight.penaltyScore, 40);
    assert.equal(honestStraight.qualityStatus, 'VALID');
    assert.equal(honestStraight.attentionCheckPassed, true);

    // 2) SPEEDING (+50) + STRAIGHT_LINING (+40) + FAILED_ATTENTION_CHECK (+100) + INCONSISTENT_PAIR (+50) -> EXCLUDED (240)
    const badSubmit = evaluateModuleQualityControl({
      moduleCode: 'SISWA_UMUM',
      questions: modul1Questions,
      sanitizedAnswers: {
        'S-U06': 4,
        'S-U12': 4,
        'S-AC01': 4, // gagal (seharusnya 2)
        'S-RC01': 4, // kontradiktif (5-4=1, selisih 3)
        'S-RC02': 4, // kontradiktif (5-4=1, selisih 3)
      },
      durationSeconds: 20, // < 35 detik
    });
    assert.equal(badSubmit.attentionCheckPassed, false);
    assert.equal(badSubmit.penaltyScore, 240);
    assert.equal(badSubmit.qualityStatus, 'EXCLUDED');
    assert.ok(badSubmit.flags.includes('SPEEDING'));
    assert.ok(badSubmit.flags.includes('STRAIGHT_LINING'));
    assert.ok(badSubmit.flags.includes('FAILED_ATTENTION_CHECK'));
    assert.ok(badSubmit.flags.includes('INCONSISTENT_PAIR'));

    // 3) Anti-false positive: SISWA_MAPEL 6 butir semua 4 dengan waktu normal -> VALID (0 penalti)
    const mapelQuestions = Array.from({ length: 6 }, (_, i) => ({
      code: `S-M0${i + 1}`,
      question_type: 'LIKERT_4' as const,
      item_role: 'STANDARD' as const,
    }));
    const mapelPerfect = evaluateModuleQualityControl({
      moduleCode: 'SISWA_MAPEL',
      questions: mapelQuestions,
      sanitizedAnswers: {
        'S-M01': 4, 'S-M02': 4, 'S-M03': 4, 'S-M04': 4, 'S-M05': 4, 'S-M06': 4,
      },
      durationSeconds: 18,
    });
    assert.deepEqual(mapelPerfect.flags, []);
    assert.equal(mapelPerfect.qualityStatus, 'VALID');

    // 4) Lapis 4 silent flags: TEXT_DUPLICATE + TEXT_GIBBERISH (non-alpha > 40%)
    const refleksiQuestions = [
      { code: 'S-R02', question_type: 'TEXT' as const, item_role: 'STANDARD' as const },
      { code: 'S-R03', question_type: 'TEXT' as const, item_role: 'STANDARD' as const },
    ];
    const dupText = evaluateModuleQualityControl({
      moduleCode: 'SISWA_REFLEKSI',
      questions: refleksiQuestions,
      sanitizedAnswers: {
        'S-R02': 'Saya ingin belajar lebih giat lagi 123456789012345678901234567890',
        'S-R03': 'Saya ingin belajar lebih giat lagi 123456789012345678901234567890',
      },
      durationSeconds: 40,
    });
    assert.ok(computeTextSimilarity('Saya ingin belajar giat', 'Saya ingin belajar giat') >= 0.9);
    assert.ok(computeTextNonAlphaRatio('abc 1234567890') > 0.4);
    assert.ok(dupText.flags.includes('TEXT_DUPLICATE'));
    assert.ok(dupText.flags.includes('TEXT_GIBBERISH'));
    assert.equal(dupText.penaltyScore, 60);
    assert.equal(dupText.qualityStatus, 'SUSPECT');
  });

  it('memicu Eksklusi Global hanya jika gagal Attention Check DAN SPEEDING > 50% modul', () => {
    assert.equal(
      shouldTriggerGlobalExclusion([
        ['FAILED_ATTENTION_CHECK', 'SPEEDING'],
        ['SPEEDING'],
        [],
      ]),
      true // 2/3 > 50%
    );
    assert.equal(
      shouldTriggerGlobalExclusion([
        ['FAILED_ATTENTION_CHECK', 'SPEEDING'],
        [],
      ]),
      false // 1/2 = 50% (tidak lebih dari 50%)
    );
    assert.equal(
      shouldTriggerGlobalExclusion([
        ['SPEEDING'],
        ['SPEEDING'],
      ]),
      false // tidak gagal attention check
    );
  });
});

describe('RBAC: Hak Akses Modul Survei Evaluasi 360° (rbac.ts)', () => {
  it('membatasi akses skor rekan sejawat dan QC review hanya untuk SUPERADMIN, OPERATOR, dan KEPALA_LEMBAGA', () => {
    assert.equal(hasRolePermission(['KEPALA_LEMBAGA'], PERMISSIONS.SURVEI_REPORT_PEER_SENSITIVE), true);
    assert.equal(hasRolePermission(['OPERATOR'], PERMISSIONS.SURVEI_REPORT_PEER_SENSITIVE), true);
    assert.equal(hasRolePermission(['SUPERADMIN'], PERMISSIONS.SURVEI_REPORT_PEER_SENSITIVE), true);
    assert.equal(hasRolePermission(['WAKA_KURIKULUM'], PERMISSIONS.SURVEI_REPORT_PEER_SENSITIVE), false);
    assert.equal(hasRolePermission(['GURU'], PERMISSIONS.SURVEI_QC_REVIEW), false);
  });

  it('memvalidasi akses rute portal survei untuk Admin, Wali Kelas, Siswa, GTK, dan Orang Tua', () => {
    assert.equal(canAccessPortalPath('/portal/survei/manajemen', ['OPERATOR']), true);
    assert.equal(canAccessPortalPath('/portal/survei/manajemen', ['WALI_KELAS']), false);
    assert.equal(canAccessPortalPath('/portal/survei/monitoring', ['WALI_KELAS']), true);
    assert.equal(canAccessPortalPath('/portal/survei/laporan', ['WAKA_HUMAS']), true);
    assert.equal(canAccessPortalPath('/portal/survei/laporan', ['GURU']), false);

    assert.equal(canAccessPortalPath('/portal/siswa/survei', ['SISWA']), true);
    assert.equal(canAccessPortalPath('/portal/siswa/survei', ['SUPERADMIN']), true);
    assert.equal(canAccessPortalPath('/portal/siswa/survei', ['GURU']), false);
    assert.equal(canAccessPortalPath('/portal/orang-tua/survei', ['ORANG_TUA']), true);
    assert.equal(canAccessPortalPath('/portal/orang-tua/survei', ['SUPERADMIN']), true);
    assert.equal(canAccessPortalPath('/portal/orang-tua/survei', ['ALUMNI']), false);
    assert.equal(canAccessPortalPath('/portal/gtk/survei', ['GURU']), true);
    assert.equal(canAccessPortalPath('/portal/gtk/survei', ['STAF_TU']), true);
    assert.equal(canAccessPortalPath('/portal/gtk/survei', ['SUPERADMIN']), true);
    assert.equal(canAccessPortalPath('/portal/gtk/survei', ['SISWA']), false);
  });

  it('memisahkan cakupan penuh monitoring dari akses terbatas Wali Kelas (SURVEI_MONITOR_FULL_SCOPE)', () => {
    assert.equal(hasRolePermission(['STAF_TU'], PERMISSIONS.SURVEI_MONITOR_FULL_SCOPE), true);
    assert.equal(hasRolePermission(['WAKA_HUMAS'], PERMISSIONS.SURVEI_MONITOR_FULL_SCOPE), true);
    assert.equal(hasRolePermission(['WALI_KELAS'], PERMISSIONS.SURVEI_MONITOR_FULL_SCOPE), false);
    assert.equal(hasRolePermission(['WALI_KELAS'], PERMISSIONS.SURVEI_MONITOR_PARTICIPATION), true);
    assert.equal(hasRolePermission(['GURU'], PERMISSIONS.SURVEI_MONITOR_PARTICIPATION), false);
  });
});

describe('Domain: Otomatisasi Jadwal Periode Survei (survei.ts)', () => {
  const tStart = '2026-12-01T08:00:00.000Z';
  const tEnd = '2026-12-10T16:00:00.000Z';

  it('mengaktifkan DRAFT menjadi OPEN saat masuk starts_at dan menutup OPEN menjadi CLOSED saat lewat ends_at', () => {
    // Sebelum mulai -> tetap DRAFT
    assert.equal(
      evaluateSurveyPeriodScheduleTransition({
        status: 'DRAFT',
        startsAt: tStart,
        endsAt: tEnd,
        nowMs: Date.parse('2026-12-01T07:59:59.000Z'),
      }),
      null
    );

    // Tepat masuk waktu mulai -> otomatis OPEN
    assert.equal(
      evaluateSurveyPeriodScheduleTransition({
        status: 'DRAFT',
        startsAt: tStart,
        endsAt: tEnd,
        nowMs: Date.parse('2026-12-01T08:00:00.000Z'),
      }),
      'OPEN'
    );

    // Ada periode lain yang sudah OPEN -> jangan buka otomatis
    assert.equal(
      evaluateSurveyPeriodScheduleTransition({
        status: 'DRAFT',
        startsAt: tStart,
        endsAt: tEnd,
        nowMs: Date.parse('2026-12-02T08:00:00.000Z'),
        hasOtherOpenPeriod: true,
      }),
      null
    );

    // DRAFT yang sudah lewat ends_at -> tidak boleh dibuka
    assert.equal(
      evaluateSurveyPeriodScheduleTransition({
        status: 'DRAFT',
        startsAt: tStart,
        endsAt: tEnd,
        nowMs: Date.parse('2026-12-11T00:00:00.000Z'),
      }),
      null
    );

    // OPEN sebelum ends_at -> tetap OPEN
    assert.equal(
      evaluateSurveyPeriodScheduleTransition({
        status: 'OPEN',
        startsAt: tStart,
        endsAt: tEnd,
        nowMs: Date.parse('2026-12-10T15:59:59.000Z'),
      }),
      null
    );

    // OPEN melewati ends_at -> otomatis CLOSED
    assert.equal(
      evaluateSurveyPeriodScheduleTransition({
        status: 'OPEN',
        startsAt: tStart,
        endsAt: tEnd,
        nowMs: Date.parse('2026-12-10T16:00:00.000Z'),
      }),
      'CLOSED'
    );

    // CLOSED & ARCHIVED tidak pernah dibuka kembali otomatis (kontrol manual tetap dihormati)
    assert.equal(
      evaluateSurveyPeriodScheduleTransition({
        status: 'CLOSED',
        startsAt: tStart,
        endsAt: tEnd,
        nowMs: Date.parse('2026-12-05T10:00:00.000Z'),
      }),
      null
    );
    assert.equal(
      evaluateSurveyPeriodScheduleTransition({
        status: 'ARCHIVED',
        startsAt: tStart,
        endsAt: tEnd,
        nowMs: Date.parse('2026-12-05T10:00:00.000Z'),
      }),
      null
    );
  });

  it('memvalidasi format slug periode dan aturan transisi status manajemen periode', () => {
    assert.equal(SURVEY_PERIOD_SLUG_REGEX.test('evaluasi-2026-2027-ganjil'), true);
    assert.equal(SURVEY_PERIOD_SLUG_REGEX.test('evaluasi--ganjil'), false);
    assert.equal(SURVEY_PERIOD_SLUG_REGEX.test('-abc'), false);
    assert.equal(SURVEY_PERIOD_SLUG_REGEX.test('ABC'), false);
    assert.equal(SURVEY_PERIOD_SLUG_REGEX.test('a b'), false);

    const nowMs = Date.parse('2026-12-05T10:00:00.000Z');
    const futureEnd = '2026-12-10T16:00:00.000Z';
    const pastEnd = '2026-12-01T16:00:00.000Z';

    assert.deepEqual(
      validateSurveyPeriodStatusTransition({
        currentStatus: 'DRAFT',
        nextStatus: 'OPEN',
        effectiveEndsAt: futureEnd,
        nowMs,
      }),
      { ok: true }
    );
    assert.deepEqual(
      validateSurveyPeriodStatusTransition({
        currentStatus: 'OPEN',
        nextStatus: 'CLOSED',
        effectiveEndsAt: futureEnd,
        nowMs,
      }),
      { ok: true }
    );
    assert.deepEqual(
      validateSurveyPeriodStatusTransition({
        currentStatus: 'CLOSED',
        nextStatus: 'ARCHIVED',
        effectiveEndsAt: futureEnd,
        nowMs,
      }),
      { ok: true }
    );
    assert.deepEqual(
      validateSurveyPeriodStatusTransition({
        currentStatus: 'CLOSED',
        nextStatus: 'OPEN',
        effectiveEndsAt: futureEnd,
        nowMs,
      }),
      { ok: true }
    );
    assert.deepEqual(
      validateSurveyPeriodStatusTransition({
        currentStatus: 'ARCHIVED',
        nextStatus: 'ARCHIVED',
        effectiveEndsAt: pastEnd,
        nowMs,
      }),
      { ok: true }
    );

    // ARCHIVED bersifat permanen
    assert.equal(
      validateSurveyPeriodStatusTransition({
        currentStatus: 'ARCHIVED',
        nextStatus: 'OPEN',
        effectiveEndsAt: futureEnd,
        nowMs,
      }).ok,
      false
    );

    // OPEN tidak boleh langsung diarsipkan sebelum CLOSED
    assert.equal(
      validateSurveyPeriodStatusTransition({
        currentStatus: 'OPEN',
        nextStatus: 'ARCHIVED',
        effectiveEndsAt: futureEnd,
        nowMs,
      }).ok,
      false
    );

    // Tidak bisa kembali ke DRAFT jika sudah ada jawaban masuk
    assert.equal(
      validateSurveyPeriodStatusTransition({
        currentStatus: 'CLOSED',
        nextStatus: 'DRAFT',
        effectiveEndsAt: futureEnd,
        hasResponses: true,
        nowMs,
      }).ok,
      false
    );
    assert.equal(
      validateSurveyPeriodStatusTransition({
        currentStatus: 'CLOSED',
        nextStatus: 'DRAFT',
        effectiveEndsAt: futureEnd,
        hasResponses: false,
        nowMs,
      }).ok,
      true
    );

    // Tidak bisa membuka periode jika ends_at sudah terlewati
    const expiredOpen = validateSurveyPeriodStatusTransition({
      currentStatus: 'DRAFT',
      nextStatus: 'OPEN',
      effectiveEndsAt: pastEnd,
      nowMs,
    });
    assert.equal(expiredOpen.ok, false);
    if (!expiredOpen.ok) {
      assert.equal(expiredOpen.status, 400);
    }
  });
});

describe('Domain: Ekspor Laporan Survei Aman (survei-export.ts)', () => {
  it('menetralkan sel formula injection pada ekspor Excel dan membentuk nama file aman', () => {
    assert.equal(sanitizeExcelCell('=SUM(A1:A2)'), "'=SUM(A1:A2)");
    assert.equal(sanitizeExcelCell('+1+1'), "'+1+1");
    assert.equal(sanitizeExcelCell('-cmd'), "'-cmd");
    assert.equal(sanitizeExcelCell('@SUM(1,1)'), "'@SUM(1,1)");
    assert.equal(sanitizeExcelCell('\t=HYPERLINK("x")'), "'\t=HYPERLINK(\"x\")");
    assert.equal(sanitizeExcelCell('Normal text'), 'Normal text');
    assert.equal(sanitizeExcelCell(3.75), 3.75);

    assert.equal(
      buildSafeExportFilename('Survei Evaluasi Ganjil 2026/2027!', 'clean', 'xlsx'),
      'laporan-survei-survei-evaluasi-ganjil-2026-2027-clean.xlsx'
    );
    assert.equal(
      buildSafeExportFilename('---', 'raw', 'pdf'),
      'laporan-survei-periode-raw.pdf'
    );
  });
});
