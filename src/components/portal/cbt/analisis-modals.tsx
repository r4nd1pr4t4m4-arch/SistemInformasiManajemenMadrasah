'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { Search, Users, X } from 'lucide-react';
import { useFocusTrap } from '@/lib/hooks/use-focus-trap';

export interface WrongStudentsModalData {
  title: string;
  names: string[];
}

export interface WrongStudentsModalProps {
  modal: WrongStudentsModalData | null;
  onClose: () => void;
}

function WrongStudentsModalContent({
  modal,
  onClose,
}: {
  modal: WrongStudentsModalData;
  onClose: () => void;
}) {
  const modalRef = useRef<HTMLDivElement>(null);
  const [search, setSearch] = useState('');

  useFocusTrap(modalRef, true);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [onClose]);

  const names = modal.names;
  const filteredNames = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return names;
    return names.filter((n) => n.toLowerCase().includes(q));
  }, [names, search]);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="cbt-analisis-wrong-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          onClose();
        }
      }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-[2px] p-3 sm:p-4"
    >
      <div
        ref={modalRef}
        className="w-full max-w-md max-h-[90dvh] flex flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xl"
      >
        <div className="shrink-0 flex items-center justify-between gap-3 border-b border-slate-100 px-4 py-3.5 sm:px-5">
          <div className="min-w-0 flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-rose-50 border border-rose-100 text-rose-700 flex items-center justify-center shrink-0">
              <Users className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h3
                id="cbt-analisis-wrong-title"
                className="text-sm font-bold text-slate-900 truncate"
              >
                {modal.title}
              </h3>
              <p className="text-[11px] text-slate-500">
                Total {names.length} peserta belum menjawab benar
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup daftar siswa"
            className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-xl text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {names.length > 5 && (
          <div className="shrink-0 border-b border-slate-100 bg-slate-50/60 px-4 py-2.5 sm:px-5">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Cari nama siswa..."
                aria-label="Cari nama siswa keliru"
                className="w-full min-h-[38px] rounded-xl border border-slate-200 bg-white pl-8 pr-3 py-1.5 text-xs text-slate-800 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500"
              />
            </div>
          </div>
        )}

        <div className="flex-1 overflow-y-auto px-4 py-3 sm:px-5">
          {names.length === 0 ? (
            <p className="text-xs text-slate-500 py-8 text-center">
              Semua peserta menjawab benar pada butir soal ini.
            </p>
          ) : filteredNames.length === 0 ? (
            <p className="text-xs text-slate-500 py-8 text-center">
              Tidak ada nama siswa yang cocok dengan &ldquo;{search}&rdquo;.
            </p>
          ) : (
            <ul className="divide-y divide-slate-100 text-xs">
              {filteredNames.map((n, i) => (
                <li
                  key={`${n}-${i}`}
                  className="py-2.5 flex items-center justify-between gap-2 text-slate-700"
                >
                  <span className="font-medium text-slate-800">{n}</span>
                  <span className="text-[11px] font-mono text-slate-400 shrink-0">#{i + 1}</span>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="shrink-0 border-t border-slate-100 bg-slate-50/70 px-4 py-3 sm:px-5 flex justify-end">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[40px] px-4 py-2 rounded-xl bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800 transition-colors"
          >
            Tutup
          </button>
        </div>
      </div>
    </div>
  );
}

export function WrongStudentsModal({ modal, onClose }: WrongStudentsModalProps) {
  if (!modal) return null;
  return <WrongStudentsModalContent key={modal.title} modal={modal} onClose={onClose} />;
}
