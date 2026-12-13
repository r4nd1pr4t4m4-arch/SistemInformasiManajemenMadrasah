import type { jsPDF } from 'jspdf';
import { isPredominantlyArabic } from '@/lib/text/arabic';
import { formatClozePlainTextForDisplay } from '@/lib/domain/cbt';

/**
 * Mencakup seluruh blok Unicode aksara Arab:
 * - Huruf Arab & Harakat (U+0600–U+06FF, termasuk angka Arab-Indic ٠-٩ / ۰-۹,
 *   simbol ayat Al-Qur'an ۝, dan tanda waqaf ۖ ۗ ۘ ۙ ۚ ۛ ۜ)
 * - Arabic Supplement (U+0750–U+077F)
 * - Arabic Extended-A (U+08A0–U+08FF)
 * - Arabic Presentation Forms A & B (U+FB50–U+FDFF, U+FE70–U+FEFF)
 */
export const PDF_ARABIC_CHAR_REGEX =
  /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/;

const PDF_ARABIC_RUN_REGEX =
  /([\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]+(?:[ \t\u00A0.,:;!?()«»\-/]+[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]+)*)/g;

// Harakat / tanda diakritik combining Arab (tidak memutus penyambungan huruf)
const ARABIC_COMBINING_MARK_REGEX = /[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED]/;

// Huruf Arab dasar yang dapat menyambung ke kiri (dual-joining)
const ARABIC_BASE_LETTER_REGEX = /[\u0621-\u064A\u0671-\u06D3\u06FA-\u06FF]/;
const ARABIC_NON_LEFT_JOINING_SET = new Set([
  'ء',
  'آ',
  'أ',
  'ؤ',
  'إ',
  'ا',
  'ٱ',
  'ة',
  'د',
  'ذ',
  'ر',
  'ز',
  'و',
  'ى',
  'ۀ',
  'ۂ',
  'ۃ',
  'ۄ',
  'ۅ',
  'ۆ',
  'ۇ',
  'ۈ',
  'ۉ',
  'ۊ',
  'ۋ',
  'ۏ',
  'ے',
  'ۓ',
]);

export function hasPdfArabicText(text: string | null | undefined): boolean {
  if (!text || typeof text !== 'string') return false;
  return PDF_ARABIC_CHAR_REGEX.test(text);
}

/**
 * Memecah string menjadi segmen Latin/biasa dan run aksara Arab untuk
 * rendering inline campuran (mis. baris yang memiliki Arab + LaTeX sekaligus).
 */
export function splitArabicInlineRuns(
  text: string
): Array<{ kind: 'text' | 'arabic'; text: string }> {
  if (!text) return [];
  if (!hasPdfArabicText(text)) return [{ kind: 'text', text }];
  const out: Array<{ kind: 'text' | 'arabic'; text: string }> = [];
  let lastIdx = 0;
  PDF_ARABIC_RUN_REGEX.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = PDF_ARABIC_RUN_REGEX.exec(text)) !== null) {
    if (m.index > lastIdx) {
      out.push({ kind: 'text', text: text.slice(lastIdx, m.index) });
    }
    out.push({ kind: 'arabic', text: m[0] });
    lastIdx = m.index + m[0].length;
  }
  if (lastIdx < text.length) {
    out.push({ kind: 'text', text: text.slice(lastIdx) });
  }
  return out;
}

export interface PdfInlineSpan {
  text: string;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  color?: string;
  dir?: 'rtl' | 'ltr';
}

export interface PdfRichBlock {
  spans: PdfInlineSpan[];
  plainText: string;
  dir: 'rtl' | 'ltr';
  align: 'left' | 'center' | 'right';
  indentMm: number;
  isBlockquote: boolean;
  listMarker?: string;
  hasArabic: boolean;
  hasFormatting: boolean;
}

export interface ParseHtmlBlocksOptions {
  /** Jika false eksplisit, input diperlakukan sebagai teks polos (aman untuk tanda `<` pada matematika) */
  isHtml?: boolean;
  forceLeftAlign?: boolean;
  defaultAlign?: 'left' | 'center' | 'right';
  questionType?: string | null;
  optionsJson?: unknown;
}

function decodeHtmlEntitiesBasic(input: string): string {
  return input
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_m, dec: string) => {
      const code = Number.parseInt(dec, 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : '';
    })
    .replace(/&#x([0-9a-f]+);/gi, (_m, hex: string) => {
      const code = Number.parseInt(hex, 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : '';
    });
}

function extractAttr(rawAttrs: string, name: string): string | null {
  const re = new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i');
  const m = re.exec(rawAttrs);
  return m ? (m[1] ?? m[2] ?? m[3] ?? '').trim() : null;
}

function extractStyleProp(styleAttr: string | null, prop: string): string | null {
  if (!styleAttr) return null;
  const re = new RegExp(`(?:^|;)\\s*${prop}\\s*:\\s*([^;]+)`, 'i');
  const m = re.exec(styleAttr);
  return m ? m[1].trim() : null;
}

function normalizeCssColor(raw: string | null): string | undefined {
  if (!raw) return undefined;
  const c = raw.trim();
  if (!c) return undefined;
  if (/^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(c)) return c;
  if (/^rgb\(\s*\d+\s*,\s*\d+\s*,\s*\d+\s*\)$/i.test(c)) return c;
  if (/^[a-z]{3,20}$/i.test(c)) return c;
  return undefined;
}

function normalizeAlign(raw: string | null): 'left' | 'center' | 'right' | undefined {
  if (!raw) return undefined;
  const v = raw.trim().toLowerCase();
  if (v === 'center') return 'center';
  if (v === 'right' || v === 'end') return 'right';
  if (v === 'left' || v === 'start') return 'left';
  return undefined;
}

function normalizeDir(rawAttrs: string): 'rtl' | 'ltr' | undefined {
  const dirAttr = extractAttr(rawAttrs, 'dir')?.toLowerCase();
  if (dirAttr === 'rtl') return 'rtl';
  if (dirAttr === 'ltr') return 'ltr';
  const langAttr = extractAttr(rawAttrs, 'lang')?.toLowerCase();
  if (langAttr && (langAttr === 'ar' || langAttr.startsWith('ar-'))) return 'rtl';
  const styleDir = extractStyleProp(extractAttr(rawAttrs, 'style'), 'direction')?.toLowerCase();
  if (styleDir === 'rtl') return 'rtl';
  if (styleDir === 'ltr') return 'ltr';
  return undefined;
}

/**
 * Mengurai HTML dari editor CBT (atau plain text) menjadi daftar blok paragraf
 * terstruktur yang mempertahankan `dir="rtl"`, `text-align`, `<ul>`/`<ol>`,
 * `<blockquote>`, serta format inline `<strong>`, `<em>`, `<u>`, dan `color`
 * (mengabaikan `<mark>` sesuai kesepakatan).
 */
export function parseHtmlToPdfBlocks(
  rawInput: string | null | undefined,
  opts: ParseHtmlBlocksOptions = {}
): PdfRichBlock[] {
  const raw = rawInput || '';
  if (!raw.trim()) return [];

  const applyCloze = (txt: string) =>
    opts.questionType === 'ISIAN_SINGKAT'
      ? formatClozePlainTextForDisplay(txt, opts.questionType, opts.optionsJson)
      : txt;

  const hasTags = opts.isHtml === false ? false : /<\/?[a-z][\w-]*(\s[^>]*)?>/i.test(raw);
  if (!hasTags) {
    const lines = applyCloze(raw).split(/\r?\n/);
    return lines.map((line) => {
      const hasArabic = hasPdfArabicText(line);
      const dir: 'rtl' | 'ltr' = isPredominantlyArabic(line) ? 'rtl' : 'ltr';
      const align: 'left' | 'center' | 'right' = opts.forceLeftAlign
        ? 'left'
        : opts.defaultAlign ?? (dir === 'rtl' ? 'right' : 'left');
      return {
        spans: line ? [{ text: line }] : [],
        plainText: line,
        dir,
        align,
        indentMm: 0,
        isBlockquote: false,
        hasArabic,
        hasFormatting: false,
      };
    });
  }

  // Buang tag berbahaya & media (media sudah ditangani pdf-media-helper)
  const cleaned = raw
    .replace(/<(script|style|iframe|object|embed)\b[^>]*>[\s\S]*?<\/\1>/gi, '')
    .replace(/<(img|audio|video|source|hr)\b[^>]*\/?>/gi, '');

  const tokens = cleaned.split(/(<\/?[a-zA-Z][\w-]*(?:\s[^<>]*?)?\/?>)/g);

  interface StyleFrame {
    tag: string;
    bold: boolean;
    italic: boolean;
    underline: boolean;
    color?: string;
    dir?: 'rtl' | 'ltr';
  }

  interface BlockContext {
    dir?: 'rtl' | 'ltr';
    align?: 'left' | 'center' | 'right';
    isBlockquote: boolean;
    indentMm: number;
    listMarker?: string;
  }

  const styleStack: StyleFrame[] = [
    { tag: 'root', bold: false, italic: false, underline: false },
  ];
  const listStack: Array<{ type: 'ul' | 'ol'; counter: number }> = [];
  let blockquoteDepth = 0;

  const blocks: PdfRichBlock[] = [];
  let curSpans: PdfInlineSpan[] = [];
  let curBlockCtx: BlockContext = { isBlockquote: false, indentMm: 0 };
  let curHasBlockContent = false;

  const currentStyle = () => styleStack[styleStack.length - 1];

  const flushBlock = (keepEmpty = false) => {
    const merged: PdfInlineSpan[] = [];
    for (const sp of curSpans) {
      if (!sp.text) continue;
      const prev = merged[merged.length - 1];
      if (
        prev &&
        prev.bold === sp.bold &&
        prev.italic === sp.italic &&
        prev.underline === sp.underline &&
        prev.color === sp.color &&
        prev.dir === sp.dir
      ) {
        prev.text += sp.text;
      } else {
        merged.push({ ...sp });
      }
    }

    // Rapikan spasi ujung paragraf
    if (merged.length > 0) {
      merged[0].text = merged[0].text.replace(/^\s+/, '');
      merged[merged.length - 1].text = merged[merged.length - 1].text.replace(/\s+$/, '');
    }
    const cleanSpans = merged.filter((s) => s.text.length > 0);
    const plainText = cleanSpans.map((s) => s.text).join('');

    if (cleanSpans.length > 0 || keepEmpty) {
      const hasArabic = hasPdfArabicText(plainText);
      const dir: 'rtl' | 'ltr' =
        curBlockCtx.dir ?? (isPredominantlyArabic(plainText) ? 'rtl' : 'ltr');
      const align: 'left' | 'center' | 'right' = opts.forceLeftAlign
        ? 'left'
        : curBlockCtx.align ?? opts.defaultAlign ?? (dir === 'rtl' ? 'right' : 'left');
      const hasFormatting = cleanSpans.some(
        (s) => Boolean(s.bold || s.italic || s.underline || s.color)
      );

      // Jika ada listMarker, sisipkan di depan teks (tetap menghormati RTL/LTR)
      const finalSpans =
        curBlockCtx.listMarker && cleanSpans.length > 0
          ? [{ text: curBlockCtx.listMarker }, ...cleanSpans]
          : cleanSpans;
      const finalPlain =
        curBlockCtx.listMarker && plainText
          ? `${curBlockCtx.listMarker}${plainText}`
          : plainText;

      blocks.push({
        spans: finalSpans,
        plainText: finalPlain,
        dir,
        align,
        indentMm: curBlockCtx.indentMm,
        isBlockquote: curBlockCtx.isBlockquote,
        listMarker: curBlockCtx.listMarker,
        hasArabic,
        hasFormatting,
      });
    }

    curSpans = [];
    curHasBlockContent = false;
  };

  const BLOCK_TAGS = new Set(['p', 'div', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'li']);

  for (const token of tokens) {
    if (!token) continue;

    if (!token.startsWith('<')) {
      const decoded = applyCloze(decodeHtmlEntitiesBasic(token).replace(/\s+/g, ' '));
      if (!decoded) continue;
      if (decoded === ' ' && curSpans.length === 0) continue;
      const st = currentStyle();
      curSpans.push({
        text: decoded,
        bold: st.bold || undefined,
        italic: st.italic || undefined,
        underline: st.underline || undefined,
        color: st.color,
        dir: st.dir,
      });
      curHasBlockContent = true;
      continue;
    }

    const closeMatch = /^<\/([a-zA-Z][\w-]*)\s*>$/.exec(token);
    if (closeMatch) {
      const tag = closeMatch[1].toLowerCase();
      if (tag === 'ul' || tag === 'ol') {
        if (curHasBlockContent) flushBlock(false);
        listStack.pop();
      } else if (tag === 'blockquote') {
        if (curHasBlockContent) flushBlock(false);
        blockquoteDepth = Math.max(0, blockquoteDepth - 1);
      } else if (BLOCK_TAGS.has(tag)) {
        flushBlock(false);
        curBlockCtx = {
          isBlockquote: blockquoteDepth > 0,
          indentMm: blockquoteDepth > 0 ? 5 : 0,
        };
      }

      // Pop style frame yang cocok
      for (let i = styleStack.length - 1; i >= 1; i -= 1) {
        if (styleStack[i].tag === tag) {
          styleStack.splice(i, 1);
          break;
        }
      }
      continue;
    }

    const openMatch = /^<([a-zA-Z][\w-]*)([\s\S]*?)(\/?)>$/.exec(token);
    if (!openMatch) continue;
    const tag = openMatch[1].toLowerCase();
    const rawAttrs = openMatch[2] || '';
    const selfClosing = Boolean(openMatch[3]);

    if (tag === 'br') {
      const savedCtx = { ...curBlockCtx, listMarker: undefined };
      flushBlock(true);
      curBlockCtx = savedCtx;
      continue;
    }

    if (selfClosing) continue;

    const parent = currentStyle();
    const styleAttr = extractAttr(rawAttrs, 'style');
    const dir = normalizeDir(rawAttrs);
    const align = normalizeAlign(extractStyleProp(styleAttr, 'text-align'));
    const textColor = normalizeCssColor(
      extractStyleProp(styleAttr, 'color') ?? extractAttr(rawAttrs, 'color')
    );
    const fontWeight = extractStyleProp(styleAttr, 'font-weight')?.toLowerCase();
    const fontStyle = extractStyleProp(styleAttr, 'font-style')?.toLowerCase();
    const textDeco = extractStyleProp(styleAttr, 'text-decoration')?.toLowerCase();

    const isBoldTag = tag === 'strong' || tag === 'b' || /^h[1-6]$/.test(tag);
    const isItalicTag = tag === 'em' || tag === 'i';
    const isUnderlineTag = tag === 'u';

    const nextStyle: StyleFrame = {
      tag,
      bold:
        parent.bold ||
        isBoldTag ||
        fontWeight === 'bold' ||
        (fontWeight !== undefined && Number(fontWeight) >= 600),
      italic: parent.italic || isItalicTag || fontStyle === 'italic',
      underline: parent.underline || isUnderlineTag || Boolean(textDeco?.includes('underline')),
      // Abaikan <mark> (highlight) sesuai kesepakatan, hanya pertahankan color teks
      color: tag === 'mark' ? parent.color : textColor ?? parent.color,
      dir: dir ?? parent.dir,
    };
    styleStack.push(nextStyle);

    if (tag === 'ul' || tag === 'ol') {
      if (curHasBlockContent) flushBlock(false);
      const startAttr = tag === 'ol' ? Number.parseInt(extractAttr(rawAttrs, 'start') || '1', 10) : 1;
      const initialCounter = Number.isFinite(startAttr) && startAttr > 0 ? startAttr - 1 : 0;
      listStack.push({ type: tag, counter: initialCounter });
    } else if (tag === 'blockquote') {
      if (curHasBlockContent) flushBlock(false);
      blockquoteDepth += 1;
      curBlockCtx = {
        dir: dir ?? curBlockCtx.dir,
        align: align ?? curBlockCtx.align,
        isBlockquote: true,
        indentMm: 5,
      };
    } else if (BLOCK_TAGS.has(tag)) {
      if (curHasBlockContent) flushBlock(false);
      let listMarker: string | undefined;
      let listIndent = 0;
      if (tag === 'li' && listStack.length > 0) {
        const topList = listStack[listStack.length - 1];
        topList.counter += 1;
        listMarker = topList.type === 'ol' ? `${topList.counter}. ` : '• ';
        listIndent = 4 + (listStack.length - 1) * 3;
      }
      curBlockCtx = {
        dir: dir ?? (blockquoteDepth > 0 ? parent.dir : undefined),
        align,
        isBlockquote: blockquoteDepth > 0,
        indentMm: (blockquoteDepth > 0 ? 5 : 0) + listIndent,
        listMarker,
      };
    }
  }

  if (curHasBlockContent) {
    flushBlock(false);
  }

  return blocks;
}

function getLastBaseArabicChar(text: string): string | null {
  for (let i = text.length - 1; i >= 0; i -= 1) {
    const ch = text[i];
    if (ARABIC_COMBINING_MARK_REGEX.test(ch)) continue;
    if (ARABIC_BASE_LETTER_REGEX.test(ch)) return ch;
    return null;
  }
  return null;
}

function getFirstBaseArabicChar(text: string): string | null {
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (ARABIC_COMBINING_MARK_REGEX.test(ch)) continue;
    if (ARABIC_BASE_LETTER_REGEX.test(ch)) return ch;
    return null;
  }
  return null;
}

/**
 * Menyisipkan Zero-Width Joiner (\u200D) di batas dua span yang memotong di tengah
 * satu kata Arab (mis. soal Tajwid yang menebalkan/menggarisbawahi sebagian huruf
 * dalam kata) agar bentuk sambungan huruf Arab di Canvas tidak terputus.
 */
export function applyArabicSpanJoiners(spans: PdfInlineSpan[]): PdfInlineSpan[] {
  if (spans.length <= 1) return spans;
  const out = spans.map((s) => ({ ...s }));
  for (let i = 0; i < out.length - 1; i += 1) {
    const left = out[i];
    const right = out[i + 1];
    if (!left.text || !right.text) continue;
    // Jika dipisahkan spasi, bukan potongan di tengah kata
    if (/\s$/.test(left.text) || /^\s/.test(right.text)) continue;

    const prevLetter = getLastBaseArabicChar(left.text);
    const nextLetter = getFirstBaseArabicChar(right.text);
    if (prevLetter && nextLetter && !ARABIC_NON_LEFT_JOINING_SET.has(prevLetter)) {
      if (!left.text.endsWith('\u200D')) left.text += '\u200D';
      if (!right.text.startsWith('\u200D')) right.text = '\u200D' + right.text;
    }
  }
  return out;
}

// =============================================================================
// BROWSER CANVAS HiDPI ARABIC RENDERER
// =============================================================================

const PT_TO_MM = 25.4 / 72;
const PX_PER_MM = 96 / 25.4;
const CANVAS_SCALE = 3; // ~288 DPI
const ARABIC_OPTICAL_SCALE = 1.25;
const DEFAULT_TEXT_COLOR = '#0f172a';

let resolvedAmiriFamilyCache: string | null = null;
let measureCanvas: HTMLCanvasElement | null = null;

export interface RenderedArabicLine {
  dataUrl: string;
  alias: string;
  widthMm: number;
  heightMm: number;
  baselineOffsetMm: number;
}

const lineRenderCache = new Map<string, RenderedArabicLine>();
let cacheAliasCounter = 0;

function isBrowserCanvasAvailable(): boolean {
  return typeof window !== 'undefined' && typeof document !== 'undefined';
}

function getResolvedAmiriFontFamily(): string {
  if (resolvedAmiriFamilyCache) return resolvedAmiriFamilyCache;
  if (!isBrowserCanvasAvailable()) return 'Amiri, serif';
  try {
    const cssVar = getComputedStyle(document.documentElement)
      .getPropertyValue('--font-amiri')
      .trim();
    if (cssVar) {
      resolvedAmiriFamilyCache = `${cssVar}, "Amiri", serif`;
      return resolvedAmiriFamilyCache;
    }
  } catch {
    // Fallback
  }
  resolvedAmiriFamilyCache = '"Amiri", serif';
  return resolvedAmiriFamilyCache;
}

/**
 * Memastikan font `Amiri` (400, 700, normal & italic) sudah selesai di-load
 * oleh browser sebelum Canvas mulai merender teks Arab.
 */
export async function ensureArabicPdfFontLoaded(): Promise<void> {
  if (!isBrowserCanvasAvailable() || !('fonts' in document)) return;
  const family = getResolvedAmiriFontFamily();
  const primary = family.split(',')[0]?.trim() || 'Amiri';
  try {
    await Promise.allSettled([
      document.fonts.load(`400 16px ${primary}`, 'بسم الله الرحمن الرحيم'),
      document.fonts.load(`700 16px ${primary}`, 'بسم الله الرحمن الرحيم'),
      document.fonts.load(`italic 400 16px ${primary}`, 'بسم الله'),
      document.fonts.load(`italic 700 16px ${primary}`, 'بسم الله'),
    ]);
    await document.fonts.ready;
  } catch {
    // Abaikan jika browser menolak load eksplisit
  }
}

function getMeasureCtx(): CanvasRenderingContext2D | null {
  if (!isBrowserCanvasAvailable()) return null;
  if (!measureCanvas) {
    measureCanvas = document.createElement('canvas');
  }
  return measureCanvas.getContext('2d');
}

function buildCanvasFont(
  fontPx: number,
  opts: { bold?: boolean; italic?: boolean; baseFont?: 'times' | 'helvetica' }
): string {
  const weight = opts.bold ? '700' : '400';
  const style = opts.italic ? 'italic ' : '';
  const amiri = getResolvedAmiriFontFamily();
  const latinFallback =
    opts.baseFont === 'helvetica'
      ? 'Arial, Helvetica, sans-serif'
      : '"Times New Roman", Times, serif';
  return `${style}${weight} ${fontPx}px ${amiri}, ${latinFallback}`;
}

function computeArabicFontPx(fontSizePt: number): number {
  const effectivePt = fontSizePt * ARABIC_OPTICAL_SCALE;
  return effectivePt * PT_TO_MM * PX_PER_MM;
}

interface StyledToken {
  text: string;
  isSpace: boolean;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  color?: string;
  dir?: 'rtl' | 'ltr';
}

function tokenizeSpans(spans: PdfInlineSpan[]): StyledToken[] {
  const tokens: StyledToken[] = [];
  for (const sp of spans) {
    const parts = sp.text.match(/\S+|\s+/g) || [];
    for (const part of parts) {
      tokens.push({
        text: part,
        isSpace: /^\s+$/.test(part),
        bold: sp.bold,
        italic: sp.italic,
        underline: sp.underline,
        color: sp.color,
        dir: sp.dir,
      });
    }
  }
  return tokens;
}

function compactTokensToSpans(tokens: StyledToken[]): PdfInlineSpan[] {
  // Buang spasi di awal & akhir baris
  let start = 0;
  let end = tokens.length - 1;
  while (start <= end && tokens[start].isSpace) start += 1;
  while (end >= start && tokens[end].isSpace) end -= 1;

  const out: PdfInlineSpan[] = [];
  for (let i = start; i <= end; i += 1) {
    const t = tokens[i];
    const prev = out[out.length - 1];
    if (
      prev &&
      prev.bold === t.bold &&
      prev.italic === t.italic &&
      prev.underline === t.underline &&
      prev.color === t.color &&
      prev.dir === t.dir
    ) {
      prev.text += t.text;
    } else {
      out.push({
        text: t.text,
        bold: t.bold,
        italic: t.italic,
        underline: t.underline,
        color: t.color,
        dir: t.dir,
      });
    }
  }
  return out;
}

/**
 * Mengelompokkan span pada baris LTR multi-style agar potongan Arab yang berdekatan
 * (mis. kata Arab dengan bold/underline di tengah kalimat Indonesia) digambar
 * sebagai satu grup RTL dari kanan ke kiri di dalam slot horizontalnya.
 */
export function groupLtrMultiStyleSpans(
  spans: PdfInlineSpan[]
): Array<{ isRtl: boolean; startIndex: number; endIndex: number }> {
  const isSpanRtl = (sp: PdfInlineSpan) =>
    sp.dir === 'rtl' || hasPdfArabicText(sp.text);
  const isWhitespaceOnly = (sp: PdfInlineSpan) => /^\s+$/.test(sp.text);

  const groups: Array<{ isRtl: boolean; startIndex: number; endIndex: number }> = [];
  let i = 0;
  while (i < spans.length) {
    if (isSpanRtl(spans[i])) {
      const start = i;
      let lastRtl = i;
      i += 1;
      while (i < spans.length) {
        if (isSpanRtl(spans[i])) {
          lastRtl = i;
          i += 1;
        } else if (
          isWhitespaceOnly(spans[i]) &&
          i + 1 < spans.length &&
          isSpanRtl(spans[i + 1])
        ) {
          i += 1;
        } else {
          break;
        }
      }
      groups.push({ isRtl: true, startIndex: start, endIndex: lastRtl });
      i = lastRtl + 1;
    } else {
      const start = i;
      i += 1;
      while (i < spans.length && !isSpanRtl(spans[i])) {
        i += 1;
      }
      groups.push({ isRtl: false, startIndex: start, endIndex: i - 1 });
    }
  }
  return groups;
}

/**
 * Mengukur lebar satu segmen teks Arab dalam mm tanpa membuat Canvas PNG (khusus measureOnly).
 */
export function measureArabicSpanWidthMm(
  text: string,
  opts: {
    fontSizePt: number;
    maxWidthMm: number;
    baseFont?: 'times' | 'helvetica';
    bold?: boolean;
    italic?: boolean;
  }
): number {
  const ctx = getMeasureCtx();
  if (!ctx || !text) return 0;
  const fontPx = computeArabicFontPx(opts.fontSizePt);
  const sidePadPx = Math.ceil(fontPx * 0.12);
  ctx.font = buildCanvasFont(fontPx, {
    bold: opts.bold,
    italic: opts.italic,
    baseFont: opts.baseFont ?? 'times',
  });
  const measuredW = ctx.measureText(text).width;
  const maxWidthPx = Math.max(20, opts.maxWidthMm * PX_PER_MM);
  const clampedW = Math.min(measuredW, maxWidthPx);
  return (Math.ceil(clampedW) + sidePadPx * 2) / PX_PER_MM;
}

/**
 * Memecah daftar span dalam 1 paragraf menjadi baris-baris yang pas terhadap `maxWidthMm`.
 * Mengelompokkan token non-spasi yang berdekatan (mis. kata Arab dengan bold/underline
 * di tengah kata) sebagai satu kluster tak terpecah agar kata tidak terpotong antar baris.
 */
export function wrapRichSpansToLines(
  spans: PdfInlineSpan[],
  maxWidthMm: number,
  fontSizePt: number,
  baseFont: 'times' | 'helvetica' = 'times',
  defaultBold = false,
  defaultItalic = false
): PdfInlineSpan[][] {
  if (spans.length === 0) return [];
  const ctx = getMeasureCtx();
  if (!ctx) return [spans];

  const fontPx = computeArabicFontPx(fontSizePt);
  const maxWidthPx = Math.max(20, maxWidthMm * PX_PER_MM);
  const tokens = tokenizeSpans(spans);

  // Gabungkan token non-spasi berurutan menjadi 1 kluster kata utuh
  const clusters: Array<{ isSpace: boolean; tokens: StyledToken[] }> = [];
  for (const tok of tokens) {
    if (tok.isSpace) {
      clusters.push({ isSpace: true, tokens: [tok] });
    } else {
      const prev = clusters[clusters.length - 1];
      if (prev && !prev.isSpace) {
        prev.tokens.push(tok);
      } else {
        clusters.push({ isSpace: false, tokens: [tok] });
      }
    }
  }

  const lines: PdfInlineSpan[][] = [];
  let curTokens: StyledToken[] = [];
  let curWidthPx = 0;

  const measureCluster = (clusterTokens: StyledToken[]): number => {
    let w = 0;
    for (const t of clusterTokens) {
      ctx.font = buildCanvasFont(fontPx, {
        bold: t.bold ?? defaultBold,
        italic: t.italic ?? defaultItalic,
        baseFont,
      });
      w += ctx.measureText(t.text).width;
    }
    return w;
  };

  for (const cluster of clusters) {
    if (curTokens.length === 0 && cluster.isSpace) continue;
    const clusterW = measureCluster(cluster.tokens);
    if (curTokens.length > 0 && curWidthPx + clusterW > maxWidthPx) {
      const compacted = compactTokensToSpans(curTokens);
      if (compacted.length > 0) lines.push(compacted);
      curTokens = [];
      curWidthPx = 0;
      if (cluster.isSpace) continue;
    }
    curTokens.push(...cluster.tokens);
    curWidthPx += clusterW;
  }

  const lastCompacted = compactTokensToSpans(curTokens);
  if (lastCompacted.length > 0) lines.push(lastCompacted);

  return lines;
}

/**
 * Merender 1 baris teks (mengandung aksara Arab & format bold/italic/underline/color)
 * ke Canvas HiDPI (3x) dan mengembalikan PNG + dimensi dalam mm.
 */
export function renderArabicLineToImage(
  rawSpans: PdfInlineSpan[],
  opts: {
    fontSizePt: number;
    maxWidthMm: number;
    dir: 'rtl' | 'ltr';
    baseFont?: 'times' | 'helvetica';
    defaultBold?: boolean;
    defaultItalic?: boolean;
    defaultColor?: string;
  }
): RenderedArabicLine | null {
  if (!isBrowserCanvasAvailable() || rawSpans.length === 0) return null;

  const baseFont = opts.baseFont ?? 'times';
  const defaultBold = Boolean(opts.defaultBold);
  const defaultItalic = Boolean(opts.defaultItalic);
  const defaultColor = opts.defaultColor ?? DEFAULT_TEXT_COLOR;

  const normalizedSpans: PdfInlineSpan[] = rawSpans.map((s) => ({
    text: s.text,
    bold: s.bold ?? defaultBold,
    italic: s.italic ?? defaultItalic,
    underline: Boolean(s.underline),
    color: s.color ?? defaultColor,
    dir: s.dir,
  }));

  const widthBucket = Math.round(opts.maxWidthMm * 2);
  const cacheKey = `${opts.fontSizePt.toFixed(2)}|${widthBucket}|${opts.dir}|${baseFont}|${JSON.stringify(
    normalizedSpans
  )}`;
  const cached = lineRenderCache.get(cacheKey);
  if (cached) return cached;

  const fontPx = computeArabicFontPx(opts.fontSizePt);
  const topBleedPx = Math.ceil(fontPx * 0.58);
  const bottomBleedPx = Math.ceil(fontPx * 0.56);
  const sidePadPx = Math.ceil(fontPx * 0.12);
  const baselineY = topBleedPx + fontPx * 0.85;
  const totalHeightPx = Math.ceil(baselineY + bottomBleedPx);

  const mCtx = getMeasureCtx();
  if (!mCtx) return null;

  const isUniformStyle = normalizedSpans.every(
    (s) =>
      s.bold === normalizedSpans[0].bold &&
      s.italic === normalizedSpans[0].italic &&
      s.underline === normalizedSpans[0].underline &&
      s.color === normalizedSpans[0].color
  );

  let measuredTextWidthPx = 0;
  let joinedSpans = normalizedSpans;
  const spanWidths: number[] = [];

  if (isUniformStyle) {
    const fullText = normalizedSpans.map((s) => s.text).join('');
    mCtx.font = buildCanvasFont(fontPx, {
      bold: normalizedSpans[0].bold,
      italic: normalizedSpans[0].italic,
      baseFont,
    });
    measuredTextWidthPx = mCtx.measureText(fullText).width;
  } else {
    joinedSpans = applyArabicSpanJoiners(normalizedSpans);
    for (const sp of joinedSpans) {
      mCtx.font = buildCanvasFont(fontPx, {
        bold: sp.bold,
        italic: sp.italic,
        baseFont,
      });
      const w = mCtx.measureText(sp.text).width;
      spanWidths.push(w);
      measuredTextWidthPx += w;
    }
  }

  const maxWidthPx = Math.max(20, opts.maxWidthMm * PX_PER_MM);
  const logicalWidthPx = Math.max(4, Math.ceil(measuredTextWidthPx) + sidePadPx * 2);
  const clampedScaleX =
    measuredTextWidthPx > maxWidthPx && measuredTextWidthPx > 0
      ? maxWidthPx / measuredTextWidthPx
      : 1;
  const finalLogicalWidthPx = Math.ceil(logicalWidthPx * clampedScaleX);

  const canvas = document.createElement('canvas');
  canvas.width = Math.max(2, Math.ceil(finalLogicalWidthPx * CANVAS_SCALE));
  canvas.height = Math.max(2, Math.ceil(totalHeightPx * CANVAS_SCALE));

  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.scale(CANVAS_SCALE * clampedScaleX, CANVAS_SCALE);
  ctx.textBaseline = 'alphabetic';

  const drawUnderline = (x1: number, x2: number, color: string) => {
    const ulY = baselineY + fontPx * 0.36;
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = Math.max(1, fontPx * 0.065);
    ctx.beginPath();
    ctx.moveTo(x1, ulY);
    ctx.lineTo(x2, ulY);
    ctx.stroke();
    ctx.restore();
  };

  if (isUniformStyle) {
    const sp = normalizedSpans[0];
    const fullText = normalizedSpans.map((s) => s.text).join('');
    ctx.font = buildCanvasFont(fontPx, {
      bold: sp.bold,
      italic: sp.italic,
      baseFont,
    });
    ctx.fillStyle = sp.color || defaultColor;
    ctx.direction = opts.dir;
    if (opts.dir === 'rtl') {
      ctx.textAlign = 'right';
      const rightX = logicalWidthPx - sidePadPx;
      ctx.fillText(fullText, rightX, baselineY);
      if (sp.underline) {
        drawUnderline(rightX - measuredTextWidthPx, rightX, sp.color || defaultColor);
      }
    } else {
      ctx.textAlign = 'left';
      ctx.fillText(fullText, sidePadPx, baselineY);
      if (sp.underline) {
        drawUnderline(sidePadPx, sidePadPx + measuredTextWidthPx, sp.color || defaultColor);
      }
    }
  } else if (opts.dir === 'rtl') {
    let cursorX = logicalWidthPx - sidePadPx;
    for (let i = 0; i < joinedSpans.length; i += 1) {
      const sp = joinedSpans[i];
      const w = spanWidths[i];
      ctx.font = buildCanvasFont(fontPx, {
        bold: sp.bold,
        italic: sp.italic,
        baseFont,
      });
      ctx.fillStyle = sp.color || defaultColor;
      ctx.direction = 'rtl';
      ctx.textAlign = 'right';
      ctx.fillText(sp.text, cursorX, baselineY);
      if (sp.underline) {
        drawUnderline(cursorX - w, cursorX, sp.color || defaultColor);
      }
      cursorX -= w;
    }
  } else {
    let cursorX = sidePadPx;
    const groups = groupLtrMultiStyleSpans(joinedSpans);
    for (const grp of groups) {
      let groupW = 0;
      for (let i = grp.startIndex; i <= grp.endIndex; i += 1) {
        groupW += spanWidths[i];
      }
      if (grp.isRtl) {
        // Gambar grup Arab berurutan dari kanan ke kiri di dalam slot [cursorX, cursorX + groupW]
        let rtlX = cursorX + groupW;
        for (let i = grp.startIndex; i <= grp.endIndex; i += 1) {
          const sp = joinedSpans[i];
          const w = spanWidths[i];
          ctx.font = buildCanvasFont(fontPx, {
            bold: sp.bold,
            italic: sp.italic,
            baseFont,
          });
          ctx.fillStyle = sp.color || defaultColor;
          ctx.direction = 'rtl';
          ctx.textAlign = 'right';
          ctx.fillText(sp.text, rtlX, baselineY);
          if (sp.underline) {
            drawUnderline(rtlX - w, rtlX, sp.color || defaultColor);
          }
          rtlX -= w;
        }
      } else {
        let ltrX = cursorX;
        for (let i = grp.startIndex; i <= grp.endIndex; i += 1) {
          const sp = joinedSpans[i];
          const w = spanWidths[i];
          ctx.font = buildCanvasFont(fontPx, {
            bold: sp.bold,
            italic: sp.italic,
            baseFont,
          });
          ctx.fillStyle = sp.color || defaultColor;
          ctx.direction = 'ltr';
          ctx.textAlign = 'left';
          ctx.fillText(sp.text, ltrX, baselineY);
          if (sp.underline) {
            drawUnderline(ltrX, ltrX + w, sp.color || defaultColor);
          }
          ltrX += w;
        }
      }
      cursorX += groupW;
    }
  }

  const dataUrl = canvas.toDataURL('image/png');
  const widthMm = finalLogicalWidthPx / PX_PER_MM;
  const heightMm = totalHeightPx / PX_PER_MM;
  const baselineOffsetMm = baselineY / PX_PER_MM;

  const alias = `ar_line_${++cacheAliasCounter}`;
  const result: RenderedArabicLine = {
    dataUrl,
    alias,
    widthMm,
    heightMm,
    baselineOffsetMm,
  };

  if (lineRenderCache.size >= 600) {
    lineRenderCache.clear();
  }
  lineRenderCache.set(cacheKey, result);
  return result;
}

/**
 * Mengukur perkiraan tinggi baris untuk satu baris teks Arab dalam mm (tanpa membuat PNG).
 */
export function getArabicLineAdvanceMm(fontSizePt: number): number {
  const fontPx = computeArabicFontPx(fontSizePt);
  return Math.max(fontSizePt * PT_TO_MM * 1.85, (fontPx * 1.62) / PX_PER_MM);
}

/**
 * Menggambar satu baris Arab hasil render Canvas ke jsPDF pada posisi baseline `y`.
 */
export function drawRenderedArabicLineOnDoc(
  doc: jsPDF,
  rendered: RenderedArabicLine,
  boxX: number,
  baselineY: number,
  boxWidth: number,
  align: 'left' | 'center' | 'right'
): void {
  let drawX = boxX;
  if (align === 'right') {
    drawX = boxX + Math.max(0, boxWidth - rendered.widthMm);
  } else if (align === 'center') {
    drawX = boxX + Math.max(0, (boxWidth - rendered.widthMm) / 2);
  }
  const drawY = baselineY - rendered.baselineOffsetMm;
  doc.addImage(
    rendered.dataUrl,
    'PNG',
    drawX,
    drawY,
    rendered.widthMm,
    rendered.heightMm,
    rendered.alias,
    'FAST'
  );
}
