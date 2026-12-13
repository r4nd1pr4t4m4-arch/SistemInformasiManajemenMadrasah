import test from 'node:test';
import assert from 'node:assert/strict';
import {
  advanceSectionEarly,
  buildAttemptSnapshot,
  buildInitialSectionState,
  calculatePerTypeTotalDurationMinutes,
  canPerformEarlyAction,
  computeResumeTrimMs,
  computeUnlockExtensionMs,
  evaluateExamQuotaCompleteness,
  formatClozeHtmlForDisplay,
  formatClozePlainTextForDisplay,
  getEarlyActionThresholdSeconds,
  gradeQuestionAnswer,
  isSameScopeParallelExamCopy,
  normalizeCbtTypeQuotas,
  parseBatchQuestionsText,
  shiftSectionStateDeadlines,
  shouldNumberClozeMarkers,
  splitClozeHtmlSegments,
  syncSectionStateWithWallClock,
  validateMasterBankImportQuota,
  validatePerTypeDurations,
  validateQuestionAgainstQuotas,
} from '../cbt';
import {
  decryptCbtSecret,
  encryptCbtSecret,
  formatCbtUsernameFromNisn,
  generateCbtPassword10,
  generateExamPin,
  hashCbtPassword,
  parseCbtQrLoginToken,
  signCbtExamGateToken,
  signCbtQrLoginToken,
  signCbtStudentSession,
  toPublicCbtStudent,
  verifyCbtExamGateToken,
  verifyCbtPassword,
  verifyCbtQrLoginToken,
  verifyCbtStudentSessionToken,
} from '../../cbt/crypto';
import { canAccessPortalPath, hasRolePermission, PERMISSIONS } from '../../auth/rbac';
import { CBT_EXAM_THEMES, getStudentExamTheme } from '../../cbt/exam-theme';
import {
  validatePgkSelection,
  validateStudentTextQuality,
} from '../../cbt/answer-quality';
import { renderLatexInHtml } from '../../cbt/latex-render';
import {
  formatLatexForPdfFallback,
  hasLatexExpression,
} from '../../cbt/latex-pdf';
import {
  prepareRichTextHtmlForEditor,
  prepareRichTextHtmlForRender,
  sanitizeRichTextHtml,
} from '../../security/rich-text';
import {
  annotateArabicInHtml,
  hasArabicText,
  isPredominantlyArabic,
} from '../../text/arabic';
import {
  countInlineMediaInHtml,
  extractInlineMediaFromHtml,
  resolveCbtMediaUrl,
} from '../../cbt/media-url';
import { collectQuestionMediaForPdf } from '../../cbt/pdf-media-helper';
import {
  detectTrueMimeFromBytes,
  extractFilenameFromContentDisposition,
  isMimeAllowedForProfile,
  resolveDetectedMediaMime,
} from '../../storage/media-mime';
import {
  canExposeCbtExamPin,
  getCbtExamStatusMeta,
  getCbtInputPeriodStatus,
  isValidUuid,
} from '../../cbt/dashboard-helpers';
import {
  canStudentOpenExamAction,
  computeStudentExamCounts,
  filterStudentExams,
  formatStudentExamWindow,
  formatStudentHeaderSubtitle,
  getCbtStudentStatusMeta,
  resolveCbtDashboardErrorMessage,
  resolveEffectiveStudentExamStatus,
  shouldRequireMobileLandscapeGate,
  validateExamPinInput,
  type CbtStudentExamItem,
} from '../../cbt/student-dashboard-helpers';
import {
  buildSafeAttemptResultHref,
  classifyStudentGrade,
  computeStudentGradesSummary,
  extractFinishedStudentExams,
  filterAndSortStudentGrades,
  formatStudentScore,
  formatSubmittedTimestamp,
  isEssayGradingPending,
  paginateGradeItems,
} from '../../cbt/student-grades-helpers';
import {
  computeParticipantStats,
  pruneSelectedStudentIds,
  validateParticipantUpsertInput,
} from '../../cbt/participants-helpers';
import {
  matchesExamStatusFilter,
  validateExamItemFormInput,
  validateRemedialFormInput,
  validateScheduleFormInput,
} from '../../cbt/exams-helpers';
import {
  filterBankSoalQuestions,
  isValidBankSoalUuid,
  paginateItems,
  parseExcelQuestionRows,
  sanitizePgKeysAfterOptionRemoval,
  validateManualQuestionPayload,
  type BankSoalQuestionRow,
} from '../../cbt/bank-soal-helpers';
import {
  canDeleteMediaAsset,
  CBT_MEDIA_MAX_AUDIO_BYTES,
  CBT_MEDIA_MAX_IMAGE_BYTES,
  computeMediaFolderStats,
  filterMediaAssetsByScope,
  formatMediaBytes,
  isUnsafeSvgContent,
  validateClientMediaFile,
  type CbtMediaAssetRow,
} from '../../cbt/media-helpers';
import {
  canBroadcastToAllExams,
  canExecuteMonitoringActions,
  computeAvailableRooms,
  computeMonitorCounts,
  filterMonitorRows,
  groupRowsIntoSeatMap,
  pruneSelectedMonitorIds,
  validateBroadcastPayload,
  type MonitorRow,
} from '../../cbt/monitoring-helpers';
import {
  areAllEssayQuestionsGraded,
  filterAttemptResults,
  formatStudentAnswerSummary,
  isSafeCanvasImageUrl,
  validateEssayScoreEntry,
  type AttemptResultRow,
} from '../../cbt/nilai-helpers';
import {
  classifyDifficultyLabel,
  classifyItemRecommendation,
  computeAnalysisOverview,
  computeDistractorEffectiveness,
  filterAnalysisQuestionItems,
  filterStudentReports,
  type AnalysisData,
} from '../../cbt/analisis-helpers';
import {
  CBT_LAST_USERNAME_STORAGE_KEY,
  escapeCbtLikePattern,
  extractCbtQrPayload,
  formatLockoutCountdown,
  isValidBrandingLogoUrl,
  isValidCbtQrTokenSyntax,
  looksLikeStaffEmail,
  normalizeCbtBranding,
  normalizeCbtLoginUsername,
  resolveCbtLoginErrorMessage,
  resolveSafeCbtRedirectPath,
  safeReadLastCbtUsername,
  safeWriteLastCbtUsername,
  validateCbtLoginFormInput,
} from '../../cbt/login-helpers';
import {
  DEFAULT_CBT_CONFIG_FORM,
  escapeCsvCellSafe,
  mapConfigRowToFormState,
  parseLogsPaginationParams,
  sanitizeLogsSearchQuery,
  validateCbtConfigFormInput,
} from '../../cbt/pengaturan-helpers';
import {
  buildExamLoginRedirectUrl,
  computeExamProgress,
  filterNavigatorIndices,
  formatTimer,
  getPartialAnswerIssue,
  getQuestionPgkIssue,
  getShortEssaysInScope,
  isQuestionAnswered,
  isValidCanvasDataUrl,
  readOfflineQueue,
  resolveAttemptApiError,
  shouldDropOfflineQueueItem,
  shouldTriggerFiveMinuteWarning,
  writeOfflineQueue,
  type ExamQuestion,
} from '../../cbt/exam-runner-helpers';
import {
  buildResultLoginRedirectUrl,
  computeResultItemsSummary,
  filterResultItems,
  formatReviewKeyPlain,
  formatStudentAnswerPlain,
  getResultOutcomeBadge,
  orderQuestionsForAttempt,
  paginateResultItems,
  resolveStudentResultApiError,
  type StudentResultItem,
} from '../../cbt/student-result-helpers';
import {
  buildPreviewBackHref,
  buildPreviewPortalLoginRedirectUrl,
  computePreviewSimulationSummary,
  resolvePreviewApiError,
  type PreviewQuestion,
} from '../../cbt/exam-preview-helpers';

test('parseBatchQuestionsText parses all 6 question types and reports invalid blocks', () => {
  const input = `[PG]
Berapa 2 + 2?
A. 3
B. 4
C. 5
KUNCI: B
BOBOT: 2
---
[PGK]
Bilangan genap:
A. 2
B. 3
C. 4
KUNCI: A, C
BOBOT: 3
---
[BS]
Cek pernyataan:
- Bumi bulat | B
- Api dingin | S
BOBOT: 2
---
[JODOH]
Pasangkan:
ID => Jakarta
JP => Tokyo
BOBOT: 4
---
[ISIAN]
Ibu kota Jateng?
KUNCI: Semarang | Kota Semarang
BOBOT: 2
---
[ESAI]
Jelaskan fotosintesis!
RUBRIK: Cahaya + klorofil
MINCHAR: 25
BOBOT: 5
---
[PG]
Soal tanpa kunci
A. Satu
B. Dua`;

  const res = parseBatchQuestionsText(input);
  assert.equal(res.valid.length, 6);
  assert.equal(res.errors.length, 1);
  assert.equal(res.valid[0].question_type, 'PG');
  assert.equal(res.valid[1].question_type, 'PG_KOMPLEKS');
  assert.equal(res.valid[2].question_type, 'BENAR_SALAH');
  assert.equal(res.valid[3].question_type, 'MENJODOHKAN');
  assert.equal(res.valid[4].question_type, 'ISIAN_SINGKAT');
  assert.equal(res.valid[5].question_type, 'ESAI');
  assert.equal(res.valid[5].essay_min_chars, 25);
});

test('gradeQuestionAnswer scores PG, PGK, BS, MENJODOHKAN, ISIAN, and flags ESAI', () => {
  const pgOk = gradeQuestionAnswer({
    questionType: 'PG',
    weight: 2,
    answerKey: { correctOptionId: 'B' },
    studentAnswer: { selectedOptionId: 'b' },
  });
  assert.equal(pgOk.isCorrect, true);
  assert.equal(pgOk.scoreAwarded, 2);

  const pgkPartial = gradeQuestionAnswer({
    questionType: 'PG_KOMPLEKS',
    weight: 4,
    answerKey: { correctOptionIds: ['A', 'C'] },
    studentAnswer: { selectedOptionIds: ['A'] },
  });
  assert.equal(pgkPartial.isCorrect, false);
  assert.equal(pgkPartial.scoreAwarded, 2);

  const bsHalf = gradeQuestionAnswer({
    questionType: 'BENAR_SALAH',
    weight: 2,
    answerKey: { statements: { S1: true, S2: false } },
    studentAnswer: { statements: { S1: true, S2: true } },
  });
  assert.equal(bsHalf.scoreAwarded, 1);

  const jodohOk = gradeQuestionAnswer({
    questionType: 'MENJODOHKAN',
    weight: 3,
    answerKey: { pairs: { P1: 'Jakarta', P2: 'Tokyo' } },
    studentAnswer: { pairs: { P1: 'jakarta', P2: 'Tokyo' } },
  });
  assert.equal(jodohOk.isCorrect, true);
  assert.equal(jodohOk.scoreAwarded, 3);

  const isianOk = gradeQuestionAnswer({
    questionType: 'ISIAN_SINGKAT',
    weight: 2,
    answerKey: { acceptedAnswers: ['Semarang', 'Kota Semarang'] },
    studentAnswer: { text: '  semarang ' },
  });
  assert.equal(isianOk.isCorrect, true);
  assert.equal(isianOk.scoreAwarded, 2);

  const esai = gradeQuestionAnswer({
    questionType: 'ESAI',
    weight: 5,
    answerKey: {},
    studentAnswer: { text: 'Jawaban esai siswa' },
  });
  assert.equal(esai.needsManualGrading, true);
  assert.equal(esai.isCorrect, null);
});

test('CBT password hashing, AES-256-GCM encryption, and snapshot shuffle work reliably', () => {
  process.env.CBT_CREDENTIAL_ENCRYPTION_KEY =
    '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';

  const pwd = generateCbtPassword10();
  assert.equal(pwd.length, 10);
  const pin = generateExamPin(6);
  assert.match(pin, /^\d{6}$/);

  const hashed = hashCbtPassword(pwd);
  assert.equal(verifyCbtPassword(pwd, hashed), true);
  assert.equal(verifyCbtPassword('WRONGG', hashed), false);

  const enc = encryptCbtSecret(pwd);
  assert.ok(enc.startsWith('gcm$'));
  assert.equal(decryptCbtSecret(enc), pwd);

  const snap = buildAttemptSnapshot(
    [
      { id: 'q1', question_type: 'PG', options_json: [{ id: 'A' }, { id: 'B' }, { id: 'C' }] },
      { id: 'q2', question_type: 'ESAI', options_json: [] },
    ],
    { shuffleQuestions: true, shuffleOptions: true }
  );
  assert.equal(snap.questionOrder.length, 2);
  assert.equal(snap.optionOrders.q1.length, 3);
});

test('RBAC allows appropriate roles to access /portal/cbt/* and blocks SISWA', () => {
  assert.equal(canAccessPortalPath('/portal/cbt', ['SUPERADMIN']), true);
  assert.equal(canAccessPortalPath('/portal/cbt/peserta', ['OPERATOR']), true);
  assert.equal(canAccessPortalPath('/portal/cbt/peserta', ['GURU']), false);
  assert.equal(canAccessPortalPath('/portal/cbt/bank-soal', ['GURU']), true);
  assert.equal(canAccessPortalPath('/portal/cbt/monitoring', ['GURU']), true);
  assert.equal(canAccessPortalPath('/portal/cbt', ['SISWA']), false);
});

test('buildAttemptSnapshot shuffles within each type while strictly preserving PG -> PGK -> BS -> JODOH -> ISIAN -> ESAI order', () => {
  const questions = [
    { id: 'esai-1', question_type: 'ESAI' as const, options_json: [] },
    { id: 'isian-1', question_type: 'ISIAN_SINGKAT' as const, options_json: [] },
    { id: 'pg-1', question_type: 'PG' as const, options_json: [{ id: 'A' }, { id: 'B' }] },
    { id: 'jodoh-1', question_type: 'MENJODOHKAN' as const, options_json: [] },
    { id: 'bs-1', question_type: 'BENAR_SALAH' as const, options_json: [] },
    { id: 'pgk-1', question_type: 'PG_KOMPLEKS' as const, options_json: [{ id: 'A' }, { id: 'B' }] },
    { id: 'pg-2', question_type: 'PG' as const, options_json: [{ id: 'A' }, { id: 'B' }] },
    { id: 'esai-2', question_type: 'ESAI' as const, options_json: [] },
  ];

  for (let i = 0; i < 10; i += 1) {
    const snap = buildAttemptSnapshot(questions, { shuffleQuestions: true, shuffleOptions: true });
    const typesInOrder = snap.questionOrder.map(
      (id) => questions.find((q) => q.id === id)!.question_type
    );
    assert.deepEqual(typesInOrder, [
      'PG',
      'PG',
      'PG_KOMPLEKS',
      'BENAR_SALAH',
      'MENJODOHKAN',
      'ISIAN_SINGKAT',
      'ESAI',
      'ESAI',
    ]);
  }
});

test('validateQuestionAgainstQuotas strictly enforces max questions, PG options, BS statements, and Menjodohkan pairs/distractors', () => {
  const quotas = normalizeCbtTypeQuotas({
    PG: { enabled: true, max: 2, optionCount: 4, defaultWeight: 2 },
    PG_KOMPLEKS: { enabled: true, max: 5, optionCount: 4, defaultWeight: 3 },
    BENAR_SALAH: { enabled: true, max: 5, minStatements: 2, maxStatements: 3, defaultWeight: 2 },
    MENJODOHKAN: { enabled: true, max: 5, minPairs: 2, maxPairs: 3, minDistractors: 1, defaultWeight: 3 },
  });

  // Max soal PG = 2
  assert.ok(
    validateQuestionAgainstQuotas({
      questionType: 'PG',
      optionsJson: [{ id: 'A' }, { id: 'B' }],
      typeQuotas: quotas,
      existingCountForType: 2,
      addingCount: 1,
    })
  );

  // Max opsi PG = 4 -> 5 opsi harus ditolak
  assert.ok(
    validateQuestionAgainstQuotas({
      questionType: 'PG',
      optionsJson: [{ id: 'A' }, { id: 'B' }, { id: 'C' }, { id: 'D' }, { id: 'E' }],
      typeQuotas: quotas,
      existingCountForType: 0,
      addingCount: 1,
    })
  );

  // Benar/Salah: 1 pernyataan ditolak, 4 pernyataan ditolak, 2 pernyataan lolos
  assert.ok(
    validateQuestionAgainstQuotas({
      questionType: 'BENAR_SALAH',
      optionsJson: [{ id: 'S1' }],
      typeQuotas: quotas,
    })
  );
  assert.ok(
    validateQuestionAgainstQuotas({
      questionType: 'BENAR_SALAH',
      optionsJson: [{ id: 'S1' }, { id: 'S2' }, { id: 'S3' }, { id: 'S4' }],
      typeQuotas: quotas,
    })
  );
  assert.equal(
    validateQuestionAgainstQuotas({
      questionType: 'BENAR_SALAH',
      optionsJson: [{ id: 'S1' }, { id: 'S2' }],
      typeQuotas: quotas,
    }),
    null
  );

  // Menjodohkan: tanpa pengecoh ditolak (minDistractors = 1), dengan 1 pengecoh lolos
  assert.ok(
    validateQuestionAgainstQuotas({
      questionType: 'MENJODOHKAN',
      optionsJson: [
        { id: 'P1', left: 'A', right: '1' },
        { id: 'P2', left: 'B', right: '2' },
      ],
      typeQuotas: quotas,
    })
  );
  assert.equal(
    validateQuestionAgainstQuotas({
      questionType: 'MENJODOHKAN',
      optionsJson: [
        { id: 'P1', left: 'A', right: '1' },
        { id: 'P2', left: 'B', right: '2' },
        { id: 'D1', left: '', right: '3', isDistractor: true },
      ],
      typeQuotas: quotas,
    }),
    null
  );
});

test('parseBatchQuestionsText supports PENGECOH on MENJODOHKAN and JAWABAN alias on ISIAN', () => {
  const res = parseBatchQuestionsText(`[JODOH]
Pasangkan negara:
ID => Jakarta
JP => Tokyo
PENGECOH: Seoul | Bangkok
---
[ISIAN]
Planet terbesar di tata surya adalah ...
JAWABAN: Jupiter ; Yupiter`);

  assert.equal(res.errors.length, 0);
  assert.equal(res.valid.length, 2);
  const jodohItems = res.valid[0].options_json as Array<{ isDistractor?: boolean; right: string }>;
  assert.equal(jodohItems.filter((i) => !i.isDistractor).length, 2);
  assert.equal(jodohItems.filter((i) => i.isDistractor).length, 2);
  assert.deepEqual(res.valid[1].answer_key_json.acceptedAnswers, ['Jupiter', 'Yupiter']);
});

test('getStudentExamTheme is deterministic per seed and distributes across distinct themes', () => {
  const a1 = getStudentExamTheme('student-001:exam-101');
  const a2 = getStudentExamTheme('student-001:exam-101');
  assert.equal(a1.id, a2.id);

  const uniqueThemes = new Set<string>();
  for (let i = 0; i < 40; i += 1) {
    uniqueThemes.add(getStudentExamTheme(`attempt-${i}:exam-101`).id);
  }
  assert.ok(uniqueThemes.size >= 5);
  assert.equal(CBT_EXAM_THEMES.length, 10);
});

test('Multiple Fill-in-the-Blanks / Cloze Test batch parsing & proportional partial grading work accurately', () => {
  const parsed = parseBatchQuestionsText(`[ISIAN]
Nama Ibu Kota Baru Indonesia, yakni ..... yang sekarang terletak di .....
KUNCI1: Nusantara | IKN
KUNCI2: Kalimantan Timur | Kaltim
BOBOT: 4`);

  assert.equal(parsed.errors.length, 0);
  assert.equal(parsed.valid.length, 1);
  const q = parsed.valid[0];
  assert.equal(q.question_type, 'ISIAN_SINGKAT');
  assert.ok(q.content_html.includes('{{1}}') && q.content_html.includes('{{2}}'));
  assert.equal((q.options_json as Array<{ id: string }>).length, 2);

  // Benar 1 dari 2 -> 50% dari bobot 4 = 2
  const half = gradeQuestionAnswer({
    questionType: 'ISIAN_SINGKAT',
    weight: 4,
    answerKey: q.answer_key_json,
    studentAnswer: { blanks: { B1: 'ikn', B2: 'Jawa Barat' } },
  });
  assert.equal(half.isCorrect, false);
  assert.equal(half.scoreAwarded, 2);

  // Benar 2 dari 2 -> 100% dari bobot 4 = 4
  const full = gradeQuestionAnswer({
    questionType: 'ISIAN_SINGKAT',
    weight: 4,
    answerKey: q.answer_key_json,
    studentAnswer: { blanks: { B1: 'Nusantara', B2: 'kalimantan timur' } },
  });
  assert.equal(full.isCorrect, true);
  assert.equal(full.scoreAwarded, 4);
});

test('validateStudentTextQuality accepts valid ID, EN, Arabic, Latin IPA/IPS, formulas, and acronyms while rejecting gibberish', () => {
  // Valid Bahasa Indonesia
  assert.equal(
    validateStudentTextQuality({
      text: 'Fotosintesis adalah proses pembuatan makanan oleh tumbuhan hijau dengan bantuan cahaya matahari.',
      questionType: 'ESAI',
      subjectName: 'IPA Terpadu',
    }).valid,
    true
  );

  // Valid Bahasa Inggris (termasuk kata dengan gugus konsonan seperti rhythm / strength / chlorophyll)
  assert.equal(
    validateStudentTextQuality({
      text: 'The rhythm and strength of the photosynthesis process produce oxygen.',
      questionType: 'ESAI',
      subjectName: 'Bahasa Inggris',
    }).valid,
    true
  );

  // Valid Bahasa Arab (dengan & tanpa harakat)
  assert.equal(
    validateStudentTextQuality({
      text: 'الْحَمْدُ لِلَّهِ رَبِّ الْعَالَمِينَ',
      questionType: 'ESAI',
      subjectName: 'Bahasa Arab',
    }).valid,
    true
  );

  // Valid Bahasa Latin (IPA/IPS) & rumus/singkatan
  assert.equal(
    validateStudentTextQuality({ text: 'Oryza sativa', questionType: 'ISIAN_SINGKAT', subjectName: 'IPA' }).valid,
    true
  );
  assert.equal(
    validateStudentTextQuality({ text: 'Homo sapiens', questionType: 'ISIAN_SINGKAT', subjectName: 'IPS' }).valid,
    true
  );
  assert.equal(
    validateStudentTextQuality({ text: 'H2O', questionType: 'ISIAN_SINGKAT', subjectName: 'IPA' }).valid,
    true
  );
  assert.equal(
    validateStudentTextQuality({ text: 'IKN', questionType: 'ISIAN_SINGKAT', subjectName: 'IPS' }).valid,
    true
  );
  assert.equal(
    validateStudentTextQuality({ text: '2x + 3y = 12', questionType: 'ISIAN_SINGKAT', subjectName: 'Matematika' }).valid,
    true
  );

  // Ditolak: keyboard smash, huruf berulang, simbol saja, placeholder, & pengulangan kata
  assert.equal(
    validateStudentTextQuality({ text: 'asdfghjkl', questionType: 'ISIAN_SINGKAT' }).valid,
    false
  );
  assert.equal(
    validateStudentTextQuality({ text: 'bcdfghjklm', questionType: 'ESAI' }).valid,
    false
  );
  assert.equal(
    validateStudentTextQuality({ text: 'aaaaaaaaa', questionType: 'ESAI' }).valid,
    false
  );
  assert.equal(
    validateStudentTextQuality({ text: '.....?!---', questionType: 'ISIAN_SINGKAT' }).valid,
    false
  );
  assert.equal(
    validateStudentTextQuality({ text: 'wkwkwkwk', questionType: 'ESAI' }).valid,
    false
  );
  assert.equal(
    validateStudentTextQuality({ text: 'tidak tahu', questionType: 'ESAI' }).valid,
    false
  );
  assert.equal(
    validateStudentTextQuality({ text: 'saya saya saya saya saya', questionType: 'ESAI' }).valid,
    false
  );
  assert.equal(
    validateStudentTextQuality({ text: 'بببببببب', questionType: 'ESAI', subjectName: 'Bahasa Arab' }).valid,
    false
  );
});

test('Master Bank 50% import quota & same-scope parallel exam 100% copy rules work accurately', () => {
  const quotas = normalizeCbtTypeQuotas({
    PG: { enabled: true, max: 40, optionCount: 4, defaultWeight: 2 },
    ESAI: { enabled: true, max: 5, defaultWeight: 5 },
  });

  // PG max 40 -> maks impor 50% = 20
  assert.equal(
    validateMasterBankImportQuota({
      questionType: 'PG',
      typeQuotas: quotas,
      existingImportedForType: 19,
      addingImportedCount: 1,
    }),
    null
  );
  assert.ok(
    validateMasterBankImportQuota({
      questionType: 'PG',
      typeQuotas: quotas,
      existingImportedForType: 20,
      addingImportedCount: 1,
    })
  );

  // ESAI max 5 -> floor(5 * 0.5) = 2
  assert.equal(
    validateMasterBankImportQuota({
      questionType: 'ESAI',
      typeQuotas: quotas,
      existingImportedForType: 1,
      addingImportedCount: 1,
    }),
    null
  );
  assert.ok(
    validateMasterBankImportQuota({
      questionType: 'ESAI',
      typeQuotas: quotas,
      existingImportedForType: 2,
      addingImportedCount: 1,
    })
  );

  // Salin paralel: tahun ajaran, semester, mapel, & tingkat kelas SAMA -> true (boleh 100%)
  assert.equal(
    isSameScopeParallelExamCopy({
      sourceAcademicYearId: 'yr-2026',
      targetAcademicYearId: 'yr-2026',
      sourceSemester: 'GANJIL',
      targetSemester: 'GANJIL',
      sourceSubjectId: 'subj-fikih',
      targetSubjectId: 'subj-fikih',
      sourceGradeLevels: ['VII'],
      targetGradeLevels: ['VII'],
    }),
    true
  );

  // Salin lintas semester -> false (dibatasi 50%)
  assert.equal(
    isSameScopeParallelExamCopy({
      sourceAcademicYearId: 'yr-2026',
      targetAcademicYearId: 'yr-2026',
      sourceSemester: 'GANJIL',
      targetSemester: 'GENAP',
      sourceSubjectId: 'subj-fikih',
      targetSubjectId: 'subj-fikih',
      sourceGradeLevels: ['VII'],
      targetGradeLevels: ['VII'],
    }),
    false
  );
});

test('renderLatexInHtml renders inline & display LaTeX via KaTeX without breaking currency', () => {
  const inline = renderLatexInHtml('<p>Hitung nilai $x^2 + 2x = 8$</p>');
  assert.ok(inline.includes('katex'));

  const display = renderLatexInHtml('<p>$$\\frac{a}{b} = c$$</p>');
  assert.ok(display.includes('katex-display'));

  const currency = renderLatexInHtml('<p>Harga buku $100 dan $250</p>');
  assert.equal(currency, '<p>Harga buku $100 dan $250</p>');

  // Angka tunggal dalam LaTeX ($1$, $0$, $3.14$) dan delimiter \(...\) wajib dirender KaTeX
  const singleNum = renderLatexInHtml('<p>Hasilnya adalah $1$ dan $3.14$ serta \\(x+1\\)</p>');
  assert.ok(singleNum.includes('katex'));
  assert.ok(!singleNum.includes('$1$'));
  assert.ok(!singleNum.includes('$3.14$'));
  assert.ok(!singleNum.includes('\\(x+1\\)'));

  // Regresi: prepareRichTextHtmlForEditor TIDAK boleh mengubah LaTeX menjadi HTML KaTeX
  const rawChemical = '<p>($O_2$) dengan karbon dioksida ($CO_2$)</p>';
  const forEditor = prepareRichTextHtmlForEditor(rawChemical, 'block');
  assert.equal(forEditor, rawChemical);
  assert.ok(!forEditor.includes('katex'));

  // Sedangkan prepareRichTextHtmlForRender tetap merender KaTeX untuk tampilan baca/ujian
  const forRender = prepareRichTextHtmlForRender(rawChemical, 'block');
  assert.ok(forRender.includes('katex'));

  // PDF LaTeX detector & WinAnsi fallback formatter
  assert.equal(hasLatexExpression('($O_2$) dengan ($CO_2$)'), true);
  assert.equal(hasLatexExpression('Hasilnya $1$'), true);
  assert.equal(hasLatexExpression('Harga buku $100 dan $250'), false);
  assert.equal(
    formatLatexForPdfFallback('Hitung $\\frac{1}{2} \\times 4$ dan ($O_2$) = $1$'),
    'Hitung (1/2) × 4 dan (O2) = 1'
  );
});

test('validatePgkSelection rejects single-option or all-options selections while allowing 2..(N-1)', () => {
  assert.equal(validatePgkSelection([], 4).valid, true);
  assert.equal(validatePgkSelection(['A'], 4).valid, false);
  assert.equal(validatePgkSelection(['A', 'B'], 4).valid, true);
  assert.equal(validatePgkSelection(['A', 'B', 'C'], 4).valid, true);
  assert.equal(validatePgkSelection(['A', 'B', 'C', 'D'], 4).valid, false);
});

test('buildAttemptSnapshot shuffles BENAR_SALAH statements and MENJODOHKAN left & right orders when enabled', () => {
  const sampleQs = [
    {
      id: 'q-bs',
      question_type: 'BENAR_SALAH' as const,
      options_json: [
        { id: 'S1', text: 'P1' },
        { id: 'S2', text: 'P2' },
        { id: 'S3', text: 'P3' },
        { id: 'S4', text: 'P4' },
      ],
    },
    {
      id: 'q-jodoh',
      question_type: 'MENJODOHKAN' as const,
      options_json: [
        { id: 'P1', left: 'L1', right: 'R1' },
        { id: 'P2', left: 'L2', right: 'R2' },
        { id: 'P3', left: 'L3', right: 'R3' },
        { id: 'D1', left: '', right: 'R4', isDistractor: true },
      ],
    },
  ];

  // Disabled -> optionOrders kosong untuk BS & Menjodohkan
  const noShuffle = buildAttemptSnapshot(sampleQs, {
    shuffleQuestions: false,
    shuffleOptions: false,
    shuffleTrueFalseStatements: false,
    shuffleMatchingPairs: false,
  });
  assert.equal(noShuffle.optionOrders['q-bs'], undefined);
  assert.equal(noShuffle.optionOrders['q-jodoh'], undefined);
  assert.equal(noShuffle.optionOrders['q-jodoh__right'], undefined);

  // Enabled -> optionOrders terisi lengkap dengan seluruh ID & distractor tetap terpisah di akhir kiri
  const withShuffle = buildAttemptSnapshot(sampleQs, {
    shuffleQuestions: false,
    shuffleOptions: false,
    shuffleTrueFalseStatements: true,
    shuffleMatchingPairs: true,
  });
  assert.equal(withShuffle.optionOrders['q-bs']?.length, 4);
  assert.deepEqual([...(withShuffle.optionOrders['q-bs'] || [])].sort(), ['S1', 'S2', 'S3', 'S4']);
  assert.equal(withShuffle.optionOrders['q-jodoh']?.length, 4);
  assert.equal(withShuffle.optionOrders['q-jodoh']?.[3], 'D1');
  assert.equal(withShuffle.optionOrders['q-jodoh__right']?.length, 4);
  assert.deepEqual(
    [...(withShuffle.optionOrders['q-jodoh__right'] || [])].sort(),
    ['D1', 'P1', 'P2', 'P3']
  );

  // Validasi tipe soal yang dinonaktifkan oleh Admin
  const disabledErr = validateQuestionAgainstQuotas({
    questionType: 'ESAI',
    optionsJson: [],
    typeQuotas: { ESAI: { enabled: false, max: 0, defaultWeight: 5 } },
    existingCountForType: 0,
    addingCount: 1,
  });
  assert.ok(disabledErr && disabledErr.includes('tidak diaktifkan'));
});

test('resolveCbtMediaUrl normalizes R2 keys, r2.dev URLs, and Google Drive share links while rejecting arbitrary external domains', () => {
  assert.equal(
    resolveCbtMediaUrl('cbt-images/2026/soal-1.png', 'IMAGE'),
    '/api/cbt/media/proxy?key=cbt-images%2F2026%2Fsoal-1.png'
  );
  assert.equal(
    resolveCbtMediaUrl('https://pub-123456.r2.dev/cbt-audio/listening-01.mp3', 'AUDIO'),
    '/api/cbt/media/proxy?key=cbt-audio%2Flistening-01.mp3'
  );
  assert.equal(
    resolveCbtMediaUrl('https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrStUvWxYz/view?usp=sharing', 'IMAGE'),
    '/api/cbt/media/proxy?url=https%3A%2F%2Fdrive.google.com%2Ffile%2Fd%2F1AbCdEfGhIjKlMnOpQrStUvWxYz%2Fview%3Fusp%3Dsharing&kind=image'
  );
  assert.equal(
    resolveCbtMediaUrl('https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrStUvWxYz/view', 'AUDIO'),
    '/api/cbt/media/proxy?url=https%3A%2F%2Fdrive.google.com%2Ffile%2Fd%2F1AbCdEfGhIjKlMnOpQrStUvWxYz%2Fview&kind=audio'
  );
  // External non-Google Drive URLs are now strictly rejected
  assert.equal(resolveCbtMediaUrl('https://example.org/assets/diagram.webp', 'IMAGE'), '');
  // Already-proxied URL stays idempotent
  assert.equal(
    resolveCbtMediaUrl('/api/cbt/media/proxy?key=cbt-images%2Fdiagram.png', 'IMAGE'),
    '/api/cbt/media/proxy?key=cbt-images%2Fdiagram.png'
  );
});

test('prepareRichTextHtmlForRender rewrites inline CBT img/audio URLs and collectQuestionMediaForPdf extracts all attachments', () => {
  const html =
    '<p>Perhatikan gambar:</p><img src="https://pub-abc.r2.dev/cbt-images/g1.png" alt="G1" /><audio src="https://drive.google.com/file/d/1AbCdEfGhIjKlMnOp/view"></audio>';
  const rendered = prepareRichTextHtmlForRender(html, 'block', { proxyExternalMedia: true });
  assert.ok(rendered.includes('/api/cbt/media/proxy?key=cbt-images%2Fg1.png'));
  assert.ok(rendered.includes('/api/cbt/media/proxy?url=https%3A%2F%2Fdrive.google.com'));

  const inline = extractInlineMediaFromHtml(html);
  assert.deepEqual(inline.imageUrls, ['https://pub-abc.r2.dev/cbt-images/g1.png']);
  assert.equal(inline.hasAudio, true);
  assert.equal(countInlineMediaInHtml(html), 2);
  assert.equal(
    countInlineMediaInHtml('<img src="a" /><img src="b" /><audio src="c"></audio><img src="d" /><audio src="e"></audio>'),
    5
  );

  const collected = collectQuestionMediaForPdf({
    question_type: 'PG',
    content_html: html,
    media_url: 'https://example.org/extra.jpg',
    audio_url: null,
    options_json: [
      { id: 'A', text: 'Opsi A', imageUrl: 'https://example.org/opt-a.png', audioUrl: null },
      { id: 'B', text: '<img src="https://example.org/opt-b.png" />', imageUrl: null, audioUrl: null },
    ],
  });
  assert.deepEqual(collected.stemImages, [
    'https://pub-abc.r2.dev/cbt-images/g1.png',
    'https://example.org/extra.jpg',
  ]);
  assert.equal(collected.hasStemAudio, true);
  assert.deepEqual(collected.itemImages, [
    { label: 'Opsi A', url: 'https://example.org/opt-a.png' },
    { label: 'Opsi B', url: 'https://example.org/opt-b.png' },
  ]);
});

test('detectTrueMimeFromBytes & isMimeAllowedForProfile accurately detect real file types and enforce per-module MIME whitelists', () => {
  // PNG magic bytes
  const pngBytes = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  assert.equal(detectTrueMimeFromBytes(pngBytes), 'image/png');
  assert.equal(isMimeAllowedForProfile('image/png', 'CBT_IMAGE'), true);
  assert.equal(isMimeAllowedForProfile('image/png', 'CMS_IMAGE'), true);

  // PDF magic bytes (%PDF-) — MUST be rejected by CBT_IMAGE & CMS_IMAGE even if Drive sends octet-stream
  const pdfBytes = Buffer.from('%PDF-1.7\n1 0 obj', 'ascii');
  const detectedPdf = resolveDetectedMediaMime({
    sampleBytes: pdfBytes,
    headerContentType: 'application/octet-stream',
    fileName: 'soal-uas.pdf',
  });
  assert.equal(detectedPdf, 'application/pdf');
  assert.equal(isMimeAllowedForProfile(detectedPdf, 'CBT_IMAGE'), false);
  assert.equal(isMimeAllowedForProfile(detectedPdf, 'CMS_IMAGE'), false);
  assert.equal(isMimeAllowedForProfile(detectedPdf, 'DOCUMENT_PDF'), true);

  // SVG — allowed in CBT_IMAGE, blocked in public CMS_IMAGE
  const svgBytes = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>', 'utf8');
  assert.equal(detectTrueMimeFromBytes(svgBytes), 'image/svg+xml');
  assert.equal(isMimeAllowedForProfile('image/svg+xml', 'CBT_IMAGE'), true);
  assert.equal(isMimeAllowedForProfile('image/svg+xml', 'CMS_IMAGE'), false);

  // MP3 (ID3 header) — allowed in CBT_AUDIO, blocked in CBT_IMAGE
  const mp3Bytes = Buffer.from('ID3\x03\x00\x00\x00\x00', 'binary');
  assert.equal(detectTrueMimeFromBytes(mp3Bytes), 'audio/mpeg');
  assert.equal(isMimeAllowedForProfile('audio/mpeg', 'CBT_AUDIO'), true);
  assert.equal(isMimeAllowedForProfile('audio/mpeg', 'CBT_IMAGE'), false);

  // Content-Disposition filename parser (standard & RFC 5987 UTF-8)
  assert.equal(
    extractFilenameFromContentDisposition('attachment; filename="diagram-sel.png"'),
    'diagram-sel.png'
  );
  assert.equal(
    extractFilenameFromContentDisposition("attachment; filename*=UTF-8''Soal%20Audio%201.mp3"),
    'Soal Audio 1.mp3'
  );
});

test('generateCbtPassword10 and formatCbtUsernameFromNisn enforce strict credential rules', () => {
  const allowedLetters = new Set('ABCDEFGHJKLMNPQRTUVWXYZ'.split(''));
  const allowedDigits = new Set('2346789'.split(''));
  const allowedSymbols = new Set('?!@#$*'.split(''));

  for (let i = 0; i < 100; i += 1) {
    const pwd = generateCbtPassword10();
    assert.equal(pwd.length, 10);
    let hasLetter = false;
    let hasDigit = false;
    for (let idx = 0; idx < 9; idx += 1) {
      const ch = pwd[idx];
      assert.equal(allowedSymbols.has(ch), false, `Symbol must not appear at index ${idx}: ${pwd}`);
      assert.equal(
        allowedLetters.has(ch) || allowedDigits.has(ch),
        true,
        `Unexpected char ${ch} at index ${idx}: ${pwd}`
      );
      if (allowedLetters.has(ch)) hasLetter = true;
      if (allowedDigits.has(ch)) hasDigit = true;
    }
    assert.equal(hasLetter, true, `Password missing uppercase letter: ${pwd}`);
    assert.equal(hasDigit, true, `Password missing digit: ${pwd}`);
    assert.equal(allowedSymbols.has(pwd[9]), true, `Index 9 must be symbol: ${pwd}`);
  }

  assert.equal(formatCbtUsernameFromNisn('0081234567'), 'S-0081234567');
  assert.equal(formatCbtUsernameFromNisn('  0081-234 567  '), 'S-0081234567');
  assert.equal(formatCbtUsernameFromNisn(''), null);
  assert.equal(formatCbtUsernameFromNisn(null), null);
});

test('normalizeCbtTypeQuotas enforces max >= 1 for enabled types, validates PER_TYPE durations, and checks quota completeness', () => {
  const quotas = normalizeCbtTypeQuotas({
    PG: { enabled: true, max: 0, durationMinutes: 15, defaultWeight: 2 },
    PG_KOMPLEKS: { enabled: false, max: 0, durationMinutes: 10, defaultWeight: 3 },
    BENAR_SALAH: { enabled: true, max: 3, durationMinutes: 10, defaultWeight: 2 },
    MENJODOHKAN: { enabled: false, max: 0, defaultWeight: 3 },
    ISIAN_SINGKAT: { enabled: false, max: 0, defaultWeight: 2 },
    ESAI: { enabled: false, max: 0, defaultWeight: 5 },
  });

  // PG enabled with raw max 0 falls back to default >= 1
  assert.ok(quotas.PG.max >= 1);
  assert.equal(quotas.PG_KOMPLEKS.enabled, false);
  assert.equal(quotas.PG_KOMPLEKS.max, 0);
  assert.equal(calculatePerTypeTotalDurationMinutes(quotas), 25);
  assert.equal(validatePerTypeDurations(quotas), null);

  // Duration < 2 minutes rejected
  assert.ok(
    validatePerTypeDurations({
      PG: { enabled: true, max: 5, durationMinutes: 1, defaultWeight: 2 },
      PG_KOMPLEKS: { enabled: false, max: 0, defaultWeight: 3 },
      BENAR_SALAH: { enabled: false, max: 0, defaultWeight: 2 },
      MENJODOHKAN: { enabled: false, max: 0, defaultWeight: 3 },
      ISIAN_SINGKAT: { enabled: false, max: 0, defaultWeight: 2 },
      ESAI: { enabled: false, max: 0, defaultWeight: 5 },
    })
  );

  // Completeness check
  const checkQuotas = normalizeCbtTypeQuotas({
    PG: { enabled: true, max: 2, durationMinutes: 10, defaultWeight: 2 },
    PG_KOMPLEKS: { enabled: false, max: 0, defaultWeight: 3 },
    BENAR_SALAH: { enabled: true, max: 1, durationMinutes: 10, defaultWeight: 2 },
    MENJODOHKAN: { enabled: false, max: 0, defaultWeight: 3 },
    ISIAN_SINGKAT: { enabled: false, max: 0, defaultWeight: 2 },
    ESAI: { enabled: false, max: 0, defaultWeight: 5 },
  });

  const incomplete = evaluateExamQuotaCompleteness({
    questions: [{ question_type: 'PG' }, { question_type: 'PG' }],
    typeQuotas: checkQuotas,
  });
  assert.equal(incomplete.isComplete, false);
  assert.equal(incomplete.shortages.length, 1);
  assert.equal(incomplete.shortages[0].type, 'BENAR_SALAH');

  const complete = evaluateExamQuotaCompleteness({
    questions: [
      { question_type: 'PG' },
      { question_type: 'PG' },
      { question_type: 'BENAR_SALAH' },
    ],
    typeQuotas: checkQuotas,
  });
  assert.equal(complete.isComplete, true);
  assert.equal(complete.shortages.length, 0);
});

test('PER_TYPE section timer state machine handles 1+10% threshold, exact carry-over, wall-clock expiry, and LOCKED/UNLOCK grace', () => {
  // Threshold verification: 10m -> 120s (2m), 15m -> 150s (2.5m), 20m -> 180s (3m)
  assert.equal(getEarlyActionThresholdSeconds(10), 120);
  assert.equal(getEarlyActionThresholdSeconds(15), 150);
  assert.equal(getEarlyActionThresholdSeconds(20), 180);
  assert.equal(canPerformEarlyAction(120, 10), false);
  assert.equal(canPerformEarlyAction(119, 10), true);

  const quotas = normalizeCbtTypeQuotas({
    PG: { enabled: true, max: 2, durationMinutes: 10, defaultWeight: 2 },
    PG_KOMPLEKS: { enabled: false, max: 0, defaultWeight: 3 },
    BENAR_SALAH: { enabled: true, max: 2, durationMinutes: 20, defaultWeight: 2 },
    MENJODOHKAN: { enabled: false, max: 0, defaultWeight: 3 },
    ISIAN_SINGKAT: { enabled: false, max: 0, defaultWeight: 2 },
    ESAI: { enabled: true, max: 1, durationMinutes: 15, defaultWeight: 5 },
  });

  const startMs = Date.UTC(2026, 11, 5, 1, 0, 0);
  // PG & BENAR_SALAH & ESAI present (PG_KOMPLEKS 0 -> skipped)
  const init = buildInitialSectionState({
    questions: [
      { question_type: 'PG' },
      { question_type: 'BENAR_SALAH' },
      { question_type: 'ESAI' },
    ],
    typeQuotas: quotas,
    startedAtMs: startMs,
  });
  assert.equal(init.state.sections.length, 3);
  assert.equal(init.totalDurationSeconds, (10 + 20 + 15) * 60);

  // Attempt early advance at 8m remaining (480s) -> rejected for 10m base (< 120s required)
  const tooEarly = advanceSectionEarly(init.state, startMs + 2 * 60 * 1000);
  assert.equal(tooEarly.ok, false);

  // Advance with 90s (1.5m) remaining on 10m PG -> carried over to 20m BENAR_SALAH => 21.5m effective
  const adv1 = advanceSectionEarly(init.state, startMs + (10 * 60 - 90) * 1000);
  assert.equal(adv1.ok, true);
  if (adv1.ok) {
    assert.equal(adv1.carryOverSeconds, 90);
    assert.equal(adv1.state.current_index, 1);
    assert.equal(adv1.state.sections[0].locked, true);
    const sec2 = adv1.state.sections[1];
    assert.equal(sec2.base_duration_seconds, 20 * 60);
    assert.equal(sec2.carry_over_seconds, 90);
    assert.equal(sec2.effective_duration_seconds, 20 * 60 + 90);

    // Threshold on sec2 MUST still use base_duration_seconds (20m -> 180s), NOT 21.5m (189s)!
    const sec2StartMs = new Date(sec2.started_at as string).getTime();
    const at185sLeft = sec2StartMs + (sec2.effective_duration_seconds - 185) * 1000;
    assert.equal(advanceSectionEarly(adv1.state, at185sLeft).ok, false);

    const at179sLeft = sec2StartMs + (sec2.effective_duration_seconds - 179) * 1000;
    const adv2 = advanceSectionEarly(adv1.state, at179sLeft);
    assert.equal(adv2.ok, true);
    if (adv2.ok) {
      assert.equal(adv2.carryOverSeconds, 179);
      assert.equal(adv2.state.current_index, 2);
      assert.equal(adv2.state.sections[2].effective_duration_seconds, 15 * 60 + 179);
    }
  }

  // Wall-clock multi-section expiry: jump 35 minutes past start (10m PG + 20m BS expired -> lands on ESAI with 10m left)
  const wallSync = syncSectionStateWithWallClock(init.state, startMs + 35 * 60 * 1000);
  assert.equal(wallSync.advanced, true);
  assert.equal(wallSync.allFinished, false);
  assert.equal(wallSync.state.current_index, 2);
  assert.equal(wallSync.state.sections[0].locked, true);
  assert.equal(wallSync.state.sections[1].locked, true);
  assert.equal(wallSync.state.sections[1].carry_over_seconds, 0);

  // Unlock extension + early resume trim
  const lockedIso = new Date(startMs + 120_000).toISOString();
  const unlockedMs = startMs + 300_000; // locked 3 minutes
  const extMs = computeUnlockExtensionMs({ lockedAtIso: lockedIso, unlockedAtMs: unlockedMs });
  assert.equal(extMs, 180_000 + 120_000); // 3m locked + 2m grace

  const shifted = shiftSectionStateDeadlines(init.state, extMs);
  assert.equal(
    new Date(shifted.sections[0].ends_at as string).getTime() -
      new Date(init.state.sections[0].ends_at as string).getTime(),
    extMs
  );

  // Student resumes 40s after unlock -> 80s unused grace trimmed back
  const trimMs = computeResumeTrimMs({
    unlockedAtIso: new Date(unlockedMs).toISOString(),
    resumedAtMs: unlockedMs + 40_000,
  });
  assert.equal(trimMs, 80_000);

  // Regression: IEEE-754 threshold precision (13 min -> 60 + 78 = 138s, not 137s)
  assert.equal(getEarlyActionThresholdSeconds(13), 138);
  assert.equal(getEarlyActionThresholdSeconds(33), 258);

  // Regression: null / empty values in type_quotas must fall back to defaults instead of clamping 0 -> min
  const nullQuotas = normalizeCbtTypeQuotas({
    PG: { enabled: true, max: 10, durationMinutes: null, optionCount: '' },
  });
  assert.equal(nullQuotas.PG.durationMinutes, 30);
  assert.equal(nullQuotas.PG.optionCount, 5);

  // Regression: advanceSectionEarly succeeds cleanly when current section has already expired
  const expiredAdvance = advanceSectionEarly(init.state, startMs + 10 * 60 * 1000 + 2000);
  assert.equal(expiredAdvance.ok, true);
  if (expiredAdvance.ok) {
    assert.equal(expiredAdvance.carryOverSeconds, 0);
    assert.equal(expiredAdvance.state.current_index, 1);
    assert.equal(expiredAdvance.state.sections[0].locked, true);
  }

  // Regression: computeResumeTrimMs caps trim at graceSeconds * 1000 under minor clock skew
  const skewedTrimMs = computeResumeTrimMs({
    unlockedAtIso: new Date(unlockedMs).toISOString(),
    resumedAtMs: unlockedMs - 5_000,
  });
  assert.equal(skewedTrimMs, 120_000);
});

test('CBT dashboard helpers enforce UUID validation, PIN exposure rules, period status, status metadata, and /portal/cbt RBAC matrix', () => {
  // UUID validation
  assert.equal(isValidUuid('550e8400-e29b-41d4-a716-446655440000'), true);
  assert.equal(isValidUuid('not-a-uuid,status.eq.ACTIVE'), false);
  assert.equal(isValidUuid(''), false);

  // PIN exposure gating
  assert.equal(
    canExposeCbtExamPin({ requirePin: true, examPin: '123456', status: 'ACTIVE', canManageExam: false }),
    '123456'
  );
  assert.equal(
    canExposeCbtExamPin({ requirePin: true, examPin: '123456', status: 'DRAFT', canManageExam: false }),
    null
  );
  assert.equal(
    canExposeCbtExamPin({ requirePin: true, examPin: '123456', status: 'DRAFT', canManageExam: true }),
    '123456'
  );
  assert.equal(
    canExposeCbtExamPin({ requirePin: true, examPin: '123456', status: 'CLOSED', canManageExam: false }),
    null
  );
  assert.equal(
    canExposeCbtExamPin({ requirePin: false, examPin: '123456', status: 'ACTIVE', canManageExam: true }),
    null
  );

  // Input period status with explicit serverTime reference
  const startIso = '2026-12-10T01:00:00.000Z';
  const endIso = '2026-12-10T10:00:00.000Z';
  assert.equal(
    getCbtInputPeriodStatus(startIso, endIso, new Date('2026-12-10T00:00:00.000Z').getTime())?.state,
    'UPCOMING'
  );
  assert.equal(
    getCbtInputPeriodStatus(startIso, endIso, new Date('2026-12-10T05:00:00.000Z').getTime())?.state,
    'OPEN'
  );
  assert.equal(
    getCbtInputPeriodStatus(startIso, endIso, new Date('2026-12-10T11:00:00.000Z').getTime())?.state,
    'ENDED'
  );
  assert.equal(getCbtInputPeriodStatus('invalid-date', endIso), null);

  // Exam status metadata
  assert.equal(getCbtExamStatusMeta('ACTIVE').label, 'Aktif');
  assert.equal(getCbtExamStatusMeta('DRAFT').label, 'Draf');
  assert.equal(getCbtExamStatusMeta('CLOSED').label, 'Selesai');
  assert.equal(getCbtExamStatusMeta('ARCHIVED').label, 'Diarsipkan');
  assert.equal(getCbtExamStatusMeta('CUSTOM').label, 'CUSTOM');

  // Full /portal/cbt RBAC matrix
  const allowedDashboardRoles = [
    'SUPERADMIN',
    'OPERATOR',
    'KEPALA_LEMBAGA',
    'WAKA_KURIKULUM',
    'KEPALA_TU',
    'STAF_TU',
    'GURU',
    'WALI_KELAS',
  ] as const;
  for (const role of allowedDashboardRoles) {
    assert.equal(canAccessPortalPath('/portal/cbt', [role]), true, `Expected ${role} to access /portal/cbt`);
  }

  const deniedDashboardRoles = ['SISWA', 'ORANG_TUA', 'ALUMNI', 'UMUM', 'BENDAHARA'] as const;
  for (const role of deniedDashboardRoles) {
    assert.equal(canAccessPortalPath('/portal/cbt', [role]), false, `Expected ${role} to be denied /portal/cbt`);
  }
});

test('CBT participants helpers validate upsert inputs, distinguish expired vs no-account stats, prune selections, and enforce /portal/cbt/peserta RBAC matrix', () => {
  // Missing NISN
  const missingNisn = validateParticipantUpsertInput({
    expectedUsername: null,
    participantNumber: '001',
    password: '',
  });
  assert.equal(missingNisn.valid, false);
  assert.ok(missingNisn.errors.username);

  // Short password & long participant number
  const invalidPwd = validateParticipantUpsertInput({
    expectedUsername: 'S-0012345678',
    participantNumber: 'A'.repeat(51),
    password: 'abc',
  });
  assert.equal(invalidPwd.valid, false);
  assert.ok(invalidPwd.errors.participantNumber);
  assert.ok(invalidPwd.errors.password);

  // Valid with blank password (auto-generate / keep existing)
  const validAuto = validateParticipantUpsertInput({
    expectedUsername: 'S-0012345678',
    participantNumber: 'CBT-2026-0001',
    password: '',
  });
  assert.equal(validAuto.valid, true);

  // Stats distinguish withoutAcc vs expired accurately
  const stats = computeParticipantStats([
    { has_account: true, is_expired: false, is_blocked: false, is_logged_in: true },
    { has_account: true, is_expired: false, is_blocked: true, is_logged_in: false },
    { has_account: false, is_expired: true, is_blocked: false, is_logged_in: false },
    { has_account: false, is_expired: false, is_blocked: false, is_logged_in: false },
  ]);
  assert.deepEqual(stats, {
    total: 4,
    withAcc: 2,
    expired: 1,
    withoutAcc: 1,
    blocked: 1,
    loggedIn: 1,
  });

  // Prune stale selections across filter changes
  const pruned = pruneSelectedStudentIds(
    new Set(['s1', 's2', 'stale-id']),
    new Set(['s2', 's3'])
  );
  assert.deepEqual(Array.from(pruned), ['s2']);

  // /portal/cbt/peserta RBAC matrix
  const allowedPesertaRoles = ['SUPERADMIN', 'OPERATOR', 'KEPALA_TU', 'STAF_TU'] as const;
  for (const role of allowedPesertaRoles) {
    assert.equal(
      canAccessPortalPath('/portal/cbt/peserta', [role]),
      true,
      `Expected ${role} to access /portal/cbt/peserta`
    );
  }

  const deniedPesertaRoles = [
    'KEPALA_LEMBAGA',
    'WAKA_KURIKULUM',
    'GURU',
    'WALI_KELAS',
    'SISWA',
    'ORANG_TUA',
    'ALUMNI',
    'UMUM',
  ] as const;
  for (const role of deniedPesertaRoles) {
    assert.equal(
      canAccessPortalPath('/portal/cbt/peserta', [role]),
      false,
      `Expected ${role} to be denied /portal/cbt/peserta`
    );
  }
});

test('CBT exams helpers validate schedules, exam items, remedial bounds, CLOSED/ARCHIVED filter, and /portal/cbt/ujian RBAC matrix', () => {
  // Status filter parity (CLOSED includes ARCHIVED)
  assert.equal(matchesExamStatusFilter('ARCHIVED', 'CLOSED'), true);
  assert.equal(matchesExamStatusFilter('CLOSED', 'CLOSED'), true);
  assert.equal(matchesExamStatusFilter('ACTIVE', 'CLOSED'), false);
  assert.equal(matchesExamStatusFilter('DRAFT', 'ALL'), true);

  // Schedule form validation
  assert.ok(validateScheduleFormInput({ name: 'AB', startDate: '2026-12-01', endDate: '2026-12-05' }));
  assert.ok(validateScheduleFormInput({ name: 'PAS Ganjil', startDate: '2026-12-10', endDate: '2026-12-05' }));
  assert.equal(validateScheduleFormInput({ name: 'PAS Ganjil', startDate: '2026-12-01', endDate: '2026-12-05' }), null);

  // Exam item form validation
  const baseQuotas = normalizeCbtTypeQuotas({
    PG: { enabled: true, max: 10, durationMinutes: 20, defaultWeight: 2 },
  });
  const emptyQuotas = normalizeCbtTypeQuotas({
    PG: { enabled: false, max: 0, defaultWeight: 2 },
    PG_KOMPLEKS: { enabled: false, max: 0, defaultWeight: 3 },
    BENAR_SALAH: { enabled: false, max: 0, defaultWeight: 2 },
    MENJODOHKAN: { enabled: false, max: 0, defaultWeight: 3 },
    ISIAN_SINGKAT: { enabled: false, max: 0, defaultWeight: 2 },
    ESAI: { enabled: false, max: 0, defaultWeight: 5 },
  });

  // Block ACTIVE on new exam creation
  assert.ok(
    validateExamItemFormInput({
      scheduleId: 'sched-1',
      scheduleStartDate: '2026-12-01',
      scheduleEndDate: '2026-12-05',
      subjectId: 'subj-1',
      gradeLevel: 'VII',
      title: 'PAS Matematika Kelas VII',
      classroomIds: ['cls-1'],
      startAt: '2026-12-02T07:30:00+07:00',
      endAt: '2026-12-02T09:00:00+07:00',
      timingMode: 'GLOBAL',
      durationMinutes: 60,
      maxViolations: 3,
      typeQuotas: baseQuotas,
      isEditing: false,
      status: 'ACTIVE',
    })
  );

  // Block date outside parent schedule
  assert.ok(
    validateExamItemFormInput({
      scheduleId: 'sched-1',
      scheduleStartDate: '2026-12-01',
      scheduleEndDate: '2026-12-05',
      subjectId: 'subj-1',
      gradeLevel: 'VII',
      title: 'PAS Matematika Kelas VII',
      classroomIds: ['cls-1'],
      startAt: '2026-12-06T07:30:00+07:00',
      endAt: '2026-12-06T09:00:00+07:00',
      timingMode: 'GLOBAL',
      durationMinutes: 60,
      maxViolations: 3,
      typeQuotas: baseQuotas,
      isEditing: false,
      status: 'DRAFT',
    })
  );

  // Block all quotas disabled
  assert.ok(
    validateExamItemFormInput({
      scheduleId: 'sched-1',
      scheduleStartDate: '2026-12-01',
      scheduleEndDate: '2026-12-05',
      subjectId: 'subj-1',
      gradeLevel: 'VII',
      title: 'PAS Matematika Kelas VII',
      classroomIds: ['cls-1'],
      startAt: '2026-12-02T07:30:00+07:00',
      endAt: '2026-12-02T09:00:00+07:00',
      timingMode: 'GLOBAL',
      durationMinutes: 60,
      maxViolations: 3,
      typeQuotas: emptyQuotas,
      isEditing: false,
      status: 'DRAFT',
    })
  );

  // Valid exam item
  assert.equal(
    validateExamItemFormInput({
      scheduleId: 'sched-1',
      scheduleStartDate: '2026-12-01',
      scheduleEndDate: '2026-12-05',
      subjectId: 'subj-1',
      gradeLevel: 'VII',
      title: 'PAS Matematika Kelas VII',
      classroomIds: ['cls-1'],
      startAt: '2026-12-02T07:30:00+07:00',
      endAt: '2026-12-02T09:00:00+07:00',
      timingMode: 'PER_TYPE',
      durationMinutes: 20,
      maxViolations: 3,
      typeQuotas: baseQuotas,
      isEditing: false,
      status: 'DRAFT',
    }),
    null
  );

  // Remedial form validation
  assert.ok(
    validateRemedialFormInput({
      startAt: '2026-12-04T07:30:00+07:00',
      endAt: '2026-12-04T09:30:00+07:00',
      parentEndDate: '2026-12-05',
    })
  );
  assert.equal(
    validateRemedialFormInput({
      startAt: '2026-12-06T07:30:00+07:00',
      endAt: '2026-12-06T09:30:00+07:00',
      parentEndDate: '2026-12-05',
    }),
    null
  );

  // /portal/cbt/ujian RBAC matrix
  const allowedUjianRoles = ['SUPERADMIN', 'OPERATOR', 'WAKA_KURIKULUM', 'GURU', 'WALI_KELAS'] as const;
  for (const role of allowedUjianRoles) {
    assert.equal(
      canAccessPortalPath('/portal/cbt/ujian', [role]),
      true,
      `Expected ${role} to access /portal/cbt/ujian`
    );
  }

  const deniedUjianRoles = [
    'KEPALA_LEMBAGA',
    'KEPALA_TU',
    'STAF_TU',
    'SISWA',
    'ORANG_TUA',
    'ALUMNI',
    'UMUM',
  ] as const;
  for (const role of deniedUjianRoles) {
    assert.equal(
      canAccessPortalPath('/portal/cbt/ujian', [role]),
      false,
      `Expected ${role} to be denied /portal/cbt/ujian`
    );
  }
});

test('bank-soal helpers validate manual payloads, option removals, Excel import, filtering, pagination, and RBAC', () => {
  assert.equal(isValidBankSoalUuid('550e8400-e29b-41d4-a716-446655440000'), true);
  assert.equal(isValidBankSoalUuid('invalid-uuid'), false);

  // sanitizePgKeysAfterOptionRemoval prevents orphaned keys when removing last option
  const reconciled = sanitizePgKeysAfterOptionRemoval(['A', 'B', 'C'], 'D', ['B', 'D', 'B']);
  assert.equal(reconciled.pgCorrect, 'A');
  assert.deepEqual(reconciled.pgkCorrect, ['B']);

  const reconciledEmptyPgk = sanitizePgKeysAfterOptionRemoval(['A', 'B'], 'B', ['D']);
  assert.equal(reconciledEmptyPgk.pgCorrect, 'B');
  assert.deepEqual(reconciledEmptyPgk.pgkCorrect, ['A']);

  // validateManualQuestionPayload rejects PG pointing to cleared option
  const baseManual = {
    weight: 2,
    essayMinChars: 0,
    maxAudioPlays: 0,
    bsStatements: [{ id: 'S1', text: 'Pernyataan 1', correct: true }],
    jodohPairs: [{ id: 'P1', left: 'Kiri', right: 'Kanan' }],
    jodohDistractors: [],
    isianBlanks: [{ id: 'B1', label: 'Isian 1', keys: 'Jakarta | DKI' }],
    cleanStemHtml: '<p>Pertanyaan uji</p>',
  };

  const invalidPgKey = validateManualQuestionPayload({
    ...baseManual,
    qType: 'PG',
    pgOptions: [
      { id: 'A', label: 'A', text: 'Opsi A' },
      { id: 'B', label: 'B', text: 'Opsi B' },
      { id: 'C', label: 'C', text: '' },
    ],
    pgCorrect: 'C',
    pgkCorrect: ['A'],
  });
  assert.equal(invalidPgKey.ok, false);

  const validPgkDedup = validateManualQuestionPayload({
    ...baseManual,
    qType: 'PG_KOMPLEKS',
    pgOptions: [
      { id: 'A', label: 'A', text: 'Opsi A' },
      { id: 'B', label: 'B', text: 'Opsi B' },
      { id: 'C', label: 'C', text: '' },
    ],
    pgCorrect: 'A',
    pgkCorrect: ['A', 'C', 'A'],
  });
  assert.equal(validPgkDedup.ok, true);
  if (validPgkDedup.ok) {
    assert.deepEqual(validPgkDedup.answerKeyJson, { correctOptionIds: ['A'] });
  }

  // validateManualQuestionPayload supports BENAR_SALAH, MENJODOHKAN, ISIAN_SINGKAT (single & cloze), ESAI
  const validBs = validateManualQuestionPayload({
    ...baseManual,
    qType: 'BENAR_SALAH',
    pgOptions: [],
    pgCorrect: 'A',
    pgkCorrect: [],
  });
  assert.equal(validBs.ok, true);

  const validJodoh = validateManualQuestionPayload({
    ...baseManual,
    qType: 'MENJODOHKAN',
    jodohDistractors: [{ id: 'D1', right: 'Pengecoh' }],
    pgOptions: [],
    pgCorrect: 'A',
    pgkCorrect: [],
  });
  assert.equal(validJodoh.ok, true);
  if (validJodoh.ok) {
    assert.equal((validJodoh.optionsJson as unknown[]).length, 2);
  }

  const validClozeIsian = validateManualQuestionPayload({
    ...baseManual,
    qType: 'ISIAN_SINGKAT',
    cleanStemHtml: '<p>Ibukota baru {{1}} berada di {{2}}</p>',
    isianBlanks: [
      { id: 'B1', label: 'Isian 1', keys: 'Nusantara | IKN' },
      { id: 'B2', label: 'Isian 2', keys: 'Kalimantan Timur' },
    ],
    pgOptions: [],
    pgCorrect: 'A',
    pgkCorrect: [],
  });
  assert.equal(validClozeIsian.ok, true);
  if (validClozeIsian.ok) {
    assert.ok(Array.isArray(validClozeIsian.answerKeyJson.blanks));
  }

  const invalidWeight = validateManualQuestionPayload({
    ...baseManual,
    qType: 'ESAI',
    weight: 0,
    pgOptions: [],
    pgCorrect: 'A',
    pgkCorrect: [],
  });
  assert.equal(invalidWeight.ok, false);

  // parseExcelQuestionRows escapes HTML and skips PG/PGK with keys pointing to empty options
  const excelResult = parseExcelQuestionRows([
    {
      TIPE: 'PG',
      PERTANYAAN: 'Nilai x < 5 && x > 1 adalah?',
      OPSI_A: '2',
      OPSI_B: '7',
      KUNCI: 'A',
      BOBOT: 2,
    },
    {
      TIPE: 'PG',
      PERTANYAAN: 'Soal kunci kosong',
      OPSI_A: 'Satu',
      OPSI_B: 'Dua',
      KUNCI: 'D',
      BOBOT: 2,
    },
    {
      TIPE: 'PGK',
      PERTANYAAN: 'Pilih A & B',
      OPSI_A: 'A1',
      OPSI_B: 'B1',
      KUNCI: 'A, B, D',
      BOBOT: 3,
    },
    {
      TIPE: 'ESAI',
      PERTANYAAN: 'Uraikan <sistem>',
      RUBRIK: '<rubrik>',
      BOBOT: 10,
    },
  ]);
  assert.equal(excelResult.valid.length, 3);
  assert.equal(excelResult.skippedCount, 1);
  assert.ok(excelResult.valid[0].content_html.includes('&lt; 5 &amp;&amp; x &gt; 1'));
  assert.deepEqual(excelResult.valid[1].answer_key_json, { correctOptionIds: ['A', 'B'] });

  // filterBankSoalQuestions & paginateItems
  const mockQuestions: BankSoalQuestionRow[] = [
    {
      id: 'q1',
      exam_id: 'e1',
      question_type: 'PG',
      order_no: 1,
      content_html: '<p>Fotosintesis terjadi di kloroplas</p>',
      media_url: null,
      audio_url: null,
      options_json: [],
      answer_key_json: {},
      essay_rubric: null,
      essay_min_chars: 0,
      weight: 2,
      is_required: true,
      kd_tp: 'KD 3.1 Biologi',
    },
    {
      id: 'q2',
      exam_id: 'e1',
      question_type: 'ESAI',
      order_no: 2,
      content_html: '<p>Jelaskan hukum Newton</p>',
      media_url: null,
      audio_url: null,
      options_json: [],
      answer_key_json: {},
      essay_rubric: null,
      essay_min_chars: 0,
      weight: 5,
      is_required: true,
      kd_tp: 'KD 4.2 Fisika',
    },
  ];
  assert.equal(filterBankSoalQuestions(mockQuestions, 'ALL', 'biologi').length, 1);
  assert.equal(filterBankSoalQuestions(mockQuestions, 'ESAI', '').length, 1);

  const paged = paginateItems(['1', '2', '3', '4', '5'], 5, 2);
  assert.equal(paged.currentPage, 3);
  assert.equal(paged.totalPages, 3);
  assert.deepEqual(paged.items, ['5']);

  // /portal/cbt/bank-soal RBAC matrix
  const allowedBankRoles = ['SUPERADMIN', 'OPERATOR', 'WAKA_KURIKULUM', 'GURU', 'WALI_KELAS'] as const;
  for (const role of allowedBankRoles) {
    assert.equal(
      canAccessPortalPath('/portal/cbt/bank-soal', [role]),
      true,
      `Expected ${role} to access /portal/cbt/bank-soal`
    );
  }
  const deniedBankRoles = [
    'KEPALA_LEMBAGA',
    'KEPALA_TU',
    'STAF_TU',
    'SISWA',
    'ORANG_TUA',
    'ALUMNI',
    'UMUM',
  ] as const;
  for (const role of deniedBankRoles) {
    assert.equal(
      canAccessPortalPath('/portal/cbt/bank-soal', [role]),
      false,
      `Expected ${role} to be denied /portal/cbt/bank-soal`
    );
  }
});

test('media helpers format bytes, enforce ownership/SVG/client validation, filter scope, compute stats, and enforce /portal/cbt/media RBAC', () => {
  assert.equal(formatMediaBytes(0), '0 B');
  assert.equal(formatMediaBytes(Number.NaN), '0 B');
  assert.equal(formatMediaBytes(512), '512 B');
  assert.equal(formatMediaBytes(2048), '2.0 KB');
  assert.equal(formatMediaBytes(2 * 1024 * 1024), '2.00 MB');

  // Ownership check
  assert.equal(canDeleteMediaAsset({ uploaded_by: 'u1' }, 'u1', false), true);
  assert.equal(canDeleteMediaAsset({ uploaded_by: 'u1' }, 'u2', false), false);
  assert.equal(canDeleteMediaAsset({ uploaded_by: 'u1' }, 'u2', true), true);
  assert.equal(canDeleteMediaAsset({ uploaded_by: 'u1' }, null, false), false);

  // SVG sanitization check
  assert.equal(
    isUnsafeSvgContent('<svg xmlns="http://www.w3.org/2000/svg"><circle cx="10" cy="10" r="5" /></svg>'),
    false
  );
  assert.equal(isUnsafeSvgContent('<svg><script>alert(1)</script></svg>'), true);
  assert.equal(isUnsafeSvgContent('<svg onload="alert(1)"></svg>'), true);
  assert.equal(isUnsafeSvgContent('<svg><a href="javascript:alert(1)">x</a></svg>'), true);
  assert.equal(isUnsafeSvgContent('<svg><foreignObject><body></body></foreignObject></svg>'), true);

  // Client file validation
  assert.ok(validateClientMediaFile({ name: 'empty.png', type: 'image/png', size: 0 }, 'IMAGE'));
  assert.ok(
    validateClientMediaFile(
      { name: 'huge.png', type: 'image/png', size: CBT_MEDIA_MAX_IMAGE_BYTES + 1 },
      'IMAGE'
    )
  );
  assert.ok(
    validateClientMediaFile(
      { name: 'huge.mp3', type: 'audio/mpeg', size: CBT_MEDIA_MAX_AUDIO_BYTES + 1 },
      'AUDIO'
    )
  );
  assert.ok(
    validateClientMediaFile({ name: 'audio.mp3', type: 'audio/mpeg', size: 1024 }, 'IMAGE')
  );
  assert.equal(
    validateClientMediaFile({ name: 'diagram.png', type: 'image/png', size: 1024 }, 'IMAGE'),
    null
  );
  assert.equal(
    validateClientMediaFile({ name: 'listening.mp3', type: 'audio/mpeg', size: 2048 }, 'AUDIO'),
    null
  );

  // Scope filter & folder stats
  const sampleAssets: CbtMediaAssetRow[] = [
    {
      id: 'm1',
      asset_type: 'IMAGE',
      title: 'Diagram 1',
      file_url: '/api/cbt/media/proxy?key=cbt-images%2F1.png',
      mime_type: 'image/png',
      file_size: 1000,
      uploaded_by: 'teacher-1',
      uploaded_by_name: 'Guru Satu',
      created_at: '2026-12-09T01:00:00Z',
    },
    {
      id: 'm2',
      asset_type: 'IMAGE',
      title: 'Diagram 2',
      file_url: '/api/cbt/media/proxy?key=cbt-images%2F2.png',
      mime_type: 'image/png',
      file_size: 2500,
      uploaded_by: 'teacher-2',
      uploaded_by_name: 'Guru Dua',
      created_at: '2026-12-09T02:00:00Z',
    },
  ];
  assert.equal(filterMediaAssetsByScope(sampleAssets, 'ALL', 'teacher-1').length, 2);
  assert.equal(filterMediaAssetsByScope(sampleAssets, 'MINE', 'teacher-1').length, 1);
  assert.deepEqual(computeMediaFolderStats(sampleAssets, 'teacher-1'), {
    totalCount: 2,
    totalBytes: 3500,
    ownedCount: 1,
  });

  // /portal/cbt/media RBAC matrix
  const allowedMediaRoles = ['SUPERADMIN', 'OPERATOR', 'WAKA_KURIKULUM', 'GURU', 'WALI_KELAS'] as const;
  for (const role of allowedMediaRoles) {
    assert.equal(
      canAccessPortalPath('/portal/cbt/media', [role]),
      true,
      `Expected ${role} to access /portal/cbt/media`
    );
  }
  const deniedMediaRoles = [
    'KEPALA_LEMBAGA',
    'KEPALA_TU',
    'STAF_TU',
    'SISWA',
    'ORANG_TUA',
    'ALUMNI',
    'UMUM',
  ] as const;
  for (const role of deniedMediaRoles) {
    assert.equal(
      canAccessPortalPath('/portal/cbt/media', [role]),
      false,
      `Expected ${role} to be denied /portal/cbt/media`
    );
  }
});

test('monitoring helpers enforce action/broadcast RBAC, filter/count/prune/seatmap/room grouping, and /portal/cbt/monitoring RBAC', () => {
  // Action RBAC
  assert.equal(canExecuteMonitoringActions(['SUPERADMIN']), true);
  assert.equal(canExecuteMonitoringActions(['STAF_TU']), true);
  assert.equal(canExecuteMonitoringActions(['GURU']), true);
  assert.equal(canExecuteMonitoringActions(['KEPALA_LEMBAGA']), false);
  assert.equal(canExecuteMonitoringActions(['SISWA']), false);

  // Global broadcast RBAC
  assert.equal(canBroadcastToAllExams(['OPERATOR'], false), true);
  assert.equal(canBroadcastToAllExams(['GURU'], true), true);
  assert.equal(canBroadcastToAllExams(['GURU'], false), false);

  // Broadcast validation
  assert.ok(
    validateBroadcastPayload({
      scope: 'ALL',
      examId: 'ex-1',
      studentIds: [],
      message: 'Info ujian',
      canBroadcastAll: false,
    })
  );
  assert.ok(
    validateBroadcastPayload({
      scope: 'STUDENTS',
      examId: 'ex-1',
      studentIds: [],
      message: 'Info ujian',
      canBroadcastAll: true,
    })
  );
  assert.equal(
    validateBroadcastPayload({
      scope: 'EXAM',
      examId: 'ex-1',
      studentIds: [],
      message: 'Waktu tersisa 5 menit lagi.',
      canBroadcastAll: false,
    }),
    null
  );

  // Sample rows
  const sampleRows: MonitorRow[] = [
    {
      student_id: 's1',
      full_name: 'Budi Santoso',
      nis: '1001',
      classroom_name: 'VII-A',
      exam_room_name: 'Ruang 2',
      seat_number: '10',
      username: 'cbt1001',
      is_logged_in: true,
      monitor_status: 'CURANG',
      attempt_id: 'a1',
      answered_count: 5,
      total_questions: 20,
      violation_count: 3,
      unlock_count: 1,
      final_score: null,
      logs: [],
    },
    {
      student_id: 's2',
      full_name: 'Ani Wijaya',
      nis: '1002',
      classroom_name: 'VII-B',
      exam_room_name: 'Ruang 2',
      seat_number: '2',
      username: 'cbt1002',
      is_logged_in: true,
      monitor_status: 'SELESAI',
      attempt_id: 'a2',
      answered_count: 20,
      total_questions: 20,
      violation_count: 0,
      final_score: 90,
      logs: [],
    },
    {
      student_id: 's3',
      full_name: 'Citra Dewi',
      nis: '1003',
      classroom_name: 'VII-A',
      exam_room_name: 'Ruang 1',
      seat_number: '1',
      username: 'cbt1003',
      is_logged_in: false,
      monitor_status: 'BELUM_LOGIN',
      attempt_id: null,
      answered_count: 0,
      total_questions: 20,
      violation_count: 0,
      final_score: null,
      logs: [],
    },
  ];

  assert.deepEqual(computeMonitorCounts(sampleRows), {
    ALL: 3,
    BELUM_LOGIN: 1,
    LOGIN: 0,
    MENGERJAKAN: 0,
    SELESAI: 1,
    CURANG: 1,
  });

  assert.equal(filterMonitorRows(sampleRows, 'CURANG', 'budi').length, 1);
  assert.equal(filterMonitorRows(sampleRows, 'ALL', 'Ruang 1').length, 1);

  const pruned = pruneSelectedMonitorIds(new Set(['s1', 'missing-id']), sampleRows);
  assert.deepEqual(Array.from(pruned), ['s1']);

  const seatMap = groupRowsIntoSeatMap(sampleRows);
  assert.equal(seatMap[0].room, 'Ruang 1');
  assert.equal(seatMap[1].room, 'Ruang 2');
  assert.equal(seatMap[1].students[0].seat_number, '2');
  assert.equal(seatMap[1].students[1].seat_number, '10');

  assert.deepEqual(computeAvailableRooms(sampleRows), [
    ['Ruang 1', 1],
    ['Ruang 2', 2],
  ]);

  // /portal/cbt/monitoring RBAC matrix
  const allowedMonitorRoles = [
    'SUPERADMIN',
    'OPERATOR',
    'KEPALA_LEMBAGA',
    'WAKA_KURIKULUM',
    'KEPALA_TU',
    'STAF_TU',
    'GURU',
    'WALI_KELAS',
  ] as const;
  for (const role of allowedMonitorRoles) {
    assert.equal(
      canAccessPortalPath('/portal/cbt/monitoring', [role]),
      true,
      `Expected ${role} to access /portal/cbt/monitoring`
    );
  }
  const deniedMonitorRoles = ['SISWA', 'ORANG_TUA', 'ALUMNI', 'UMUM'] as const;
  for (const role of deniedMonitorRoles) {
    assert.equal(
      canAccessPortalPath('/portal/cbt/monitoring', [role]),
      false,
      `Expected ${role} to be denied /portal/cbt/monitoring`
    );
  }
});

test('nilai helpers format answers, validate canvas URL & essay scores, filter attempts, check essay completion, and enforce /portal/cbt/nilai RBAC', () => {
  assert.equal(formatStudentAnswerSummary('PG', { selectedOptionId: 'B' }), 'Opsi B');
  assert.equal(
    formatStudentAnswerSummary('PG_KOMPLEKS', { selectedOptionIds: ['A', 'C'] }),
    'Opsi A, C'
  );
  assert.ok(
    formatStudentAnswerSummary('BENAR_SALAH', { statements: { S1: true, S2: false } }).includes(
      'Benar'
    )
  );
  assert.ok(
    formatStudentAnswerSummary('MENJODOHKAN', { pairs: { P1: 'Jakarta' } }).includes('P1 → Jakarta')
  );
  assert.ok(
    formatStudentAnswerSummary('ISIAN_SINGKAT', { blanks: { B1: 'IKN' } }).includes('IKN')
  );
  assert.equal(formatStudentAnswerSummary('ESAI', { text: 'Jawaban uraian' }), 'Jawaban uraian');

  assert.ok(isSafeCanvasImageUrl('data:image/png;base64,iVBORw0KGgo='));
  assert.ok(isSafeCanvasImageUrl('/api/cbt/media/proxy?key=cbt-images%2Fcanvas.png'));
  assert.equal(isSafeCanvasImageUrl('javascript:alert(1)'), null);
  assert.equal(isSafeCanvasImageUrl('https://evil.example/x.png'), null);

  assert.ok(validateEssayScoreEntry(-1, 5));
  assert.ok(validateEssayScoreEntry(Number.NaN, 5));
  assert.ok(validateEssayScoreEntry(6, 5));
  assert.equal(validateEssayScoreEntry(4.5, 5), null);

  assert.equal(areAllEssayQuestionsGraded(['q1', 'q2'], new Set(['q1'])), false);
  assert.equal(areAllEssayQuestionsGraded(['q1', 'q2'], new Set(['q1', 'q2'])), true);
  assert.equal(areAllEssayQuestionsGraded([], new Set()), true);

  const sampleAttempts: AttemptResultRow[] = [
    {
      id: 'a1',
      student_id: 's1',
      student_name: 'Ahmad Fauzi',
      student_nis: '2001',
      classroom_name: 'VIII-A',
      status: 'SUBMITTED',
      auto_score: 60,
      essay_score: 0,
      final_score: 60,
      essay_pending: true,
      synced_to_assessment_at: null,
      submitted_at: '2026-12-09T02:00:00Z',
    },
    {
      id: 'a2',
      student_id: 's2',
      student_name: 'Rina Marlina',
      student_nis: '2002',
      classroom_name: 'VIII-B',
      status: 'GRADED',
      auto_score: 70,
      essay_score: 20,
      final_score: 90,
      essay_pending: false,
      synced_to_assessment_at: '2026-12-09T03:00:00Z',
      submitted_at: '2026-12-09T02:10:00Z',
    },
  ];
  assert.equal(filterAttemptResults(sampleAttempts, 'ESSAY_PENDING', '', 75).length, 1);
  assert.equal(filterAttemptResults(sampleAttempts, 'PASSED', '', 75).length, 1);
  assert.equal(filterAttemptResults(sampleAttempts, 'FAILED', '', 75).length, 1);
  assert.equal(filterAttemptResults(sampleAttempts, 'UNSYNCED', '', 75).length, 1);
  assert.equal(filterAttemptResults(sampleAttempts, 'ALL', '2002', 75).length, 1);

  const allowedNilaiRoles = ['SUPERADMIN', 'OPERATOR', 'WAKA_KURIKULUM', 'GURU', 'WALI_KELAS'] as const;
  for (const role of allowedNilaiRoles) {
    assert.equal(
      canAccessPortalPath('/portal/cbt/nilai', [role]),
      true,
      `Expected ${role} to access /portal/cbt/nilai`
    );
  }
  const deniedNilaiRoles = [
    'KEPALA_LEMBAGA',
    'KEPALA_TU',
    'STAF_TU',
    'SISWA',
    'ORANG_TUA',
    'ALUMNI',
    'UMUM',
  ] as const;
  for (const role of deniedNilaiRoles) {
    assert.equal(
      canAccessPortalPath('/portal/cbt/nilai', [role]),
      false,
      `Expected ${role} to be denied /portal/cbt/nilai`
    );
  }
});

test('analisis helpers classify P/D, compute distractor effectiveness, summarize overview, filter items & reports, and enforce /portal/cbt/analisis RBAC', () => {
  assert.equal(classifyDifficultyLabel(0.85), 'Mudah');
  assert.equal(classifyDifficultyLabel(0.5), 'Sedang');
  assert.equal(classifyDifficultyLabel(0.2), 'Sulit');

  assert.equal(classifyItemRecommendation(3, 0.4), 'Sampel Kurang');
  assert.equal(classifyItemRecommendation(20, 0.35), 'Baik (Pertahankan)');
  assert.equal(classifyItemRecommendation(20, 0.25), 'Cukup (Revisi Ringan)');
  assert.equal(classifyItemRecommendation(20, 0.1), 'Revisi / Ganti');

  // Lowercase distribution keys normalized; effective >=5%
  assert.equal(
    computeDistractorEffectiveness(3, 'A', ['A', 'B', 'C', 'D'], { a: 2, b: 1 }),
    'Sampel Kurang'
  );
  assert.equal(
    computeDistractorEffectiveness(20, 'A', ['A', 'B', 'C', 'D'], { a: 10, b: 4, c: 3, d: 3 }),
    'Efektif (3/3)'
  );
  assert.equal(
    computeDistractorEffectiveness(20, 'A', ['A', 'B', 'C', 'D'], { a: 18, b: 2, c: 0, d: 0 }),
    'Revisi Pengecoh (1/3)'
  );

  const sampleData: AnalysisData = {
    exam: { id: 'exam-1', title: 'UAS Matematika', passing_grade: 75 },
    totalParticipants: 2,
    pgItems: [
      {
        no: 1,
        question_id: 'q1',
        stem: 'Hitung luas segitiga',
        correctKey: 'A',
        correctCount: 2,
        totalN: 2,
        pIndex: 1,
        dIndex: 0.4,
        difficultyLabel: 'Mudah',
        distractorStatus: 'Sampel Kurang',
        recommendation: 'Baik (Pertahankan)',
        distribution: { A: 2 },
      },
      {
        no: 2,
        question_id: 'q2',
        stem: 'Tentukan akar persamaan',
        correctKey: 'B',
        correctCount: 0,
        totalN: 2,
        pIndex: 0,
        dIndex: 0.1,
        difficultyLabel: 'Sulit',
        distractorStatus: 'Sampel Kurang',
        recommendation: 'Revisi / Ganti',
        distribution: { C: 2 },
      },
    ],
    pgkItems: [],
    bsItems: [],
    jodohItems: [],
    isianItems: [],
    esaiItems: [
      {
        no: 3,
        question_id: 'q3',
        stem: 'Jelaskan pembuktian Pythagoras',
        weight: 10,
        avgScore: 8,
        responsesCount: 2,
        ungradedCount: 1,
      },
    ],
    studentReports: [
      {
        attempt_id: 'att-1',
        student_name: 'Siti Aminah',
        classroom_name: 'VIII-A',
        final_score: 85,
        correct: 8,
        wrong: 2,
        passed: true,
      },
      {
        attempt_id: 'att-2',
        student_name: 'Budi Santoso',
        classroom_name: 'VIII-B',
        final_score: 65,
        correct: 6,
        wrong: 4,
        passed: false,
      },
    ],
    classRecaps: [],
  };

  const overview = computeAnalysisOverview(sampleData);
  assert.equal(overview.totalParticipants, 2);
  assert.equal(overview.kkm, 75);
  assert.equal(overview.avgScore, 75);
  assert.equal(overview.passedCount, 1);
  assert.equal(overview.passRate, 50);
  assert.equal(overview.needsRevisionCount, 1);
  assert.equal(overview.ungradedEssayTotal, 1);
  assert.equal(overview.totalQuestions, 3);

  assert.equal(filterAnalysisQuestionItems(sampleData.pgItems, '#2').length, 1);
  assert.equal(filterAnalysisQuestionItems(sampleData.pgItems, 'segitiga').length, 1);
  assert.equal(filterStudentReports(sampleData.studentReports, '', 'PASSED').length, 1);
  assert.equal(filterStudentReports(sampleData.studentReports, 'viii-b', 'FAILED').length, 1);

  const allowedAnalisisRoles = ['SUPERADMIN', 'OPERATOR', 'WAKA_KURIKULUM', 'GURU', 'WALI_KELAS'] as const;
  for (const role of allowedAnalisisRoles) {
    assert.equal(
      canAccessPortalPath('/portal/cbt/analisis', [role]),
      true,
      `Expected ${role} to access /portal/cbt/analisis`
    );
  }
  const deniedAnalisisRoles = [
    'KEPALA_LEMBAGA',
    'KEPALA_TU',
    'STAF_TU',
    'SISWA',
    'ORANG_TUA',
    'ALUMNI',
    'UMUM',
  ] as const;
  for (const role of deniedAnalisisRoles) {
    assert.equal(
      canAccessPortalPath('/portal/cbt/analisis', [role]),
      false,
      `Expected ${role} to be denied /portal/cbt/analisis`
    );
  }
});

test('pengaturan helpers validate config dates/bounds/key conflict, sanitize PostgREST log search, guard pagination & CSV injection, and enforce /portal/cbt/pengaturan RBAC', () => {
  // Valid default config
  assert.equal(validateCbtConfigFormInput(DEFAULT_CBT_CONFIG_FORM).ok, true);

  // Date range validation (end <= start rejected)
  const badDates = validateCbtConfigFormInput({
    ...DEFAULT_CBT_CONFIG_FORM,
    questionInputStart: '2026-12-10T10:00',
    questionInputEnd: '2026-12-10T09:00',
  });
  assert.equal(badDates.ok, false);

  // Conflicting clearAiKey + new aiApiKey rejected
  const keyConflict = validateCbtConfigFormInput({
    ...DEFAULT_CBT_CONFIG_FORM,
    aiApiKey: 'sk-test-1234',
    clearAiKey: true,
  });
  assert.equal(keyConflict.ok, false);

  // PostgREST filter-injection chars stripped safely
  assert.equal(
    sanitizeLogsSearchQuery('budi,actor_name.ilike.%admin%(*)'),
    'budi actor name ilike admin'
  );

  // Pagination safety against NaN & extreme sizes
  assert.deepEqual(parseLogsPaginationParams('abc', '999'), {
    page: 1,
    pageSize: 100,
    from: 0,
    to: 99,
  });
  assert.deepEqual(parseLogsPaginationParams('-5', '3'), {
    page: 1,
    pageSize: 10,
    from: 0,
    to: 9,
  });

  // CSV formula-injection neutralization
  assert.equal(escapeCsvCellSafe('=CMD()'), '"\'=CMD()"');
  assert.equal(escapeCsvCellSafe(' +SUM(A1)'), '"\' +SUM(A1)"');
  assert.equal(escapeCsvCellSafe('Normal "Quoted"'), '"Normal ""Quoted"""');

  // View & Edit RBAC matrix for /portal/cbt/pengaturan
  const allowedViewRoles = [
    'SUPERADMIN',
    'OPERATOR',
    'KEPALA_LEMBAGA',
    'WAKA_KURIKULUM',
    'KEPALA_TU',
    'STAF_TU',
    'GURU',
    'WALI_KELAS',
  ] as const;
  for (const role of allowedViewRoles) {
    assert.equal(
      canAccessPortalPath('/portal/cbt/pengaturan', [role]),
      true,
      `Expected ${role} to view /portal/cbt/pengaturan`
    );
  }
  const deniedViewRoles = ['SISWA', 'ORANG_TUA', 'ALUMNI', 'UMUM', 'BENDAHARA'] as const;
  for (const role of deniedViewRoles) {
    assert.equal(
      canAccessPortalPath('/portal/cbt/pengaturan', [role]),
      false,
      `Expected ${role} to be denied /portal/cbt/pengaturan`
    );
  }

  // Config write permission restricted strictly to SUPERADMIN & OPERATOR
  assert.equal(hasRolePermission(['SUPERADMIN'], PERMISSIONS.CBT_CONFIG_MANAGE), true);
  assert.equal(hasRolePermission(['OPERATOR'], PERMISSIONS.CBT_CONFIG_MANAGE), true);
  assert.equal(hasRolePermission(['GURU'], PERMISSIONS.CBT_CONFIG_MANAGE), false);
  assert.equal(hasRolePermission(['WAKA_KURIKULUM'], PERMISSIONS.CBT_CONFIG_MANAGE), false);
  assert.equal(hasRolePermission(['KEPALA_TU'], PERMISSIONS.CBT_CONFIG_MANAGE), false);
  assert.equal(hasRolePermission(['KEPALA_LEMBAGA'], PERMISSIONS.CBT_CONFIG_MANAGE), false);
});

test('CBT login helpers escape LIKE wildcards, validate credentials, detect staff email, guard redirects & storage, and sanitize branding', () => {
  // PostgREST LIKE wildcard escaping
  assert.equal(escapeCbtLikePattern('S-001_%\\admin'), 'S-001\\_\\%\\\\admin');

  // Username normalization & staff email detection
  assert.equal(normalizeCbtLoginUsername('  S-00123\u0000\n '), 'S-00123');
  assert.equal(looksLikeStaffEmail('guru@sekolah.sch.id'), true);
  assert.equal(looksLikeStaffEmail('S-0091234567'), false);

  // Form validation
  const okForm = validateCbtLoginFormInput({ username: ' S-0091234567 ', password: ' ABCD1234! ' });
  assert.equal(okForm.valid, true);
  assert.equal(okForm.normalizedUsername, 'S-0091234567');

  const emptyForm = validateCbtLoginFormInput({ username: '   ', password: '' });
  assert.equal(emptyForm.valid, false);
  assert.ok(emptyForm.errors.username);
  assert.ok(emptyForm.errors.password);

  const shortForm = validateCbtLoginFormInput({ username: 'A', password: '1' });
  assert.equal(shortForm.valid, false);
  assert.ok(shortForm.errors.username);
  assert.ok(shortForm.errors.password);

  const ctrlForm = validateCbtLoginFormInput({ username: 'S-123\x07', password: 'abc\ndef' });
  assert.equal(ctrlForm.valid, false);
  assert.ok(ctrlForm.errors.username);
  assert.ok(ctrlForm.errors.password);

  // Safe redirect path resolution
  assert.equal(resolveSafeCbtRedirectPath('/cbt'), '/cbt');
  assert.equal(resolveSafeCbtRedirectPath('/cbt/nilai'), '/cbt/nilai');
  assert.equal(resolveSafeCbtRedirectPath('/cbt/ujian/123?tab=1'), '/cbt/ujian/123?tab=1');
  assert.equal(resolveSafeCbtRedirectPath('/cbt/login'), '/cbt');
  assert.equal(resolveSafeCbtRedirectPath('/cbt/login?u=S-1'), '/cbt');
  assert.equal(resolveSafeCbtRedirectPath('//evil.com/cbt'), '/cbt');
  assert.equal(resolveSafeCbtRedirectPath('https://evil.com/cbt'), '/cbt');
  assert.equal(resolveSafeCbtRedirectPath('/portal/cbt'), '/cbt');
  assert.equal(resolveSafeCbtRedirectPath('/cbt\\evil'), '/cbt');
  assert.equal(resolveSafeCbtRedirectPath('/cbt\n'), '/cbt');

  // Countdown formatting
  assert.equal(formatLockoutCountdown(0), '00:00');
  assert.equal(formatLockoutCountdown(-5), '00:00');
  assert.equal(formatLockoutCountdown(125), '02:05');

  // Branding logo URL sanitization
  assert.equal(isValidBrandingLogoUrl('/icons/logo.png'), true);
  assert.equal(isValidBrandingLogoUrl('https://cdn.example.com/logo.png'), true);
  assert.equal(isValidBrandingLogoUrl('javascript:alert(1)'), false);
  assert.equal(isValidBrandingLogoUrl('data:text/html,<script>'), false);
  assert.equal(isValidBrandingLogoUrl('//evil.com/logo.png'), false);

  const safeBrand = normalizeCbtBranding({
    app_title: '  CBT Sekolah  ',
    logo_url: 'javascript:alert(1)',
  });
  assert.equal(safeBrand.app_title, 'CBT Sekolah');
  assert.equal(safeBrand.logo_url, null);

  // Error message fallback resolution
  assert.equal(resolveCbtLoginErrorMessage(409, { error: 'Konflik sesi' }), 'Konflik sesi');
  assert.ok(resolveCbtLoginErrorMessage(429, null).includes('Terlalu banyak'));
  assert.ok(resolveCbtLoginErrorMessage(401, null).includes('tidak sesuai'));

  // Safe localStorage wrapper (including throwing browser storage)
  const memMap = new Map<string, string>();
  const mockStorage = {
    getItem: (k: string) => memMap.get(k) ?? null,
    setItem: (k: string, v: string) => {
      memMap.set(k, v);
    },
    removeItem: (k: string) => {
      memMap.delete(k);
    },
  };
  assert.equal(safeWriteLastCbtUsername(' S-12345 ', true, mockStorage), true);
  assert.equal(memMap.get(CBT_LAST_USERNAME_STORAGE_KEY), 'S-12345');
  assert.equal(safeReadLastCbtUsername(mockStorage), 'S-12345');
  assert.equal(safeWriteLastCbtUsername('S-12345', false, mockStorage), true);
  assert.equal(safeReadLastCbtUsername(mockStorage), '');

  const throwingStorage = {
    getItem: () => {
      throw new Error('SecurityError');
    },
    setItem: () => {
      throw new Error('QuotaExceededError');
    },
    removeItem: () => {
      throw new Error('SecurityError');
    },
  };
  assert.equal(safeReadLastCbtUsername(throwingStorage), '');
  assert.equal(safeWriteLastCbtUsername('S-12345', true, throwingStorage), false);
});

test('CBT student session token verification rejects tampering/expiry and strips sessionToken from public profile', () => {
  const prevSecret = process.env.CBT_SESSION_SECRET;
  process.env.CBT_SESSION_SECRET = 'test-cbt-session-secret-minimum-32-chars-long';

  try {
    const signed = signCbtStudentSession({
      accountId: 'acc-1',
      studentId: 'stu-1',
      username: 'S-20260001',
      sessionToken: 'tok-secret-123',
    });

    const verified = verifyCbtStudentSessionToken(signed);
    assert.ok(verified);
    assert.equal(verified?.accountId, 'acc-1');
    assert.equal(verified?.studentId, 'stu-1');
    assert.equal(verified?.username, 'S-20260001');
    assert.equal(verified?.sessionToken, 'tok-secret-123');

    // Malformed & tampered tokens
    assert.equal(verifyCbtStudentSessionToken(null), null);
    assert.equal(verifyCbtStudentSessionToken('invalid-token'), null);
    assert.equal(verifyCbtStudentSessionToken(`${signed}tamper`), null);

    // Expired token
    const expiredPayload = Buffer.from(
      JSON.stringify({
        accountId: 'acc-1',
        studentId: 'stu-1',
        username: 'S-20260001',
        sessionToken: 'tok-secret-123',
        exp: Math.floor(Date.now() / 1000) - 60,
      }),
      'utf8'
    ).toString('base64url');
    assert.equal(verifyCbtStudentSessionToken(`${expiredPayload}.fakesig`), null);

    // Strip sessionToken from public profile
    const publicProfile = toPublicCbtStudent({
      accountId: 'acc-1',
      studentId: 'stu-1',
      username: 'S-20260001',
      participantNumber: '001',
      sessionToken: 'tok-secret-123',
      fullName: 'Siswa Uji',
      nis: '1234',
      nisn: '20260001',
      classroomId: 'cls-1',
      classroomName: 'IX-A',
      gradeLevel: '9',
      hasAvatar: false,
      avatarUrl: null,
    });
    assert.equal('sessionToken' in publicProfile, false);
    assert.equal(publicProfile.fullName, 'Siswa Uji');
    assert.equal(publicProfile.username, 'S-20260001');
  } finally {
    if (prevSecret === undefined) {
      delete process.env.CBT_SESSION_SECRET;
    } else {
      process.env.CBT_SESSION_SECRET = prevSecret;
    }
  }
});

test('CBT QR login HMAC tokens bind to passwordHash & term, remain compact, auto-revoke on reset, and parse scanned URLs safely', () => {
  const prevSecret = process.env.CBT_SESSION_SECRET;
  process.env.CBT_SESSION_SECRET = 'test-cbt-session-secret-minimum-32-chars-long';

  try {
    const accountId = '550e8400-e29b-41d4-a716-446655440000';
    const yearId = '660e8400-e29b-41d4-a716-446655440111';
    const hash1 = hashCbtPassword('ABCD2346!');
    const hash2 = hashCbtPassword('WXYZ7892?');

    const token = signCbtQrLoginToken({
      accountId,
      passwordHash: hash1,
      academicYearId: yearId,
      semester: 'GANJIL',
    });

    assert.ok(token.length <= 52, `Expected compact token <= 52 chars, got ${token.length}`);
    assert.equal(isValidCbtQrTokenSyntax(token), true);

    const parsed = parseCbtQrLoginToken(token);
    assert.deepEqual(parsed?.accountId, accountId);

    assert.equal(
      verifyCbtQrLoginToken(token, {
        accountId,
        passwordHash: hash1,
        academicYearId: yearId,
        semester: 'GANJIL',
      }),
      true
    );

    // Auto-invalidated on password reset
    assert.equal(
      verifyCbtQrLoginToken(token, {
        accountId,
        passwordHash: hash2,
        academicYearId: yearId,
        semester: 'GANJIL',
      }),
      false
    );

    // Auto-invalidated on semester/year change
    assert.equal(
      verifyCbtQrLoginToken(token, {
        accountId,
        passwordHash: hash1,
        academicYearId: yearId,
        semester: 'GENAP',
      }),
      false
    );

    // Tampered MAC rejected
    const tampered = `${token.slice(0, -1)}${token.endsWith('A') ? 'B' : 'A'}`;
    assert.equal(
      verifyCbtQrLoginToken(tampered, {
        accountId,
        passwordHash: hash1,
        academicYearId: yearId,
        semester: 'GANJIL',
      }),
      false
    );

    // QR payload extraction
    assert.deepEqual(
      extractCbtQrPayload(`https://simms.sch.id/cbt/login?qt=${encodeURIComponent(token)}`),
      { kind: 'qr_token', token }
    );
    assert.deepEqual(
      extractCbtQrPayload(`https://simms.sch.id/cbt/login/?qt=${encodeURIComponent(token)}`),
      { kind: 'qr_token', token }
    );
    assert.deepEqual(extractCbtQrPayload(token), { kind: 'qr_token', token });
    assert.deepEqual(extractCbtQrPayload('https://simms.sch.id/cbt/login?u=S-20260001'), {
      kind: 'legacy_username',
      username: 'S-20260001',
    });
    assert.deepEqual(extractCbtQrPayload('https://evil.example.com/phish?qt=123'), {
      kind: 'invalid',
    });
    assert.deepEqual(
      extractCbtQrPayload(`ftp://simms.sch.id/cbt/login?qt=${encodeURIComponent(token)}`),
      { kind: 'invalid' }
    );
    assert.deepEqual(
      extractCbtQrPayload(`https://simms.sch.id/cbt/login/extra?qt=${encodeURIComponent(token)}`),
      { kind: 'invalid' }
    );
    assert.deepEqual(extractCbtQrPayload('javascript:alert(1)'), { kind: 'invalid' });
    assert.deepEqual(extractCbtQrPayload('random-qr-text'), { kind: 'invalid' });

    // Config toggle default & mapping
    assert.equal(DEFAULT_CBT_CONFIG_FORM.allowQrLogin, false);
    const mappedCfg = mapConfigRowToFormState({
      id: 'default',
      app_title: 'CBT',
      app_subtitle: 'Sub',
      max_violations: 3,
      show_exam_result: true,
      enable_essay_canvas: true,
      enable_portrait_lock: false,
      portrait_grace_seconds: 20,
      question_input_start_at: null,
      question_input_end_at: null,
      enable_teacher_reminder: false,
      auto_activate_exams: true,
      auto_timeout_attempts: true,
      allow_student_exam_card: true,
      allow_qr_login: true,
      ai_provider: 'NONE',
      ai_model: null,
      updated_by: null,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    });
    assert.equal(mappedCfg.allowQrLogin, true);
  } finally {
    if (prevSecret === undefined) {
      delete process.env.CBT_SESSION_SECRET;
    } else {
      process.env.CBT_SESSION_SECRET = prevSecret;
    }
  }
});

test('CBT student dashboard helpers enforce status transitions, action guards, PIN validation, filtering, and safe formatting', () => {
  const sampleExams: CbtStudentExamItem[] = [
    {
      id: 'ex-1',
      title: 'UTS Matematika Wajib',
      category: 'PTS_STS',
      status: 'ACTIVE',
      subject_name: 'Matematika',
      start_at: '2026-10-10T08:00:00.000Z',
      end_at: '2026-10-10T10:00:00.000Z',
      duration_minutes: 90,
      timing_mode: 'GLOBAL',
      require_landscape: true,
      schedule: { id: 'sch-1', name: 'PTS Ganjil 2026', category: 'PTS_STS' },
      passing_grade: 75,
      require_pin: true,
      student_status: 'BELUM_DIMULAI',
      can_view_result: true,
      attempt: null,
    },
    {
      id: 'ex-2',
      title: 'Kuis Bahasa Indonesia',
      category: 'KUIS_HARIAN',
      status: 'ACTIVE',
      subject_name: 'Bahasa Indonesia',
      start_at: '2026-10-10T07:00:00.000Z',
      end_at: '2026-10-10T12:00:00.000Z',
      duration_minutes: 45,
      timing_mode: 'PER_TYPE',
      require_landscape: false,
      schedule: null,
      passing_grade: 78,
      require_pin: false,
      student_status: 'SEDANG',
      can_view_result: false,
      attempt: {
        id: 'att-2',
        status: 'IN_PROGRESS',
        final_score: null,
      },
    },
    {
      id: 'ex-3',
      title: 'PAS Fisika',
      category: 'PAS_SAS',
      status: 'CLOSED',
      subject_name: 'Fisika',
      start_at: '2026-10-08T08:00:00.000Z',
      end_at: '2026-10-09T10:00:00.000Z',
      duration_minutes: 120,
      timing_mode: 'GLOBAL',
      require_landscape: false,
      schedule: { id: 'sch-2', name: 'PAS Ganjil 2026', category: 'PAS_SAS' },
      passing_grade: 75,
      require_pin: false,
      student_status: 'SELESAI',
      can_view_result: true,
      attempt: {
        id: 'att-3',
        status: 'GRADED',
        final_score: 92,
      },
    },
  ];

  // Time-based effective status resolution
  assert.equal(
    resolveEffectiveStudentExamStatus(
      sampleExams[0],
      new Date('2026-10-10T07:30:00.000Z').getTime()
    ),
    'BELUM_DIMULAI'
  );
  assert.equal(
    resolveEffectiveStudentExamStatus(
      sampleExams[0],
      new Date('2026-10-10T08:30:00.000Z').getTime()
    ),
    'AKTIF'
  );
  assert.equal(
    resolveEffectiveStudentExamStatus(
      sampleExams[0],
      new Date('2026-10-10T10:05:00.000Z').getTime()
    ),
    'BERAKHIR'
  );
  // Active attempt status must stay preserved regardless of clock
  assert.equal(
    resolveEffectiveStudentExamStatus(
      sampleExams[1],
      new Date('2026-10-10T15:00:00.000Z').getTime()
    ),
    'SEDANG'
  );
  assert.equal(
    resolveEffectiveStudentExamStatus(
      sampleExams[2],
      new Date('2026-10-10T15:00:00.000Z').getTime()
    ),
    'SELESAI'
  );

  // Action allowlist guard
  assert.equal(canStudentOpenExamAction('AKTIF', false), 'START');
  assert.equal(canStudentOpenExamAction('SEDANG', true), 'RESUME');
  assert.equal(canStudentOpenExamAction('SELESAI', true), 'RESULT');
  assert.equal(canStudentOpenExamAction('SELESAI', false), 'NONE');
  assert.equal(canStudentOpenExamAction('BELUM_DIMULAI', false), 'NONE');
  assert.equal(canStudentOpenExamAction('BERAKHIR', false), 'NONE');
  assert.equal(canStudentOpenExamAction('DISKUALIFIKASI', true), 'NONE');

  // Mobile landscape gate check
  assert.equal(
    shouldRequireMobileLandscapeGate({
      requireLandscape: true,
      viewportWidth: 390,
      viewportHeight: 844,
    }),
    true
  );
  assert.equal(
    shouldRequireMobileLandscapeGate({
      requireLandscape: true,
      viewportWidth: 844,
      viewportHeight: 390,
    }),
    false
  );
  assert.equal(
    shouldRequireMobileLandscapeGate({
      requireLandscape: false,
      viewportWidth: 390,
      viewportHeight: 844,
    }),
    false
  );

  // PIN validation (standar ketat 6 digit angka)
  assert.deepEqual(validateExamPinInput(' 482910 '), {
    valid: true,
    normalizedPin: '482910',
    error: null,
  });
  assert.equal(validateExamPinInput(' ab12 ').valid, false);
  assert.equal(validateExamPinInput('12345').valid, false);
  assert.equal(validateExamPinInput('1234567').valid, false);
  assert.equal(validateExamPinInput('   ').valid, false);
  assert.equal(validateExamPinInput('12\u00003').valid, false);
  assert.equal(validateExamPinInput('A'.repeat(40)).valid, false);

  // Counts & filtering
  const counts = computeStudentExamCounts(sampleExams);
  assert.equal(counts.ALL, 3);
  assert.equal(counts.BELUM_DIMULAI, 1);
  assert.equal(counts.SEDANG, 1);
  assert.equal(counts.SELESAI, 1);
  assert.equal(counts.BERAKHIR, 0);

  assert.equal(filterStudentExams(sampleExams, 'ALL', '').length, 3);
  assert.equal(filterStudentExams(sampleExams, 'SEDANG', '').length, 1);
  assert.equal(filterStudentExams(sampleExams, 'ALL', 'matematika')[0]?.id, 'ex-1');
  assert.equal(filterStudentExams(sampleExams, 'ALL', 'pas ganjil')[0]?.id, 'ex-3');
  assert.equal(filterStudentExams(sampleExams, 'AKTIF', 'matematika').length, 0);

  // Formatting & metadata helpers
  const sameDay = formatStudentExamWindow(
    '2026-10-10T01:00:00.000Z',
    '2026-10-10T03:00:00.000Z'
  );
  assert.ok(sameDay.includes('–'));
  const multiDay = formatStudentExamWindow(
    '2026-10-08T01:00:00.000Z',
    '2026-10-09T03:00:00.000Z'
  );
  assert.ok(multiDay.includes('08') && multiDay.includes('09'));
  assert.equal(formatStudentExamWindow('invalid', '2026-10-09T03:00:00.000Z'), 'Jadwal tidak valid');

  assert.equal(
    formatStudentHeaderSubtitle('XII IPA 1', '123456', '001'),
    'XII IPA 1 · No. 001 · 123456'
  );
  assert.equal(formatStudentHeaderSubtitle(null, null, null), 'Peserta Ujian CBT');
  assert.equal(getCbtStudentStatusMeta('UNKNOWN').label, 'Tidak Diketahui');
  assert.ok(resolveCbtDashboardErrorMessage(401, null).includes('berakhir'));
  assert.equal(
    resolveCbtDashboardErrorMessage(403, { error: 'PIN salah' }),
    'PIN salah'
  );

  // Public student sanitization check
  const pub = toPublicCbtStudent({
    accountId: 'acc-1',
    studentId: 'stu-1',
    username: 'u1',
    participantNumber: '001',
    sessionToken: 'super-secret-token',
    fullName: 'Siswa Uji',
    nis: '100',
    nisn: '200',
    classroomId: 'cls-1',
    classroomName: 'XI A',
    gradeLevel: '11',
    hasAvatar: false,
    avatarUrl: null,
  });
  assert.equal('sessionToken' in pub, false);
  assert.equal(pub.fullName, 'Siswa Uji');
});

test('CBT student grades helpers classify scores, summarize KPIs, filter/sort, paginate, and validate detail links', () => {
  const validUuid1 = '11111111-1111-4111-8111-111111111111';
  const validUuid2 = '22222222-2222-4222-8222-222222222222';
  const validUuid3 = '33333333-3333-4333-8333-333333333333';
  const validUuid4 = '44444444-4444-4444-8444-444444444444';

  const allExams: CbtStudentExamItem[] = [
    {
      id: 'g-1',
      title: 'PAS Matematika',
      category: 'PAS_SAS',
      subject_name: 'Matematika',
      start_at: '2026-10-01T08:00:00.000Z',
      end_at: '2026-10-01T10:00:00.000Z',
      duration_minutes: 90,
      schedule: { id: 's-1', name: 'PAS Ganjil', category: 'PAS_SAS' },
      passing_grade: 75,
      require_pin: false,
      student_status: 'SELESAI',
      can_view_result: true,
      attempt: {
        id: validUuid1,
        status: 'GRADED',
        final_score: 88.5,
        submitted_at: '2026-10-01T09:15:00.000Z',
        essay_graded_at: '2026-10-01T12:00:00.000Z',
      },
    },
    {
      id: 'g-2',
      title: 'Kuis Biologi',
      category: 'KUIS_HARIAN',
      subject_name: 'Biologi',
      start_at: '2026-10-02T08:00:00.000Z',
      end_at: '2026-10-02T09:00:00.000Z',
      duration_minutes: 45,
      schedule: null,
      passing_grade: 75,
      require_pin: false,
      student_status: 'SELESAI',
      can_view_result: true,
      attempt: {
        id: validUuid2,
        status: 'SUBMITTED',
        final_score: 64,
        submitted_at: '2026-10-02T08:40:00.000Z',
        essay_graded_at: null,
      },
    },
    {
      id: 'g-3',
      title: 'UH Sejarah',
      category: 'PH',
      subject_name: 'Sejarah',
      start_at: '2026-10-03T08:00:00.000Z',
      end_at: '2026-10-03T09:00:00.000Z',
      duration_minutes: 60,
      schedule: null,
      passing_grade: 70,
      require_pin: false,
      student_status: 'SELESAI',
      can_view_result: true,
      attempt: {
        id: validUuid3,
        status: 'SUBMITTED',
        final_score: null,
        submitted_at: '2026-10-03T08:50:00.000Z',
        essay_graded_at: null,
      },
    },
    {
      id: 'g-4',
      title: 'Tryout Bahasa Inggris',
      category: 'TRYOUT',
      subject_name: 'Bahasa Inggris',
      start_at: '2026-10-04T08:00:00.000Z',
      end_at: '2026-10-04T10:00:00.000Z',
      duration_minutes: 90,
      schedule: null,
      passing_grade: 75,
      require_pin: false,
      student_status: 'SELESAI',
      can_view_result: false,
      attempt: {
        id: validUuid4,
        status: 'GRADED',
        final_score: null,
        submitted_at: '2026-10-04T09:30:00.000Z',
      },
    },
    {
      id: 'g-5',
      title: 'Ujian Aktif Belum Selesai',
      category: 'PH',
      subject_name: 'Kimia',
      start_at: '2026-10-05T08:00:00.000Z',
      end_at: '2026-10-05T09:00:00.000Z',
      duration_minutes: 60,
      schedule: null,
      passing_grade: 75,
      require_pin: false,
      student_status: 'AKTIF',
      can_view_result: true,
      attempt: null,
    },
  ];

  const finished = extractFinishedStudentExams(allExams);
  assert.equal(finished.length, 4);

  assert.equal(classifyStudentGrade(finished[0]), 'TUNTAS');
  assert.equal(classifyStudentGrade(finished[1]), 'BELUM_TUNTAS');
  assert.equal(classifyStudentGrade(finished[2]), 'MENUNGGU');
  assert.equal(classifyStudentGrade(finished[3]), 'DISEMBUNYIKAN');
  assert.equal(
    classifyStudentGrade({
      can_view_result: true,
      passing_grade: 75,
      attempt: { id: validUuid1, status: 'GRADED', final_score: Number.NaN },
    }),
    'MENUNGGU'
  );

  assert.equal(isEssayGradingPending(finished[0]), false);
  assert.equal(isEssayGradingPending(finished[1]), true);
  assert.equal(isEssayGradingPending(finished[3]), false);

  assert.equal(formatStudentScore(88.5), '88.5');
  assert.equal(formatStudentScore(90), '90');
  assert.equal(formatStudentScore(null), '-');
  assert.equal(formatSubmittedTimestamp(null), 'Waktu kumpul belum tercatat');
  assert.equal(formatSubmittedTimestamp('invalid-date'), 'Waktu kumpul tidak valid');
  assert.ok(formatSubmittedTimestamp('2026-10-01T09:15:00.000Z').includes('2026'));

  const summary = computeStudentGradesSummary(finished);
  assert.equal(summary.total, 4);
  assert.equal(summary.tuntas, 1);
  assert.equal(summary.belumTuntas, 1);
  assert.equal(summary.menunggu, 1);
  assert.equal(summary.disembunyikan, 1);
  assert.equal(summary.visibleScoreCount, 2);
  assert.equal(summary.averageScore, 76.3);
  assert.equal(summary.highestScore, 88.5);

  // Filter & sort modes
  assert.equal(
    filterAndSortStudentGrades(finished, {
      filter: 'TUNTAS',
      searchQuery: '',
      sort: 'TERBARU',
    }).length,
    1
  );
  assert.equal(
    filterAndSortStudentGrades(finished, {
      filter: 'ALL',
      searchQuery: 'pas ganjil',
      sort: 'TERBARU',
    })[0]?.id,
    'g-1'
  );
  assert.deepEqual(
    filterAndSortStudentGrades(finished, {
      filter: 'ALL',
      searchQuery: '',
      sort: 'NILAI_TERTINGGI',
    }).map((e) => e.id),
    ['g-1', 'g-2', 'g-4', 'g-3']
  );
  assert.deepEqual(
    filterAndSortStudentGrades(finished, {
      filter: 'ALL',
      searchQuery: '',
      sort: 'NILAI_TERENDAH',
    }).map((e) => e.id),
    ['g-2', 'g-1', 'g-4', 'g-3']
  );
  assert.deepEqual(
    filterAndSortStudentGrades(finished, {
      filter: 'ALL',
      searchQuery: '',
      sort: 'JUDUL',
    }).map((e) => e.id),
    ['g-2', 'g-1', 'g-4', 'g-3']
  );

  // Pagination & safe detail href
  const page1 = paginateGradeItems([1, 2, 3, 4, 5], 1, 2);
  assert.deepEqual(page1, { items: [1, 2], currentPage: 1, totalPages: 3, totalItems: 5 });
  const clamped = paginateGradeItems([1, 2, 3, 4, 5], 99, 2);
  assert.deepEqual(clamped, { items: [5], currentPage: 3, totalPages: 3, totalItems: 5 });

  assert.equal(buildSafeAttemptResultHref(validUuid1), `/cbt/hasil/${validUuid1}`);
  assert.equal(buildSafeAttemptResultHref('../evil'), null);
  assert.equal(buildSafeAttemptResultHref(null), null);
});

test('CBT exam runner helpers enforce safe redirects, queue retention, canvas validation, timers, and progress/filter integrity', () => {
  const examUuid = '550e8400-e29b-41d4-a716-446655440000';

  // Safe login redirect URLs (anti open-redirect)
  assert.equal(
    buildExamLoginRedirectUrl(`/cbt/ujian/${examUuid}`, true),
    `/cbt/login?reason=expired&next=%2Fcbt%2Fujian%2F${examUuid}`
  );
  assert.equal(
    buildExamLoginRedirectUrl(`/cbt/ujian/${examUuid}`, false),
    `/cbt/login?next=%2Fcbt%2Fujian%2F${examUuid}`
  );
  assert.equal(
    buildExamLoginRedirectUrl('https://evil.example.com', true),
    '/cbt/login?reason=expired&next=%2Fcbt'
  );
  assert.equal(
    buildExamLoginRedirectUrl('//evil.example.com', false),
    '/cbt/login?next=%2Fcbt'
  );

  // formatTimer & 5-minute warning logic
  assert.equal(formatTimer(0), '00:00');
  assert.equal(formatTimer(-5), '00:00');
  assert.equal(formatTimer(Number.NaN), '00:00');
  assert.equal(formatTimer(3661), '01:01:01');

  // Short 5-minute exam must NOT trigger 5-min warning
  assert.equal(
    shouldTriggerFiveMinuteWarning({
      effectiveRemainingSec: 250,
      timingMode: 'GLOBAL',
      examDurationMinutes: 5,
      alreadyWarned5m: false,
    }),
    false
  );
  // 60-minute exam triggers at 300s..61s
  assert.equal(
    shouldTriggerFiveMinuteWarning({
      effectiveRemainingSec: 250,
      timingMode: 'GLOBAL',
      examDurationMinutes: 60,
      alreadyWarned5m: false,
    }),
    true
  );
  assert.equal(
    shouldTriggerFiveMinuteWarning({
      effectiveRemainingSec: 250,
      timingMode: 'PER_TYPE',
      activeSectionBaseSec: 180,
      examDurationMinutes: 60,
      alreadyWarned5m: false,
    }),
    false
  );
  assert.equal(
    shouldTriggerFiveMinuteWarning({
      effectiveRemainingSec: 250,
      timingMode: 'PER_TYPE',
      activeSectionBaseSec: 900,
      examDurationMinutes: 60,
      alreadyWarned5m: false,
    }),
    true
  );

  // Offline queue storage resilience
  const memMap = new Map<string, string>();
  const mockStorage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> = {
    getItem: (k) => memMap.get(k) ?? null,
    setItem: (k, v) => {
      memMap.set(k, v);
    },
    removeItem: (k) => {
      memMap.delete(k);
    },
  };
  memMap.set('simms_cbt_offline_queue_att-1', '{corrupt-json');
  assert.deepEqual(readOfflineQueue('att-1', mockStorage), {});
  writeOfflineQueue(
    'att-1',
    {
      q1: {
        answer_json: { selectedOptionId: 'a' },
        is_flagged: false,
        essay_canvas_url: null,
        client_answered_at: '2026-10-10T08:00:00.000Z',
      },
    },
    mockStorage
  );
  assert.equal(Object.keys(readOfflineQueue('att-1', mockStorage)).length, 1);
  writeOfflineQueue('att-1', {}, mockStorage);
  assert.equal(memMap.has('simms_cbt_offline_queue_att-1'), false);

  // Offline queue drop vs retain decisions
  assert.equal(shouldDropOfflineQueueItem(200, { ok: true }), true);
  assert.equal(shouldDropOfflineQueueItem(200, { ok: false, status: 'LOCKED' }), false);
  assert.equal(shouldDropOfflineQueueItem(400, { ok: false }), true);
  assert.equal(shouldDropOfflineQueueItem(404, { ok: false }), true);
  assert.equal(shouldDropOfflineQueueItem(409, { ok: false }), true);
  assert.equal(shouldDropOfflineQueueItem(401, { error: 'expired' }), false);
  assert.equal(shouldDropOfflineQueueItem(403, { error: 'locked' }), false);
  assert.equal(shouldDropOfflineQueueItem(429, { error: 'rate limit' }), false);
  assert.equal(shouldDropOfflineQueueItem(500, { error: 'db err' }), false);

  // Attempt API error resolution
  assert.equal(resolveAttemptApiError(401, null).kind, 'UNAUTHORIZED');
  assert.equal(resolveAttemptApiError(403, { disqualified: true }).kind, 'DISQUALIFIED');
  assert.equal(resolveAttemptApiError(200, { status: 'LOCKED' }).kind, 'LOCKED');
  assert.equal(
    resolveAttemptApiError(409, { submitted: true, attemptId: 'att-9' }).kind,
    'SUBMITTED'
  );
  assert.equal(resolveAttemptApiError(503, null).kind, 'RETRYABLE');

  // Canvas data URL validation
  assert.equal(isValidCanvasDataUrl(null), true);
  assert.equal(isValidCanvasDataUrl('data:image/png;base64,iVBORw0KGgo='), true);
  assert.equal(isValidCanvasDataUrl('/api/cbt/media/proxy?key=cbt-images%2Fabc.png'), true);
  assert.equal(isValidCanvasDataUrl('javascript:alert(1)'), false);
  assert.equal(isValidCanvasDataUrl('https://evil.example.com/a.png'), false);
  assert.equal(isValidCanvasDataUrl('data:text/html;base64,PHNjcmlwdD4='), false);

  // Question answer / validation / progress / navigator filtering
  const qs: ExamQuestion[] = [
    {
      id: 'q-pg',
      question_type: 'PG',
      order_no: 1,
      content_html: '<p>PG</p>',
      media_url: null,
      audio_url: null,
      options_json: [
        { id: 'a', text: 'A' },
        { id: 'b', text: 'B' },
      ],
      essay_min_chars: 0,
      weight: 1,
    },
    {
      id: 'q-pgk',
      question_type: 'PG_KOMPLEKS',
      order_no: 2,
      content_html: '<p>PGK</p>',
      media_url: null,
      audio_url: null,
      options_json: [
        { id: 'a', text: 'A' },
        { id: 'b', text: 'B' },
        { id: 'c', text: 'C' },
      ],
      essay_min_chars: 0,
      weight: 1,
    },
    {
      id: 'q-bs',
      question_type: 'BENAR_SALAH',
      order_no: 3,
      content_html: '<p>BS</p>',
      media_url: null,
      audio_url: null,
      options_json: [
        { id: 's1', text: 'S1' },
        { id: 's2', text: 'S2' },
      ],
      essay_min_chars: 0,
      weight: 1,
    },
    {
      id: 'q-essay',
      question_type: 'ESAI',
      order_no: 4,
      content_html: '<p>Esai</p>',
      media_url: null,
      audio_url: null,
      options_json: null,
      essay_min_chars: 20,
      weight: 5,
    },
  ];
  const ansMap: Record<string, Record<string, unknown>> = {
    'q-pg': { selectedOptionId: 'a' },
    'q-pgk': { selectedOptionIds: ['a'] },
    'q-bs': { statements: { s1: true } },
    'q-essay': { text: 'Singkat' },
  };
  // Include an extraneous stale flag key to ensure progress ignores non-exam question IDs
  const flagMap: Record<string, boolean> = { 'q-pgk': true, 'stale-id': true };
  const canvasMap: Record<string, string> = {};

  assert.equal(isQuestionAnswered(qs[0], ansMap, canvasMap), true);
  assert.equal(isQuestionAnswered(qs[3], ansMap, canvasMap), true);
  assert.ok(getQuestionPgkIssue(qs[1], ansMap));
  assert.ok(getPartialAnswerIssue(qs[2], ansMap));
  assert.equal(
    getShortEssaysInScope(
      qs.map((q, idx) => ({ q, idx, no: idx + 1 })),
      ansMap,
      canvasMap
    ).length,
    1
  );

  const progress = computeExamProgress(qs, ansMap, flagMap, canvasMap);
  assert.deepEqual(progress, {
    total: 4,
    answered: 4,
    unanswered: 0,
    flagged: 1,
    percent: 100,
  });

  const indexed = qs.map((q, idx) => ({ q, idx }));
  assert.equal(filterNavigatorIndices(indexed, 'ALL', ansMap, flagMap, canvasMap).length, 4);
  assert.equal(
    filterNavigatorIndices(indexed, 'UNANSWERED', ansMap, flagMap, canvasMap).length,
    0
  );
  assert.deepEqual(
    filterNavigatorIndices(indexed, 'FLAGGED', ansMap, flagMap, canvasMap).map((x) => x.q.id),
    ['q-pgk']
  );
});

test('CBT student result helpers enforce safe redirects, API error mapping, attempt ordering, plain formatters, outcome badges, filtering, and pagination', () => {
  const validAttemptUuid = '550e8400-e29b-41d4-a716-446655440123';
  const validExamUuid = '660e8400-e29b-41d4-a716-446655440456';

  // Safe login redirect URLs
  assert.equal(
    buildResultLoginRedirectUrl(validAttemptUuid, true),
    `/cbt/login?reason=expired&next=%2Fcbt%2Fhasil%2F${validAttemptUuid}`
  );
  assert.equal(
    buildResultLoginRedirectUrl(validAttemptUuid, false),
    `/cbt/login?next=%2Fcbt%2Fhasil%2F${validAttemptUuid}`
  );
  assert.equal(
    buildResultLoginRedirectUrl('../evil', true),
    '/cbt/login?reason=expired&next=%2Fcbt'
  );
  assert.equal(buildResultLoginRedirectUrl(null, false), '/cbt/login?next=%2Fcbt');

  // API error classification
  assert.equal(resolveStudentResultApiError(401, null).kind, 'UNAUTHORIZED');
  assert.deepEqual(
    resolveStudentResultApiError(409, {
      code: 'ATTEMPT_IN_PROGRESS',
      examId: validExamUuid,
      error: 'Masih berlangsung',
    }),
    { kind: 'IN_PROGRESS', message: 'Masih berlangsung', examId: validExamUuid }
  );
  assert.equal(
    resolveStudentResultApiError(409, {
      code: 'ATTEMPT_IN_PROGRESS',
      examId: 'not-a-uuid',
    }).examId,
    null
  );
  assert.equal(
    resolveStudentResultApiError(403, { code: 'ATTEMPT_LOCKED', examId: validExamUuid }).kind,
    'LOCKED'
  );
  assert.equal(
    resolveStudentResultApiError(403, { code: 'ATTEMPT_DISQUALIFIED' }).kind,
    'DISQUALIFIED'
  );
  assert.equal(resolveStudentResultApiError(400, null).kind, 'INVALID_ID');
  assert.equal(resolveStudentResultApiError(404, null).kind, 'NOT_FOUND');
  assert.equal(resolveStudentResultApiError(503, null).kind, 'RETRYABLE');

  // Attempt question ordering
  const rawQuestions = [{ id: 'q1' }, { id: 'q2' }, { id: 'q3' }, { id: 'q4' }];
  assert.deepEqual(
    orderQuestionsForAttempt(rawQuestions, ['q3', 'q1', 'missing-id']).map((q) => q.id),
    ['q3', 'q1', 'q2', 'q4']
  );
  assert.deepEqual(
    orderQuestionsForAttempt(rawQuestions, null).map((q) => q.id),
    ['q1', 'q2', 'q3', 'q4']
  );

  // Plain-text formatters preserve math < and > without HTML stripping bugs
  assert.equal(formatReviewKeyPlain('PG', { correctOptionId: 'B' }), 'Opsi B');
  assert.equal(
    formatReviewKeyPlain('PG_KOMPLEKS', { correctOptionIds: ['A', 'C'] }),
    'Opsi A, C'
  );
  assert.equal(
    formatReviewKeyPlain('BENAR_SALAH', { statements: { p1: true, p2: false } }),
    'p1: Benar · p2: Salah'
  );
  assert.equal(
    formatReviewKeyPlain('MENJODOHKAN', { pairs: { L1: '<p>2 &lt; 5</p>' } }),
    'L1 → 2 < 5'
  );
  assert.equal(
    formatReviewKeyPlain('ISIAN_SINGKAT', { acceptedAnswers: ['x < 5', 'x > 1'] }),
    'x < 5 / x > 1'
  );
  assert.equal(
    formatReviewKeyPlain('ISIAN_SINGKAT', {
      blanks: [{ label: 'Kolom 1', acceptedAnswers: ['42'] }],
    }),
    'Kolom 1: 42'
  );
  assert.equal(formatReviewKeyPlain('ESAI', null), '-');
  assert.equal(formatReviewKeyPlain('PG', {}), '-');

  assert.equal(formatStudentAnswerPlain('PG', { selectedOptionId: 'C' }), 'Opsi C');
  assert.equal(
    formatStudentAnswerPlain('ISIAN_SINGKAT', { text: 'x < 5' }),
    'x < 5'
  );
  assert.equal(
    formatStudentAnswerPlain('ISIAN_SINGKAT', { blanks: { b1: '7', b2: '' } }),
    'Isian 1 (b1): 7 | Isian 2 (b2): (Kosong)'
  );
  assert.equal(formatStudentAnswerPlain('ESAI', null), 'Tidak dijawab');

  // Outcome badge (distinguishes essay_pending from Belum Tuntas)
  assert.equal(
    getResultOutcomeBadge({ final_score: 40, essay_pending: true }, 75).kind,
    'SEMENTARA'
  );
  assert.equal(
    getResultOutcomeBadge({ final_score: 80, essay_pending: false }, 75).kind,
    'TUNTAS'
  );
  assert.equal(
    getResultOutcomeBadge({ final_score: 60, essay_pending: false }, 75).kind,
    'BELUM_TUNTAS'
  );

  // Summary, filter & pagination
  const items: StudentResultItem[] = [
    {
      no: 1,
      question_id: 'q1',
      question_type: 'PG',
      content_html: '<p>Hitung luas persegi panjang</p>',
      weight: 1,
      is_correct: true,
      score_awarded: 1,
      grader_note: null,
    },
    {
      no: 2,
      question_id: 'q2',
      question_type: 'ISIAN_SINGKAT',
      content_html: '<p>Nilai x yang memenuhi pertidaksamaan</p>',
      weight: 2,
      is_correct: false,
      score_awarded: 0,
      grader_note: 'Periksa tanda negatif',
    },
    {
      no: 3,
      question_id: 'q3',
      question_type: 'ESAI',
      content_html: '<p>Jelaskan proses fotosintesis</p>',
      weight: 5,
      is_correct: null,
      score_awarded: 0,
      grader_note: null,
    },
  ];

  const summary = computeResultItemsSummary(items);
  assert.deepEqual(summary, {
    total: 3,
    correct: 1,
    wrong: 1,
    pending: 1,
    totalWeight: 8,
    totalAwarded: 1,
    availableTypes: ['PG', 'ISIAN_SINGKAT', 'ESAI'],
  });

  assert.deepEqual(
    filterResultItems(items, {
      statusFilter: 'WRONG',
      typeFilter: 'ALL',
      searchQuery: '',
    }).map((x) => x.question_id),
    ['q2']
  );
  assert.deepEqual(
    filterResultItems(items, {
      statusFilter: 'ALL',
      typeFilter: 'ESAI',
      searchQuery: 'fotosintesis',
    }).map((x) => x.question_id),
    ['q3']
  );
  assert.deepEqual(
    filterResultItems(items, {
      statusFilter: 'ALL',
      typeFilter: 'ALL',
      searchQuery: 'tanda negatif',
    }).map((x) => x.question_id),
    ['q2']
  );
  assert.deepEqual(
    filterResultItems(items, {
      statusFilter: 'ALL',
      typeFilter: 'ALL',
      searchQuery: '#1',
    }).map((x) => x.question_id),
    ['q1']
  );

  const paged = paginateResultItems(items, 99, 2);
  assert.equal(paged.currentPage, 2);
  assert.equal(paged.totalPages, 2);
  assert.equal(paged.startIndex, 3);
  assert.equal(paged.endIndex, 3);
  assert.deepEqual(
    paged.items.map((x) => x.question_id),
    ['q3']
  );
});

test('CBT exam preview helpers enforce safe portal login redirects, API error mapping, and local simulation grading with diagnostics', () => {
  const validExamUuid = '550e8400-e29b-41d4-a716-446655440999';

  assert.equal(
    buildPreviewPortalLoginRedirectUrl(validExamUuid),
    `/login?next=%2Fcbt%2Fpreview%2F${validExamUuid}`
  );
  assert.equal(
    buildPreviewPortalLoginRedirectUrl('../evil'),
    '/login?next=%2Fportal%2Fcbt%2Fbank-soal'
  );
  assert.equal(
    buildPreviewBackHref(validExamUuid),
    `/portal/cbt/bank-soal?exam_id=${validExamUuid}`
  );
  assert.equal(buildPreviewBackHref(null), '/portal/cbt/bank-soal');

  assert.equal(resolvePreviewApiError(401, null).kind, 'UNAUTHORIZED');
  assert.equal(resolvePreviewApiError(403, { error: 'Ditolak' }).kind, 'FORBIDDEN');
  assert.equal(resolvePreviewApiError(404, null).kind, 'NOT_FOUND');
  assert.equal(resolvePreviewApiError(400, null).kind, 'INVALID_ID');
  assert.equal(resolvePreviewApiError(503, null).kind, 'RETRYABLE');

  const previewQuestions: PreviewQuestion[] = [
    {
      id: 'pq-1',
      question_type: 'PG',
      order_no: 1,
      content_html: '<p>2 + 2 = ?</p>',
      media_url: null,
      audio_url: null,
      options_json: [
        { id: 'A', text: '3' },
        { id: 'B', text: '4' },
      ],
      answer_key_json: { correctOptionId: 'B' },
      essay_rubric: null,
      essay_min_chars: 0,
      weight: 2,
    },
    {
      id: 'pq-2',
      question_type: 'PG_KOMPLEKS',
      order_no: 2,
      content_html: '<p>Pilih bilangan prima</p>',
      media_url: null,
      audio_url: null,
      options_json: [
        { id: 'A', text: '2' },
        { id: 'B', text: '3' },
        { id: 'C', text: '4' },
      ],
      answer_key_json: { correctOptionIds: ['A', 'B'] },
      essay_rubric: null,
      essay_min_chars: 0,
      weight: 2,
    },
    {
      id: 'pq-3',
      question_type: 'ESAI',
      order_no: 3,
      content_html: '<p>Jelaskan</p>',
      media_url: null,
      audio_url: null,
      options_json: null,
      answer_key_json: {},
      essay_rubric: '<p>Rubrik</p>',
      essay_min_chars: 10,
      weight: 4,
    },
  ];

  const simSummary = computePreviewSimulationSummary(
    previewQuestions,
    {
      'pq-1': { selectedOptionId: 'B' },
      'pq-2': { selectedOptionIds: ['A'] }, // invalid: only 1 option
      'pq-3': { text: 'asdf' }, // invalid: placeholder/gibberish text
    },
    { 'pq-1': true, 'stale-key': true },
    {},
    'Matematika'
  );

  assert.equal(simSummary.correctObjCount, 1);
  assert.equal(simSummary.totalObjCount, 2);
  assert.equal(simSummary.essayCount, 1);
  assert.equal(simSummary.earnedWeight, 3);
  assert.equal(simSummary.totalObjWeight, 4);
  assert.equal(simSummary.totalAllWeight, 8);
  assert.equal(simSummary.scaledScore, 37.5);
  assert.equal(simSummary.answeredCount, 3);
  assert.equal(simSummary.unansweredCount, 0);
  assert.equal(simSummary.flaggedCount, 1);
  assert.equal(simSummary.invalidPgkItems.length, 1);
  assert.equal(simSummary.invalidPgkItems[0]?.no, 2);
  assert.equal(simSummary.invalidTextItems.length, 1);
  assert.equal(simSummary.invalidTextItems[0]?.no, 3);
});

test('hasArabicText & isPredominantlyArabic mendeteksi aksara Arab murni, campuran, dan Latin', () => {
  assert.equal(hasArabicText('بِسْمِ اللَّهِ الرَّحْمَنِ الرَّحِيمِ'), true);
  assert.equal(hasArabicText('Jawaban: كِتَابٌ'), true);
  assert.equal(hasArabicText('Hello dunia 123'), false);
  assert.equal(hasArabicText(''), false);
  assert.equal(hasArabicText(null), false);

  assert.equal(isPredominantlyArabic('بِسْمِ اللَّهِ الرَّحْمَنِ الرَّحِيمِ'), true);
  assert.equal(isPredominantlyArabic('ذَهَبَ أَحْمَدُ إِلَى الْمَدْرَسَةِ ٣ مَرَّاتٍ 5'), true);
  assert.equal(isPredominantlyArabic('اِقْرَأْ {{1}} الْكِتَابَ'), true);
  assert.equal(
    isPredominantlyArabic('Terjemahkan kalimat berikut ke bahasa Indonesia: كِتَابٌ'),
    false
  );
  assert.equal(isPredominantlyArabic('Soal matematika biasa tanpa huruf Arab'), false);
});

test('sanitizeRichTextHtml mempertahankan dir/lang aman dan membuang nilai/atribut berbahaya', () => {
  const safe = sanitizeRichTextHtml('<p dir="rtl" lang="ar">مَرْحَبًا</p>', 'block');
  assert.match(safe, /<p dir="rtl" lang="ar">/);

  const inline = sanitizeRichTextHtml(
    '<p>Kata <span dir="rtl" lang="ar">سَلَامٌ</span> artinya damai</p>',
    'block'
  );
  assert.match(inline, /<span dir="rtl" lang="ar">سَلَامٌ<\/span>/);

  const unsafe = sanitizeRichTextHtml(
    '<p dir="javascript:alert(1)" lang="xx-evil-language-code" onclick="x()">Teks</p>',
    'block'
  );
  assert.doesNotMatch(unsafe, /dir=|lang=|onclick/);
  assert.match(unsafe, /<p>Teks<\/p>/);

  const pastedFont = sanitizeRichTextHtml(
    '<p><span style="font-family: Comic Sans MS; color: #be123c">Teks</span></p>',
    'block'
  );
  assert.doesNotMatch(pastedFont, /font-family/i);
  assert.match(pastedFont, /color: #be123c/);
});

test('prepareRichTextHtmlForRender menganotasi teks Arab otomatis tanpa merusak code, LaTeX, dan cloze', () => {
  // Paragraf Arab murni -> dir="rtl" lang="ar"
  const block = prepareRichTextHtmlForRender('<p>بِسْمِ اللَّهِ الرَّحْمَنِ الرَّحِيمِ</p>', 'block');
  assert.match(block, /<p dir="rtl" lang="ar">بِسْمِ اللَّهِ الرَّحْمَنِ الرَّحِيمِ<\/p>/);

  // Teks lama berbentuk plain text (tanpa tag) juga ikut dianotasi
  const legacyPlain = prepareRichTextHtmlForRender('اُكْتُبْ جُمْلَةً مُفِيدَةً', 'block');
  assert.match(legacyPlain, /<p dir="rtl" lang="ar">/);

  // Potongan Arab di tengah kalimat Indonesia -> span inline
  const mixed = prepareRichTextHtmlForRender(
    '<p>Arti kata كِتَابٌ jamak كُتُبٌ adalah buku.</p>',
    'block'
  );
  assert.doesNotMatch(mixed, /<p dir="rtl"/);
  assert.match(mixed, /<span dir="rtl" lang="ar" class="arabic-inline">كِتَابٌ<\/span>/);
  assert.match(mixed, /<span dir="rtl" lang="ar" class="arabic-inline">كُتُبٌ<\/span>/);

  // Frasa Arab multi-kata tetap dibungkus satu span
  const phrase = annotateArabicInHtml('<p>Bacalah ذَهَبَ أَحْمَدُ dengan benar.</p>');
  assert.match(phrase, /<span dir="rtl" lang="ar" class="arabic-inline">ذَهَبَ أَحْمَدُ<\/span>/);

  // Tidak membungkus ganda elemen yang sudah ber-lang="ar"
  const already = prepareRichTextHtmlForRender(
    '<p>Kata <span dir="rtl" lang="ar">سَلَامٌ</span> artinya damai</p>',
    'block'
  );
  assert.equal((already.match(/lang="ar"/g) || []).length, 1);
  assert.doesNotMatch(already, /arabic-inline/);

  // <code>/<pre> tidak disentuh
  const code = annotateArabicInHtml('<p>Contoh <code>كتاب</code> selesai</p>');
  assert.match(code, /<code>كتاب<\/code>/);
  assert.doesNotMatch(code, /arabic-inline/);

  // Penanda cloze {{1}} tetap utuh di tengah kalimat Arab
  const cloze = prepareRichTextHtmlForRender('<p>ذَهَبَ {{1}} إِلَى الْمَدْرَسَةِ</p>', 'block');
  assert.match(cloze, /\{\{1\}\}/);
  assert.match(cloze, /<p dir="rtl" lang="ar">/);

  // LaTeX tetap dirender KaTeX dan tidak dibungkus span Arab
  const latex = prepareRichTextHtmlForRender('<p>Nilai $x^2$ pada كِتَابٌ</p>', 'block');
  assert.match(latex, /katex/);
  assert.match(latex, /<span dir="rtl" lang="ar" class="arabic-inline">كِتَابٌ<\/span>/);

  // Teks Latin murni tidak berubah
  assert.equal(annotateArabicInHtml('<p>Halo dunia</p>'), '<p>Halo dunia</p>');

  // Entitas HTML (&nbsp;, &quot;) di dalam paragraf Arab tidak terhitung sebagai huruf Latin
  const withEntities = prepareRichTextHtmlForRender(
    '<p>&quot;سَلَامٌ&quot;&nbsp;عَلَيْكُمْ</p>',
    'block'
  );
  assert.match(withEntities, /<p dir="rtl" lang="ar">/);

  // Frasa Arab dengan nomor ayat di tengahnya tetap satu span inline
  const ayatInline = annotateArabicInHtml(
    '<p>Bacaan: قُلْ هُوَ اللَّهُ أَحَدٌ (1) اللَّهُ الصَّمَدُ selesai.</p>'
  );
  assert.match(
    ayatInline,
    /<span dir="rtl" lang="ar" class="arabic-inline">قُلْ هُوَ اللَّهُ أَحَدٌ \(1\) اللَّهُ الصَّمَدُ<\/span>/
  );
});

test('signCbtExamGateToken & verifyCbtExamGateToken round-trip, reject tampering, and isolate from session tokens', () => {
  const prevSecret = process.env.CBT_SESSION_SECRET;
  process.env.CBT_SESSION_SECRET = '0123456789abcdef0123456789abcdef0123456789abcdef';
  try {
    const token = signCbtExamGateToken({
      studentId: 'stu-1',
      sessionToken: 'sess-abc',
      examId: 'exam-1',
      attemptId: 'att-1',
    });

    const verified = verifyCbtExamGateToken(token);
    assert.ok(verified);
    assert.equal(verified.studentId, 'stu-1');
    assert.equal(verified.sessionToken, 'sess-abc');
    assert.equal(verified.examId, 'exam-1');
    assert.equal(verified.attemptId, 'att-1');
    assert.ok(verified.exp > Math.floor(Date.now() / 1000));

    // Tampered signature must fail
    const [body, sig] = token.split('.');
    const tamperedSig = `${sig.slice(0, -1)}${sig.endsWith('a') ? 'b' : 'a'}`;
    assert.equal(verifyCbtExamGateToken(`${body}.${tamperedSig}`), null);

    // Tampered payload must fail
    const forgedBody = Buffer.from(
      JSON.stringify({
        studentId: 'stu-1',
        sessionToken: 'sess-abc',
        examId: 'exam-2',
        attemptId: 'att-1',
        exp: verified.exp,
      }),
      'utf8'
    ).toString('base64url');
    assert.equal(verifyCbtExamGateToken(`${forgedBody}.${sig}`), null);

    // Session cookie token must NOT verify as exam gate token (domain separation)
    const sessionToken = signCbtStudentSession({
      accountId: 'acc-1',
      studentId: 'stu-1',
      username: 'S-12345',
      sessionToken: 'sess-abc',
    });
    assert.equal(verifyCbtExamGateToken(sessionToken), null);
    assert.equal(verifyCbtStudentSessionToken(token), null);
    assert.equal(verifyCbtExamGateToken(null), null);
    assert.equal(verifyCbtExamGateToken(''), null);
  } finally {
    if (prevSecret === undefined) {
      delete process.env.CBT_SESSION_SECRET;
    } else {
      process.env.CBT_SESSION_SECRET = prevSecret;
    }
  }
});

test('formatClozePlainTextForDisplay & formatClozeHtmlForDisplay mengubah {{n}} sesuai jumlah rumpang & tipe soal', () => {
  // 1 rumpang -> "....." tanpa nomor
  assert.equal(
    formatClozePlainTextForDisplay('Ibukota Indonesia adalah {{1}}.', 'ISIAN_SINGKAT', [
      { id: 'B1', label: 'Isian 1' },
    ]),
    'Ibukota Indonesia adalah ......'
  );

  // > 1 rumpang di teks -> "..... (1)", "..... (2)"
  assert.equal(
    formatClozePlainTextForDisplay(
      'Ibukota Indonesia adalah {{1}} di pulau {{2}}.',
      'ISIAN_SINGKAT'
    ),
    'Ibukota Indonesia adalah ..... (1) di pulau ..... (2).'
  );

  // Opsi B: hanya 1 penanda {{1}} di teks, tetapi options_json punya 2 blank -> tetap bernomor "..... (1)"
  assert.equal(
    shouldNumberClozeMarkers('Teks dengan {{1}} saja', [
      { id: 'B1', label: 'Isian 1' },
      { id: 'B2', label: 'Isian 2' },
    ]),
    true
  );
  assert.equal(
    formatClozePlainTextForDisplay('Teks dengan {{1}} saja', 'ISIAN_SINGKAT', [
      { id: 'B1', label: 'Isian 1' },
      { id: 'B2', label: 'Isian 2' },
    ]),
    'Teks dengan ..... (1) saja'
  );

  // Tipe soal non-ISIAN_SINGKAT (misal PG dengan LaTeX) tidak disentuh
  assert.equal(
    formatClozePlainTextForDisplay('Hitung \\frac{{1}}{{2}} + x', 'PG'),
    'Hitung \\frac{{1}}{{2}} + x'
  );
  assert.equal(
    formatClozeHtmlForDisplay('<p>Hitung {{1}} dan {{2}}</p>', 'ESAI'),
    '<p>Hitung {{1}} dan {{2}}</p>'
  );

  // HTML display: span styling + dir="ltr" + non-breaking space + aman terhadap atribut tag HTML
  const renderedHtml = formatClozeHtmlForDisplay(
    '<p data-marker="{{1}}">Isi {{1}} lalu {{ 2 }} selesai.</p>',
    'ISIAN_SINGKAT',
    [
      { id: 'B1', label: 'Isian 1' },
      { id: 'B2', label: 'Isian 2' },
    ]
  );
  assert.match(renderedHtml, /data-marker="\{\{1\}\}"/);
  assert.match(
    renderedHtml,
    /<span dir="ltr" class="font-semibold text-slate-600 whitespace-nowrap">\.\.\.\.\.&nbsp;\(1\)<\/span>/
  );
  assert.match(
    renderedHtml,
    /<span dir="ltr" class="font-semibold text-slate-600 whitespace-nowrap">\.\.\.\.\.&nbsp;\(2\)<\/span>/
  );

  // Teks Arab (RTL) + cloze tunggal -> "....." tetap terisolasi dir="ltr"
  const arabicPrepared = prepareRichTextHtmlForRender(
    '<p>ذَهَبَ {{1}} إِلَى الْمَدْرَسَةِ</p>',
    'block'
  );
  const arabicFormatted = formatClozeHtmlForDisplay(arabicPrepared, 'ISIAN_SINGKAT', [
    { id: 'B1', label: 'Isian 1' },
  ]);
  assert.match(arabicFormatted, /<p dir="rtl" lang="ar">/);
  assert.match(
    arabicFormatted,
    /<span dir="ltr" class="font-semibold text-slate-600 whitespace-nowrap">\.\.\.\.\.<\/span>/
  );
  assert.doesNotMatch(arabicFormatted, /\{\{1\}\}/);

  // ISIAN_SINGKAT yang mengandung LaTeX \frac{{1}}{{2}} (plain text & KaTeX MathML)
  // tidak merusak rumus dan tidak memicu penomoran palsu
  assert.equal(
    formatClozePlainTextForDisplay(
      'Hasil dari $\\frac{{1}}{{2}} + \\frac{{1}}{{2}}$ adalah {{1}}.',
      'ISIAN_SINGKAT',
      [{ id: 'B1', label: 'Isian 1' }]
    ),
    'Hasil dari $\\frac{{1}}{{2}} + \\frac{{1}}{{2}}$ adalah ......'
  );

  const mathClozePrepared = prepareRichTextHtmlForRender(
    '<p>Nilai $\\frac{{1}}{{2}}$ sama dengan {{1}}.</p>',
    'block'
  );
  const mathClozeFormatted = formatClozeHtmlForDisplay(mathClozePrepared, 'ISIAN_SINGKAT', [
    { id: 'B1', label: 'Isian 1' },
  ]);
  assert.match(mathClozeFormatted, /\\frac\{\{1\}\}\{\{2\}\}/);
  assert.match(
    mathClozeFormatted,
    /<span dir="ltr" class="font-semibold text-slate-600 whitespace-nowrap">\.\.\.\.\.<\/span>/
  );
  assert.doesNotMatch(mathClozeFormatted, /\.\.\.\.\.&nbsp;\(1\)/);

  // splitClozeHtmlSegments melewati <code>, <pre>, <math>/<annotation>, dan atribut HTML
  const segs = splitClozeHtmlSegments(
    '<p title="{{9}}"><code>{{8}}</code> dan <math><annotation>\\frac{{1}}{{2}}</annotation></math> lalu {{1}}</p>'
  );
  const markerSegs = segs.filter((s) => s.type === 'marker');
  assert.equal(markerSegs.length, 1);
  assert.equal(markerSegs[0].num, 1);
});
