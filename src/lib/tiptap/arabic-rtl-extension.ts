import { Extension, Mark, mergeAttributes, type Editor } from '@tiptap/core';

const ARABIC_BLOCK_TYPES = [
  'paragraph',
  'heading',
  'blockquote',
  'bulletList',
  'orderedList',
  'listItem',
];

const TEXT_BLOCK_TYPES = ['paragraph', 'heading', 'blockquote'];

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    arabicRtlBlock: {
      /** Toggle mode Arab (dir="rtl" lang="ar") pada blok aktif */
      toggleArabicRtl: () => ReturnType;
      /** Hapus mode Arab pada blok aktif */
      unsetArabicRtl: () => ReturnType;
    };
    arabicInline: {
      /** Toggle potongan Arab inline (<span dir="rtl" lang="ar">) pada seleksi */
      toggleArabicInline: () => ReturnType;
    };
  }
}

/**
 * Atribut global `dir` & `lang` untuk blok (paragraf, heading, kutipan, daftar)
 * agar blok Arab dirender sebagai `<p dir="rtl" lang="ar">`.
 */
export const ArabicRtlBlock = Extension.create({
  name: 'arabicRtlBlock',

  addGlobalAttributes() {
    return [
      {
        types: ARABIC_BLOCK_TYPES,
        attributes: {
          dir: {
            default: null,
            parseHTML: (element) => {
              const v = (element.getAttribute('dir') || '').toLowerCase();
              return v === 'rtl' || v === 'ltr' ? v : null;
            },
            renderHTML: (attributes) => (attributes.dir ? { dir: attributes.dir } : {}),
          },
          lang: {
            default: null,
            parseHTML: (element) => {
              const v = (element.getAttribute('lang') || '').toLowerCase();
              return v === 'ar' ? v : null;
            },
            renderHTML: (attributes) => (attributes.lang ? { lang: attributes.lang } : {}),
          },
        },
      },
    ];
  },

  addCommands() {
    return {
      toggleArabicRtl:
        () =>
        ({ editor, commands }) => {
          const isArabic = TEXT_BLOCK_TYPES.some(
            (type) => editor.getAttributes(type).lang === 'ar'
          );
          const nextAttrs = isArabic ? { dir: null, lang: null } : { dir: 'rtl', lang: 'ar' };
          let updated = false;
          for (const type of TEXT_BLOCK_TYPES) {
            if (commands.updateAttributes(type, nextAttrs)) {
              updated = true;
            }
          }
          return updated;
        },
      unsetArabicRtl:
        () =>
        ({ commands }) => {
          let updated = false;
          for (const type of ARABIC_BLOCK_TYPES) {
            if (commands.updateAttributes(type, { dir: null, lang: null })) {
              updated = true;
            }
          }
          return updated;
        },
    };
  },
});

/**
 * Mark inline untuk potongan teks Arab di tengah kalimat Latin.
 */
export const ArabicInlineMark = Mark.create({
  name: 'arabicInline',
  priority: 1100,
  excludes: '',

  parseHTML() {
    return [{ tag: 'span[lang="ar"]' }];
  },

  renderHTML({ HTMLAttributes }) {
    return [
      'span',
      mergeAttributes(HTMLAttributes, { dir: 'rtl', lang: 'ar', class: 'arabic-inline' }),
      0,
    ];
  },

  addCommands() {
    return {
      toggleArabicInline:
        () =>
        ({ commands }) =>
          commands.toggleMark(this.name),
    };
  },
});

/**
 * Perilaku tombol "Mode Arab":
 * - Ada seleksi sebagian di dalam satu blok non-Arab → toggle potongan Arab inline.
 * - Kursor kosong / blok sudah Arab → toggle mode Arab (RTL) pada blok aktif.
 * - `inlineOnly` (mis. Judul satu baris) → selalu memakai mark inline (seluruh teks bila tanpa seleksi).
 */
export function toggleArabicFormatting(editor: Editor | null, options?: { inlineOnly?: boolean }) {
  if (!editor) return;
  const { selection } = editor.state;

  if (options?.inlineOnly) {
    if (selection.empty) {
      editor.chain().focus().selectAll().toggleArabicInline().run();
    } else {
      editor.chain().focus().toggleArabicInline().run();
    }
    return;
  }

  const blockIsArabic = TEXT_BLOCK_TYPES.some(
    (type) => editor.getAttributes(type).lang === 'ar'
  );
  const sameBlock = selection.$from.sameParent(selection.$to);
  const isFullBlockSelected =
    sameBlock &&
    selection.$from.parentOffset === 0 &&
    selection.$to.parentOffset === selection.$to.parent.content.size;

  if (!selection.empty && sameBlock && !isFullBlockSelected && !blockIsArabic) {
    editor.chain().focus().toggleArabicInline().run();
    return;
  }

  editor.chain().focus().toggleArabicRtl().run();
}

export function isArabicFormattingActive(editor: Editor | null): boolean {
  if (!editor) return false;
  return (
    editor.isActive('arabicInline') ||
    TEXT_BLOCK_TYPES.some((type) => editor.getAttributes(type).lang === 'ar')
  );
}
