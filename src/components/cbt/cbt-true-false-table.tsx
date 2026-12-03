'use client';

import { Check } from 'lucide-react';
import { prepareRichTextHtmlForRender } from '@/lib/security/rich-text';
import { resolveCbtMediaUrl } from '@/lib/cbt/media-url';

export interface TrueFalseStatementItem {
  id: string;
  text: string;
  imageUrl?: string | null;
  audioUrl?: string | null;
}

interface CbtTrueFalseTableProps {
  statements: TrueFalseStatementItem[];
  values: Record<string, boolean>;
  onChange: (nextValues: Record<string, boolean>) => void;
  onZoomImage?: (url: string) => void;
  fontClass?: string;
  sepiaMode?: boolean;
}

/**
 * Tabel interaktif soal tipe Benar/Salah (No. | Pernyataan | Benar | Salah)
 * dengan indikator radio bulat (centang biru untuk Benar, lingkaran biru untuk Salah).
 */
export function CbtTrueFalseTable({
  statements,
  values,
  onChange,
  onZoomImage,
  fontClass = 'text-sm',
  sepiaMode = false,
}: CbtTrueFalseTableProps) {
  function selectValue(statementId: string, nextVal: boolean) {
    onChange({ ...values, [statementId]: nextVal });
  }

  const borderClass = sepiaMode ? 'border-[#dccba7]' : 'border-slate-300';
  const headerBgClass = sepiaMode ? 'bg-[#f2e8d0] text-slate-900' : 'bg-slate-100/90 text-slate-800';
  const rowBgClass = sepiaMode ? 'bg-[#fbf6ea]' : 'bg-white';
  const rowHoverClass = sepiaMode ? 'hover:bg-[#f5ecd6]/70' : 'hover:bg-slate-50/80';

  return (
    <div className={`rounded-xl border ${borderClass} overflow-x-auto shadow-2xs`}>
      <table className={`w-full border-collapse ${fontClass}`}>
        <thead>
          <tr className={`${headerBgClass} border-b ${borderClass}`}>
            <th
              scope="col"
              className={`w-12 sm:w-14 px-2.5 py-3 text-center font-bold border-r ${borderClass}`}
            >
              No.
            </th>
            <th
              scope="col"
              className={`px-3.5 py-3 text-left font-bold border-r ${borderClass}`}
            >
              Pernyataan
            </th>
            <th
              scope="col"
              className={`w-20 sm:w-24 px-2.5 py-3 text-center font-bold border-r ${borderClass}`}
            >
              Benar
            </th>
            <th
              scope="col"
              className="w-20 sm:w-24 px-2.5 py-3 text-center font-bold"
            >
              Salah
            </th>
          </tr>
        </thead>
        <tbody className={`divide-y ${sepiaMode ? 'divide-[#dccba7]' : 'divide-slate-300'}`}>
          {statements.map((st, idx) => {
            const val = values[st.id];
            return (
              <tr
                key={st.id}
                className={`${rowBgClass} ${rowHoverClass} transition-colors`}
              >
                <td
                  className={`px-2.5 py-3.5 text-center font-semibold text-slate-700 align-middle border-r ${borderClass}`}
                >
                  {idx + 1}
                </td>
                <td className={`px-3.5 py-3.5 align-middle border-r ${borderClass}`}>
                  <div className="space-y-2 min-w-0">
                    {st.text && (
                      <div
                        className={`prose max-w-none text-slate-800 leading-relaxed ${fontClass}`}
                        dangerouslySetInnerHTML={{
                          __html: prepareRichTextHtmlForRender(st.text, 'inline', {
                            proxyExternalMedia: true,
                          }),
                        }}
                      />
                    )}
                    {st.imageUrl && (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={resolveCbtMediaUrl(st.imageUrl, 'IMAGE')}
                        alt={`Gambar pernyataan ${idx + 1}`}
                        onClick={() => onZoomImage?.(resolveCbtMediaUrl(st.imageUrl, 'IMAGE'))}
                        className="max-h-36 rounded-lg border border-slate-200 object-contain cursor-zoom-in"
                      />
                    )}
                    {st.audioUrl && (
                      <audio
                        controls
                        preload="metadata"
                        src={resolveCbtMediaUrl(st.audioUrl, 'AUDIO')}
                        className="w-full max-w-sm h-8"
                      />
                    )}
                  </div>
                </td>
                <td
                  onClick={() => selectValue(st.id, true)}
                  className={`px-2.5 py-3.5 text-center align-middle cursor-pointer select-none border-r ${borderClass}`}
                >
                  <button
                    type="button"
                    role="radio"
                    aria-checked={val === true}
                    aria-label={`Pernyataan ${idx + 1} Benar`}
                    onClick={(e) => {
                      e.stopPropagation();
                      selectValue(st.id, true);
                    }}
                    className={`mx-auto w-7 h-7 rounded-full flex items-center justify-center transition-all focus:outline-none focus:ring-2 focus:ring-blue-500/50 ${
                      val === true
                        ? 'bg-blue-600 border-2 border-blue-600 text-white shadow-xs scale-105'
                        : 'bg-white border-2 border-slate-400 hover:border-blue-500'
                    }`}
                  >
                    {val === true && <Check className="w-4 h-4 stroke-[3]" />}
                  </button>
                </td>
                <td
                  onClick={() => selectValue(st.id, false)}
                  className="px-2.5 py-3.5 text-center align-middle cursor-pointer select-none"
                >
                  <button
                    type="button"
                    role="radio"
                    aria-checked={val === false}
                    aria-label={`Pernyataan ${idx + 1} Salah`}
                    onClick={(e) => {
                      e.stopPropagation();
                      selectValue(st.id, false);
                    }}
                    className={`mx-auto w-7 h-7 rounded-full flex items-center justify-center transition-all focus:outline-none focus:ring-2 focus:ring-blue-500/50 ${
                      val === false
                        ? 'bg-white border-2 border-blue-600 shadow-xs scale-105'
                        : 'bg-white border-2 border-slate-400 hover:border-blue-500'
                    }`}
                  >
                    {val === false && (
                      <span className="w-3.5 h-3.5 rounded-full bg-blue-600 block" />
                    )}
                  </button>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
