'use client';

import { useEffect, useState } from 'react';
import { EditorContent, useEditor } from '@tiptap/react';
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
  Highlighter,
  Image as ImageIcon,
  Italic,
  List,
  ListOrdered,
  Music,
  Redo2,
  RemoveFormatting,
  Sigma,
  Strikethrough,
  Underline as UnderlineIcon,
  Undo2,
  X,
} from 'lucide-react';
import { prepareRichTextHtmlForRender } from '@/lib/security/rich-text';

const MATH_SYMBOLS = ['²', '³', '√', 'π', '±', '×', '÷', '≠', '≤', '≥', '≈', '°', 'α', 'β', 'θ', '∑', '½', '¼', '¾'];

interface CbtRichTextInputProps {
  value: string;
  onChange: (html: string) => void;
  placeholder?: string;
  mode?: 'full' | 'compact';
  minHeightClass?: string;
  ariaLabel?: string;
  stickyToolbar?: boolean;
}

export function CbtRichTextInput({
  value,
  onChange,
  placeholder = 'Ketik teks di sini...',
  mode = 'compact',
  minHeightClass,
  ariaLabel,
  stickyToolbar = false,
}: CbtRichTextInputProps) {
  const [showSymbols, setShowSymbols] = useState(false);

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
    ],
    content: prepareRichTextHtmlForRender(value, mode === 'full' ? 'block' : 'inline'),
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
      const isEmpty = ed.getText().trim().length === 0;
      onChange(isEmpty ? '' : html);
    },
  });

  // Sinkronkan konten eksternal (misal saat klik Edit Soal atau Reset Form)
  useEffect(() => {
    if (!editor) return;
    const normalizedIncoming = prepareRichTextHtmlForRender(
      value,
      mode === 'full' ? 'block' : 'inline'
    );
    const currentHtml = editor.getText().trim().length === 0 ? '' : editor.getHTML();
    if (normalizedIncoming !== currentHtml) {
      editor.commands.setContent(normalizedIncoming || '', { emitUpdate: false });
    }
  }, [value, editor, mode]);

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
    `p-1.5 rounded-lg text-xs transition ${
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
        >
          <Bold className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          onClick={() => editor.chain().focus().toggleItalic().run()}
          className={btnCls(editor.isActive('italic'))}
          title="Miring (Ctrl+I)"
        >
          <Italic className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          onClick={() => editor.chain().focus().toggleUnderline().run()}
          className={btnCls(editor.isActive('underline'))}
          title="Garis Bawah (Ctrl+U)"
        >
          <UnderlineIcon className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          onClick={() => editor.chain().focus().toggleStrike().run()}
          className={btnCls(editor.isActive('strike'))}
          title="Coret"
        >
          <Strikethrough className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          onClick={() => editor.chain().focus().toggleHighlight().run()}
          className={btnCls(editor.isActive('highlight'))}
          title="Stabilo"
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
            >
              <List className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => editor.chain().focus().toggleOrderedList().run()}
              className={btnCls(editor.isActive('orderedList'))}
              title="Daftar Bernomor"
            >
              <ListOrdered className="w-3.5 h-3.5" />
            </button>
            <span className="w-px h-4 bg-slate-200 mx-1" />
            <button
              type="button"
              onClick={() => editor.chain().focus().setTextAlign('left').run()}
              className={btnCls(editor.isActive({ textAlign: 'left' }))}
              title="Rata Kiri"
            >
              <AlignLeft className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => editor.chain().focus().setTextAlign('center').run()}
              className={btnCls(editor.isActive({ textAlign: 'center' }))}
              title="Rata Tengah"
            >
              <AlignCenter className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => editor.chain().focus().setTextAlign('right').run()}
              className={btnCls(editor.isActive({ textAlign: 'right' }))}
              title="Rata Kanan"
            >
              <AlignRight className="w-3.5 h-3.5" />
            </button>
          </>
        )}

        <span className="w-px h-4 bg-slate-200 mx-1" />
        <button
          type="button"
          onClick={() => setShowSymbols((v) => !v)}
          className={btnCls(showSymbols)}
          title="Sisipkan Simbol Matematika"
        >
          <Sigma className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          onClick={() => editor.chain().focus().unsetAllMarks().clearNodes().run()}
          className={btnCls(false)}
          title="Bersihkan Format"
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
            >
              <Undo2 className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => editor.chain().focus().redo().run()}
              disabled={!editor.can().redo()}
              className={`${btnCls(false)} disabled:opacity-30`}
              title="Redo"
            >
              <Redo2 className="w-3.5 h-3.5" />
            </button>
          </>
        )}
      </div>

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

      <div className={stickyToolbar ? 'rounded-b-xl overflow-hidden' : ''}>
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
}

export function CbtItemMediaBar({
  imageUrl,
  audioUrl,
  onChangeImage,
  onChangeAudio,
  onPickGallery,
  labelPrefix,
}: CbtItemMediaBarProps) {
  const [editingKind, setEditingKind] = useState<'IMAGE' | 'AUDIO' | null>(null);
  const [draftUrl, setDraftUrl] = useState('');

  return (
    <div className="space-y-1.5 pt-1">
      <div className="flex flex-wrap items-center gap-1.5">
        <button
          type="button"
          onClick={() => onPickGallery('IMAGE')}
          className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-slate-200 bg-white hover:border-rose-300 hover:bg-rose-50/50 text-[11px] font-semibold text-slate-700 transition"
        >
          <ImageIcon className="w-3 h-3 text-rose-600" />
          <span>{labelPrefix ? `Gambar ${labelPrefix}` : 'Sisip Gambar'}</span>
        </button>
        <button
          type="button"
          onClick={() => onPickGallery('AUDIO')}
          className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-slate-200 bg-white hover:border-violet-300 hover:bg-violet-50/50 text-[11px] font-semibold text-slate-700 transition"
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
        <div className="flex items-center gap-1.5">
          <input
            type="url"
            value={draftUrl}
            onChange={(e) => setDraftUrl(e.target.value)}
            placeholder={`Tempel URL ${editingKind === 'IMAGE' ? 'gambar' : 'audio'} (https://...)`}
            className="flex-1 min-h-[32px] rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-[11px]"
          />
          <button
            type="button"
            onClick={() => {
              const clean = draftUrl.trim() || null;
              if (editingKind === 'IMAGE') onChangeImage(clean);
              else onChangeAudio(clean);
              setEditingKind(null);
            }}
            className="px-2.5 py-1.5 rounded-lg bg-emerald-600 text-white text-[11px] font-semibold"
          >
            Terapkan
          </button>
          <button
            type="button"
            onClick={() => setEditingKind(null)}
            className="p-1.5 rounded-lg border border-slate-200 text-slate-500"
          >
            <X className="w-3 h-3" />
          </button>
        </div>
      )}

      {(imageUrl || audioUrl) && (
        <div className="flex flex-wrap items-center gap-2 pt-0.5">
          {imageUrl && (
            <div className="relative inline-flex items-center gap-1.5 p-1 rounded-lg border border-slate-200 bg-white">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={imageUrl}
                alt="Lampiran opsi"
                className="h-12 w-16 object-contain rounded bg-slate-50"
              />
              <button
                type="button"
                onClick={() => onChangeImage(null)}
                title="Hapus gambar"
                className="p-1 rounded-full bg-rose-50 hover:bg-rose-100 text-rose-700"
              >
                <X className="w-3 h-3" />
              </button>
            </div>
          )}
          {audioUrl && (
            <div className="inline-flex items-center gap-1.5 p-1.5 rounded-lg border border-slate-200 bg-white max-w-full">
              <audio controls src={audioUrl} className="h-7 max-w-[200px]" />
              <button
                type="button"
                onClick={() => onChangeAudio(null)}
                title="Hapus audio"
                className="p-1 rounded-full bg-rose-50 hover:bg-rose-100 text-rose-700 shrink-0"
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

