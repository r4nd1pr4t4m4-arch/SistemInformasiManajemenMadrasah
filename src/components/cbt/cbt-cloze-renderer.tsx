'use client';

import { Fragment } from 'react';
import { KeyRound } from 'lucide-react';
import { prepareRichTextHtmlForRender, stripHtmlToPlainText } from '@/lib/security/rich-text';
import { ARABIC_TEXT_CLASS, hasArabicText, isPredominantlyArabic } from '@/lib/text/arabic';

export interface ClozeBlankDef {
  id: string;
  label: string;
}

export interface ClozeBlankKeyDef {
  id: string;
  label?: string;
  acceptedAnswers: string[];
}

export interface CbtClozeRendererProps {
  contentHtml: string;
  blanks: ClozeBlankDef[];
  values: Record<string, string>;
  isMobileViewport: boolean;
  activeMobileBlankId?: string | null;
  onChangeBlank: (blankId: string, nextValue: string) => void;
  onFocusMobileBlank: (blankId: string, label: string) => void;
  fontClass?: string;
  showAnswerKey?: boolean;
  answerKeyBlanks?: ClozeBlankKeyDef[];
}

/**
 * Mengecek apakah teks soal memiliki penanda rumpang inline seperti `{{1}}`, `{{2}}`.
 */
export function hasInlineClozeMarkers(html: string): boolean {
  return /\{\{\s*[1-9]\d*\s*\}\}/.test(html);
}

/**
 * Merender soal Multiple Fill-in-the-Blanks / Cloze Test:
 * - Jika `contentHtml` mengandung penanda `{{1}}`, `{{2}}`, ..., kotak input dirender
 *   langsung inline di dalam kalimat soal.
 * - Blank yang tidak memiliki penanda inline tetap ditampilkan rapi sebagai daftar bernomor di bawahnya.
 * - Pada tampilan mobile (< 768px), keyboard native OS dinonaktifkan dan mengetuk kotak isian
 *   langsung membuka Keyboard Custom Draggable untuk kolom isian tersebut.
 */
export function CbtClozeRenderer({
  contentHtml,
  blanks,
  values,
  isMobileViewport,
  activeMobileBlankId,
  onChangeBlank,
  onFocusMobileBlank,
  fontClass = 'text-sm sm:text-base',
  showAnswerKey = false,
  answerKeyBlanks = [],
}: CbtClozeRendererProps) {
  const safeHtml = prepareRichTextHtmlForRender(contentHtml, 'block', {
    proxyExternalMedia: true,
  });

  const parts = safeHtml.split(/(\{\{\s*[1-9]\d*\s*\}\})/g);
  const inlinePresent = parts.length > 1;
  const isArabicStem = isPredominantlyArabic(stripHtmlToPlainText(contentHtml));

  const unplacedBlanks = blanks.filter((b, idx) => {
    const markerRegex = new RegExp(`\\{\\{\\s*${idx + 1}\\s*\\}\\}`);
    return !markerRegex.test(safeHtml);
  });

  const renderInputBox = (blank: ClozeBlankDef, idx: number, inline: boolean) => {
    const val = values[blank.id] || '';
    const isActiveMobile = isMobileViewport && activeMobileBlankId === blank.id;
    const isArabicVal = hasArabicText(val);

    return (
      <input
        type="text"
        dir={isArabicVal ? 'rtl' : undefined}
        lang={isArabicVal ? 'ar' : undefined}
        readOnly={isMobileViewport}
        inputMode={isMobileViewport ? 'none' : 'text'}
        value={val}
        onFocus={(e) => {
          if (isMobileViewport) {
            e.currentTarget.blur();
            onFocusMobileBlank(blank.id, blank.label || `Isian ${idx + 1}`);
          }
        }}
        onClick={() => {
          if (isMobileViewport) {
            onFocusMobileBlank(blank.id, blank.label || `Isian ${idx + 1}`);
          }
        }}
        onChange={(e) => onChangeBlank(blank.id, e.target.value)}
        placeholder={isMobileViewport ? `Ketuk (${idx + 1})...` : `Isian ${idx + 1}...`}
        aria-label={blank.label || `Isian ${idx + 1}`}
        className={`${
          inline
            ? `inline-block align-baseline mx-1 my-0.5 max-w-full sm:max-w-[220px] px-2.5 ${
                isArabicVal
                  ? `min-w-[110px] w-36 sm:w-44 py-1.5 ${ARABIC_TEXT_CLASS}`
                  : 'min-w-[120px] w-36 py-1 text-sm'
              }`
            : `w-full min-h-[42px] px-3 py-2 ${isArabicVal ? ARABIC_TEXT_CLASS : 'text-sm'}`
        } rounded-lg border font-medium text-slate-900 select-text transition focus:outline-none ${
          isActiveMobile
            ? 'border-emerald-600 bg-emerald-50/70 ring-2 ring-emerald-500/30'
            : isMobileViewport
            ? 'border-slate-300 bg-slate-50/80 cursor-pointer'
            : 'border-slate-300 bg-white focus:border-emerald-600 focus:ring-2 focus:ring-emerald-500/20'
        }`}
      />
    );
  };

  return (
    <div className="space-y-4">
      {/* Teks Soal (dengan kotak isian inline bila memakai penanda {{1}}, {{2}}) */}
      {inlinePresent ? (
        <div
          dir={isArabicStem ? 'rtl' : undefined}
          lang={isArabicStem ? 'ar' : undefined}
          className={`${fontClass} text-slate-900 leading-loose rich-text-content min-w-0 break-words [overflow-wrap:anywhere] ${
            isArabicStem ? 'arabic-block' : ''
          }`}
        >
          {parts.map((part, pIdx) => {
            const match = part.match(/^\{\{\s*([1-9]\d*)\s*\}\}$/);
            if (match) {
              const num = Number(match[1]);
              const blank = blanks[num - 1];
              if (blank) {
                return <Fragment key={`b-${pIdx}`}>{renderInputBox(blank, num - 1, true)}</Fragment>;
              }
              return (
                <span
                  key={`b-${pIdx}`}
                  className="inline-block mx-1 px-2 py-0.5 rounded bg-slate-100 text-slate-500 text-xs font-mono"
                >
                  {part}
                </span>
              );
            }
            if (!part) return null;
            return (
              <span
                key={`t-${pIdx}`}
                className="[&_p]:inline"
                dangerouslySetInnerHTML={{ __html: part }}
              />
            );
          })}
        </div>
      ) : (
        <div
          className={`prose max-w-none ${fontClass} text-slate-900 leading-relaxed rich-text-content min-w-0 break-words [overflow-wrap:anywhere]`}
          dangerouslySetInnerHTML={{ __html: safeHtml }}
        />
      )}

      {/* Daftar kolom isian untuk blank yang tidak diletakkan inline */}
      {unplacedBlanks.length > 0 && (
        <div className="space-y-2.5 pt-1">
          {unplacedBlanks.map((blank) => {
            const origIdx = blanks.findIndex((x) => x.id === blank.id);
            return (
              <div key={blank.id} className="space-y-1">
                <label className="block text-xs font-bold text-slate-700">
                  {blank.label || `Isian ${origIdx + 1}`}
                </label>
                {renderInputBox(blank, origIdx, false)}
              </div>
            );
          })}
        </div>
      )}

      {/* Kunci Jawaban (Khusus Mode Pratinjau Guru/Admin) */}
      {showAnswerKey && answerKeyBlanks.length > 0 && (
        <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-950 space-y-2">
          <p className="font-bold inline-flex items-center gap-1">
            <KeyRound className="w-3.5 h-3.5" /> Kunci Jawaban per Kolom Isian:
          </p>
          <div className="space-y-1.5">
            {answerKeyBlanks.map((kb, idx) => (
              <div key={kb.id || idx} className="flex flex-wrap items-center gap-1.5">
                <span className="px-2 py-0.5 rounded bg-amber-200/70 text-amber-950 font-bold text-[11px]">
                  {kb.label || `Isian ${idx + 1}`}:
                </span>
                {(kb.acceptedAnswers || []).map((ans, ai) => (
                  <span
                    key={ai}
                    className="px-2 py-0.5 rounded-md bg-white border border-amber-300 font-semibold"
                    dangerouslySetInnerHTML={{
                      __html: prepareRichTextHtmlForRender(ans, 'inline'),
                    }}
                  />
                ))}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
