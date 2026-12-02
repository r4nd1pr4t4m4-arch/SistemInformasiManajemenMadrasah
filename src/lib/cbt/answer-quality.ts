/**
 * Engine validasi kualitas jawaban teks lokal (deterministik, offline-safe, 0 ms)
 * untuk soal CBT tipe ISIAN_SINGKAT (termasuk Cloze Test) dan ESAI.
 *
 * Mendukung:
 * - Bahasa Indonesia (default)
 * - Bahasa Inggris (mapel Bahasa Inggris & istilah umum)
 * - Bahasa Arab (aksara Arab + harakat)
 * - Bahasa Latin / istilah ilmiah (mapel IPA, Biologi, Fisika, Kimia, IPS, Geografi, Sejarah, dll.)
 * - Angka, rumus matematika, rumus kimia (H2O, CO2, NaCl), & singkatan/akronim resmi (IKN, NKRI, ATP, DNA)
 */

export type SubjectLanguageProfile = 'GENERAL' | 'ENGLISH' | 'ARABIC' | 'SCIENCE_LATIN';

export interface AnswerQualityResult {
  valid: boolean;
  reason: string | null;
}

const KEYBOARD_SMASH_PATTERNS = [
  'qwerty', 'wertyu', 'ertyui', 'rtyuio', 'tyuiop',
  'asdfg', 'sdfgh', 'dfghj', 'fghjk', 'ghjkl',
  'zxcvb', 'xcvbn', 'cvbnm',
  'qazwsx', 'wsxedc', 'edcrfv', 'rfvtgb', 'tgbyhn', 'yhnujm',
  'poiuyt', 'lkjhgf', 'mnbvcx',
  'asdf', 'qwer', 'zxcv', 'hjkl', 'uiop', 'jklm', 'fghj', 'dfgh', 'vbnm', 'xcvb', 'erty', 'tyui',
  // Keyboard smash baris Arab
  'ضصثق', 'صثقف', 'ثقفغ', 'قفغع', 'شسيب', 'سيبل', 'يبلا', 'ئءؤر', 'ءؤرلا',
];

const PLACEHOLDER_JUNK_WORDS = new Set([
  'tes', 'test', 'testing', 'asd', 'asdasd', 'qwerty', 'asdf', 'zxcv',
  'wk', 'wkwk', 'wkwkwk', 'haha', 'hahaha', 'hehe', 'hehehe', 'hihi',
  'bla', 'blabla', 'blablabla', 'lorem', 'ipsum', 'xxx', 'xxxx', 'zzz', 'zzzz',
  'gak tau', 'gatau', 'ga tau', 'nggak tau', 'tidak tahu', 'tdk tahu', 'entah', 'idk',
  'asal', 'ngasal', 'bebas', 'kosong', 'skip', 'pass', 'none', 'null', 'undefined',
]);

export function detectSubjectLanguageProfile(subjectName?: string | null): SubjectLanguageProfile {
  const s = (subjectName || '').toLowerCase();
  if (!s) return 'GENERAL';
  if (/(arab|nahwu|shorof|sharaf|balaghah|qur'?an|hadis|hadits|tahfidz|tajwid|fiqih|fikih|ski|aqidah|akidah)/i.test(s)) {
    return 'ARABIC';
  }
  if (/(inggris|english|toefl|ielts)/i.test(s)) {
    return 'ENGLISH';
  }
  if (/(ipa|biologi|fisika|kimia|ips|geografi|sejarah|sosiologi|ekonomi|matematika|mtk|sains|science)/i.test(s)) {
    return 'SCIENCE_LATIN';
  }
  return 'GENERAL';
}

function isMathOrNumericToken(token: string): boolean {
  // Loloskan angka, pecahan, mata uang, satuan, rumus matematika & rumus kimia (mis. 42, 3.14, H2O, CO2, 2x+3y=12, Rp50.000, 90°)
  if (/^[\d.,+\-×÷=≠≤≥≈±√²³^%°()/:;<>]+$/.test(token)) return true;
  if (/^(rp\.?\s*)?\d[\d.,]*$/i.test(token)) return true;
  // Rumus kimia / aljabar / satuan seperti H2O, CO2, NaCl, Fe2O3, 10m/s, 2x, 3x^2, pH7
  if (/\d/.test(token) && /^[A-Za-z0-9.,+\-×÷=^²³√°/%()_]+$/.test(token)) return true;
  return false;
}

function isShortAcronym(token: string): boolean {
  // Singkatan kapital resmi 2–6 huruf: IKN, NKRI, UUD, PBB, ATP, DNA, RNA, ASEAN, BPUPKI, WHO, IMF, SDA, SDM, pH
  if (token === 'pH' || token === 'pOH' || token === 'NaCl' || token === 'HCl' || token === 'NaOH') {
    return true;
  }
  return /^[A-Z]{2,6}$/.test(token);
}

function hasArabicLetters(text: string): boolean {
  return /[\u0621-\u064A\u0671-\u06D3]/.test(text);
}

function stripArabicDiacritics(text: string): string {
  return text.replace(/[\u064B-\u065F\u0670\u0640]/g, '');
}

function isGibberishLatinWord(rawWord: string, profile: SubjectLanguageProfile): boolean {
  const clean = rawWord.replace(/^[^A-Za-z0-9]+|[^A-Za-z0-9]+$/g, '');
  if (!clean) return false;
  if (isMathOrNumericToken(clean)) return false;
  if (isShortAcronym(clean)) return false;

  const lower = clean.toLowerCase();

  // 1. Keyboard smash substring
  for (const pat of KEYBOARD_SMASH_PATTERNS) {
    if (lower.includes(pat)) return true;
  }

  // 2. Pengulangan karakter identik >= 4 kali (mis. aaaa, kkkkk, hmmmm)
  if (/(.)\1{3,}/.test(lower)) return true;

  // 3. Pengulangan pola 2-3 huruf >= 3 kali berturut-turut (mis. hahahaha, wkwkwk, asdasdasd, blablabla)
  if (/([a-z]{2,3})\1{2,}/.test(lower)) return true;

  // 4. Hanya huruf Latin: cek vokal & gugus konsonan
  if (/^[a-z]+$/.test(lower)) {
    const hasVowel = /[aiueoy]/.test(lower);
    // Kata >= 4 huruf tanpa vokal sama sekali (dan bukan akronim kapital) -> gibberish (mis. bcdfg, klsdf)
    if (lower.length >= 4 && !hasVowel) return true;

    // Cek panjang gugus konsonan beruntun (tanpa a,i,u,e,o,y)
    // Untuk Bahasa Inggris & Latin IPA/IPS, gugus konsonan 4 huruf seperti "schr", "ngst", "rthm", "chts" kadang muncul -> batas 5
    const maxConsonantCluster = profile === 'ENGLISH' || profile === 'SCIENCE_LATIN' ? 5 : 4;
    const consonantRunRegex = new RegExp(`[^aiueoy]{${maxConsonantCluster + 1},}`);
    if (consonantRunRegex.test(lower)) return true;

    // Kata super panjang (> 22 huruf) tanpa spasi dan variasi huruf sangat rendah
    if (lower.length > 22) {
      const uniqueRatio = new Set(lower.split('')).size / lower.length;
      if (uniqueRatio < 0.25) return true;
    }
  }

  return false;
}

function isGibberishArabicText(text: string): boolean {
  const bare = stripArabicDiacritics(text);
  // Keyboard smash Arab
  for (const pat of KEYBOARD_SMASH_PATTERNS) {
    if (bare.includes(pat)) return true;
  }
  // Pengulangan huruf Arab identik >= 4 kali (mis. اااا, بببب)
  if (/([\u0621-\u064A])\1{3,}/.test(bare)) return true;
  // Pola 2-3 huruf Arab berulang >= 3 kali
  if (/([\u0621-\u064A]{2,3})\1{2,}/.test(bare)) return true;
  return false;
}

/**
 * Memvalidasi kualitas teks jawaban siswa untuk ISIAN_SINGKAT atau ESAI.
 * Mengembalikan `{ valid: true, reason: null }` jika bermakna/kosong (kosong dicek terpisah),
 * atau `{ valid: false, reason: '...' }` jika terdeteksi asal-asalan / tanpa makna.
 */
export function validateStudentTextQuality(params: {
  text: string;
  questionType: 'ISIAN_SINGKAT' | 'ESAI';
  subjectName?: string | null;
}): AnswerQualityResult {
  const raw = (params.text || '').trim();
  // Jawaban kosong tidak dianggap gibberish (ditangani sebagai "belum dijawab")
  if (!raw) return { valid: true, reason: null };

  const profile = detectSubjectLanguageProfile(params.subjectName);
  const normalizedSpace = raw.replace(/\s+/g, ' ').trim();
  const lowerAll = normalizedSpace.toLowerCase();

  // 1. Jika murni simbol/tanda baca tanpa huruf Latin, Arab, maupun angka
  const hasMeaningfulChar = /[A-Za-z0-9\u0621-\u064A\u0660-\u0669]/.test(normalizedSpace);
  if (!hasMeaningfulChar) {
    return {
      valid: false,
      reason: 'Jawaban hanya berisi tanda baca/simbol. Tuliskan jawaban yang bermakna.',
    };
  }

  // 2. Pengulangan karakter identik berlebihan di seluruh teks (termasuk spasi/simbol)
  if (/(.)\1{4,}/.test(lowerAll.replace(/\s+/g, '')) && !/^\d[\d.,\s]*$/.test(normalizedSpace)) {
    return {
      valid: false,
      reason: 'Jawaban mengandung pengulangan karakter yang tidak wajar. Mohon periksa kembali.',
    };
  }

  // 3. Cek kata/frasa placeholder asal-asalan (mis. "asdf", "wkwkwk", "tidak tahu", "blabla")
  if (PLACEHOLDER_JUNK_WORDS.has(lowerAll)) {
    return {
      valid: false,
      reason: 'Jawaban terdeteksi tidak bermakna atau asal-asalan. Silakan isi jawaban sesuai materi.',
    };
  }

  // 4. Jika seluruh jawaban adalah ekspresi matematika / angka valid (mis. "42", "2x + 3 = 11", "Rp50.000")
  if (isMathOrNumericToken(normalizedSpace.replace(/\s+/g, ''))) {
    return { valid: true, reason: null };
  }

  // 5. Validasi aksara Arab (bila teks mengandung huruf Arab)
  if (hasArabicLetters(normalizedSpace)) {
    if (isGibberishArabicText(normalizedSpace)) {
      return {
        valid: false,
        reason: 'Jawaban beraksara Arab terdeteksi acak/berulang. Silakan tulis kata/kalimat Arab yang tepat.',
      };
    }
    const bareArabicLetters = stripArabicDiacritics(normalizedSpace).replace(/[^\u0621-\u064A]/g, '');
    if (params.questionType === 'ESAI' && bareArabicLetters.length < 3 && !/[A-Za-z0-9]/.test(normalizedSpace)) {
      return {
        valid: false,
        reason: 'Jawaban esai terlalu singkat. Tuliskan penjelasan yang lebih lengkap.',
      };
    }
    return { valid: true, reason: null };
  }

  // 6. Analisis per kata untuk teks Latin (Indonesia, Inggris, Latin IPA/IPS)
  const tokens = normalizedSpace.split(/\s+/).filter(Boolean);

  if (params.questionType === 'ESAI') {
    // Esai hanya 1 karakter huruf (mis. "a", "x")
    if (normalizedSpace.length < 2) {
      return {
        valid: false,
        reason: 'Jawaban esai terlalu singkat. Tuliskan uraian jawaban yang bermakna.',
      };
    }

    // Cek pengulangan kata identik berlebihan pada esai (>= 4 kata, tapi kata unik <= 1 atau rasio unik < 0.3)
    const alphaTokens = tokens
      .map((t) => t.toLowerCase().replace(/[^a-z0-9]/g, ''))
      .filter((t) => t.length > 0);
    if (alphaTokens.length >= 4) {
      const uniqueCount = new Set(alphaTokens).size;
      if (uniqueCount <= 1 || (alphaTokens.length >= 6 && uniqueCount / alphaTokens.length < 0.3)) {
        return {
          valid: false,
          reason: 'Jawaban esai mengandung pengulangan kata yang sama secara berlebihan.',
        };
      }
    }
  }

  // Cek proporsi kata gibberish
  let gibberishCount = 0;
  let checkedWords = 0;
  for (const tok of tokens) {
    const clean = tok.replace(/^[^A-Za-z0-9]+|[^A-Za-z0-9]+$/g, '');
    if (!clean) continue;
    checkedWords += 1;
    if (isGibberishLatinWord(clean, profile)) {
      gibberishCount += 1;
    }
  }

  if (checkedWords > 0 && gibberishCount > 0) {
    // Pada Isian Singkat, 1 kata saja yang gibberish langsung ditolak
    // Pada Esai, jika >= 1 kata dari <= 3 kata, atau >= 40% kata terdeteksi acak -> tolak
    if (
      params.questionType === 'ISIAN_SINGKAT' ||
      checkedWords <= 3 ||
      gibberishCount / checkedWords >= 0.4
    ) {
      return {
        valid: false,
        reason:
          'Jawaban terdeteksi acak / tanpa makna (misal ketikan asal atau huruf tidak wajar). Mohon perbaiki jawaban Anda.',
      };
    }
  }

  return { valid: true, reason: null };
}

export interface PgkValidationResult {
  valid: boolean;
  reason: string | null;
}

/**
 * Validasi jawaban Pilihan Ganda Kompleks (PGK):
 * - 0 opsi dipilih -> belum dijawab (valid agar tidak mengganggu sebelum memilih)
 * - 1 opsi dipilih -> tidak valid (minimal 2 opsi)
 * - Semua opsi dipilih (ketika totalOptions >= 2) -> tidak valid
 */
export function validatePgkSelection(
  selectedIds: string[],
  totalOptions: number
): PgkValidationResult {
  const uniqueCount = new Set(selectedIds.filter(Boolean)).size;
  if (uniqueCount === 0) {
    return { valid: true, reason: null };
  }
  if (uniqueCount === 1) {
    return {
      valid: false,
      reason:
        'Soal Pilihan Ganda Kompleks tidak boleh hanya memilih 1 opsi. Pilih minimal 2 opsi jawaban.',
    };
  }
  if (totalOptions >= 2 && uniqueCount >= totalOptions) {
    return {
      valid: false,
      reason: `Tidak diperbolehkan memilih semua (${totalOptions}) opsi jawaban pada Pilihan Ganda Kompleks.`,
    };
  }
  return { valid: true, reason: null };
}
