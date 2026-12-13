const ARABIC_LETTER_REGEX =
  /[\u0621-\u064A\u0671-\u06D3\u06FA-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/;

const ARABIC_LETTER_GLOBAL_REGEX =
  /[\u0621-\u064A\u0671-\u06D3\u06FA-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/g;

const LATIN_LETTER_GLOBAL_REGEX = /[A-Za-z]/g;

// Mencakup huruf Arab, harakat, tanda baca Arab, dan angka Arab-Indic
const ARABIC_SCRIPT_CLASS =
  '\\u060C\\u061B\\u061E\\u061F\\u0621-\\u065F\\u0660-\\u066D\\u0670-\\u06D3\\u06D5-\\u06DC\\u06DF-\\u06E8\\u06EA-\\u06EF\\u06FA-\\u06FF\\u0750-\\u077F\\u08A0-\\u08FF\\uFB50-\\uFDFF\\uFE70-\\uFEFF';

const ARABIC_RUN_REGEX = new RegExp(
  `[${ARABIC_SCRIPT_CLASS}]+(?:[ \\t\\u00A0.,:;!?()«»0-9\\-/]+[${ARABIC_SCRIPT_CLASS}]+)*`,
  'g'
);

const PROTECTED_SEGMENT_REGEX =
  /(\$\$[\s\S]+?\$\$|\\\[[\s\S]+?\\\]|\\\([^\n<>]+?\\\)|(?<!\$)\$(?!\$|\s)[^$\n<>]+?(?<!\s)\$(?!\$)|\{\{\s*[1-9]\d*\s*\}\})/g;

const BLOCK_ARABIC_TAGS = new Set(['p', 'h2', 'h3', 'h4', 'li', 'blockquote']);
const SKIP_INLINE_TAGS = new Set(['code', 'pre']);
const VOID_HTML_TAGS = new Set(['br', 'hr', 'img']);

function stripNonTextTokens(text: string): string {
  return text
    .replace(/\$\$[\s\S]+?\$\$/g, ' ')
    .replace(/\\\[[\s\S]+?\\\]/g, ' ')
    .replace(/\\\([^\n<>]+?\\\)/g, ' ')
    .replace(/(?<!\$)\$(?!\$|\s)[^$\n<>]+?(?<!\s)\$(?!\$)/g, ' ')
    .replace(/\{\{\s*[1-9]\d*\s*\}\}/g, ' ')
    .replace(/&(?:#\d+|#x[0-9a-f]+|[a-z][a-z0-9]+);/gi, ' ');
}

/**
 * Kelas Tailwind standar untuk teks/inputan Arab: Amiri, ukuran 20px, line-height 2.2,
 * tanpa letter-spacing, rata kanan.
 */
export const ARABIC_TEXT_CLASS = 'font-arabic text-xl leading-[2.2] tracking-normal text-right';

/**
 * Mengecek apakah string mengandung minimal satu huruf Arab.
 */
export function hasArabicText(text: string | null | undefined): boolean {
  if (!text || typeof text !== 'string') return false;
  return ARABIC_LETTER_REGEX.test(text);
}

/**
 * Mengecek apakah suatu blok teks didominasi oleh aksara Arab (untuk penentuan dir="rtl" blok).
 */
export function isPredominantlyArabic(text: string | null | undefined): boolean {
  if (!text || typeof text !== 'string') return false;
  const cleaned = stripNonTextTokens(text);
  const arabicMatches = cleaned.match(ARABIC_LETTER_GLOBAL_REGEX);
  const arabicCount = arabicMatches ? arabicMatches.length : 0;
  if (arabicCount === 0) return false;

  const latinMatches = cleaned.match(LATIN_LETTER_GLOBAL_REGEX);
  const latinCount = latinMatches ? latinMatches.length : 0;
  if (latinCount === 0) return true;

  const ratio = arabicCount / (arabicCount + latinCount);
  if (ratio < 0.7) return false;

  const firstStrong = cleaned.match(
    /[A-Za-z\u0621-\u064A\u0671-\u06D3\u06FA-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/
  );
  return Boolean(firstStrong && ARABIC_LETTER_REGEX.test(firstStrong[0]));
}

function hasLangArabicAttr(rawAttrs: string): boolean {
  return /\blang\s*=\s*(?:"ar(?:-[a-z0-9-]+)?"|'ar(?:-[a-z0-9-]+)?'|ar\b)/i.test(rawAttrs);
}

function hasDirOrLangAttr(rawAttrs: string): boolean {
  return /\b(?:dir|lang)\s*=/i.test(rawAttrs);
}

function annotateArabicBlocks(html: string): string {
  const tokens = html.split(/(<\/?[a-zA-Z][\w-]*(?:\s[^<>]*?)?\/?>)/g);
  const out = [...tokens];

  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];
    if (!token || !token.startsWith('<') || token.startsWith('</')) continue;

    const openMatch = /^<([a-zA-Z][\w-]*)([\s\S]*?)(\/?)>$/.exec(token);
    if (!openMatch) continue;

    const tagName = openMatch[1].toLowerCase();
    const rawAttrs = openMatch[2] || '';
    const selfClosing = openMatch[3] === '/';
    if (selfClosing || !BLOCK_ARABIC_TAGS.has(tagName) || hasDirOrLangAttr(rawAttrs)) {
      continue;
    }

    let depth = 1;
    let skipDepth = 0;
    const textChunks: string[] = [];

    for (let j = i + 1; j < tokens.length; j++) {
      const inner = tokens[j];
      if (!inner) continue;

      if (!inner.startsWith('<')) {
        if (skipDepth === 0) {
          textChunks.push(inner);
        }
        continue;
      }

      const closeMatch = /^<\/([a-zA-Z][\w-]*)\s*>$/.exec(inner);
      if (closeMatch) {
        const innerTag = closeMatch[1].toLowerCase();
        if (SKIP_INLINE_TAGS.has(innerTag) && skipDepth > 0) {
          skipDepth--;
        }
        if (innerTag === tagName) {
          depth--;
          if (depth === 0) break;
        }
        continue;
      }

      const nestedOpen = /^<([a-zA-Z][\w-]*)[\s\S]*?(\/?)>$/.exec(inner);
      if (nestedOpen) {
        const innerTag = nestedOpen[1].toLowerCase();
        const innerSelfClosing = nestedOpen[2] === '/' || VOID_HTML_TAGS.has(innerTag);
        if (!innerSelfClosing) {
          if (SKIP_INLINE_TAGS.has(innerTag)) {
            skipDepth++;
          }
          if (innerTag === tagName) {
            depth++;
          }
        }
      }
    }

    if (isPredominantlyArabic(textChunks.join(' '))) {
      out[i] = `<${openMatch[1]}${rawAttrs} dir="rtl" lang="ar">`;
    }
  }

  return out.join('');
}

function wrapArabicInlineRuns(textSegment: string): string {
  if (!hasArabicText(textSegment)) return textSegment;

  const chunks = textSegment.split(PROTECTED_SEGMENT_REGEX);
  return chunks
    .map((chunk, idx) => {
      // Index ganjil adalah hasil capture PROTECTED_SEGMENT_REGEX (LaTeX atau {{n}})
      if (idx % 2 === 1) return chunk;
      if (!hasArabicText(chunk)) return chunk;

      return chunk.replace(ARABIC_RUN_REGEX, (run) => {
        if (!hasArabicText(run)) return run;
        return `<span dir="rtl" lang="ar" class="arabic-inline">${run}</span>`;
      });
    })
    .join('');
}

/**
 * Menambahkan atribut `dir="rtl" lang="ar"` secara otomatis pada blok HTML berbahasa Arab
 * serta membungkus potongan teks Arab inline dalam kalimat Latin menggunakan
 * `<span dir="rtl" lang="ar" class="arabic-inline">`.
 *
 * Aman terhadap tag `<code>`/`<pre>`, ekspresi LaTeX (`$...$`, `$$...$$`, `\(...\)`, `\[...\]`),
 * penanda Cloze (`{{1}}`), maupun elemen yang sudah memiliki `lang="ar"`.
 */
export function annotateArabicInHtml(html: string): string {
  if (!html || typeof html !== 'string' || !hasArabicText(html)) {
    return html;
  }

  const withBlocks = annotateArabicBlocks(html);
  const tokens = withBlocks.split(/(<\/?[a-zA-Z][\w-]*(?:\s[^<>]*?)?\/?>)/g);
  const tagStack: Array<{ tag: string; isSkip: boolean; isArabic: boolean }> = [];
  let skipDepth = 0;
  let arabicDepth = 0;

  return tokens
    .map((token) => {
      if (!token) return '';

      if (!token.startsWith('<')) {
        if (skipDepth > 0 || arabicDepth > 0) return token;
        return wrapArabicInlineRuns(token);
      }

      const closeMatch = /^<\/([a-zA-Z][\w-]*)\s*>$/.exec(token);
      if (closeMatch) {
        const tagName = closeMatch[1].toLowerCase();
        for (let k = tagStack.length - 1; k >= 0; k--) {
          if (tagStack[k].tag === tagName) {
            while (tagStack.length > k) {
              const popped = tagStack.pop()!;
              if (popped.isSkip) skipDepth = Math.max(0, skipDepth - 1);
              if (popped.isArabic) arabicDepth = Math.max(0, arabicDepth - 1);
            }
            break;
          }
        }
        return token;
      }

      const openMatch = /^<([a-zA-Z][\w-]*)([\s\S]*?)(\/?)>$/.exec(token);
      if (openMatch) {
        const tagName = openMatch[1].toLowerCase();
        const rawAttrs = openMatch[2] || '';
        const selfClosing = openMatch[3] === '/' || VOID_HTML_TAGS.has(tagName);
        if (!selfClosing) {
          const isSkip = SKIP_INLINE_TAGS.has(tagName);
          const isArabic = hasLangArabicAttr(rawAttrs);
          if (isSkip) skipDepth++;
          if (isArabic) arabicDepth++;
          tagStack.push({ tag: tagName, isSkip, isArabic });
        }
      }

      return token;
    })
    .join('');
}
