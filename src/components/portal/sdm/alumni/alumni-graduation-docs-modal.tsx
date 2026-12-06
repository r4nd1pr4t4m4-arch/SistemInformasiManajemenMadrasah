'use client';

import { useCallback, useEffect, useRef, useState, type ChangeEvent } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  Eye,
  FileText,
  Loader2,
  Lock,
  Trash2,
  Unlock,
  Upload,
  X,
} from 'lucide-react';
import { useFocusTrap } from '@/lib/hooks/use-focus-trap';
import { clearPortalSessionCache } from '@/lib/hooks/use-portal-session';
import {
  ALUMNI_GRADUATION_DOC_LABELS,
  ALUMNI_GRADUATION_DOC_TYPES,
  ALUMNI_MAX_DOC_SIZE_BYTES,
  type AlumniGraduationDocType,
} from '@/lib/alumni/graduation-documents';
import type { AlumniStudent } from './types';

interface GraduationDocRow {
  id: string;
  student_id: string;
  document_type: AlumniGraduationDocType;
  document_title: string | null;
  document_number: string | null;
  file_name: string;
  mime_type: string | null;
  file_size: number | null;
  updated_at: string;
}

interface AlumniGraduationDocsModalProps {
  student: AlumniStudent | null;
  canManage: boolean;
  onClose: () => void;
  onChanged: () => Promise<void>;
  onAuthError?: (status: 401 | 403) => void;
}

const ACCEPTED_EXT = '.pdf,.jpg,.jpeg,.png,.webp';

async function parseJsonSafe(res: Response): Promise<Record<string, unknown>> {
  try {
    const parsed: unknown = await res.json();
    if (parsed && typeof parsed === 'object') return parsed as Record<string, unknown>;
    return {};
  } catch {
    return {};
  }
}

function formatFileSize(bytes: number | null | undefined): string {
  if (!bytes || bytes <= 0) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function AlumniGraduationDocsModal({
  student,
  canManage,
  onClose,
  onChanged,
  onAuthError,
}: AlumniGraduationDocsModalProps) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [canAccess, setCanAccess] = useState(false);
  const [birthDate, setBirthDate] = useState<string | null>(null);
  const [motherName, setMotherName] = useState<string | null>(null);
  const [documents, setDocuments] = useState<GraduationDocRow[]>([]);
  const [docNumbers, setDocNumbers] = useState<Record<AlumniGraduationDocType, string>>({
    SKL: '',
    IJAZAH: '',
    TRANSKRIP_NILAI: '',
  });
  const [uploadingType, setUploadingType] = useState<AlumniGraduationDocType | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [confirmDeleteDocId, setConfirmDeleteDocId] = useState<string | null>(null);
  const [togglingAccess, setTogglingAccess] = useState(false);

  const containerRef = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  const busyRef = useRef(false);
  const loadAbortRef = useRef<AbortController | null>(null);
  const isBusy = Boolean(uploadingType || deletingId || togglingAccess);
  const isBusyRef = useRef(isBusy);

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    isBusyRef.current = isBusy;
  }, [isBusy]);

  useFocusTrap(containerRef, Boolean(student));

  const loadDocs = useCallback(
    async (studentId: string) => {
      loadAbortRef.current?.abort();
      const controller = new AbortController();
      loadAbortRef.current = controller;

      setLoading(true);
      setError(null);
      try {
        const res = await fetch(
          `/api/sdm/alumni/documents?studentId=${encodeURIComponent(studentId)}`,
          { cache: 'no-store', signal: controller.signal }
        );
        const data = await parseJsonSafe(res);
        if (controller.signal.aborted) return;

        if (res.status === 401) {
          clearPortalSessionCache();
          onAuthError?.(401);
          onCloseRef.current();
          return;
        }
        if (res.status === 403) {
          onAuthError?.(403);
          throw new Error(
            typeof data.error === 'string'
              ? data.error
              : 'Anda tidak memiliki izin melihat dokumen kelulusan alumni.'
          );
        }
        if (!res.ok) {
          throw new Error(
            typeof data.error === 'string'
              ? data.error
              : 'Gagal memuat dokumen kelulusan alumni.'
          );
        }
        const stData = data.student as
          | {
              can_access_graduation_docs?: boolean;
              birth_date?: string | null;
              mother_name?: string | null;
            }
          | undefined;
        setCanAccess(Boolean(stData?.can_access_graduation_docs));
        setBirthDate(stData?.birth_date ?? null);
        setMotherName(stData?.mother_name ?? null);
        const docs = Array.isArray(data.documents)
          ? (data.documents as GraduationDocRow[])
          : [];
        setDocuments(docs);
        setDocNumbers({
          SKL: docs.find((d) => d.document_type === 'SKL')?.document_number || '',
          IJAZAH: docs.find((d) => d.document_type === 'IJAZAH')?.document_number || '',
          TRANSKRIP_NILAI:
            docs.find((d) => d.document_type === 'TRANSKRIP_NILAI')?.document_number || '',
        });
      } catch (e) {
        if (controller.signal.aborted) return;
        setError(e instanceof Error ? e.message : 'Gagal memuat dokumen kelulusan alumni.');
      } finally {
        if (!controller.signal.aborted) {
          setLoading(false);
        }
      }
    },
    [onAuthError]
  );

  useEffect(() => {
    if (!student) return;
    const studentId = student.id;
    const timer = window.setTimeout(() => {
      setNotice(null);
      setConfirmDeleteDocId(null);
      void loadDocs(studentId);
    }, 0);
    return () => {
      window.clearTimeout(timer);
      loadAbortRef.current?.abort();
    };
  }, [student, loadDocs]);

  useEffect(() => {
    if (!student) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape' && !isBusyRef.current) {
        e.preventDefault();
        onCloseRef.current();
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [student]);

  if (!student) return null;

  const missingPublicIdentity = !birthDate?.trim() || !motherName?.trim();

  async function handleToggleAccess() {
    if (!student || !canManage || busyRef.current) return;
    busyRef.current = true;
    setTogglingAccess(true);
    setError(null);
    setNotice(null);
    try {
      const nextAllowed = !canAccess;
      const res = await fetch('/api/sdm/alumni/documents/access', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode: 'SINGLE',
          student_id: student.id,
          allowed: nextAllowed,
        }),
      });
      const data = await parseJsonSafe(res);
      if (res.status === 401) {
        clearPortalSessionCache();
        onAuthError?.(401);
        onClose();
        return;
      }
      if (!res.ok) {
        throw new Error(
          typeof data.error === 'string' ? data.error : 'Gagal mengubah izin akses.'
        );
      }
      setCanAccess(nextAllowed);
      setNotice(
        nextAllowed
          ? 'Akses lihat & unduh dokumen untuk alumni ini telah DIBUKA.'
          : 'Akses lihat & unduh dokumen untuk alumni ini telah DIKUNCI.'
      );
      await onChanged();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Gagal mengubah izin akses.');
    } finally {
      busyRef.current = false;
      setTogglingAccess(false);
    }
  }

  async function handleFileUpload(
    docType: AlumniGraduationDocType,
    e: ChangeEvent<HTMLInputElement>
  ) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !student || !canManage || busyRef.current) return;

    if (file.size > ALUMNI_MAX_DOC_SIZE_BYTES) {
      setError('Ukuran file maksimal 5 MB.');
      return;
    }

    busyRef.current = true;
    setUploadingType(docType);
    setError(null);
    setNotice(null);
    try {
      const fd = new FormData();
      fd.append('student_id', student.id);
      fd.append('document_type', docType);
      if (docNumbers[docType]?.trim()) {
        fd.append('document_number', docNumbers[docType].trim());
      }
      fd.append('file', file);

      const res = await fetch('/api/sdm/alumni/documents', {
        method: 'POST',
        body: fd,
      });
      const data = await parseJsonSafe(res);
      if (res.status === 401) {
        clearPortalSessionCache();
        onAuthError?.(401);
        onClose();
        return;
      }
      if (!res.ok) {
        throw new Error(
          typeof data.error === 'string' ? data.error : 'Gagal mengunggah dokumen.'
        );
      }
      setNotice(
        typeof data.message === 'string'
          ? data.message
          : `${ALUMNI_GRADUATION_DOC_LABELS[docType]} berhasil diunggah.`
      );
      await loadDocs(student.id);
      await onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal mengunggah dokumen.');
    } finally {
      busyRef.current = false;
      setUploadingType(null);
    }
  }

  async function handleDelete(doc: GraduationDocRow) {
    if (!student || !canManage || busyRef.current) return;
    busyRef.current = true;
    setDeletingId(doc.id);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch(
        `/api/sdm/alumni/documents?id=${encodeURIComponent(doc.id)}`,
        { method: 'DELETE' }
      );
      const data = await parseJsonSafe(res);
      if (res.status === 401) {
        clearPortalSessionCache();
        onAuthError?.(401);
        onClose();
        return;
      }
      if (!res.ok) {
        throw new Error(
          typeof data.error === 'string' ? data.error : 'Gagal menghapus dokumen.'
        );
      }
      setConfirmDeleteDocId(null);
      setNotice(typeof data.message === 'string' ? data.message : 'Dokumen berhasil dihapus.');
      await loadDocs(student.id);
      await onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menghapus dokumen.');
    } finally {
      busyRef.current = false;
      setDeletingId(null);
    }
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="alumni-grad-docs-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget && !isBusy) {
          onClose();
        }
      }}
      className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-[1px] flex items-center justify-center p-3 sm:p-4"
    >
      <div
        ref={containerRef}
        className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-2xl max-h-[90dvh] flex flex-col overflow-hidden"
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3 px-5 py-4 border-b border-slate-100 bg-slate-50/70 shrink-0">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <FileText className="w-4.5 h-4.5 text-emerald-700 shrink-0" />
              <h3
                id="alumni-grad-docs-modal-title"
                className="text-sm sm:text-base font-bold text-slate-900 truncate"
              >
                Dokumen Kelulusan Alumni
              </h3>
            </div>
            <p className="text-xs text-slate-500 mt-0.5 truncate">
              {student.full_name} · Angkatan {student.graduation_year || '-'} · NISN{' '}
              {student.nisn || '-'}
            </p>
          </div>
          <button
            type="button"
            disabled={isBusy}
            onClick={onClose}
            className="min-w-[36px] min-h-[36px] inline-flex items-center justify-center rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-200/70 disabled:opacity-40 transition cursor-pointer shrink-0"
            aria-label="Tutup modal dokumen alumni"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 space-y-4 flex-1 min-h-0 overflow-y-auto overscroll-contain">
          {error && (
            <div className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800 flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
              <span>{error}</span>
            </div>
          )}
          {notice && (
            <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-800 flex items-start gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-600" />
              <span>{notice}</span>
            </div>
          )}

          {loading ? (
            <div className="py-12 flex flex-col items-center justify-center gap-2 text-xs text-slate-500">
              <Loader2 className="w-6 h-6 animate-spin text-emerald-600" />
              Memuat dokumen kelulusan...
            </div>
          ) : (
            <>
              {/* Kontrol Izin Akses Alumni */}
              <div
                className={`rounded-xl border p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                  canAccess
                    ? 'border-emerald-200 bg-emerald-50/70'
                    : 'border-amber-200 bg-amber-50/70'
                }`}
              >
                <div className="flex items-start gap-2.5 min-w-0">
                  <div
                    className={`mt-0.5 w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${
                      canAccess
                        ? 'bg-emerald-600 text-white'
                        : 'bg-amber-100 text-amber-700'
                    }`}
                  >
                    {canAccess ? <Unlock className="w-4 h-4" /> : <Lock className="w-4 h-4" />}
                  </div>
                  <div className="min-w-0">
                    <p className="text-xs font-bold text-slate-900">
                      Izin Lihat &amp; Unduh Alumni:{' '}
                      <span className={canAccess ? 'text-emerald-700' : 'text-amber-800'}>
                        {canAccess ? 'TERBUKA' : 'TERKUNCI'}
                      </span>
                    </p>
                    <p className="text-[11px] text-slate-600 mt-0.5 leading-relaxed">
                      Berlaku seragam pada Portal Peran Alumni maupun Halaman Publik (/alumni).
                    </p>
                  </div>
                </div>
                {canManage && (
                  <button
                    type="button"
                    disabled={togglingAccess}
                    onClick={() => void handleToggleAccess()}
                    className={`shrink-0 inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold transition disabled:opacity-50 ${
                      canAccess
                        ? 'bg-amber-600 hover:bg-amber-700 text-white'
                        : 'bg-emerald-600 hover:bg-emerald-700 text-white'
                    }`}
                  >
                    {togglingAccess ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : canAccess ? (
                      <Lock className="w-3.5 h-3.5" />
                    ) : (
                      <Unlock className="w-3.5 h-3.5" />
                    )}
                    {canAccess ? 'Kunci Akses' : 'Buka Akses'}
                  </button>
                )}
              </div>

              {missingPublicIdentity && (
                <div className="rounded-xl border border-sky-200 bg-sky-50/70 p-3 text-[11px] text-sky-900 flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0 text-sky-700 mt-0.5" />
                  <span>
                    <strong>Catatan Verifikasi Publik:</strong>{' '}
                    {!birthDate && !motherName
                      ? 'Tanggal Lahir dan Nama Ibu Kandung'
                      : !birthDate
                      ? 'Tanggal Lahir'
                      : 'Nama Ibu Kandung'}{' '}
                    alumni ini belum terisi di data induk. Lengkapi data induk agar alumni dapat
                    memverifikasi diri di halaman publik <code>/alumni</code>.
                  </span>
                </div>
              )}

              {/* 3 Kartu Dokumen: SKL, Ijazah, Transkrip Nilai */}
              <div className="space-y-3">
                {ALUMNI_GRADUATION_DOC_TYPES.map((docType) => {
                  const existing = documents.find((d) => d.document_type === docType) || null;
                  const isUploading = uploadingType === docType;
                  const isDeleting = Boolean(existing && deletingId === existing.id);

                  return (
                    <div
                      key={docType}
                      className="rounded-xl border border-slate-200 p-3.5 space-y-2.5 bg-white"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="text-xs font-bold text-slate-900">
                              {ALUMNI_GRADUATION_DOC_LABELS[docType]}
                            </span>
                            <span
                              className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                                existing
                                  ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                                  : 'bg-slate-100 text-slate-500 border border-slate-200'
                              }`}
                            >
                              {existing ? 'Tersedia' : 'Belum Diunggah'}
                            </span>
                          </div>
                          {existing ? (
                            <p className="text-[11px] text-slate-500 mt-0.5 truncate">
                              {existing.file_name}
                              {existing.file_size ? ` · ${formatFileSize(existing.file_size)}` : ''}
                              {existing.document_number ? ` · No: ${existing.document_number}` : ''}
                            </p>
                          ) : (
                            <p className="text-[11px] text-slate-400 mt-0.5">
                              Format PDF, JPG, PNG, atau WEBP (maks. 5 MB).
                            </p>
                          )}
                        </div>

                        {existing && (
                          <div className="flex items-center gap-1.5 shrink-0">
                            <a
                              href={`/api/layanan/alumni/documents/file?id=${encodeURIComponent(existing.id)}`}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-[11px] font-semibold text-slate-700"
                            >
                              <Eye className="w-3.5 h-3.5" />
                              Lihat
                            </a>
                            <a
                              href={`/api/layanan/alumni/documents/file?id=${encodeURIComponent(existing.id)}&download=1`}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-indigo-200 bg-indigo-50 hover:bg-indigo-100 text-[11px] font-semibold text-indigo-800"
                            >
                              <Download className="w-3.5 h-3.5" />
                              Unduh
                            </a>
                            {canManage &&
                              (confirmDeleteDocId === existing.id ? (
                                <div className="inline-flex items-center gap-1">
                                  <button
                                    type="button"
                                    disabled={isDeleting}
                                    onClick={() => void handleDelete(existing)}
                                    className="inline-flex items-center gap-1 px-2.5 py-1.5 min-h-[32px] rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-[11px] font-semibold disabled:opacity-50 transition cursor-pointer"
                                  >
                                    {isDeleting && <Loader2 className="w-3 h-3 animate-spin" />}
                                    Hapus
                                  </button>
                                  <button
                                    type="button"
                                    disabled={isDeleting}
                                    onClick={() => setConfirmDeleteDocId(null)}
                                    className="px-2 py-1.5 min-h-[32px] rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-600 text-[11px] font-semibold disabled:opacity-50 transition cursor-pointer"
                                  >
                                    Batal
                                  </button>
                                </div>
                              ) : (
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() => setConfirmDeleteDocId(existing.id)}
                                  className="min-w-[32px] min-h-[32px] inline-flex items-center justify-center px-2 py-1.5 rounded-lg border border-rose-200 bg-rose-50 hover:bg-rose-100 text-[11px] font-semibold text-rose-700 disabled:opacity-50 transition cursor-pointer"
                                  title="Hapus dokumen"
                                  aria-label={`Hapus ${ALUMNI_GRADUATION_DOC_LABELS[docType]}`}
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              ))}
                          </div>
                        )}
                      </div>

                      {canManage && (
                        <div className="flex flex-col sm:flex-row sm:items-center gap-2 pt-2 border-t border-slate-100">
                          <input
                            type="text"
                            value={docNumbers[docType]}
                            onChange={(e) =>
                              setDocNumbers((prev) => ({ ...prev, [docType]: e.target.value }))
                            }
                            placeholder={`Nomor ${ALUMNI_GRADUATION_DOC_LABELS[docType]} (opsional)`}
                            className="flex-1 min-w-0 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs text-slate-800 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-500"
                          />
                          <label
                            className={`inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer transition shrink-0 ${
                              isUploading
                                ? 'bg-slate-200 text-slate-500 cursor-not-allowed'
                                : 'bg-emerald-600 hover:bg-emerald-700 text-white'
                            }`}
                          >
                            {isUploading ? (
                              <>
                                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                Mengunggah...
                              </>
                            ) : (
                              <>
                                <Upload className="w-3.5 h-3.5" />
                                {existing ? 'Ganti File' : 'Unggah File'}
                              </>
                            )}
                            <input
                              type="file"
                              accept={ACCEPTED_EXT}
                              disabled={isUploading}
                              onChange={(e) => void handleFileUpload(docType, e)}
                              className="sr-only"
                            />
                          </label>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
