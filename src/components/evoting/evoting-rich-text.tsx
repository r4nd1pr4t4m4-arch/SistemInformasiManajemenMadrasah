'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { EditorContent, useEditor, type Extensions } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import TextAlign from '@tiptap/extension-text-align';
import Placeholder from '@tiptap/extension-placeholder';
import { TextStyle } from '@tiptap/extension-text-style';
import Color from '@tiptap/extension-color';
import Highlight from '@tiptap/extension-highlight';
import {
  AlignCenter,
  AlignJustify,
  AlignLeft,
  AlignRight,
  Bold,
  Heading3,
  Highlighter,
  Italic,
  List,
  ListOrdered,
  Palette,
  Quote,
  Redo2,
  RemoveFormatting,
  Strikethrough,
  Underline as UnderlineIcon,
  Undo2,
} from 'lucide-react';
import {
  prepareRichTextHtmlForEditor,
  sanitizeRichTextHtml,
  stripHtmlToPlainText,
} from '@/lib/security/rich-text';

const TEXT_COLORS = [
  { label: 'Hitam Slate', value: '#0f172a' },
  { label: 'Abu Gelap', value: '#475569' },
  { label: 'Biru', value: '#1d4ed8' },
  { label: 'Hijau', value: '#047857' },
  { label: 'Merah', value: '#b91c1c' },
  { label: 'Ungu', value: '#6d28d9' },
  { label: 'Cokelat Emas', value: '#b45309' },
];

const HIGHLIGHT_COLORS = [
  { label: 'Kuning Lembut', value: '#fef08a' },
  { label: 'Hijau Lembut', value: '#bbf7d0' },
  { label: 'Biru Lembut', value: '#bfdbfe' },
  { label: 'Merah Muda', value: '#fecdd3' },
  { label: 'Ungu Lembut', value: '#e9d5ff' },
];

const RICH_CONTENT_PROSE_CLASSES = [
  'w-full max-w-full overflow-x-hidden text-sm text-slate-700 leading-relaxed break-words [overflow-wrap:anywhere]',
  '[&_p]:mb-1.5 [&_p:last-child]:mb-0',
  '[&_h3]:text-sm [&_h3]:font-bold [&_h3]:text-slate-900 [&_h3]:mt-2.5 [&_h3]:mb-1 [&_h3:first-child]:mt-0',
  '[&_ul]:list-disc [&_ul]:pl-5 [&_ul]:my-1.5',
  '[&_ol]:list-decimal [&_ol]:pl-5 [&_ol]:my-1.5',
  '[&_li]:my-0.5 [&_li>p]:mb-0.5',
  '[&_blockquote]:border-l-[3px] [&_blockquote]:border-slate-300 [&_blockquote]:pl-3 [&_blockquote]:my-2 [&_blockquote]:italic [&_blockquote]:text-slate-600',
  '[&_strong]:font-bold [&_b]:font-bold',
  '[&_em]:italic [&_i]:italic',
  '[&_u]:underline',
  '[&_s]:line-through [&_del]:line-through',
  '[&_mark]:rounded [&_mark]:px-0.5',
].join(' ');

function ToolbarBtn({
  active = false,
  disabled = false,
  title,
  onClick,
  children,
}: {
  active?: boolean;
  disabled?: boolean;
  title: string;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      title={title}
      aria-label={title}
      aria-pressed={active}
      disabled={disabled}
      onMouseDown={(e) => e.preventDefault()}
      onClick={onClick}
      className={`h-7 w-7 inline-flex items-center justify-center rounded-lg border text-xs transition shrink-0 ${
        active
          ? 'bg-blue-600 text-white border-blue-600 shadow-xs'
          : 'bg-white text-slate-700 border-transparent hover:border-slate-200 hover:bg-slate-100'
      } disabled:opacity-40 disabled:pointer-events-none`}
    >
      {children}
    </button>
  );
}

export interface EvotingRichTextEditorProps {
  id?: string;
  value: string;
  onChange: (html: string) => void;
  placeholder?: string;
  disabled?: boolean;
  minHeightClass?: string;
  ariaLabel?: string;
}

export function EvotingRichTextEditor({
  id,
  value,
  onChange,
  placeholder = 'Tulis di sini...',
  disabled = false,
  minHeightClass = 'min-h-[96px]',
  ariaLabel,
}: EvotingRichTextEditorProps) {
  const lastEmittedRef = useRef<string>(value || '');
  const [openMenu, setOpenMenu] = useState<'color' | 'highlight' | null>(null);

  const extensions = useMemo<Extensions>(
    () => [
      StarterKit.configure({
        heading: { levels: [3] },
        bulletList: {},
        orderedList: {},
        blockquote: {},
        codeBlock: false,
        horizontalRule: false,
        link: false,
      }),
      TextStyle,
      Color,
      Highlight.configure({ multicolor: true }),
      TextAlign.configure({
        types: ['heading', 'paragraph'],
      }),
      Placeholder.configure({
        placeholder,
      }),
    ],
    [placeholder]
  );

  const editor = useEditor({
    extensions,
    content: prepareRichTextHtmlForEditor(value, 'block'),
    editable: !disabled,
    immediatelyRender: false,
    editorProps: {
      attributes: {
        ...(id ? { id } : {}),
        role: 'textbox',
        'aria-multiline': 'true',
        ...(ariaLabel ? { 'aria-label': ariaLabel } : {}),
        class: `outline-none px-3 py-2.5 ${minHeightClass} ${RICH_CONTENT_PROSE_CLASSES}`,
      },
    },
    onUpdate: ({ editor: ed }) => {
      const rawHtml = ed.getHTML();
      const plain = stripHtmlToPlainText(rawHtml);
      const next = plain ? sanitizeRichTextHtml(rawHtml, 'block') : '';
      lastEmittedRef.current = next;
      onChange(next);
    },
  });

  useEffect(() => {
    if (!editor) return;
    editor.setEditable(!disabled);
  }, [editor, disabled]);

  useEffect(() => {
    if (!editor) return;
    const incoming = value || '';
    if (incoming === lastEmittedRef.current) return;
    const prepared = prepareRichTextHtmlForEditor(incoming, 'block');
    lastEmittedRef.current = incoming;
    editor.commands.setContent(prepared, { emitUpdate: false });
  }, [editor, value]);

  return (
    <div
      className={`w-full min-w-0 max-w-full rounded-xl border border-slate-300 bg-white overflow-hidden focus-within:ring-2 focus-within:ring-blue-500 focus-within:border-blue-500 transition ${
        disabled ? 'opacity-60 bg-slate-50' : ''
      }`}
    >
      {/* Toolbar */}
      <div className="flex flex-wrap items-center gap-0.5 px-2 py-1.5 border-b border-slate-200 bg-slate-50/90">
        <ToolbarBtn
          title="Tebal (Ctrl+B)"
          active={Boolean(editor?.isActive('bold'))}
          disabled={!editor || disabled}
          onClick={() => editor?.chain().focus().toggleBold().run()}
        >
          <Bold className="w-3.5 h-3.5" />
        </ToolbarBtn>
        <ToolbarBtn
          title="Miring (Ctrl+I)"
          active={Boolean(editor?.isActive('italic'))}
          disabled={!editor || disabled}
          onClick={() => editor?.chain().focus().toggleItalic().run()}
        >
          <Italic className="w-3.5 h-3.5" />
        </ToolbarBtn>
        <ToolbarBtn
          title="Garis Bawah (Ctrl+U)"
          active={Boolean(editor?.isActive('underline'))}
          disabled={!editor || disabled}
          onClick={() => editor?.chain().focus().toggleUnderline().run()}
        >
          <UnderlineIcon className="w-3.5 h-3.5" />
        </ToolbarBtn>
        <ToolbarBtn
          title="Coret (Strikethrough)"
          active={Boolean(editor?.isActive('strike'))}
          disabled={!editor || disabled}
          onClick={() => editor?.chain().focus().toggleStrike().run()}
        >
          <Strikethrough className="w-3.5 h-3.5" />
        </ToolbarBtn>

        <span className="w-px h-4 bg-slate-200 mx-1" aria-hidden="true" />

        <ToolbarBtn
          title="Subjudul (H3)"
          active={Boolean(editor?.isActive('heading', { level: 3 }))}
          disabled={!editor || disabled}
          onClick={() => editor?.chain().focus().toggleHeading({ level: 3 }).run()}
        >
          <Heading3 className="w-3.5 h-3.5" />
        </ToolbarBtn>
        <ToolbarBtn
          title="Daftar Bullet (Poin)"
          active={Boolean(editor?.isActive('bulletList'))}
          disabled={!editor || disabled}
          onClick={() => editor?.chain().focus().toggleBulletList().run()}
        >
          <List className="w-3.5 h-3.5" />
        </ToolbarBtn>
        <ToolbarBtn
          title="Daftar Bernomor (Numbering)"
          active={Boolean(editor?.isActive('orderedList'))}
          disabled={!editor || disabled}
          onClick={() => editor?.chain().focus().toggleOrderedList().run()}
        >
          <ListOrdered className="w-3.5 h-3.5" />
        </ToolbarBtn>
        <ToolbarBtn
          title="Kutipan (Blockquote)"
          active={Boolean(editor?.isActive('blockquote'))}
          disabled={!editor || disabled}
          onClick={() => editor?.chain().focus().toggleBlockquote().run()}
        >
          <Quote className="w-3.5 h-3.5" />
        </ToolbarBtn>

        <span className="w-px h-4 bg-slate-200 mx-1" aria-hidden="true" />

        <ToolbarBtn
          title="Rata Kiri"
          active={Boolean(editor?.isActive({ textAlign: 'left' }))}
          disabled={!editor || disabled}
          onClick={() => editor?.chain().focus().setTextAlign('left').run()}
        >
          <AlignLeft className="w-3.5 h-3.5" />
        </ToolbarBtn>
        <ToolbarBtn
          title="Rata Tengah"
          active={Boolean(editor?.isActive({ textAlign: 'center' }))}
          disabled={!editor || disabled}
          onClick={() => editor?.chain().focus().setTextAlign('center').run()}
        >
          <AlignCenter className="w-3.5 h-3.5" />
        </ToolbarBtn>
        <ToolbarBtn
          title="Rata Kanan"
          active={Boolean(editor?.isActive({ textAlign: 'right' }))}
          disabled={!editor || disabled}
          onClick={() => editor?.chain().focus().setTextAlign('right').run()}
        >
          <AlignRight className="w-3.5 h-3.5" />
        </ToolbarBtn>
        <ToolbarBtn
          title="Rata Kiri-Kanan (Justify)"
          active={Boolean(editor?.isActive({ textAlign: 'justify' }))}
          disabled={!editor || disabled}
          onClick={() => editor?.chain().focus().setTextAlign('justify').run()}
        >
          <AlignJustify className="w-3.5 h-3.5" />
        </ToolbarBtn>

        <span className="w-px h-4 bg-slate-200 mx-1" aria-hidden="true" />

        <ToolbarBtn
          title="Warna Teks"
          active={openMenu === 'color'}
          disabled={!editor || disabled}
          onClick={() => setOpenMenu((m) => (m === 'color' ? null : 'color'))}
        >
          <Palette className="w-3.5 h-3.5" />
        </ToolbarBtn>
        <ToolbarBtn
          title="Stabilo (Highlight)"
          active={openMenu === 'highlight' || Boolean(editor?.isActive('highlight'))}
          disabled={!editor || disabled}
          onClick={() => setOpenMenu((m) => (m === 'highlight' ? null : 'highlight'))}
        >
          <Highlighter className="w-3.5 h-3.5" />
        </ToolbarBtn>

        <span className="w-px h-4 bg-slate-200 mx-1" aria-hidden="true" />

        <ToolbarBtn
          title="Undo (Ctrl+Z)"
          disabled={!editor || disabled || !editor.can().undo()}
          onClick={() => editor?.chain().focus().undo().run()}
        >
          <Undo2 className="w-3.5 h-3.5" />
        </ToolbarBtn>
        <ToolbarBtn
          title="Redo (Ctrl+Y)"
          disabled={!editor || disabled || !editor.can().redo()}
          onClick={() => editor?.chain().focus().redo().run()}
        >
          <Redo2 className="w-3.5 h-3.5" />
        </ToolbarBtn>
        <ToolbarBtn
          title="Bersihkan Format"
          disabled={!editor || disabled}
          onClick={() => editor?.chain().focus().unsetAllMarks().clearNodes().run()}
        >
          <RemoveFormatting className="w-3.5 h-3.5" />
        </ToolbarBtn>
      </div>

      {/* Inline Color / Highlight Sub-bar (anti-overflow di layar mobile) */}
      {openMenu === 'color' && (
        <div className="flex flex-wrap items-center gap-1.5 px-2.5 py-1.5 border-b border-slate-200 bg-white">
          <span className="text-[11px] font-semibold text-slate-500 mr-1">Warna Teks:</span>
          {TEXT_COLORS.map((c) => (
            <button
              key={c.value}
              type="button"
              title={c.label}
              aria-label={c.label}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => {
                editor?.chain().focus().setColor(c.value).run();
                setOpenMenu(null);
              }}
              className="w-5 h-5 rounded-full border border-slate-300 hover:scale-110 transition shrink-0"
              style={{ backgroundColor: c.value }}
            />
          ))}
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
              editor?.chain().focus().unsetColor().run();
              setOpenMenu(null);
            }}
            className="px-2 py-0.5 rounded-md text-[11px] font-semibold text-slate-600 hover:bg-slate-100 border border-slate-200"
          >
            Reset
          </button>
        </div>
      )}

      {openMenu === 'highlight' && (
        <div className="flex flex-wrap items-center gap-1.5 px-2.5 py-1.5 border-b border-slate-200 bg-white">
          <span className="text-[11px] font-semibold text-slate-500 mr-1">Stabilo:</span>
          {HIGHLIGHT_COLORS.map((c) => (
            <button
              key={c.value}
              type="button"
              title={c.label}
              aria-label={c.label}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => {
                editor?.chain().focus().setHighlight({ color: c.value }).run();
                setOpenMenu(null);
              }}
              className="w-5 h-5 rounded-full border border-slate-300 hover:scale-110 transition shrink-0"
              style={{ backgroundColor: c.value }}
            />
          ))}
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
              editor?.chain().focus().unsetHighlight().run();
              setOpenMenu(null);
            }}
            className="px-2 py-0.5 rounded-md text-[11px] font-semibold text-slate-600 hover:bg-slate-100 border border-slate-200"
          >
            Hapus
          </button>
        </div>
      )}

      {/* Editor Area */}
      <div className="w-full min-w-0 max-w-full overflow-x-hidden [&_.tiptap_p.is-editor-empty:first-child::before]:content-[attr(data-placeholder)] [&_.tiptap_p.is-editor-empty:first-child::before]:text-slate-400 [&_.tiptap_p.is-editor-empty:first-child::before]:float-left [&_.tiptap_p.is-editor-empty:first-child::before]:h-0 [&_.tiptap_p.is-editor-empty:first-child::before]:pointer-events-none">
        <EditorContent editor={editor} />
      </div>
    </div>
  );
}

export function EvotingRichTextContent({
  html,
  emptyText = 'Belum diisi.',
  className = '',
}: {
  html?: string | null;
  emptyText?: string;
  className?: string;
}) {
  const prepared = prepareRichTextHtmlForEditor(html, 'block');
  const sanitized = prepared ? sanitizeRichTextHtml(prepared, 'block') : '';

  if (!sanitized) {
    return <p className={`text-sm text-slate-400 italic ${className}`}>{emptyText}</p>;
  }

  return (
    <div
      className={`${RICH_CONTENT_PROSE_CLASSES} ${className}`}
      dangerouslySetInnerHTML={{ __html: sanitized }}
    />
  );
}
