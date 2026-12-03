'use client';

import { useEffect, useRef, useState } from 'react';
import { AlertCircle, CheckCircle2, Loader2 } from 'lucide-react';
import {
  validateMediaUrlLive,
  type DriveValidationResult,
} from '@/lib/cbt/media-url';
import type { MediaMimeProfile } from '@/lib/storage/media-mime';

export interface DriveUrlValidationState {
  active: boolean;
  checking: boolean;
  valid: boolean;
  result: DriveValidationResult | null;
}

interface DriveUrlStatusBadgeProps {
  url: string;
  profile: MediaMimeProfile;
  enabled?: boolean;
  onValidated?: (result: DriveValidationResult | null) => void;
  onStatusChange?: (state: DriveUrlValidationState) => void;
}

/**
 * Menampilkan status deteksi live akses publik & MIME type asli untuk input URL media
 * (hanya mendukung Google Drive & Cloudflare R2 sesuai profil MIME modul).
 */
export function DriveUrlStatusBadge({
  url,
  profile,
  enabled = true,
  onValidated,
  onStatusChange,
}: DriveUrlStatusBadgeProps) {
  const [resolved, setResolved] = useState<{
    key: string;
    result: DriveValidationResult;
  } | null>(null);
  const onValidatedRef = useRef(onValidated);
  const onStatusChangeRef = useRef(onStatusChange);

  useEffect(() => {
    onValidatedRef.current = onValidated;
    onStatusChangeRef.current = onStatusChange;
  }, [onValidated, onStatusChange]);

  const trimmed = url.trim();
  const activeKey = enabled && trimmed ? `${profile}::${trimmed}` : '';

  useEffect(() => {
    if (!activeKey) {
      onValidatedRef.current?.(null);
      onStatusChangeRef.current?.({
        active: false,
        checking: false,
        valid: true,
        result: null,
      });
      return;
    }

    onStatusChangeRef.current?.({
      active: true,
      checking: true,
      valid: false,
      result: null,
    });

    let cancelled = false;
    const timer = window.setTimeout(() => {
      void validateMediaUrlLive(trimmed, profile).then((res) => {
        if (cancelled) return;
        setResolved({ key: activeKey, result: res });
        onValidatedRef.current?.(res);
        onStatusChangeRef.current?.({
          active: true,
          checking: false,
          valid: res.valid,
          result: res,
        });
      });
    }, 450);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [activeKey, trimmed, profile]);

  if (!activeKey) return null;

  const isChecking = !resolved || resolved.key !== activeKey;
  if (isChecking) {
    return (
      <div className="mt-1.5 inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-medium text-slate-600">
        <Loader2 className="w-3 h-3 animate-spin text-emerald-600 shrink-0" />
        <span>Memeriksa akses publik &amp; MIME type Google Drive...</span>
      </div>
    );
  }

  const { result } = resolved;

  if (result.valid) {
    return (
      <div className="mt-1.5 flex items-start gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1.5 text-[11px] font-medium text-emerald-800">
        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0 mt-0.5" />
        <span className="break-all">
          {result.source === 'GOOGLE_DRIVE' ? (
            <>
              <strong>Valid &amp; Publik</strong>
              {result.mimeType ? ` · MIME: ${result.mimeType}` : ''}
              {result.fileName ? ` · ${result.fileName}` : ''}
            </>
          ) : (
            <>
              <strong>Valid (Cloudflare R2 / Internal)</strong>
              {result.mimeType ? ` · ${result.mimeType}` : ''}
            </>
          )}
        </span>
      </div>
    );
  }

  return (
    <div className="mt-1.5 flex items-start gap-1.5 rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1.5 text-[11px] font-medium text-rose-800 leading-snug">
      <AlertCircle className="w-3.5 h-3.5 text-rose-600 shrink-0 mt-0.5" />
      <span>{result.message}</span>
    </div>
  );
}
