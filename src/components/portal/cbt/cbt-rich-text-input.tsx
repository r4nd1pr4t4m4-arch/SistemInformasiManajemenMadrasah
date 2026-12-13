'use client';

import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import { EditorContent, Node, mergeAttributes, useEditor } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import TextAlign from '@tiptap/extension-text-align';
import Placeholder from '@tiptap/extension-placeholder';
import { TextStyle } from '@tiptap/extension-text-style';
import Color from '@tiptap/extension-color';
import Highlight from '@tiptap/extension-highlight';
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  Bold,
  FolderOpen,
  Highlighter,
  Image as ImageIcon,
  Italic,
  Link2,
  List,
  ListOrdered,
  Loader2,
  Music,
  Redo2,
  RemoveFormatting,
  Sigma,
  Strikethrough,
  Underline as UnderlineIcon,
  Undo2,
  Upload,
  X,
} from 'lucide-react';
import { prepareRichTextHtmlForEditor } from '@/lib/security/rich-text';
import {
  ArabicInlineMark,
  ArabicRtlBlock,
  isArabicFormattingActive,
  toggleArabicFormatting,
} from '@/lib/tiptap/arabic-rtl-extension';
import {
  countInlineMediaInHtml,
  isValidCbtMediaInput,
  resolveCbtMediaUrl,
  validateMediaUrlLive,
} from '@/lib/cbt/media-url';
import {
  DriveUrlStatusBadge,
  type DriveUrlValidationState,
} from '@/components/shared/drive-url-status-badge';

const MATH_SYMBOLS = ['²', '³', '√', 'π', '±', '×', '÷', '≠', '≤', '≥', '≈', '°', 'α', 'β', 'θ', '∑', '½', '¼', '¾'];

const CbtInlineImage = Node.create({
  name: 'cbtInlineImage',
  group: 'block',
  atom: true,
  selectable: true,
  draggable: true,
  addAttributes() {
    return {
      src: { default: null },
      alt: { default: 'Gambar soal' },
    };
  },
  parseHTML() {
    return [{ tag: 'img[src]' }];
  },
  renderHTML({ HTMLAttributes }) {
    return [
      'img',
      mergeAttributes(HTMLAttributes, {
        class: 'my-2 max-h-64 max-w-full rounded-xl border border-slate-200 object-contain',
      }),
    ];
  },
});

const CbtInlineAudio = Node.create({
  name: 'cbtInlineAudio',
  group: 'block',
  atom: true,
  selectable: true,
  addAttributes() {
    return {
      src: { default: null },
    };
  },
  parseHTML() {
    return [{ tag: 'audio[src]' }];
  },
  renderHTML({ HTMLAttributes }) {
    return [
      'audio',
      mergeAttributes(HTMLAttributes, {
        controls: 'controls',
        class: 'my-2 w-full max-w-md max-w-full',
      }),
    ];
  },
});

interface CbtRichTextInputProps {
  value: string;
  onChange: (html: string) => void;
  placeholder?: string;
  mode?: 'full' | 'compact';
  minHeightClass?: string;
  ariaLabel?: string;
  stickyToolbar?: boolean;
  allowInlineMedia?: boolean;
  maxMediaCount?: number;
  extraMediaCount?: number;
  onPickGalleryMedia?: (kind: 'IMAGE' | 'AUDIO', onSelectUrl: (url: string) => void) => void;
}

export function CbtRichTextInput({
  value,
  onChange,
  placeholder = 'Ketik teks di sini...',
  mode = 'compact',
  minHeightClass,
  ariaLabel,
  stickyToolbar = false,
  allowInlineMedia = false,
  maxMediaCount,
  extraMediaCount = 0,
  onPickGalleryMedia,
}: CbtRichTextInputProps) {
  const effectiveMaxMedia = maxMediaCount ?? (mode === 'full' ? 5 : 3);
  const inlineMediaCount = countInlineMediaInHtml(value);
  const totalMediaCount = inlineMediaCount + extraMediaCount;
  const remainingMediaSlots = Math.max(0, effectiveMaxMedia - totalMediaCount);

  const [showSymbols, setShowSymbols] = useState(false);
  const [mediaInsertKind, setMediaInsertKind] = useState<'IMAGE' | 'AUDIO' | null>(null);
  const [mediaUrlDraft, setMediaUrlDraft] = useState('');
  const [mediaUploading, setMediaUploading] = useState(false);
  const [mediaValidating, setMediaValidating] = useState(false);
  const [mediaError, setMediaError] = useState<string | null>(null);
  const [urlValidationState, setUrlValidationState] = useState<DriveUrlValidationState>({
    active: false,
    checking: false,
    valid: false,
    result: null,
  });
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const uploadingRef = useRef(false);

  const editor = useEditor({
    immediatelyRender: false,
    extensions: [
      StarterKit.configure({
        heading: mode === 'full' ? { levels: [2, 3] } : false,
      }),
      TextStyle,
      Color,
      Highlight.configure({ multicolor: false }),
      TextAlign.configure({ types: ['heading', 'paragraph'] }),
      Placeholder.configure({ placeholder }),
      ArabicRtlBlock,
      ArabicInlineMark,
      ...(allowInlineMedia ? [CbtInlineImage, CbtInlineAudio] : []),
    ],
    content: prepareRichTextHtmlForEditor(value, mode === 'full' ? 'block' : 'inline', {
      proxyExternalMedia: true,
    }),
    editorProps: {
      attributes: {
        ...(ariaLabel ? { 'aria-label': ariaLabel } : {}),
        class: `prose prose-sm max-w-none focus:outline-none px-3 py-2 text-xs text-slate-900 ${
          minHeightClass || (mode === 'full' ? 'min-h-[96px]' : 'min-h-[42px]')
        }`,
      },
    },
    onUpdate: ({ editor: ed }) => {
      const html = ed.getHTML();
      const isEmpty = ed.getText().trim().length === 0 && countInlineMediaInHtml(html) === 0;
      onChange(isEmpty ? '' : html);
    },
  });

  // Sinkronkan konten eksternal (misal saat klik Edit Soal atau Reset Form)
  useEffect(() => {
    if (!editor) return;
    const normalizedIncoming = prepareRichTextHtmlForEditor(
      value,
      mode === 'full' ? 'block' : 'inline',
      { proxyExternalMedia: true }
    );
    const rawCurrent = editor.getHTML();
    const currentHtml =
      editor.getText().trim().length === 0 && countInlineMediaInHtml(rawCurrent) === 0
        ? ''
        : rawCurrent;
    if (normalizedIncoming !== currentHtml) {
      editor.commands.setContent(normalizedIncoming || '', { emitUpdate: false });
    }
  }, [value, editor, mode]);

  function insertValidatedMediaNode(kind: 'IMAGE' | 'AUDIO', rawUrl: string) {
    if (!editor) return;
    const cleaned = rawUrl.trim();
    const resolvedSrc = resolveCbtMediaUrl(cleaned, kind) || cleaned;
    if (kind === 'IMAGE') {
      editor
        .chain()
        .focus()
        .insertContent([
          { type: 'cbtInlineImage', attrs: { src: resolvedSrc, alt: 'Gambar soal' } },
          { type: 'paragraph' },
        ])
        .run();
    } else {
      editor
        .chain()
        .focus()
        .insertContent([
          { type: 'cbtInlineAudio', attrs: { src: resolvedSrc } },
          { type: 'paragraph' },
        ])
        .run();
    }
    setMediaUrlDraft('');
    setMediaError(null);
    setMediaInsertKind(null);
  }

  async function insertMediaNode(kind: 'IMAGE' | 'AUDIO', rawUrl: string, skipRemoteCheck = false) {
    if (!editor) return;
    const currentInline = countInlineMediaInHtml(editor.getHTML());
    if (currentInline + extraMediaCount >= effectiveMaxMedia) {
      setMediaError(
        `Maksimal ${effectiveMaxMedia} file media (gambar/audio) pada bidang ini. Hapus salah satu media terlebih dahulu.`
      );
      return;
    }

    const cleaned = rawUrl.trim();
    if (!isValidCbtMediaInput(cleaned)) {
      setMediaError(
        'URL eksternal hanya mendukung tautan Google Drive (drive.google.com/file/d/...) atau unggahan Cloudflare R2.'
      );
      return;
    }
    if (skipRemoteCheck) {
      insertValidatedMediaNode(kind, cleaned);
      return;
    }

    // Jika sudah tervalidasi valid secara live oleh DriveUrlStatusBadge, langsung sisipkan
    if (
      urlValidationState.active &&
      !urlValidationState.checking &&
      urlValidationState.valid &&
      cleaned === mediaUrlDraft.trim()
    ) {
      insertValidatedMediaNode(kind, cleaned);
      return;
    }

    setMediaValidating(true);
    setMediaError(null);
    try {
      const check = await validateMediaUrlLive(
        cleaned,
        kind === 'AUDIO' ? 'CBT_AUDIO' : 'CBT_IMAGE'
      );
      if (!check.valid) {
        setMediaError(check.message);
        return;
      }
      insertValidatedMediaNode(kind, cleaned);
    } finally {
      setMediaValidating(false);
    }
  }

  async function handleDirectFileUpload(e: ChangeEvent<HTMLInputElement>) {
    const selectedFiles = Array.from(e.target.files || []);
    e.target.value = '';
    if (selectedFiles.length === 0 || !mediaInsertKind || !editor || uploadingRef.current) return;

    const currentInline = countInlineMediaInHtml(editor.getHTML());
    const slotsAvailable = Math.max(0, effectiveMaxMedia - (currentInline + extraMediaCount));
    if (slotsAvailable <= 0) {
      setMediaError(
        `Maksimal ${effectiveMaxMedia} file media (gambar/audio) pada bidang ini telah tercapai.`
      );
      return;
    }

    const filesToUpload = selectedFiles.slice(0, slotsAvailable);
    const trimmedCount = selectedFiles.length - filesToUpload.length;

    uploadingRef.current = true;
    setMediaUploading(true);
    setMediaError(null);
    let insertedCount = 0;
    let lastError = '';
    try {
      for (const file of filesToUpload) {
        const formData = new FormData();
        formData.append('file', file);
        formData.append('title', file.name.replace(/\.[^.]+$/, ''));
        const res = await fetch('/api/cbt/media', {
          method: 'POST',
          body: formData,
        });
        if (res.status === 401) {
          lastError = 'Sesi login Anda telah berakhir. Muat ulang halaman untuk masuk kembali.';
          break;
        }
        if (res.status === 403) {
          lastError = 'Anda tidak memiliki izin mengunggah media CBT.';
          break;
        }
        const json = (await res.json().catch(() => ({}))) as {
          ok?: boolean;
          error?: string;
          asset?: { file_url?: string; public_url?: string };
        };
        const uploadedUrl = json.asset?.file_url || json.asset?.public_url;
        if (!res.ok || !uploadedUrl) {
          lastError = json.error || 'Gagal mengunggah file media ke R2.';
          continue;
        }
        const resolvedSrc = resolveCbtMediaUrl(uploadedUrl, mediaInsertKind) || uploadedUrl;
        if (mediaInsertKind === 'IMAGE') {
          editor
            .chain()
            .focus()
            .insertContent([
              { type: 'cbtInlineImage', attrs: { src: resolvedSrc, alt: 'Gambar soal' } },
              { type: 'paragraph' },
            ])
            .run();
        } else {
          editor
            .chain()
            .focus()
            .insertContent([
              { type: 'cbtInlineAudio', attrs: { src: resolvedSrc } },
              { type: 'paragraph' },
            ])
            .run();
        }
        insertedCount += 1;
      }

      if (trimmedCount > 0) {
        setMediaError(
          `${insertedCount} berkas disisipkan. ${trimmedCount} berkas dilewati karena batas maksimal ${effectiveMaxMedia} media.`
        );
      } else if (lastError && insertedCount === 0) {
        setMediaError(lastError);
      } else if (lastError) {
        setMediaError(`${insertedCount} berkas berhasil, sebagian gagal: ${lastError}`);
      } else {
        setMediaUrlDraft('');
        setMediaInsertKind(null);
      }
    } catch {
      setMediaError('Terjadi kesalahan jaringan saat mengunggah media ke R2.');
    } finally {
      uploadingRef.current = false;
      setMediaUploading(false);
    }
  }

  if (!editor) {
    return (
      <div
        className={`w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-400 ${
          minHeightClass || (mode === 'full' ? 'min-h-[120px]' : 'min-h-[70px]')
        }`}
      >
        Memuat editor...
      </div>
    );
  }

  const btnCls = (active: boolean) =>
    `min-h-[32px] min-w-[32px] p-1.5 rounded-lg text-xs transition inline-flex items-center justify-center ${
      active
        ? 'bg-emerald-100 text-emerald-800 font-bold'
        : 'text-slate-600 hover:bg-slate-200/70 hover:text-slate-900'
    }`;

  return (
    <div
      className={`w-full min-w-0 rounded-xl border border-slate-300 bg-white focus-within:border-emerald-600 focus-within:ring-2 focus-within:ring-emerald-500/20 transition ${
        stickyToolbar ? 'overflow-visible' : 'overflow-hidden'
      }`}
    >
      {/* Toolbar (sticky saat layar discroll ke bawah jika stickyToolbar aktif) */}
      <div
        className={
          stickyToolbar
            ? 'sticky top-16 z-20 rounded-t-xl shadow-2xs bg-slate-50/95 backdrop-blur-xs'
            : ''
        }
      >
        <div
          className={`flex flex-wrap items-center gap-0.5 px-2 py-1 bg-slate-50 border-b border-slate-200/80 ${
            stickyToolbar ? 'rounded-t-xl' : ''
          }`}
        >
        <button
          type="button"
          onClick={() => editor.chain().focus().toggleBold().run()}
          className={btnCls(editor.isActive('bold'))}
          title="Tebal (Ctrl+B)"
          aria-label="Tebal (Ctrl+B)"
        >
          <Bold className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          onClick={() => editor.chain().focus().toggleItalic().run()}
          className={btnCls(editor.isActive('italic'))}
          title="Miring (Ctrl+I)"
          aria-label="Miring (Ctrl+I)"
        >
          <Italic className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          onClick={() => editor.chain().focus().toggleUnderline().run()}
          className={btnCls(editor.isActive('underline'))}
          title="Garis Bawah (Ctrl+U)"
          aria-label="Garis Bawah (Ctrl+U)"
        >
          <UnderlineIcon className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          onClick={() => editor.chain().focus().toggleStrike().run()}
          className={btnCls(editor.isActive('strike'))}
          title="Coret"
          aria-label="Coret"
        >
          <Strikethrough className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          onClick={() => editor.chain().focus().toggleHighlight().run()}
          className={btnCls(editor.isActive('highlight'))}
          title="Stabilo"
          aria-label="Stabilo"
        >
          <Highlighter className="w-3.5 h-3.5" />
        </button>

        {mode === 'full' && (
          <>
            <span className="w-px h-4 bg-slate-200 mx-1" />
            <button
              type="button"
              onClick={() => editor.chain().focus().toggleBulletList().run()}
              className={btnCls(editor.isActive('bulletList'))}
              title="Daftar Poin"
              aria-label="Daftar Poin"
            >
              <List className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => editor.chain().focus().toggleOrderedList().run()}
              className={btnCls(editor.isActive('orderedList'))}
              title="Daftar Bernomor"
              aria-label="Daftar Bernomor"
            >
              <ListOrdered className="w-3.5 h-3.5" />
            </button>
            <span className="w-px h-4 bg-slate-200 mx-1" />
            <button
              type="button"
              onClick={() => editor.chain().focus().setTextAlign('left').run()}
              className={btnCls(editor.isActive({ textAlign: 'left' }))}
              title="Rata Kiri"
              aria-label="Rata Kiri"
            >
              <AlignLeft className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => editor.chain().focus().setTextAlign('center').run()}
              className={btnCls(editor.isActive({ textAlign: 'center' }))}
              title="Rata Tengah"
              aria-label="Rata Tengah"
            >
              <AlignCenter className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => editor.chain().focus().setTextAlign('right').run()}
              className={btnCls(editor.isActive({ textAlign: 'right' }))}
              title="Rata Kanan"
              aria-label="Rata Kanan"
            >
              <AlignRight className="w-3.5 h-3.5" />
            </button>
          </>
        )}

        <span className="w-px h-4 bg-slate-200 mx-1" />
        <button
          type="button"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => toggleArabicFormatting(editor)}
          className={`${btnCls(isArabicFormattingActive(editor))} inline-flex items-center gap-1 px-1.5`}
          title="Mode Arab (RTL / Amiri) — pilih potongan teks untuk Arab inline, atau letakkan kursor untuk mengubah satu paragraf"
          aria-label="Mode Arab (RTL)"
        >
          <bdi lang="ar" dir="rtl" className="font-arabic tracking-normal text-[13px] leading-none">
            عربي
          </bdi>
          <span className="text-[9px] font-bold">RTL</span>
        </button>
        <button
          type="button"
          onClick={() => setShowSymbols((v) => !v)}
          className={btnCls(showSymbols)}
          title="Sisipkan Simbol Matematika"
          aria-label="Sisipkan Simbol Matematika"
        >
          <Sigma className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          onClick={() =>
            editor.chain().focus().unsetAllMarks().unsetArabicRtl().clearNodes().run()
          }
          className={btnCls(false)}
          title="Bersihkan Format"
          aria-label="Bersihkan Format"
        >
          <RemoveFormatting className="w-3.5 h-3.5" />
        </button>

        {mode === 'full' && (
          <>
            <span className="w-px h-4 bg-slate-200 mx-1" />
            <button
              type="button"
              onClick={() => editor.chain().focus().undo().run()}
              disabled={!editor.can().undo()}
              className={`${btnCls(false)} disabled:opacity-30`}
              title="Undo"
              aria-label="Undo"
            >
              <Undo2 className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => editor.chain().focus().redo().run()}
              disabled={!editor.can().redo()}
              className={`${btnCls(false)} disabled:opacity-30`}
              title="Redo"
              aria-label="Redo"
            >
              <Redo2 className="w-3.5 h-3.5" />
            </button>
          </>
        )}

        {allowInlineMedia && (
          <>
            <span className="w-px h-4 bg-slate-200 mx-0.5" />
            <button
              type="button"
              onClick={() => {
                setMediaError(null);
                setMediaUrlDraft('');
                setMediaInsertKind((prev) => (prev === 'IMAGE' ? null : 'IMAGE'));
              }}
              className={`${btnCls(mediaInsertKind === 'IMAGE')} inline-flex items-center gap-1 px-2`}
              title="Sisipkan Gambar langsung ke Teks Pertanyaan (Upload R2 / URL / Galeri)"
            >
              <ImageIcon className="w-3.5 h-3.5 text-rose-600" />
              <span className="text-[10px] font-bold">Gambar</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setMediaError(null);
                setMediaUrlDraft('');
                setMediaInsertKind((prev) => (prev === 'AUDIO' ? null : 'AUDIO'));
              }}
              className={`${btnCls(mediaInsertKind === 'AUDIO')} inline-flex items-center gap-1 px-2`}
              title="Sisipkan Audio langsung ke Teks Pertanyaan (Upload R2 / URL / Galeri)"
            >
              <Music className="w-3.5 h-3.5 text-violet-600" />
              <span className="text-[10px] font-bold">Audio</span>
            </button>
            <span
              className={`ml-0.5 px-1.5 py-0.5 rounded-md text-[10px] font-bold ${
                remainingMediaSlots <= 0
                  ? 'bg-amber-100 text-amber-800 border border-amber-300'
                  : 'bg-slate-200/70 text-slate-600'
              }`}
              title={`Jumlah media (gambar + audio): ${totalMediaCount} dari maksimal ${effectiveMaxMedia}`}
            >
              {totalMediaCount}/{effectiveMaxMedia} media
            </span>
          </>
        )}
      </div>

      {allowInlineMedia && mediaInsertKind && (
        <div className="px-2.5 py-2 bg-white border-b border-slate-200 space-y-2 text-[11px]">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-bold text-slate-800 inline-flex items-center gap-1.5">
              {mediaInsertKind === 'IMAGE' ? (
                <ImageIcon className="w-3.5 h-3.5 text-rose-600" />
              ) : (
                <Music className="w-3.5 h-3.5 text-violet-600" />
              )}
              Sisipkan {mediaInsertKind === 'IMAGE' ? 'Gambar' : 'Audio'} (Sisa kuota:{' '}
              {remainingMediaSlots}/{effectiveMaxMedia})
            </span>
            <button
              type="button"
              onClick={() => {
                setMediaInsertKind(null);
                setMediaError(null);
              }}
              className="text-slate-400 hover:text-slate-700"
              aria-label="Tutup panel sisip media"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>

          {remainingMediaSlots <= 0 && (
            <p className="text-[11px] font-semibold text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1.5">
              Batas maksimal {effectiveMaxMedia} file media (gambar/audio) pada bidang ini telah tercapai. Hapus salah satu media di editor untuk mengganti.
            </p>
          )}

          <div className="flex flex-wrap items-center gap-1.5">
            <input
              ref={fileInputRef}
              type="file"
              multiple
              accept={mediaInsertKind === 'IMAGE' ? 'image/*' : 'audio/*'}
              onChange={(e) => void handleDirectFileUpload(e)}
              className="hidden"
            />
            <button
              type="button"
              disabled={mediaUploading || remainingMediaSlots <= 0}
              onClick={() => fileInputRef.current?.click()}
              className="min-h-[30px] px-2.5 py-1 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white font-bold inline-flex items-center gap-1.5 disabled:opacity-40"
            >
              {mediaUploading ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Upload className="w-3.5 h-3.5" />
              )}
              {mediaUploading ? 'Mengunggah ke R2...' : 'Upload File ke R2'}
            </button>

            {onPickGalleryMedia && (
              <button
                type="button"
                disabled={mediaUploading || remainingMediaSlots <= 0}
                onClick={() => {
                  const kind = mediaInsertKind;
                  onPickGalleryMedia(kind, (url) => void insertMediaNode(kind, url, true));
                }}
                className="min-h-[30px] px-2.5 py-1 rounded-lg border border-slate-300 bg-slate-50 hover:bg-slate-100 text-slate-700 font-bold inline-flex items-center gap-1.5 disabled:opacity-40"
              >
                <FolderOpen className="w-3.5 h-3.5 text-amber-600" />
                Pilih dari Galeri R2
              </button>
            )}

            <div className="flex items-center gap-1 flex-1 min-w-0 w-full sm:w-auto sm:min-w-[200px]">
              <div className="relative flex-1 min-w-0">
                <Link2 className="w-3.5 h-3.5 text-slate-400 absolute left-2 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="url"
                  disabled={remainingMediaSlots <= 0}
                  value={mediaUrlDraft}
                  onChange={(e) => {
                    setMediaUrlDraft(e.target.value);
                    if (mediaError) setMediaError(null);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      if (
                        mediaUrlDraft.trim() &&
                        !mediaValidating &&
                        !urlValidationState.checking &&
                        urlValidationState.valid &&
                        remainingMediaSlots > 0
                      ) {
                        void insertMediaNode(mediaInsertKind, mediaUrlDraft);
                      }
                    }
                  }}
                  placeholder={`Tempel tautan Google Drive ${mediaInsertKind === 'IMAGE' ? 'gambar' : 'audio'} (https://drive.google.com/...)`}
                  className="w-full min-h-[30px] pl-7 pr-2 py-1 rounded-lg border border-slate-300 text-[11px] disabled:bg-slate-100"
                />
              </div>
              <button
                type="button"
                disabled={
                  !mediaUrlDraft.trim() ||
                  mediaValidating ||
                  urlValidationState.checking ||
                  !urlValidationState.valid ||
                  remainingMediaSlots <= 0
                }
                onClick={() => void insertMediaNode(mediaInsertKind, mediaUrlDraft)}
                className="min-h-[30px] px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-900 text-white font-bold disabled:opacity-40 disabled:cursor-not-allowed inline-flex items-center gap-1"
              >
                {mediaValidating || urlValidationState.checking ? (
                  <>
                    <Loader2 className="w-3 h-3 animate-spin" />
                    Memeriksa...
                  </>
                ) : (
                  'Sisipkan'
                )}
              </button>
            </div>
          </div>

          {mediaUrlDraft.trim() && !mediaError && (
            <DriveUrlStatusBadge
              url={mediaUrlDraft}
              profile={mediaInsertKind === 'AUDIO' ? 'CBT_AUDIO' : 'CBT_IMAGE'}
              onStatusChange={setUrlValidationState}
            />
          )}

          {mediaError && (
            <p className="text-[11px] font-semibold text-rose-700 bg-rose-50 border border-rose-200 rounded-lg px-2.5 py-1.5 leading-snug">
              {mediaError}
            </p>
          )}
        </div>
      )}

      {showSymbols && (
        <div className="flex flex-wrap gap-1 px-2 py-1.5 bg-emerald-50/95 border-b border-emerald-100">
          {MATH_SYMBOLS.map((sym) => (
            <button
              key={sym}
              type="button"
              onClick={() => editor.chain().focus().insertContent(sym).run()}
              className="w-6 h-6 rounded bg-white border border-slate-200 hover:border-emerald-400 text-xs font-bold text-slate-800"
            >
              {sym}
            </button>
          ))}
        </div>
      )}
      </div>

      <div className={`tiptap-editor ${stickyToolbar ? 'rounded-b-xl overflow-hidden' : ''}`}>
        <EditorContent editor={editor} />
      </div>
    </div>
  );
}

interface CbtItemMediaBarProps {
  imageUrl?: string | null;
  audioUrl?: string | null;
  onChangeImage: (url: string | null) => void;
  onChangeAudio: (url: string | null) => void;
  onPickGallery: (kind: 'IMAGE' | 'AUDIO') => void;
  labelPrefix?: string;
  currentTotalMedia?: number;
  maxMediaCount?: number;
}

export function CbtItemMediaBar({
  imageUrl,
  audioUrl,
  onChangeImage,
  onChangeAudio,
  onPickGallery,
  labelPrefix,
  currentTotalMedia,
  maxMediaCount = 3,
}: CbtItemMediaBarProps) {
  const [editingKind, setEditingKind] = useState<'IMAGE' | 'AUDIO' | null>(null);
  const [draftUrl, setDraftUrl] = useState('');
  const [validating, setValidating] = useState(false);
  const [itemUrlError, setItemUrlError] = useState<string | null>(null);
  const [itemUrlState, setItemUrlState] = useState<DriveUrlValidationState>({
    active: false,
    checking: false,
    valid: true,
    result: null,
  });

  const barCount = (imageUrl ? 1 : 0) + (audioUrl ? 1 : 0);
  const totalCount = currentTotalMedia ?? barCount;
  const isAtQuota = totalCount >= maxMediaCount;

  const isReplacingExistingSlot =
    (editingKind === 'IMAGE' && Boolean(imageUrl)) ||
    (editingKind === 'AUDIO' && Boolean(audioUrl));
  const blockedByQuota = Boolean(draftUrl.trim()) && isAtQuota && !isReplacingExistingSlot;
  const applyDisabled =
    validating ||
    blockedByQuota ||
    (Boolean(draftUrl.trim()) && (itemUrlState.checking || !itemUrlState.valid));

  async function applyDraftUrl() {
    if (!editingKind || applyDisabled) return;
    const clean = draftUrl.trim();
    if (!clean) {
      if (editingKind === 'IMAGE') onChangeImage(null);
      else onChangeAudio(null);
      setItemUrlError(null);
      setEditingKind(null);
      return;
    }

    if (itemUrlState.active && !itemUrlState.checking && itemUrlState.valid) {
      if (editingKind === 'IMAGE') onChangeImage(clean);
      else onChangeAudio(clean);
      setEditingKind(null);
      return;
    }

    setValidating(true);
    setItemUrlError(null);
    try {
      const check = await validateMediaUrlLive(
        clean,
        editingKind === 'AUDIO' ? 'CBT_AUDIO' : 'CBT_IMAGE'
      );
      if (!check.valid) {
        setItemUrlError(check.message);
        return;
      }
      if (editingKind === 'IMAGE') onChangeImage(clean);
      else onChangeAudio(clean);
      setEditingKind(null);
    } finally {
      setValidating(false);
    }
  }

  return (
    <div className="space-y-1.5 pt-1">
      <div className="flex flex-wrap items-center gap-1.5">
        <button
          type="button"
          disabled={isAtQuota && !imageUrl}
          onClick={() => onPickGallery('IMAGE')}
          className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-slate-200 bg-white hover:border-rose-300 hover:bg-rose-50/50 text-[11px] font-semibold text-slate-700 transition disabled:opacity-40 disabled:cursor-not-allowed"
        >
          <ImageIcon className="w-3 h-3 text-rose-600" />
          <span>{labelPrefix ? `Gambar ${labelPrefix}` : 'Sisip Gambar'}</span>
        </button>
        <button
          type="button"
          disabled={isAtQuota && !audioUrl}
          onClick={() => onPickGallery('AUDIO')}
          className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-slate-200 bg-white hover:border-violet-300 hover:bg-violet-50/50 text-[11px] font-semibold text-slate-700 transition disabled:opacity-40 disabled:cursor-not-allowed"
        >
          <Music className="w-3 h-3 text-violet-600" />
          <span>{labelPrefix ? `Audio ${labelPrefix}` : 'Sisip Audio'}</span>
        </button>
        <button
          type="button"
          onClick={() => {
            setEditingKind(editingKind === 'IMAGE' ? null : 'IMAGE');
            setDraftUrl(imageUrl || '');
          }}
          className="text-[10px] font-semibold text-slate-500 hover:text-emerald-700 underline underline-offset-2"
        >
          URL Gambar
        </button>
        <button
          type="button"
          onClick={() => {
            setEditingKind(editingKind === 'AUDIO' ? null : 'AUDIO');
            setDraftUrl(audioUrl || '');
          }}
          className="text-[10px] font-semibold text-slate-500 hover:text-emerald-700 underline underline-offset-2"
        >
          URL Audio
        </button>
      </div>

      {editingKind && (
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <input
              type="url"
              value={draftUrl}
              onChange={(e) => {
                setDraftUrl(e.target.value);
                if (itemUrlError) setItemUrlError(null);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  void applyDraftUrl();
                }
              }}
              placeholder={`Tempel tautan Google Drive ${editingKind === 'IMAGE' ? 'gambar' : 'audio'} (https://drive.google.com/...)`}
              className="flex-1 min-w-0 w-full sm:w-auto min-h-[34px] rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-[11px]"
            />
            <button
              type="button"
              disabled={applyDisabled}
              onClick={() => void applyDraftUrl()}
              className="min-h-[34px] px-2.5 py-1.5 rounded-lg bg-emerald-600 text-white text-[11px] font-semibold disabled:opacity-40 disabled:cursor-not-allowed inline-flex items-center gap-1 shrink-0"
            >
              {validating || (Boolean(draftUrl.trim()) && itemUrlState.checking) ? (
                <>
                  <Loader2 className="w-3 h-3 animate-spin" />
                  Memeriksa...
                </>
              ) : (
                'Terapkan'
              )}
            </button>
            <button
              type="button"
              onClick={() => {
                setEditingKind(null);
                setItemUrlError(null);
              }}
              aria-label="Tutup input URL media"
              className="min-h-[34px] min-w-[34px] inline-flex items-center justify-center p-1.5 rounded-lg border border-slate-200 text-slate-500 hover:bg-slate-100 shrink-0"
            >
              <X className="w-3 h-3" />
            </button>
          </div>
          {blockedByQuota && (
            <p className="text-[11px] font-semibold text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-2 py-1">
              Batas maksimal {maxMediaCount} file media (gambar/audio) untuk bidang ini telah tercapai.
            </p>
          )}
          {draftUrl.trim() && !itemUrlError && (
            <DriveUrlStatusBadge
              url={draftUrl}
              profile={editingKind === 'AUDIO' ? 'CBT_AUDIO' : 'CBT_IMAGE'}
              onStatusChange={setItemUrlState}
            />
          )}
          {itemUrlError && (
            <p className="text-[11px] font-semibold text-rose-700 bg-rose-50 border border-rose-200 rounded-lg px-2 py-1 leading-snug">
              {itemUrlError}
            </p>
          )}
        </div>
      )}

      {(imageUrl || audioUrl) && (
        <div className="flex flex-wrap items-center gap-2 pt-0.5">
          {imageUrl && (
            <div className="relative inline-flex items-center gap-1.5 p-1 rounded-lg border border-slate-200 bg-white">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={resolveCbtMediaUrl(imageUrl, 'IMAGE')}
                alt="Lampiran opsi"
                className="h-12 w-16 object-contain rounded bg-slate-50"
              />
              <button
                type="button"
                onClick={() => onChangeImage(null)}
                title="Hapus gambar"
                aria-label="Hapus lampiran gambar"
                className="min-h-[28px] min-w-[28px] inline-flex items-center justify-center p-1 rounded-full bg-rose-50 hover:bg-rose-100 text-rose-700"
              >
                <X className="w-3 h-3" />
              </button>
            </div>
          )}
          {audioUrl && (
            <div className="inline-flex items-center gap-1.5 p-1.5 rounded-lg border border-slate-200 bg-white max-w-full">
              <audio controls src={resolveCbtMediaUrl(audioUrl, 'AUDIO')} className="h-7 max-w-[200px] max-w-full" />
              <button
                type="button"
                onClick={() => onChangeAudio(null)}
                title="Hapus audio"
                aria-label="Hapus lampiran audio"
                className="min-h-[28px] min-w-[28px] inline-flex items-center justify-center p-1 rounded-full bg-rose-50 hover:bg-rose-100 text-rose-700 shrink-0"
              >
                <X className="w-3 h-3" />
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

