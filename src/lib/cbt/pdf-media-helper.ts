import type jsPDF from 'jspdf';
import {
  extractInlineMediaFromHtml,
  resolveCbtMediaUrl,
} from '@/lib/cbt/media-url';

export interface LoadedPdfMediaImage {
  dataUrl: string;
  width: number;
  height: number;
  format: 'PNG' | 'JPEG';
}

export interface QuestionMediaAttachment {
  label: string;
  url: string;
}

export interface QuestionMediaCollection {
  stemImages: string[];
  hasStemAudio: boolean;
  itemImages: QuestionMediaAttachment[];
}

function rasterizeBlobUrlToImage(src: string): Promise<LoadedPdfMediaImage | null> {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      try {
        const naturalW = img.naturalWidth || 400;
        const naturalH = img.naturalHeight || 300;
        const maxDim = 960;
        const scale = Math.min(maxDim / naturalW, maxDim / naturalH, 1);
        const targetW = Math.max(1, Math.round(naturalW * scale));
        const targetH = Math.max(1, Math.round(naturalH * scale));

        const canvas = document.createElement('canvas');
        canvas.width = targetW;
        canvas.height = targetH;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(null);
          return;
        }
        // Isi latar putih agar gambar transparan/PNG/SVG tidak menghitam saat diekspor ke PDF
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, targetW, targetH);
        ctx.drawImage(img, 0, 0, targetW, targetH);

        // Gunakan JPEG kualitas tinggi untuk ukuran PDF yang ringan & cepat
        const dataUrl = canvas.toDataURL('image/jpeg', 0.88);
        resolve({ dataUrl, width: naturalW, height: naturalH, format: 'JPEG' });
      } catch {
        resolve(null);
      }
    };
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

async function fetchSinglePdfImage(rawUrl: string): Promise<LoadedPdfMediaImage | null> {
  if (typeof window === 'undefined') return null;
  const resolved = resolveCbtMediaUrl(rawUrl, 'IMAGE');
  if (!resolved) return null;

  if (resolved.startsWith('data:image/')) {
    return rasterizeBlobUrlToImage(resolved);
  }

  try {
    const res = await fetch(resolved, {
      credentials: 'same-origin',
      cache: 'force-cache',
    });
    if (!res.ok) return null;
    const blob = await res.blob();
    if (!blob || blob.size === 0) return null;
    const objectUrl = URL.createObjectURL(blob);
    try {
      return await rasterizeBlobUrlToImage(objectUrl);
    } finally {
      URL.revokeObjectURL(objectUrl);
    }
  } catch {
    return null;
  }
}

/**
 * Mengumpulkan seluruh URL gambar (stem, inline HTML, opsi, pernyataan, pasangan)
 * dan indikator audio untuk satu butir soal CBT.
 */
export function collectQuestionMediaForPdf(q: {
  question_type: string;
  content_html?: string | null;
  media_url?: string | null;
  audio_url?: string | null;
  options_json?: unknown;
}): QuestionMediaCollection {
  const stemImages: string[] = [];
  const seenStem = new Set<string>();
  const addStem = (url?: string | null) => {
    const t = url?.trim();
    if (t && !seenStem.has(t)) {
      seenStem.add(t);
      stemImages.push(t);
    }
  };

  const stemInline = extractInlineMediaFromHtml(q.content_html);
  for (const u of stemInline.imageUrls) addStem(u);
  if (q.media_url) addStem(q.media_url);

  const hasStemAudio = Boolean(q.audio_url?.trim()) || stemInline.hasAudio;
  const itemImages: QuestionMediaAttachment[] = [];

  if (Array.isArray(q.options_json)) {
    if (q.question_type === 'PG' || q.question_type === 'PG_KOMPLEKS') {
      const opts = q.options_json as Array<{
        id?: string;
        text?: string;
        imageUrl?: string | null;
      }>;
      opts.forEach((opt, oi) => {
        const letter = opt.id || String.fromCharCode(65 + oi);
        const urls = new Set<string>();
        extractInlineMediaFromHtml(opt.text).imageUrls.forEach((u) => urls.add(u));
        if (opt.imageUrl?.trim()) urls.add(opt.imageUrl.trim());
        urls.forEach((url) => itemImages.push({ label: `Opsi ${letter}`, url }));
      });
    } else if (q.question_type === 'BENAR_SALAH') {
      const stmts = q.options_json as Array<{
        text?: string;
        imageUrl?: string | null;
      }>;
      stmts.forEach((st, si) => {
        const urls = new Set<string>();
        extractInlineMediaFromHtml(st.text).imageUrls.forEach((u) => urls.add(u));
        if (st.imageUrl?.trim()) urls.add(st.imageUrl.trim());
        urls.forEach((url) => itemImages.push({ label: `Pernyataan ${si + 1}`, url }));
      });
    } else if (q.question_type === 'MENJODOHKAN') {
      const pairs = q.options_json as Array<{
        left?: string;
        right?: string;
        isDistractor?: boolean;
        leftImageUrl?: string | null;
        rightImageUrl?: string | null;
      }>;
      let leftIdx = 0;
      pairs.forEach((p, pi) => {
        if (!p.isDistractor) {
          leftIdx += 1;
          const leftUrls = new Set<string>();
          extractInlineMediaFromHtml(p.left).imageUrls.forEach((u) => leftUrls.add(u));
          if (p.leftImageUrl?.trim()) leftUrls.add(p.leftImageUrl.trim());
          leftUrls.forEach((url) => itemImages.push({ label: `Kiri #${leftIdx}`, url }));
        }
        const rightUrls = new Set<string>();
        extractInlineMediaFromHtml(p.right).imageUrls.forEach((u) => rightUrls.add(u));
        if (p.rightImageUrl?.trim()) rightUrls.add(p.rightImageUrl.trim());
        const rightLabel = String.fromCharCode(65 + (pi % 26));
        rightUrls.forEach((url) => itemImages.push({ label: `Kanan ${rightLabel}`, url }));
      });
    }
  }

  return { stemImages, hasStemAudio, itemImages };
}

/**
 * Memuat seluruh gambar unik untuk ekspor PDF secara paralel terbatas (batch 6)
 * agar ekspor cepat dan bebas masalah CORS.
 */
export async function preloadCbtPdfImages(
  urls: string[]
): Promise<Map<string, LoadedPdfMediaImage | null>> {
  const unique = Array.from(new Set(urls.map((u) => u.trim()).filter(Boolean)));
  const cache = new Map<string, LoadedPdfMediaImage | null>();
  if (typeof window === 'undefined' || unique.length === 0) return cache;

  const CONCURRENCY = 6;
  for (let i = 0; i < unique.length; i += CONCURRENCY) {
    const batch = unique.slice(i, i + CONCURRENCY);
    const results = await Promise.all(
      batch.map(async (url) => ({ url, img: await fetchSinglePdfImage(url) }))
    );
    for (const item of results) {
      cache.set(item.url, item.img);
    }
  }
  return cache;
}

/**
 * Menghitung dimensi akhir (mm) gambar dengan mempertahankan rasio aspek dalam batas maxW x maxH.
 */
export function fitPdfImageDimensions(
  img: LoadedPdfMediaImage,
  maxW: number,
  maxH: number
): { drawW: number; drawH: number } {
  const ratio = img.width > 0 && img.height > 0 ? img.width / img.height : 4 / 3;
  let drawW = maxW;
  let drawH = drawW / ratio;
  if (drawH > maxH) {
    drawH = maxH;
    drawW = drawH * ratio;
  }
  return { drawW: Math.max(6, drawW), drawH: Math.max(6, drawH) };
}

/**
 * Menggambar gambar soal pada dokumen jsPDF dengan bingkai tipis rapi dan mengembalikan tinggi terpakai (mm).
 */
export function drawPdfImageBlock(
  doc: jsPDF,
  img: LoadedPdfMediaImage,
  x: number,
  y: number,
  maxW: number,
  maxH: number,
  caption?: string
): number {
  const { drawW, drawH } = fitPdfImageDimensions(img, maxW, maxH);
  doc.setDrawColor(203, 213, 225);
  doc.setLineWidth(0.2);
  doc.rect(x, y, drawW, drawH);
  doc.addImage(img.dataUrl, img.format, x + 0.2, y + 0.2, drawW - 0.4, drawH - 0.4);

  let usedH = drawH;
  if (caption) {
    doc.setFont('helvetica', 'italic');
    doc.setFontSize(7.5);
    doc.setTextColor(71, 85, 105);
    doc.text(caption, x, y + drawH + 3.2);
    doc.setTextColor(15, 23, 42);
    usedH += 4.2;
  }
  return usedH;
}

/**
 * Menggambar badge teks informatif `[Lampiran Audio Listening]` untuk soal audio pada PDF cetak.
 */
export function drawPdfAudioBadge(doc: jsPDF, x: number, y: number, label = '[Lampiran Audio Listening]'): number {
  doc.setFillColor(238, 242, 255);
  doc.setDrawColor(165, 180, 252);
  doc.setLineWidth(0.2);
  doc.setFont('helvetica', 'italic');
  doc.setFontSize(8);
  const w = doc.getTextWidth(label) + 4;
  doc.roundedRect(x, y, w, 5, 1, 1, 'FD');
  doc.setTextColor(55, 48, 163);
  doc.text(label, x + 2, y + 3.5);
  doc.setTextColor(15, 23, 42);
  return 6.5;
}
