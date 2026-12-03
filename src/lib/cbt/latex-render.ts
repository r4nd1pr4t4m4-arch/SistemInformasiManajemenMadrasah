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
 * Merender ekspresi LaTeX (`$$...$$`, `\[...\]` display math serta `$...$`, `\(...\)` inline math)
 * di dalam HTML yang sudah disanitasi menggunakan KaTeX secara aman.
 * Menghindari false-positive pada nominal mata uang dalam kalimat (mis. `Harga $100 dan $250`).
 */
export function renderLatexInHtml(sanitizedHtml: string): string {
  if (!sanitizedHtml) return sanitizedHtml;
  if (!sanitizedHtml.includes('$') && !sanitizedHtml.includes('\\(') && !sanitizedHtml.includes('\\[')) {
    return sanitizedHtml;
  }

  const renderExpr = (match: string, expr: string, displayMode: boolean): string => {
    const cleanExpr = decodeBasicEntities(expr.replace(/<br\s*\/?>/gi, '\n')).trim();
    if (!cleanExpr) return match;
    try {
      return katex.renderToString(cleanExpr, {
        displayMode,
        throwOnError: false,
        strict: false,
        trust: false,
      });
    } catch {
      return match;
    }
  };

  // 1. Display math: $$...$$ dan \[...\]
  let out = sanitizedHtml.replace(/\$\$([\s\S]+?)\$\$/g, (m, expr: string) =>
    renderExpr(m, expr, true)
  );
  out = out.replace(/\\\[([\s\S]+?)\\\]/g, (m, expr: string) => renderExpr(m, expr, true));

  // 2. Inline math: \(...\)
  out = out.replace(/\\\(([^\n<>]+?)\\\)/g, (m, expr: string) => renderExpr(m, expr, false));

  // 3. Inline math: $...$ (termasuk angka tunggal seperti $1$, $0$, $3.14$; tetap aman untuk nominal mata uang $100 dan $250)
  out = out.replace(/(?<!\$)\$(?!\$|\s)([^$\n<>]+?)(?<!\s)\$(?!\$)/g, (m, expr: string) =>
    renderExpr(m, expr, false)
  );

  return out;
}
