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
  getEarlyActionThresholdSeconds,
  gradeQuestionAnswer,
  isSameScopeParallelExamCopy,
  normalizeCbtTypeQuotas,
  parseBatchQuestionsText,
  shiftSectionStateDeadlines,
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
  verifyCbtPassword,
} from '../../cbt/crypto';
import { canAccessPortalPath } from '../../auth/rbac';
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
} from '../../security/rich-text';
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
