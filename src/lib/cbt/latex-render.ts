import katex from 'katex';

function decodeBasicEntities(s: string): string {
  return s
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
}

/**
 * Merender ekspresi LaTeX (`$$...$$` display math dan `$...$` inline math)
 * di dalam HTML yang sudah disanitasi menggunakan KaTeX secara aman.
 * Menghindari false-positive pada nominal mata uang (mis. `$100`).
 */
export function renderLatexInHtml(sanitizedHtml: string): string {
  if (!sanitizedHtml || !sanitizedHtml.includes('$')) return sanitizedHtml;

  // 1. Display math: $$...$$
  let out = sanitizedHtml.replace(/\$\$([\s\S]+?)\$\$/g, (match, expr: string) => {
    const cleanExpr = decodeBasicEntities(expr.replace(/<br\s*\/?>/gi, '\n')).trim();
    if (!cleanExpr) return match;
    try {
      return katex.renderToString(cleanExpr, {
        displayMode: true,
        throwOnError: false,
        strict: false,
        trust: false,
      });
    } catch {
      return match;
    }
  });

  // 2. Inline math: $...$ (hindari angka tunggal seperti $100 atau spasi di tepi)
  out = out.replace(/(?<!\$)\$(?!\$|\s)([^$\n<>]+?)(?<!\s)\$(?!\$)/g, (match, expr: string) => {
    const cleanExpr = decodeBasicEntities(expr).trim();
    if (!cleanExpr || /^\d[\d.,]*$/.test(cleanExpr)) return match;
    try {
      return katex.renderToString(cleanExpr, {
        displayMode: false,
        throwOnError: false,
        strict: false,
        trust: false,
      });
    } catch {
      return match;
    }
  });

  return out;
}
