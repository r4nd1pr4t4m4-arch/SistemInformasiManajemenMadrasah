/**
 * Palet tema warna unik per peserta + sesi ujian CBT.
 * Dirancang agar setiap peserta mendapatkan nuansa warna berbeda (anti-contek visual),
 * namun tetap nyaman di mata dengan kartu soal putih bersih & kontras teks tinggi.
 */
export interface CbtExamTheme {
  id: string;
  label: string;
  swatchHex: string;
  pageBg: string;
  headerBg: string;
  headerSubText: string;
  cardTopBorder: string;
  badgeBg: string;
  primaryBtn: string;
  optionSelected: string;
  optionBadgeSelected: string;
  optionHoverBorder: string;
  kbdHeaderBg: string;
}

export const CBT_EXAM_THEMES: readonly CbtExamTheme[] = [
  {
    id: 'emerald',
    label: 'Zamrud',
    swatchHex: '#065f46',
    pageBg: 'bg-emerald-50/40',
    headerBg: 'bg-emerald-800',
    headerSubText: 'text-emerald-200',
    cardTopBorder: 'border-t-4 border-t-emerald-600',
    badgeBg: 'bg-emerald-700 text-white',
    primaryBtn: 'bg-emerald-600 hover:bg-emerald-700 text-white',
    optionSelected: 'border-emerald-600 bg-emerald-50 text-emerald-950 font-semibold ring-2 ring-emerald-500/20',
    optionBadgeSelected: 'bg-emerald-600 text-white',
    optionHoverBorder: 'hover:border-emerald-300',
    kbdHeaderBg: 'bg-emerald-800',
  },
  {
    id: 'ocean',
    label: 'Samudra',
    swatchHex: '#075985',
    pageBg: 'bg-sky-50/45',
    headerBg: 'bg-sky-800',
    headerSubText: 'text-sky-200',
    cardTopBorder: 'border-t-4 border-t-sky-600',
    badgeBg: 'bg-sky-700 text-white',
    primaryBtn: 'bg-sky-600 hover:bg-sky-700 text-white',
    optionSelected: 'border-sky-600 bg-sky-50 text-sky-950 font-semibold ring-2 ring-sky-500/20',
    optionBadgeSelected: 'bg-sky-600 text-white',
    optionHoverBorder: 'hover:border-sky-300',
    kbdHeaderBg: 'bg-sky-800',
  },
  {
    id: 'indigo',
    label: 'Nila',
    swatchHex: '#3730a3',
    pageBg: 'bg-indigo-50/40',
    headerBg: 'bg-indigo-800',
    headerSubText: 'text-indigo-200',
    cardTopBorder: 'border-t-4 border-t-indigo-600',
    badgeBg: 'bg-indigo-700 text-white',
    primaryBtn: 'bg-indigo-600 hover:bg-indigo-700 text-white',
    optionSelected: 'border-indigo-600 bg-indigo-50 text-indigo-950 font-semibold ring-2 ring-indigo-500/20',
    optionBadgeSelected: 'bg-indigo-600 text-white',
    optionHoverBorder: 'hover:border-indigo-300',
    kbdHeaderBg: 'bg-indigo-800',
  },
  {
    id: 'teal',
    label: 'Toska',
    swatchHex: '#115e59',
    pageBg: 'bg-teal-50/45',
    headerBg: 'bg-teal-800',
    headerSubText: 'text-teal-200',
    cardTopBorder: 'border-t-4 border-t-teal-600',
    badgeBg: 'bg-teal-700 text-white',
    primaryBtn: 'bg-teal-600 hover:bg-teal-700 text-white',
    optionSelected: 'border-teal-600 bg-teal-50 text-teal-950 font-semibold ring-2 ring-teal-500/20',
    optionBadgeSelected: 'bg-teal-600 text-white',
    optionHoverBorder: 'hover:border-teal-300',
    kbdHeaderBg: 'bg-teal-800',
  },
  {
    id: 'violet',
    label: 'Lembayung',
    swatchHex: '#5b21b6',
    pageBg: 'bg-violet-50/40',
    headerBg: 'bg-violet-800',
    headerSubText: 'text-violet-200',
    cardTopBorder: 'border-t-4 border-t-violet-600',
    badgeBg: 'bg-violet-700 text-white',
    primaryBtn: 'bg-violet-600 hover:bg-violet-700 text-white',
    optionSelected: 'border-violet-600 bg-violet-50 text-violet-950 font-semibold ring-2 ring-violet-500/20',
    optionBadgeSelected: 'bg-violet-600 text-white',
    optionHoverBorder: 'hover:border-violet-300',
    kbdHeaderBg: 'bg-violet-800',
  },
  {
    id: 'slate',
    label: 'Sabak',
    swatchHex: '#1e293b',
    pageBg: 'bg-slate-100/70',
    headerBg: 'bg-slate-800',
    headerSubText: 'text-slate-300',
    cardTopBorder: 'border-t-4 border-t-slate-600',
    badgeBg: 'bg-slate-700 text-white',
    primaryBtn: 'bg-slate-700 hover:bg-slate-800 text-white',
    optionSelected: 'border-slate-600 bg-slate-100 text-slate-950 font-semibold ring-2 ring-slate-500/20',
    optionBadgeSelected: 'bg-slate-700 text-white',
    optionHoverBorder: 'hover:border-slate-400',
    kbdHeaderBg: 'bg-slate-800',
  },
  {
    id: 'cyan',
    label: 'Biru Laut',
    swatchHex: '#155e75',
    pageBg: 'bg-cyan-50/40',
    headerBg: 'bg-cyan-800',
    headerSubText: 'text-cyan-200',
    cardTopBorder: 'border-t-4 border-t-cyan-600',
    badgeBg: 'bg-cyan-700 text-white',
    primaryBtn: 'bg-cyan-600 hover:bg-cyan-700 text-white',
    optionSelected: 'border-cyan-600 bg-cyan-50 text-cyan-950 font-semibold ring-2 ring-cyan-500/20',
    optionBadgeSelected: 'bg-cyan-600 text-white',
    optionHoverBorder: 'hover:border-cyan-300',
    kbdHeaderBg: 'bg-cyan-800',
  },
  {
    id: 'rose',
    label: 'Mawar',
    swatchHex: '#9f1239',
    pageBg: 'bg-rose-50/35',
    headerBg: 'bg-rose-800',
    headerSubText: 'text-rose-200',
    cardTopBorder: 'border-t-4 border-t-rose-600',
    badgeBg: 'bg-rose-700 text-white',
    primaryBtn: 'bg-rose-600 hover:bg-rose-700 text-white',
    optionSelected: 'border-rose-600 bg-rose-50 text-rose-950 font-semibold ring-2 ring-rose-500/20',
    optionBadgeSelected: 'bg-rose-600 text-white',
    optionHoverBorder: 'hover:border-rose-300',
    kbdHeaderBg: 'bg-rose-800',
  },
  {
    id: 'amber',
    label: 'Terakota',
    swatchHex: '#92400e',
    pageBg: 'bg-amber-50/35',
    headerBg: 'bg-amber-800',
    headerSubText: 'text-amber-200',
    cardTopBorder: 'border-t-4 border-t-amber-600',
    badgeBg: 'bg-amber-700 text-white',
    primaryBtn: 'bg-amber-600 hover:bg-amber-700 text-white',
    optionSelected: 'border-amber-600 bg-amber-50 text-amber-950 font-semibold ring-2 ring-amber-500/20',
    optionBadgeSelected: 'bg-amber-600 text-white',
    optionHoverBorder: 'hover:border-amber-300',
    kbdHeaderBg: 'bg-amber-800',
  },
  {
    id: 'purple',
    label: 'Anggrek',
    swatchHex: '#6b21a8',
    pageBg: 'bg-purple-50/35',
    headerBg: 'bg-purple-800',
    headerSubText: 'text-purple-200',
    cardTopBorder: 'border-t-4 border-t-purple-600',
    badgeBg: 'bg-purple-700 text-white',
    primaryBtn: 'bg-purple-600 hover:bg-purple-700 text-white',
    optionSelected: 'border-purple-600 bg-purple-50 text-purple-950 font-semibold ring-2 ring-purple-500/20',
    optionBadgeSelected: 'bg-purple-600 text-white',
    optionHoverBorder: 'hover:border-purple-300',
    kbdHeaderBg: 'bg-purple-800',
  },
] as const;

/**
 * Hash FNV-1a 32-bit deterministik untuk memetakan seed unik (mis. attemptId atau studentId:examId)
 * ke salah satu palet tema CBT yang nyaman di mata.
 */
export function getStudentExamTheme(seed: string | null | undefined): CbtExamTheme {
  const normalized = (seed || '').trim();
  if (!normalized) return CBT_EXAM_THEMES[0];
  let hash = 0x811c9dc5;
  for (let i = 0; i < normalized.length; i += 1) {
    hash ^= normalized.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  const idx = (hash >>> 0) % CBT_EXAM_THEMES.length;
  return CBT_EXAM_THEMES[idx];
}
