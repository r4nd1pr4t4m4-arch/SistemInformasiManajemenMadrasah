import type { jsPDF } from 'jspdf';
import type { CellHookData } from 'jspdf-autotable';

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
  | { type: 'word'; text: string }
  | { type: 'math'; atoms: MathAtom[]; hasTall: boolean };

function tokenizeLineRuns(line: string): InlineRun[] {
  const runs: InlineRun[] = [];
  const mathRegex =
    /\$\$([\s\S]+?)\$\$|\\\[([\s\S]+?)\\\]|\\\(([^\n<>]+?)\\\)|(?<!\$)\$(?!\$|\s)([^$\n<>]+?)(?<!\s)\$(?!\$)/g;

  let lastIdx = 0;
  let m: RegExpExecArray | null;
  while ((m = mathRegex.exec(line)) !== null) {
    if (m.index > lastIdx) {
      const plain = line.slice(lastIdx, m.index);
      const parts = plain.match(/\S+|\s+/g) || [];
      for (const p of parts) runs.push({ type: 'word', text: p });
    }
    const expr = m[1] ?? m[2] ?? m[3] ?? m[4] ?? '';
    const atoms = parseMathAtoms(expr);
    const hasTall = atoms.some((a) => a.kind === 'frac');
    runs.push({ type: 'math', atoms, hasTall });
    lastIdx = m.index + m[0].length;
  }

  if (lastIdx < line.length) {
    const plain = line.slice(lastIdx);
    const parts = plain.match(/\S+|\s+/g) || [];
    for (const p of parts) runs.push({ type: 'word', text: p });
  }

  return runs;
}

export interface DrawLatexOptions {
  fontName?: 'times' | 'helvetica';
  fontStyle?: 'normal' | 'bold' | 'italic';
  fontSize?: number;
  lineHeightMm?: number;
  measureOnly?: boolean;
}

/**
 * Menggambar teks multi-baris yang mendukung kode LaTeX vektor (subscript, superscript,
 * pecahan bertingkat, akar kuadrat, simbol Yunani & operator matematika) langsung ke jsPDF.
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

  const paragraphs = (text || '').split('\n');
  let cursorY = startY;

  for (const para of paragraphs) {
    if (!para.trim()) {
      cursorY += baseLineH * 0.7;
      continue;
    }
    const runs = tokenizeLineRuns(para);
    let lineRuns: InlineRun[] = [];
    let lineW = 0;

    const flushLine = () => {
      if (lineRuns.length === 0) return;
      const hasTall = lineRuns.some((r) => r.type === 'math' && r.hasTall);
      const extraTop = hasTall ? 1.4 : 0;
      const extraBottom = hasTall ? 1.6 : 0;
      const drawY = cursorY + extraTop;

      if (!measureOnly) {
        let curX = x;
        for (const r of lineRuns) {
          if (r.type === 'word') {
            doc.setFont(fontName, fontStyle);
            doc.setFontSize(fontSize);
            doc.text(r.text, curX, drawY);
            curX += doc.getTextWidth(r.text);
          } else {
            curX = drawMathAtoms(doc, r.atoms, curX, drawY, fontSize, fontName);
          }
        }
        doc.setFont(fontName, fontStyle);
        doc.setFontSize(fontSize);
      }

      cursorY += baseLineH + extraTop + extraBottom;
      lineRuns = [];
      lineW = 0;
    };

    for (const run of runs) {
      let runW = 0;
      if (run.type === 'word') {
        doc.setFont(fontName, fontStyle);
        doc.setFontSize(fontSize);
        runW = doc.getTextWidth(run.text);
      } else {
        runW = measureMathAtoms(doc, run.atoms, fontSize, fontName);
      }

      if (lineRuns.length === 0 && run.type === 'word' && !run.text.trim()) {
        continue;
      }

      if (lineRuns.length > 0 && lineW + runW > maxWidth) {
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

/**
 * Helper hook untuk jspdf-autotable agar sel yang mengandung kode LaTeX
 * digambar sebagai matematika vektor (subscript, superscript, pecahan, akar, simbol Yunani)
 * sembari tetap menjaga perhitungan tinggi baris & border tabel tetap akurat.
 */
export function createLatexAutoTableHooks(params: {
  doc: jsPDF;
  rawMatrix: string[][];
  fontName?: 'times' | 'helvetica';
  fontSize?: number;
}) {
  const { doc, rawMatrix, fontName = 'times', fontSize = 8.5 } = params;

  return {
    willDrawCell(data: CellHookData) {
      if (data.section !== 'body') return;
      const raw = rawMatrix[data.row.index]?.[data.column.index];
      if (raw && hasLatexExpression(raw)) {
        data.cell.text = [];
      }
    },
    didDrawCell(data: CellHookData) {
      if (data.section !== 'body') return;
      const raw = rawMatrix[data.row.index]?.[data.column.index];
      if (!raw || !hasLatexExpression(raw)) return;
      const cp = data.cell.styles.cellPadding;
      const pad =
        typeof cp === 'number'
          ? cp
          : Array.isArray(cp)
          ? Number(cp[3] ?? cp[1] ?? cp[0] ?? 2)
          : Number(cp?.left ?? 2);
      const padTop =
        typeof cp === 'number'
          ? cp
          : Array.isArray(cp)
          ? Number(cp[0] ?? 2)
          : Number(cp?.top ?? 2);
      doc.setTextColor(15, 23, 42);
      drawRichLatexBlock(
        doc,
        raw,
        data.cell.x + pad,
        data.cell.y + padTop + fontSize * 0.34,
        Math.max(10, data.cell.width - pad * 2),
        {
          fontName,
          fontStyle: 'normal',
          fontSize,
          lineHeightMm: fontSize * 0.45,
        }
      );
    },
  };
}
