import type { jsPDF } from 'jspdf';
import type { CellHookData } from 'jspdf-autotable';
import {
  drawRenderedArabicLineOnDoc,
  getArabicLineAdvanceMm,
  hasPdfArabicText,
  measureArabicSpanWidthMm,
  parseHtmlToPdfBlocks,
  renderArabicLineToImage,
  splitArabicInlineRuns,
  wrapRichSpansToLines,
  type PdfInlineSpan,
  type RenderedArabicLine,
} from '@/lib/cbt/arabic-pdf';

/**
 * Peta perintah LaTeX ke karakter WinAnsi (font times/helvetica bawaan jsPDF)
 * atau karakter font `symbol` standar PDF (tertanam di semua PDF viewer).
 */
const WINANSI_SYMBOLS: Record<string, string> = {
  '\\times': '×',
  '\\div': '÷',
  '\\pm': '±',
  '\\cdot': '·',
  '\\circ': '°',
  '\\degree': '°',
  '\\mu': 'µ',
  '\\%': '%',
  '\\&': '&',
  '\\_': '_',
  '\\{': '{',
  '\\}': '}',
  '\\,': ' ',
  '\\;': ' ',
  '\\:': ' ',
  '\\!': '',
  '\\quad': '  ',
  '\\qquad': '    ',
};

// Karakter font bawaan PDF `symbol` (Standard 14 PDF Symbol Encoding)
const PDF_SYMBOL_FONT_MAP: Record<string, string> = {
  '\\alpha': 'a',
  '\\beta': 'b',
  '\\gamma': 'g',
  '\\delta': 'd',
  '\\epsilon': 'e',
  '\\varepsilon': 'e',
  '\\zeta': 'z',
  '\\eta': 'h',
  '\\theta': 'q',
  '\\lambda': 'l',
  '\\pi': 'p',
  '\\rho': 'r',
  '\\sigma': 's',
  '\\tau': 't',
  '\\phi': 'f',
  '\\varphi': 'j',
  '\\omega': 'w',
  '\\Gamma': 'G',
  '\\Delta': 'D',
  '\\Theta': 'Q',
  '\\Lambda': 'L',
  '\\Pi': 'P',
  '\\Sigma': 'S',
  '\\Omega': 'W',
  '\\leq': '\xA3',
  '\\le': '\xA3',
  '\\geq': '\xB3',
  '\\ge': '\xB3',
  '\\neq': '\xB9',
  '\\ne': '\xB9',
  '\\approx': '\xBB',
  '\\equiv': '\xBA',
  '\\infty': '\xA5',
  '\\to': '\xAE',
  '\\rightarrow': '\xAE',
  '\\leftarrow': '\xAC',
  '\\leftrightarrow': '\xAB',
  '\\Rightarrow': '\xDE',
  '\\Leftarrow': '\xDC',
  '\\Leftrightarrow': '\xDB',
  '\\sum': '\xE5',
  '\\int': '\xF2',
  '\\in': '\xCE',
  '\\notin': '\xCF',
  '\\subset': '\xCC',
  '\\subseteq': '\xCD',
  '\\cup': '\xC8',
  '\\cap': '\xC7',
  '\\forall': '\x22',
  '\\exists': '\x24',
  '\\partial': '\xB6',
  '\\angle': '\xD0',
  '\\perp': '\x5E',
};

const FALLBACK_TEXT_SYMBOLS: Record<string, string> = {
  '\\alpha': 'alpha',
  '\\beta': 'beta',
  '\\gamma': 'gamma',
  '\\delta': 'delta',
  '\\epsilon': 'epsilon',
  '\\varepsilon': 'epsilon',
  '\\theta': 'theta',
  '\\lambda': 'lambda',
  '\\pi': 'pi',
  '\\rho': 'rho',
  '\\sigma': 'sigma',
  '\\phi': 'phi',
  '\\omega': 'omega',
  '\\Delta': 'Delta',
  '\\Sigma': 'Sigma',
  '\\Omega': 'Ohm',
  '\\leq': '<=',
  '\\le': '<=',
  '\\geq': '>=',
  '\\ge': '>=',
  '\\neq': '!=',
  '\\ne': '!=',
  '\\approx': '~=',
  '\\equiv': '===',
  '\\infty': 'inf',
  '\\to': '->',
  '\\rightarrow': '->',
  '\\leftarrow': '<-',
  '\\leftrightarrow': '<->',
  '\\Rightarrow': '=>',
  '\\sum': 'Sum',
  '\\int': 'Int',
};

export function hasLatexExpression(text: string): boolean {
  if (!text) return false;
  return (
    /\$\$[\s\S]+?\$\$/.test(text) ||
    /\\\[[\s\S]+?\\\]/.test(text) ||
    /\\\([^\n<>]+?\\\)/.test(text) ||
    /(?<!\$)\$(?!\$|\s)([^$\n<>]+?)(?<!\s)\$(?!\$)/.test(text)
  );
}

/** Membaca argumen kurung kurawal `{...}` bertingkat mulai dari index `startIdx`. */
function readBraceGroup(src: string, startIdx: number): { content: string; nextIdx: number } {
  let i = startIdx;
  while (i < src.length && src[i] === ' ') i += 1;
  if (i >= src.length) return { content: '', nextIdx: i };
  if (src[i] !== '{') {
    // Jika argumen berupa command (mis. \alpha) atau 1 karakter
    if (src[i] === '\\') {
      const m = /^\\[A-Za-z]+/.exec(src.slice(i));
      if (m) return { content: m[0], nextIdx: i + m[0].length };
    }
    return { content: src[i], nextIdx: i + 1 };
  }
  let depth = 0;
  let content = '';
  for (let j = i; j < src.length; j += 1) {
    const ch = src[j];
    if (ch === '{') {
      if (depth > 0) content += ch;
      depth += 1;
    } else if (ch === '}') {
      depth -= 1;
      if (depth === 0) {
        return { content, nextIdx: j + 1 };
      }
      content += ch;
    } else {
      content += ch;
    }
  }
  return { content, nextIdx: src.length };
}

/**
 * Mengonversi string yang mengandung kode LaTeX menjadi teks bersih WinAnsi-safe
 * (tanpa tanda `$` mentah atau `\frac`) untuk estimasi tinggi baris & fallback tabel.
 */
export function formatLatexForPdfFallback(raw: string): string {
  if (!raw) return '';
  const convertMath = (expr: string): string => {
    let out = '';
    let i = 0;
    const s = expr.trim();
    while (i < s.length) {
      if (s.startsWith('\\frac', i) || s.startsWith('\\dfrac', i) || s.startsWith('\\tfrac', i)) {
        const cmdLen = s.startsWith('\\frac', i) ? 5 : 6;
        const num = readBraceGroup(s, i + cmdLen);
        const den = readBraceGroup(s, num.nextIdx);
        out += `(${convertMath(num.content)}/${convertMath(den.content)})`;
        i = den.nextIdx;
        continue;
      }
      if (s.startsWith('\\sqrt', i)) {
        let next = i + 5;
        let rootIdx = '';
        if (s[next] === '[') {
          const close = s.indexOf(']', next);
          if (close > next) {
            rootIdx = s.slice(next + 1, close);
            next = close + 1;
          }
        }
        const rad = readBraceGroup(s, next);
        out += `${rootIdx ? `${rootIdx}√` : '√'}(${convertMath(rad.content)})`;
        i = rad.nextIdx;
        continue;
      }
      if (
        s.startsWith('\\text', i) ||
        s.startsWith('\\mathrm', i) ||
        s.startsWith('\\mathbf', i) ||
        s.startsWith('\\textbf', i) ||
        s.startsWith('\\textit', i)
      ) {
        const m = /^\\[a-z]+/.exec(s.slice(i));
        const grp = readBraceGroup(s, i + (m?.[0].length || 5));
        out += convertMath(grp.content);
        i = grp.nextIdx;
        continue;
      }
      if (s.startsWith('\\left', i) || s.startsWith('\\right', i)) {
        i += s.startsWith('\\left', i) ? 5 : 6;
        continue;
      }
      if (s[i] === '\\') {
        const m = /^\\([A-Za-z]+|[^A-Za-z\s])/.exec(s.slice(i));
        if (m) {
          const cmd = m[0];
          if (cmd in WINANSI_SYMBOLS) out += WINANSI_SYMBOLS[cmd];
          else if (cmd in FALLBACK_TEXT_SYMBOLS) out += FALLBACK_TEXT_SYMBOLS[cmd];
          else out += cmd.slice(1);
          i += cmd.length;
          continue;
        }
      }
      if (s[i] === '_' || s[i] === '^') {
        const isSup = s[i] === '^';
        const grp = readBraceGroup(s, i + 1);
        const inner = convertMath(grp.content);
        if (isSup && (inner === '°' || inner === '\\circ')) {
          out += '°';
        } else if (isSup && inner === '2') {
          out += '²';
        } else if (isSup && inner === '3') {
          out += '³';
        } else {
          out += inner;
        }
        i = grp.nextIdx;
        continue;
      }
      if (s[i] === '{' || s[i] === '}') {
        i += 1;
        continue;
      }
      out += s[i];
      i += 1;
    }
    return out;
  };

  let res = raw.replace(/\$\$([\s\S]+?)\$\$/g, (_m, e: string) => convertMath(e));
  res = res.replace(/\\\[([\s\S]+?)\\\]/g, (_m, e: string) => convertMath(e));
  res = res.replace(/\\\(([^\n<>]+?)\\\)/g, (_m, e: string) => convertMath(e));
  res = res.replace(/(?<!\$)\$(?!\$|\s)([^$\n<>]+?)(?<!\s)\$(?!\$)/g, (_m, e: string) =>
    convertMath(e)
  );
  return res;
}

type MathAtom =
  | { kind: 'text'; text: string; italic?: boolean }
  | { kind: 'symbol'; char: string }
  | { kind: 'script'; sub?: MathAtom[]; sup?: MathAtom[] }
  | { kind: 'frac'; num: MathAtom[]; den: MathAtom[] }
  | { kind: 'sqrt'; index?: MathAtom[]; body: MathAtom[] };

function parseMathAtoms(expr: string): MathAtom[] {
  const atoms: MathAtom[] = [];
  let i = 0;
  const s = expr.trim();

  while (i < s.length) {
    if (s.startsWith('\\frac', i) || s.startsWith('\\dfrac', i) || s.startsWith('\\tfrac', i)) {
      const cmdLen = s.startsWith('\\frac', i) ? 5 : 6;
      const num = readBraceGroup(s, i + cmdLen);
      const den = readBraceGroup(s, num.nextIdx);
      atoms.push({
        kind: 'frac',
        num: parseMathAtoms(num.content),
        den: parseMathAtoms(den.content),
      });
      i = den.nextIdx;
      continue;
    }
    if (s.startsWith('\\sqrt', i)) {
      let next = i + 5;
      let idxAtoms: MathAtom[] | undefined;
      if (s[next] === '[') {
        const close = s.indexOf(']', next);
        if (close > next) {
          idxAtoms = parseMathAtoms(s.slice(next + 1, close));
          next = close + 1;
        }
      }
      const rad = readBraceGroup(s, next);
      atoms.push({ kind: 'sqrt', index: idxAtoms, body: parseMathAtoms(rad.content) });
      i = rad.nextIdx;
      continue;
    }
    if (
      s.startsWith('\\text', i) ||
      s.startsWith('\\mathrm', i) ||
      s.startsWith('\\mathbf', i) ||
      s.startsWith('\\textbf', i) ||
      s.startsWith('\\textit', i)
    ) {
      const m = /^\\[a-z]+/.exec(s.slice(i));
      const cmd = m?.[0] || '\\text';
      const grp = readBraceGroup(s, i + cmd.length);
      atoms.push({
        kind: 'text',
        text: formatLatexForPdfFallback(grp.content),
        italic: cmd === '\\textit',
      });
      i = grp.nextIdx;
      continue;
    }
    if (s.startsWith('\\left', i) || s.startsWith('\\right', i)) {
      i += s.startsWith('\\left', i) ? 5 : 6;
      continue;
    }
    if (s[i] === '_' || s[i] === '^') {
      let sub: MathAtom[] | undefined;
      let sup: MathAtom[] | undefined;
      let cursor = i;
      while (cursor < s.length && (s[cursor] === '_' || s[cursor] === '^')) {
        const isSup = s[cursor] === '^';
        const grp = readBraceGroup(s, cursor + 1);
        const parsed = parseMathAtoms(grp.content);
        if (isSup) sup = parsed;
        else sub = parsed;
        cursor = grp.nextIdx;
      }
      atoms.push({ kind: 'script', sub, sup });
      i = cursor;
      continue;
    }
    if (s[i] === '\\') {
      const m = /^\\([A-Za-z]+|[^A-Za-z\s])/.exec(s.slice(i));
      if (m) {
        const cmd = m[0];
        if (cmd in WINANSI_SYMBOLS) {
          atoms.push({ kind: 'text', text: WINANSI_SYMBOLS[cmd] });
        } else if (cmd in PDF_SYMBOL_FONT_MAP) {
          atoms.push({ kind: 'symbol', char: PDF_SYMBOL_FONT_MAP[cmd] });
        } else {
          atoms.push({ kind: 'text', text: cmd.slice(1) });
        }
        i += cmd.length;
        continue;
      }
    }
    if (s[i] === '{' || s[i] === '}') {
      i += 1;
      continue;
    }
    // Gabungkan huruf/angka/simbol biasa yang berurutan
    let chunk = s[i];
    i += 1;
    while (
      i < s.length &&
      s[i] !== '\\' &&
      s[i] !== '_' &&
      s[i] !== '^' &&
      s[i] !== '{' &&
      s[i] !== '}'
    ) {
      chunk += s[i];
      i += 1;
    }
    atoms.push({ kind: 'text', text: chunk });
  }

  return atoms;
}

function measureMathAtoms(
  doc: jsPDF,
  atoms: MathAtom[],
  fontSize: number,
  fontName: string
): number {
  let width = 0;
  for (const atom of atoms) {
    if (atom.kind === 'text') {
      doc.setFont(fontName, atom.italic ? 'italic' : 'normal');
      doc.setFontSize(fontSize);
      width += doc.getTextWidth(atom.text);
    } else if (atom.kind === 'symbol') {
      doc.setFont('symbol', 'normal');
      doc.setFontSize(fontSize);
      width += doc.getTextWidth(atom.char);
    } else if (atom.kind === 'script') {
      const subSize = Math.max(5.5, fontSize * 0.68);
      const subW = atom.sub ? measureMathAtoms(doc, atom.sub, subSize, fontName) : 0;
      const supW = atom.sup ? measureMathAtoms(doc, atom.sup, subSize, fontName) : 0;
      width += Math.max(subW, supW) + 0.3;
    } else if (atom.kind === 'frac') {
      const fSize = Math.max(6, fontSize * 0.78);
      const numW = measureMathAtoms(doc, atom.num, fSize, fontName);
      const denW = measureMathAtoms(doc, atom.den, fSize, fontName);
      width += Math.max(numW, denW) + 2.4;
    } else if (atom.kind === 'sqrt') {
      const bodyW = measureMathAtoms(doc, atom.body, fontSize, fontName);
      const idxW = atom.index
        ? measureMathAtoms(doc, atom.index, Math.max(5, fontSize * 0.58), fontName)
        : 0;
      width += idxW + 2.6 + bodyW + 0.8;
    }
  }
  return width;
}

function drawMathAtoms(
  doc: jsPDF,
  atoms: MathAtom[],
  startX: number,
  baselineY: number,
  fontSize: number,
  fontName: string
): number {
  let x = startX;
  const emMm = fontSize * 0.352778;

  for (const atom of atoms) {
    if (atom.kind === 'text') {
      doc.setFont(fontName, atom.italic ? 'italic' : 'normal');
      doc.setFontSize(fontSize);
      doc.text(atom.text, x, baselineY);
      x += doc.getTextWidth(atom.text);
    } else if (atom.kind === 'symbol') {
      doc.setFont('symbol', 'normal');
      doc.setFontSize(fontSize);
      doc.text(atom.char, x, baselineY);
      x += doc.getTextWidth(atom.char);
    } else if (atom.kind === 'script') {
      const subSize = Math.max(5.5, fontSize * 0.68);
      let maxW = 0;
      if (atom.sub) {
        const w = drawMathAtoms(doc, atom.sub, x, baselineY + emMm * 0.3, subSize, fontName);
        maxW = Math.max(maxW, w - x);
      }
      if (atom.sup) {
        const w = drawMathAtoms(doc, atom.sup, x, baselineY - emMm * 0.36, subSize, fontName);
        maxW = Math.max(maxW, w - x);
      }
      x += maxW + 0.3;
    } else if (atom.kind === 'frac') {
      const fSize = Math.max(6, fontSize * 0.78);
      const numW = measureMathAtoms(doc, atom.num, fSize, fontName);
      const denW = measureMathAtoms(doc, atom.den, fSize, fontName);
      const barW = Math.max(numW, denW) + 1.6;
      const barY = baselineY - emMm * 0.28;

      drawMathAtoms(doc, atom.num, x + 0.4 + (barW - numW) / 2, barY - 0.9, fSize, fontName);
      doc.setLineWidth(0.2);
      doc.line(x + 0.4, barY, x + 0.4 + barW, barY);
      drawMathAtoms(
        doc,
        atom.den,
        x + 0.4 + (barW - denW) / 2,
        barY + fSize * 0.352778 * 0.92,
        fSize,
        fontName
      );
      x += barW + 0.8;
    } else if (atom.kind === 'sqrt') {
      const bodyW = measureMathAtoms(doc, atom.body, fontSize, fontName);
      if (atom.index) {
        const idxSize = Math.max(5, fontSize * 0.58);
        const endIdxX = drawMathAtoms(doc, atom.index, x, baselineY - emMm * 0.45, idxSize, fontName);
        x = endIdxX + 0.2;
      }
      const topY = baselineY - emMm * 0.82;
      const midY = baselineY - emMm * 0.32;
      const botY = baselineY + emMm * 0.1;
      doc.setLineWidth(0.22);
      doc.line(x, midY, x + 0.7, botY);
      doc.line(x + 0.7, botY, x + 1.9, topY);
      doc.line(x + 1.9, topY, x + 2.4 + bodyW + 0.4, topY);
      drawMathAtoms(doc, atom.body, x + 2.3, baselineY, fontSize, fontName);
      x += 2.6 + bodyW + 0.6;
    }
  }

  return x;
}

type InlineRun =
  | {
      type: 'word';
      text: string;
      bold?: boolean;
      italic?: boolean;
      underline?: boolean;
      color?: string;
    }
  | {
      type: 'arabic';
      text: string;
      bold?: boolean;
      italic?: boolean;
      underline?: boolean;
      color?: string;
      rendered?: RenderedArabicLine | null;
    }
  | { type: 'math'; atoms: MathAtom[]; hasTall: boolean; color?: string };

const NAMED_COLORS_RGB: Record<string, [number, number, number]> = {
  black: [15, 23, 42],
  red: [220, 38, 38],
  blue: [37, 99, 235],
  green: [22, 163, 74],
  orange: [234, 88, 12],
  purple: [147, 51, 234],
  gray: [100, 116, 139],
  grey: [100, 116, 139],
};

function parseCssColorToRgb(color: string | undefined): [number, number, number] {
  if (!color) return [15, 23, 42];
  const c = color.trim().toLowerCase();
  if (c in NAMED_COLORS_RGB) return NAMED_COLORS_RGB[c];
  const hex6 = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/.exec(c);
  if (hex6) {
    return [parseInt(hex6[1], 16), parseInt(hex6[2], 16), parseInt(hex6[3], 16)];
  }
  const hex3 = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/.exec(c);
  if (hex3) {
    return [
      parseInt(hex3[1] + hex3[1], 16),
      parseInt(hex3[2] + hex3[2], 16),
      parseInt(hex3[3] + hex3[3], 16),
    ];
  }
  const rgb = /^rgb\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*\)$/.exec(c);
  if (rgb) {
    return [
      Math.min(255, Number(rgb[1])),
      Math.min(255, Number(rgb[2])),
      Math.min(255, Number(rgb[3])),
    ];
  }
  return [15, 23, 42];
}

function resolveJsPdfFontStyle(
  baseStyle: 'normal' | 'bold' | 'italic',
  bold?: boolean,
  italic?: boolean
): 'normal' | 'bold' | 'italic' | 'bolditalic' {
  const isBold = bold ?? baseStyle === 'bold';
  const isItalic = italic ?? baseStyle === 'italic';
  if (isBold && isItalic) return 'bolditalic';
  if (isBold) return 'bold';
  if (isItalic) return 'italic';
  return 'normal';
}

function tokenizeStyledSpansToRuns(spans: PdfInlineSpan[]): InlineRun[] {
  const runs: InlineRun[] = [];
  const mathRegex =
    /\$\$([\s\S]+?)\$\$|\\\[([\s\S]+?)\\\]|\\\(([^\n<>]+?)\\\)|(?<!\$)\$(?!\$|\s)([^$\n<>]+?)(?<!\s)\$(?!\$)/g;

  const pushNonMath = (plain: string, sp: PdfInlineSpan) => {
    const arChunks = splitArabicInlineRuns(plain);
    for (const chunk of arChunks) {
      if (chunk.kind === 'arabic') {
        runs.push({
          type: 'arabic',
          text: chunk.text,
          bold: sp.bold,
          italic: sp.italic,
          underline: sp.underline,
          color: sp.color,
        });
      } else {
        const parts = chunk.text.match(/\S+|\s+/g) || [];
        for (const p of parts) {
          runs.push({
            type: 'word',
            text: p,
            bold: sp.bold,
            italic: sp.italic,
            underline: sp.underline,
            color: sp.color,
          });
        }
      }
    }
  };

  for (const sp of spans) {
    if (!sp.text) continue;
    mathRegex.lastIndex = 0;
    let lastIdx = 0;
    let m: RegExpExecArray | null;
    while ((m = mathRegex.exec(sp.text)) !== null) {
      if (m.index > lastIdx) {
        pushNonMath(sp.text.slice(lastIdx, m.index), sp);
      }
      const expr = m[1] ?? m[2] ?? m[3] ?? m[4] ?? '';
      const atoms = parseMathAtoms(expr);
      const hasTall = atoms.some((a) => a.kind === 'frac');
      runs.push({ type: 'math', atoms, hasTall, color: sp.color });
      lastIdx = m.index + m[0].length;
    }
    if (lastIdx < sp.text.length) {
      pushNonMath(sp.text.slice(lastIdx), sp);
    }
  }

  return runs;
}

export interface DrawLatexOptions {
  fontName?: 'times' | 'helvetica';
  fontStyle?: 'normal' | 'bold' | 'italic';
  fontSize?: number;
  lineHeightMm?: number;
  measureOnly?: boolean;
  /** Jika true, teks diurai sebagai HTML editor (mempertahankan dir="rtl", text-align, bold/italic/underline/color, list, blockquote) */
  isHtml?: boolean;
  /** Paksa rata kiri meski dominan Arab (mis. teks opsi PG di sebelah kanan huruf A.) */
  forceLeftAlign?: boolean;
  /** Perataan default jika tidak ditentukan oleh HTML / RTL */
  defaultAlign?: 'left' | 'center' | 'right';
  /** Warna teks default dalam CSS hex/rgb */
  defaultColor?: string;
  /** Tipe soal untuk konversi Cloze {{1}} saat isHtml=true */
  questionType?: string | null;
  optionsJson?: unknown;
  /** Callback sebelum menggambar tiap baris agar pemanggil bisa memicu page-break mulus */
  onBeforeLine?: (neededHeightMm: number, currentY: number) => number;
}

/**
 * Menggambar teks multi-baris yang mendukung:
 * 1. Teks Latin + kode LaTeX vektor (subscript, superscript, pecahan bertingkat, akar kuadrat, simbol Yunani)
 * 2. Teks Arab HiDPI (font Amiri, harakat lengkap, RTL/BiDi, angka Arab-Indic, simbol ayat & waqaf)
 * 3. Campuran Arab + LaTeX dalam 1 baris yang sama (Arab via Canvas, LaTeX via vektor)
 * 4. Format rich text HTML (bold, italic, underline, warna teks, text-align, list, blockquote)
 * Mengembalikan koordinat Y akhir setelah seluruh baris selesai digambar.
 */
export function drawRichLatexBlock(
  doc: jsPDF,
  text: string,
  x: number,
  startY: number,
  maxWidth: number,
  opts: DrawLatexOptions = {}
): number {
  const fontName = opts.fontName ?? 'times';
  const fontStyle = opts.fontStyle ?? 'normal';
  const fontSize = opts.fontSize ?? 9.5;
  const baseLineH = opts.lineHeightMm ?? fontSize * 0.44;
  const measureOnly = Boolean(opts.measureOnly);
  const isDefaultBold = fontStyle === 'bold';
  const isDefaultItalic = fontStyle === 'italic';
  const defaultColorRgb = parseCssColorToRgb(opts.defaultColor);

  const blocks = parseHtmlToPdfBlocks(text || '', {
    isHtml: opts.isHtml,
    forceLeftAlign: opts.forceLeftAlign,
    defaultAlign: opts.defaultAlign,
    questionType: opts.questionType,
    optionsJson: opts.optionsJson,
  });

  let cursorY = startY;

  for (const block of blocks) {
    if (!block.plainText.trim()) {
      cursorY += baseLineH * 0.7;
      continue;
    }

    const indent = block.indentMm;
    const blockX = block.align === 'right' ? x : x + indent;
    const blockW = Math.max(12, maxWidth - indent);

    const drawBlockquoteBarSegment = (lineBaselineY: number, lineAdvMm: number) => {
      if (!block.isBlockquote || measureOnly) return;
      doc.setDrawColor(148, 163, 184);
      doc.setLineWidth(0.55);
      const barX = block.align === 'right' ? x + maxWidth - 1.5 : x + 1.5;
      doc.line(barX, lineBaselineY - lineAdvMm * 0.65, barX, lineBaselineY + lineAdvMm * 0.35);
    };

    // Jalur 1: Paragraf mengandung Arab TANPA LaTeX -> full-line Canvas HiDPI (BiDi & harakat 100% akurat)
    if (block.hasArabic && !hasLatexExpression(block.plainText)) {
      const wrappedLines = wrapRichSpansToLines(
        block.spans,
        blockW,
        fontSize,
        fontName,
        isDefaultBold,
        isDefaultItalic
      );
      const advMm = Math.max(baseLineH, getArabicLineAdvanceMm(fontSize));

      for (const lineSpans of wrappedLines) {
        if (!measureOnly && opts.onBeforeLine) {
          cursorY = opts.onBeforeLine(advMm + 1.2, cursorY);
        }
        if (!measureOnly) {
          const rendered = renderArabicLineToImage(lineSpans, {
            fontSizePt: fontSize,
            maxWidthMm: blockW,
            dir: block.dir,
            baseFont: fontName,
            defaultBold: isDefaultBold,
            defaultItalic: isDefaultItalic,
            defaultColor: opts.defaultColor,
          });
          if (rendered) {
            drawRenderedArabicLineOnDoc(doc, rendered, blockX, cursorY, blockW, block.align);
          } else {
            // Fallback jika berjalan di lingkungan non-browser
            doc.setFont(fontName, fontStyle);
            doc.setFontSize(fontSize);
            doc.text(lineSpans.map((s) => s.text).join(''), blockX, cursorY);
          }
          drawBlockquoteBarSegment(cursorY, advMm);
        }
        cursorY += advMm;
      }
      continue;
    }

    // Jalur 2 & 3: Latin + LaTeX, Latin berformat, ATAU campuran Arab + LaTeX dalam 1 baris
    const runs = tokenizeStyledSpansToRuns(block.spans);
    let lineRuns: InlineRun[] = [];
    let lineW = 0;

    const flushLine = () => {
      if (lineRuns.length === 0) return;
      // Buang spasi ujung baris
      while (lineRuns.length > 0 && lineRuns[lineRuns.length - 1].type === 'word') {
        const last = lineRuns[lineRuns.length - 1];
        if (last.type === 'word' && !last.text.trim()) {
          lineRuns.pop();
        } else {
          break;
        }
      }
      if (lineRuns.length === 0) {
        lineW = 0;
        return;
      }

      const hasTall = lineRuns.some((r) => r.type === 'math' && r.hasTall);
      const hasArabicOnLine = lineRuns.some((r) => r.type === 'arabic');
      const extraTop = hasTall ? 1.4 : 0;
      const extraBottom = hasTall ? 1.6 : 0;
      const lineAdv = hasArabicOnLine
        ? Math.max(baseLineH, getArabicLineAdvanceMm(fontSize))
        : baseLineH;
      const neededH = lineAdv + extraTop + extraBottom;

      if (!measureOnly && opts.onBeforeLine) {
        cursorY = opts.onBeforeLine(neededH + 1, cursorY);
      }

      const drawY = cursorY + extraTop;

      if (!measureOnly) {
        // Hitung ulang lebar visual akurat baris untuk perataan center/right
        let actualLineW = 0;
        const measuredWidths: number[] = [];
        for (const r of lineRuns) {
          if (r.type === 'word') {
            doc.setFont(fontName, resolveJsPdfFontStyle(fontStyle, r.bold, r.italic));
            doc.setFontSize(fontSize);
            const w = doc.getTextWidth(r.text);
            measuredWidths.push(w);
            actualLineW += w;
          } else if (r.type === 'math') {
            const w = measureMathAtoms(doc, r.atoms, fontSize, fontName);
            measuredWidths.push(w);
            actualLineW += w;
          } else {
            const rendered =
              r.rendered ??
              renderArabicLineToImage(
                [
                  {
                    text: r.text,
                    bold: r.bold,
                    italic: r.italic,
                    underline: r.underline,
                    color: r.color,
                  },
                ],
                {
                  fontSizePt: fontSize,
                  maxWidthMm: blockW,
                  dir: 'rtl',
                  baseFont: fontName,
                  defaultBold: isDefaultBold,
                  defaultItalic: isDefaultItalic,
                  defaultColor: opts.defaultColor,
                }
              );
            r.rendered = rendered;
            const w = rendered ? rendered.widthMm : 0;
            measuredWidths.push(w);
            actualLineW += w;
          }
        }

        let curX = blockX;
        if (block.align === 'right') {
          curX = blockX + Math.max(0, blockW - actualLineW);
        } else if (block.align === 'center') {
          curX = blockX + Math.max(0, (blockW - actualLineW) / 2);
        }

        // Pada blok dominan RTL yang mencampur Arab + LaTeX, balik urutan visual token per baris
        const orderedIndices = lineRuns.map((_, idx) => idx);
        if (block.dir === 'rtl' && hasArabicOnLine) {
          orderedIndices.reverse();
        }

        for (const idx of orderedIndices) {
          const r = lineRuns[idx];
          const w = measuredWidths[idx];
          if (r.type === 'word') {
            const [cr, cg, cb] = r.color ? parseCssColorToRgb(r.color) : defaultColorRgb;
            doc.setTextColor(cr, cg, cb);
            doc.setFont(fontName, resolveJsPdfFontStyle(fontStyle, r.bold, r.italic));
            doc.setFontSize(fontSize);
            doc.text(r.text, curX, drawY);
            if (r.underline && r.text.trim()) {
              doc.setDrawColor(cr, cg, cb);
              doc.setLineWidth(0.18);
              doc.line(curX, drawY + 0.65, curX + w, drawY + 0.65);
            }
            curX += w;
          } else if (r.type === 'math') {
            const [cr, cg, cb] = r.color ? parseCssColorToRgb(r.color) : defaultColorRgb;
            doc.setTextColor(cr, cg, cb);
            doc.setDrawColor(cr, cg, cb);
            curX = drawMathAtoms(doc, r.atoms, curX, drawY, fontSize, fontName);
          } else if (r.rendered) {
            drawRenderedArabicLineOnDoc(doc, r.rendered, curX, drawY, r.rendered.widthMm, 'left');
            curX += r.rendered.widthMm;
          }
        }

        doc.setTextColor(defaultColorRgb[0], defaultColorRgb[1], defaultColorRgb[2]);
        doc.setFont(fontName, fontStyle);
        doc.setFontSize(fontSize);
        drawBlockquoteBarSegment(drawY, lineAdv);
      }

      cursorY += neededH;
      lineRuns = [];
      lineW = 0;
    };

    for (const run of runs) {
      let runW = 0;
      if (run.type === 'word') {
        doc.setFont(fontName, resolveJsPdfFontStyle(fontStyle, run.bold, run.italic));
        doc.setFontSize(fontSize);
        runW = doc.getTextWidth(run.text);
      } else if (run.type === 'math') {
        runW = measureMathAtoms(doc, run.atoms, fontSize, fontName);
      } else if (measureOnly) {
        runW =
          measureArabicSpanWidthMm(run.text, {
            fontSizePt: fontSize,
            maxWidthMm: blockW,
            baseFont: fontName,
            bold: run.bold ?? isDefaultBold,
            italic: run.italic ?? isDefaultItalic,
          }) || doc.getTextWidth(run.text);
      } else {
        const rendered = renderArabicLineToImage(
          [
            {
              text: run.text,
              bold: run.bold,
              italic: run.italic,
              underline: run.underline,
              color: run.color,
            },
          ],
          {
            fontSizePt: fontSize,
            maxWidthMm: blockW,
            dir: 'rtl',
            baseFont: fontName,
            defaultBold: isDefaultBold,
            defaultItalic: isDefaultItalic,
            defaultColor: opts.defaultColor,
          }
        );
        run.rendered = rendered;
        runW = rendered ? rendered.widthMm : doc.getTextWidth(run.text);
      }

      if (lineRuns.length === 0 && run.type === 'word' && !run.text.trim()) {
        continue;
      }

      if (lineRuns.length > 0 && lineW + runW > blockW) {
        flushLine();
        if (run.type === 'word' && !run.text.trim()) continue;
      }

      lineRuns.push(run);
      lineW += runW;
    }

    flushLine();
  }

  return cursorY;
}

export function needsRichPdfCellRender(raw: string | null | undefined, isHtml = false): boolean {
  if (!raw) return false;
  if (hasLatexExpression(raw) || hasPdfArabicText(raw)) return true;
  if (isHtml && /<(?:strong|b|em|i|u|ul|ol|li|blockquote)\b|text-align|dir=|color:/i.test(raw)) {
    return true;
  }
  return false;
}

export function resolveAutoTableCellPadding(
  cp: CellHookData['cell']['styles']['cellPadding'] | unknown,
  fallback = 2
): {
  top: number;
  right: number;
  bottom: number;
  left: number;
} {
  if (typeof cp === 'number') {
    return { top: cp, right: cp, bottom: cp, left: cp };
  }
  if (Array.isArray(cp)) {
    const top = Number(cp[0] ?? fallback);
    const right = Number(cp[1] ?? top);
    const bottom = Number(cp[2] ?? top);
    const left = Number(cp[3] ?? right);
    return { top, right, bottom, left };
  }
  if (cp && typeof cp === 'object') {
    const obj = cp as { top?: number; right?: number; bottom?: number; left?: number };
    return {
      top: Number(obj.top ?? fallback),
      right: Number(obj.right ?? fallback),
      bottom: Number(obj.bottom ?? fallback),
      left: Number(obj.left ?? fallback),
    };
  }
  return { top: fallback, right: fallback, bottom: fallback, left: fallback };
}

/**
 * Helper hook untuk jspdf-autotable agar sel yang mengandung kode LaTeX, huruf Arab,
 * atau format HTML rich-text digambar secara akurat sembari menjaga perhitungan tinggi
 * baris & border tabel tetap presisi tanpa overflow.
 */
export function createLatexAutoTableHooks(params: {
  doc: jsPDF;
  rawMatrix: string[][];
  fontName?: 'times' | 'helvetica';
  fontSize?: number;
  isHtml?: boolean;
  /** Peta lebar kolom (mm) per index kolom agar didParseCell mengukur tinggi baris dengan akurat */
  columnWidths?: Record<number, number>;
  /** Peta kolom yang dipaksa rata kiri meski mengandung teks Arab (mis. kolom berawalan label Latin) */
  forceLeftColumns?: number[];
}) {
  const {
    doc,
    rawMatrix,
    fontName = 'times',
    fontSize = 8.5,
    isHtml = false,
    columnWidths,
    forceLeftColumns,
  } = params;
  const forceLeftSet = new Set(forceLeftColumns || []);

  return {
    didParseCell(data: CellHookData) {
      if (data.section !== 'body') return;
      const raw = rawMatrix[data.row.index]?.[data.column.index];
      if (!needsRichPdfCellRender(raw, isHtml)) return;

      const pad = resolveAutoTableCellPadding(data.cell.styles.cellPadding);
      const colW =
        columnWidths?.[data.column.index] ??
        (typeof data.cell.styles.cellWidth === 'number' ? data.cell.styles.cellWidth : 70);
      const innerW = Math.max(12, colW - pad.left - pad.right);
      const measuredH = drawRichLatexBlock(doc, raw, 0, 0, innerW, {
        fontName,
        fontStyle: data.cell.styles.fontStyle === 'bold' ? 'bold' : 'normal',
        fontSize,
        lineHeightMm: fontSize * 0.45,
        measureOnly: true,
        isHtml,
        forceLeftAlign: forceLeftSet.has(data.column.index),
      });
      const existingMin = Number(data.cell.styles.minCellHeight || 0);
      data.cell.styles.minCellHeight = Math.max(
        existingMin,
        measuredH + pad.top + pad.bottom + 1.2
      );
    },
    willDrawCell(data: CellHookData) {
      if (data.section !== 'body') return;
      const raw = rawMatrix[data.row.index]?.[data.column.index];
      if (needsRichPdfCellRender(raw, isHtml)) {
        data.cell.text = [];
      }
    },
    didDrawCell(data: CellHookData) {
      if (data.section !== 'body') return;
      const raw = rawMatrix[data.row.index]?.[data.column.index];
      if (!needsRichPdfCellRender(raw, isHtml)) return;
      const pad = resolveAutoTableCellPadding(data.cell.styles.cellPadding);
      const isAr = hasPdfArabicText(raw);
      const startOffsetY = isAr ? fontSize * 0.48 : fontSize * 0.34;
      doc.setTextColor(15, 23, 42);
      drawRichLatexBlock(
        doc,
        raw,
        data.cell.x + pad.left,
        data.cell.y + pad.top + startOffsetY,
        Math.max(10, data.cell.width - pad.left - pad.right),
        {
          fontName,
          fontStyle: data.cell.styles.fontStyle === 'bold' ? 'bold' : 'normal',
          fontSize,
          lineHeightMm: fontSize * 0.45,
          isHtml,
          forceLeftAlign: forceLeftSet.has(data.column.index),
        }
      );
    },
  };
}
