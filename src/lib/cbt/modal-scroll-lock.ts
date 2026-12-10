'use client';

import { useEffect } from 'react';

const LOCK_COUNT_KEY = 'cbtModalLocks';
const PREV_OVERFLOW_KEY = 'cbtPrevOverflow';

/**
 * Mengunci scroll body secara aman berbasis reference-counter sehingga
 * modal/overlay yang saling tumpang-tindih tidak membuat body scroll terkunci permanen.
 */
export function acquireCbtBodyScrollLock(): void {
  if (typeof document === 'undefined' || !document.body) return;
  const current = Number(document.body.dataset[LOCK_COUNT_KEY] || '0');
  const safeCount = Number.isFinite(current) && current > 0 ? Math.floor(current) : 0;

  if (safeCount === 0) {
    document.body.dataset[PREV_OVERFLOW_KEY] = document.body.style.overflow || '';
    document.body.style.overflow = 'hidden';
  }
  document.body.dataset[LOCK_COUNT_KEY] = String(safeCount + 1);
}

/**
 * Melepas satu referensi scroll lock body dan mengembalikan `style.overflow`
 * asli ketika seluruh modal/overlay aktif telah ditutup.
 */
export function releaseCbtBodyScrollLock(): void {
  if (typeof document === 'undefined' || !document.body) return;
  const current = Number(document.body.dataset[LOCK_COUNT_KEY] || '0');
  const safeCount = Number.isFinite(current) && current > 0 ? Math.floor(current) : 0;

  if (safeCount <= 1) {
    const prevOverflow = document.body.dataset[PREV_OVERFLOW_KEY] ?? '';
    document.body.style.overflow = prevOverflow;
    delete document.body.dataset[LOCK_COUNT_KEY];
    delete document.body.dataset[PREV_OVERFLOW_KEY];
    return;
  }

  document.body.dataset[LOCK_COUNT_KEY] = String(safeCount - 1);
}

/**
 * Hook untuk mengunci scroll body selama komponen/modal aktif.
 */
export function useCbtBodyScrollLock(active: boolean): void {
  useEffect(() => {
    if (!active) return;
    acquireCbtBodyScrollLock();
    return () => {
      releaseCbtBodyScrollLock();
    };
  }, [active]);
}
