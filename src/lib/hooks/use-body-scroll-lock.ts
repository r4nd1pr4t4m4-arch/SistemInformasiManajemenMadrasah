'use client';

import { useEffect } from 'react';

let activeScrollLocks = 0;
let savedHtmlOverflow = '';
let savedBodyOverflow = '';

/**
 * Mengunci scroll halaman dengan penghitung bertingkat (ref-counted)
 * sehingga aman saat lightbox dibuka dari dalam modal lain.
 */
export function useBodyScrollLock(locked: boolean) {
  useEffect(() => {
    if (!locked) return;

    const html = document.documentElement;
    const body = document.body;

    if (activeScrollLocks === 0) {
      savedHtmlOverflow = html.style.overflow;
      savedBodyOverflow = body.style.overflow;
    }

    activeScrollLocks += 1;
    html.style.overflow = 'hidden';
    body.style.overflow = 'hidden';

    return () => {
      activeScrollLocks = Math.max(0, activeScrollLocks - 1);
      if (activeScrollLocks === 0) {
        html.style.overflow = savedHtmlOverflow === 'hidden' ? '' : savedHtmlOverflow;
        body.style.overflow = savedBodyOverflow === 'hidden' ? '' : savedBodyOverflow;
      }
    };
  }, [locked]);
}
