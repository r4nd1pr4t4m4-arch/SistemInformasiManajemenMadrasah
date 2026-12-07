'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Download,
  Eye,
  FileCheck2,
  FileText,
  Loader2,
  Lock,
  RefreshCw,
} from 'lucide-react';
import {
  ALUMNI_GRADUATION_DOC_LABELS,
  ALUMNI_GRADUATION_DOC_TYPES,
  type AlumniGraduationDocType,
} from '@/lib/alumni/graduation-documents';

interface MyGraduationDoc {
  id: string;
  document_type: AlumniGraduationDocType;
  document_title: string;
  document_number: string | null;
  file_name: string;
  mime_type: string | null;
  file_size: number | null;
  updated_at: string;
}

interface MyGraduationDocsResponse {
  ok: boolean;
  linked: boolean;
  canAccess: boolean;
  student: {
    id: string;
    full_name: string;
    nis: string | null;
    nisn: string | null;
    graduation_year: number | null;
  } | null;
  documents: MyGraduationDoc[];
}

function formatFileSize(bytes: number | null | undefined): string {
  if (!bytes || bytes <= 0) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function AlumniMyGraduationDocsSection({
  isAlumniRole,
  refreshKey = 0,
  onAuthError,
}: {
  isAlumniRole: boolean;
  refreshKey?: number;
  onAuthError?: (status: 401 | 403) => void;
}) {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [data, setData] = useState<MyGraduationDocsResponse | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const loadMyDocs = useCallback(async () => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/layanan/alumni/documents', {
        cache: 'no-store',
        signal: controller.signal,
      });
      const json = await res.json().catch(() => ({}));
      if (controller.signal.aborted) return;
      if (res.status === 401) {
        onAuthError?.(401);
        setError('Sesi Anda telah berakhir. Silakan masuk kembali.');
        return;
      }
      if (!res.ok) {
        throw new Error(json.error || 'Gagal memuat dokumen kelulusan.');
      }
      setData(json as MyGraduationDocsResponse);
    } catch (e) {
      if (controller.signal.aborted) return;
      setError(e instanceof Error ? e.message : 'Gagal memuat dokumen kelulusan.');
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  }, [onAuthError]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadMyDocs();
    }, 0);
    return () => {
      window.clearTimeout(timer);
      abortRef.current?.abort();
    };
  }, [loadMyDocs, refreshKey]);

  // Untuk staf/admin yang bukan alumni dan tidak tertaut data lulusan, jangan tampilkan blok ini
  if (!loading && !error && !isAlumniRole && !data?.linked) {
    return null;
  }

  return (
    <section className="glass-card rounded-3xl p-5 sm:p-6 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-10 h-10 rounded-2xl bg-indigo-50 border border-indigo-100 text-indigo-700 flex items-center justify-center shrink-0">
            <FileCheck2 className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <h2 className="text-sm sm:text-base font-extrabold text-slate-900">
              Dokumen Kelulusan Saya (SKL, Ijazah, Transkrip Nilai)
            </h2>
            <p className="text-xs text-slate-500">
              {data?.student
                ? `${data.student.full_name} · Angkatan ${data.student.graduation_year || '-'}`
                : 'Akses dokumen resmi kelulusan yang diunggah oleh Tata Usaha madrasah.'}
            </p>
          </div>
        </div>

        <button
          type="button"
          disabled={loading}
          onClick={() => void loadMyDocs()}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 disabled:opacity-50"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          Muat Ulang
        </button>
      </div>

      {loading ? (
        <div className="py-8 flex items-center justify-center gap-2 text-xs text-slate-500">
          <Loader2 className="w-4 h-4 animate-spin text-indigo-600" />
          Memuat status dokumen kelulusan...
        </div>
      ) : error ? (
        <div className="rounded-2xl border border-rose-200 bg-rose-50 p-3.5 text-xs text-rose-800 flex items-start gap-2">
          <AlertCircle className="w-4 h-4 shrink-0 text-rose-600 mt-0.5" />
          <span>{error}</span>
        </div>
      ) : !data?.linked ? (
        <div className="rounded-2xl border border-slate-200 bg-slate-50/70 p-4 text-xs text-slate-600 leading-relaxed">
          Akun Anda belum tertaut dengan data induk lulusan. Silakan gunakan fitur{' '}
          <strong>Klaim Data Alumni</strong> di halaman ini atau hubungi Tata Usaha madrasah agar
          akun Anda ditautkan dengan data lulusan.
        </div>
      ) : !data.canAccess ? (
        <div className="rounded-2xl border border-amber-200 bg-amber-50/80 p-4 flex items-start gap-3">
          <div className="w-9 h-9 rounded-xl bg-amber-100 text-amber-700 flex items-center justify-center shrink-0 mt-0.5">
            <Lock className="w-4.5 h-4.5" />
          </div>
          <div className="space-y-1">
            <p className="text-xs sm:text-sm font-bold text-amber-950">
              Akses Dokumen Kelulusan Belum Dibuka
            </p>
            <p className="text-xs text-amber-900 leading-relaxed">
              Akses lihat &amp; unduh SKL, Ijazah, dan Transkrip Nilai Anda saat ini masih dikunci
              oleh Tata Usaha/Admin. Silakan hubungi Tata Usaha madrasah untuk informasi pembukaan
              akses.
            </p>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5">
          {ALUMNI_GRADUATION_DOC_TYPES.map((docType) => {
            const doc = data.documents.find((d) => d.document_type === docType) || null;
            return (
              <div
                key={docType}
                className="rounded-2xl border border-slate-200 bg-white p-4 flex flex-col justify-between gap-3"
              >
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 text-xs font-extrabold text-slate-900">
                      <FileText className="w-4 h-4 text-emerald-600 shrink-0" />
                      {ALUMNI_GRADUATION_DOC_LABELS[docType]}
                    </span>
                  </div>
                  {doc ? (
                    <div className="space-y-0.5 text-[11px] text-slate-500">
                      <p className="truncate font-medium text-slate-700">{doc.file_name}</p>
                      {doc.document_number && <p>No: {doc.document_number}</p>}
                      {doc.file_size && <p>Ukuran: {formatFileSize(doc.file_size)}</p>}
                    </div>
                  ) : (
                    <p className="text-[11px] text-slate-400">
                      Dokumen belum diunggah oleh Tata Usaha.
                    </p>
                  )}
                </div>

                {doc ? (
                  <div className="flex items-center gap-2 pt-2 border-t border-slate-100">
                    <a
                      href={`/api/layanan/alumni/documents/file?id=${encodeURIComponent(doc.id)}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 transition"
                    >
                      <Eye className="w-3.5 h-3.5" />
                      Lihat
                    </a>
                    <a
                      href={`/api/layanan/alumni/documents/file?id=${encodeURIComponent(doc.id)}&download=1`}
                      className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-xs font-semibold text-white transition"
                    >
                      <Download className="w-3.5 h-3.5" />
                      Unduh
                    </a>
                  </div>
                ) : (
                  <div className="pt-2 border-t border-slate-100">
                    <span className="inline-flex items-center px-2.5 py-1 rounded-lg bg-slate-100 text-[11px] font-semibold text-slate-500">
                      Belum Tersedia
                    </span>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
