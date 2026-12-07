'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ExternalLink,
  FileText,
  Loader2,
  Trash2,
  Upload,
  X,
  XCircle,
} from 'lucide-react';
import { clearPortalSessionCache, usePortalSession } from '@/lib/hooks/use-portal-session';
import { PERMISSIONS } from '@/lib/auth/rbac';
import { AkademikModal } from '@/components/portal/akademik/akademik-ui';
import { FieldReviewControl } from '@/components/sdm/biodata-reviews/field-review-control';
import {
  buildReviewMap,
  getReviewBorderClass,
  reviewMapKey,
  type BiodataReviewItem,
} from '@/components/sdm/biodata-reviews/types';

export interface SdmDocumentItem {
  id: string;
  document_type: string;
  document_title: string | null;
  document_number: string | null;
  file_name: string;
  file_url: string;
  mime_type: string | null;
  file_size: number | null;
  verification_status?: 'MENUNGGU' | 'TERVERIFIKASI' | 'DITOLAK';
  created_at: string;
}

export interface DocumentTypeOption {
  value: string;
  label: string;
}

const ALLOWED_MIME_TYPES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'application/pdf',
]);

const ALLOWED_EXTENSIONS = new Set(['jpg', 'jpeg', 'png', 'webp', 'pdf']);
const UPLOAD_TIMEOUT_MS = 30_000;
const ACTION_TIMEOUT_MS = 20_000;

function formatFileSize(bytes?: number | null): string {
  if (!bytes || bytes <= 0) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function SdmDocumentSection({
  entityType,
  entityId,
  documentOptions,
  documents,
  onRefresh,
  supportsVerification = false,
  allowSelfManage = false,
  readOnly = false,
  canManageOverride,
  onAuthError,
  reviews = [],
  canReview = false,
  onReviewSaved,
  onNotifyToast,
}: {
  entityType: 'GTK' | 'ORANG_TUA' | 'SISWA' | 'ALUMNI';
  entityId: string;
  documentOptions: DocumentTypeOption[];
  documents: SdmDocumentItem[];
  onRefresh: () => Promise<void>;
  supportsVerification?: boolean;
  allowSelfManage?: boolean;
  readOnly?: boolean;
  canManageOverride?: boolean;
  onAuthError?: (status: 401 | 403) => void;
  reviews?: BiodataReviewItem[];
  canReview?: boolean;
  onReviewSaved?: (reviewId?: string) => void;
  onNotifyToast?: (type: 'ok' | 'err', text: string) => void;
}) {
  const { hasPermission } = usePortalSession();
  const baseCanManage =
    canManageOverride !== undefined
      ? canManageOverride
      : hasPermission(PERMISSIONS.SDM_MANAGE) || allowSelfManage;
  const canManage = !readOnly && baseCanManage;
  const reviewMap = useMemo(() => buildReviewMap(reviews), [reviews]);
  const reviewableEntityType =
    entityType === 'GTK' || entityType === 'ORANG_TUA' || entityType === 'SISWA'
      ? entityType
      : null;
  const [docType, setDocType] = useState(documentOptions[0]?.value || 'LAINNYA');
  const [docTitle, setDocTitle] = useState('');
  const [docNumber, setDocNumber] = useState('');
  const [uploading, setUploading] = useState(false);
  const [busyDocId, setBusyDocId] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<SdmDocumentItem | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [message, setMessage] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const uploadingRef = useRef(false);
  const busyRef = useRef(false);

  function notify(type: 'ok' | 'err', text: string) {
    if (onNotifyToast) {
      onNotifyToast(type, text);
    } else {
      setMessage({ type, text });
    }
  }

  useEffect(() => {
    if (!message) return;
    const timer = setTimeout(() => {
      setMessage(null);
    }, 5000);
    return () => clearTimeout(timer);
  }, [message]);

  async function handleUpload(file: File) {
    if (!canManage) {
      notify('err', 'Anda tidak memiliki izin mengunggah dokumen.');
      return;
    }
    if (uploadingRef.current) return;
    const ext = file.name.split('.').pop()?.toLowerCase() || '';
    const hasValidType = file.type
      ? ALLOWED_MIME_TYPES.has(file.type)
      : ALLOWED_EXTENSIONS.has(ext);
    if (!hasValidType) {
      notify('err', 'Format file harus JPG, PNG, WEBP, atau PDF.');
      return;
    }
    if (file.size <= 0) {
      notify('err', 'File dokumen tidak boleh kosong.');
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      notify('err', 'Ukuran file maksimal 5 MB.');
      return;
    }
    uploadingRef.current = true;
    setUploading(true);
    setMessage(null);
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), UPLOAD_TIMEOUT_MS);
    try {
      const fd = new FormData();
      fd.append('file', file);
      fd.append('entity_type', entityType);
      fd.append('entity_id', entityId);
      fd.append('document_type', effectiveDocType);
      if (docTitle.trim()) fd.append('document_title', docTitle.trim());
      if (docNumber.trim()) fd.append('document_number', docNumber.trim());

      const res = await fetch('/api/sdm/documents', {
        method: 'POST',
        body: fd,
        signal: controller.signal,
      });
      const data = await res.json().catch(() => ({}));
      if (res.status === 401) {
        clearPortalSessionCache();
        onAuthError?.(401);
        throw new Error('Sesi login telah berakhir. Silakan masuk kembali.');
      }
      if (res.status === 403) {
        onAuthError?.(403);
        throw new Error(data.error || 'Anda tidak memiliki izin mengunggah dokumen.');
      }
      if (!res.ok) throw new Error(data.error || 'Gagal mengunggah dokumen.');
      setDocTitle('');
      setDocNumber('');
      notify('ok', `Dokumen "${file.name}" berhasil diunggah.`);
      await onRefresh();
    } catch (e) {
      const msg =
        e instanceof Error && e.name === 'AbortError'
          ? 'Waktu unggah dokumen habis. Periksa koneksi Anda dan coba lagi.'
          : e instanceof Error
            ? e.message
            : 'Gagal mengunggah dokumen.';
      notify('err', msg);
    } finally {
      clearTimeout(timeoutId);
      uploadingRef.current = false;
      setUploading(false);
    }
  }

  async function handleVerify(docId: string, status: 'TERVERIFIKASI' | 'DITOLAK') {
    if (!canManage || !supportsVerification) {
      notify('err', 'Anda tidak memiliki izin memverifikasi dokumen.');
      return;
    }
    if (busyRef.current) return;
    busyRef.current = true;
    setBusyDocId(docId);
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), ACTION_TIMEOUT_MS);
    try {
      const res = await fetch('/api/sdm/documents', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({ id: docId, verification_status: status }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.status === 401) {
        clearPortalSessionCache();
        onAuthError?.(401);
        throw new Error('Sesi login telah berakhir. Silakan masuk kembali.');
      }
      if (res.status === 403) {
        onAuthError?.(403);
        throw new Error(data.error || 'Anda tidak memiliki izin memperbarui verifikasi dokumen.');
      }
      if (!res.ok) throw new Error(data.error || 'Gagal memperbarui status verifikasi.');
      await onRefresh();
    } catch (e) {
      const msg =
        e instanceof Error && e.name === 'AbortError'
          ? 'Permintaan verifikasi dokumen melebihi batas waktu. Silakan coba lagi.'
          : e instanceof Error
            ? e.message
            : 'Gagal memperbarui status verifikasi.';
      notify('err', msg);
    } finally {
      clearTimeout(timeoutId);
      busyRef.current = false;
      setBusyDocId(null);
    }
  }

  async function handleConfirmDelete() {
    if (!deleteTarget) return;
    if (!canManage) {
      setDeleteError('Anda tidak memiliki izin menghapus dokumen.');
      return;
    }
    if (busyRef.current) return;
    const doc = deleteTarget;
    busyRef.current = true;
    setBusyDocId(doc.id);
    setDeleteError(null);
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), ACTION_TIMEOUT_MS);
    try {
      const res = await fetch(
        `/api/sdm/documents?entity_type=${encodeURIComponent(entityType)}&id=${encodeURIComponent(doc.id)}`,
        { method: 'DELETE', signal: controller.signal }
      );
      const data = await res.json().catch(() => ({}));
      if (res.status === 401) {
        clearPortalSessionCache();
        setDeleteTarget(null);
        onAuthError?.(401);
        return;
      }
      if (res.status === 403) {
        onAuthError?.(403);
        setDeleteError(data.error || 'Anda tidak memiliki izin menghapus dokumen.');
        return;
      }
      if (!res.ok) throw new Error(data.error || 'Gagal menghapus dokumen.');
      setDeleteTarget(null);
      notify('ok', `Dokumen "${doc.file_name}" dihapus.`);
      await onRefresh();
    } catch (e) {
      const msg =
        e instanceof Error && e.name === 'AbortError'
          ? 'Permintaan menghapus dokumen melebihi batas waktu. Silakan coba lagi.'
          : e instanceof Error
            ? e.message
            : 'Gagal menghapus dokumen.';
      setDeleteError(msg);
    } finally {
      clearTimeout(timeoutId);
      busyRef.current = false;
      setBusyDocId(null);
    }
  }

  const effectiveDocType = documentOptions.some((o) => o.value === docType)
    ? docType
    : documentOptions[0]?.value || 'LAINNYA';
  const labelByType = new Map(documentOptions.map((o) => [o.value, o.label]));

  return (
    <div className="bg-white rounded-3xl border border-slate-200/80 shadow-sm p-4 sm:p-6 space-y-4 min-w-0">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-100 pb-3">
        <div className="min-w-0">
          <h2 className="text-sm sm:text-base font-bold text-slate-900">
            Dokumen Terkait ({documents.length})
          </h2>
          <p className="text-xs text-slate-500 mt-0.5 leading-relaxed">
            Unggah atau kelola scan dokumen resmi (JPG, PNG, WEBP, PDF maks 5 MB).
          </p>
        </div>
      </div>

      {message && (
        <div
          role={message.type === 'ok' ? 'status' : 'alert'}
          aria-live="polite"
          className={`fixed top-20 right-4 sm:right-6 z-[60] max-w-sm sm:max-w-md w-[calc(100vw-2rem)] p-3.5 sm:p-4 rounded-2xl text-xs font-medium border flex items-start justify-between gap-3 shadow-xl backdrop-blur-md transition-all ${
            message.type === 'ok'
              ? 'bg-emerald-50/95 border-emerald-200 text-emerald-950'
              : 'bg-rose-50/95 border-rose-200 text-rose-950'
          }`}
        >
          <span className="break-words">{message.text}</span>
          <button
            type="button"
            onClick={() => setMessage(null)}
            aria-label="Tutup pesan dokumen"
            className="min-w-[36px] min-h-[36px] inline-flex items-center justify-center rounded-lg hover:bg-black/5 shrink-0 -mr-1.5 -mt-1 transition cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {canManage && (
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 text-xs bg-slate-50 border border-slate-200/80 p-3.5 rounded-2xl">
        <select
          aria-label="Jenis dokumen"
          disabled={uploading}
          value={effectiveDocType}
          onChange={(e) => setDocType(e.target.value)}
          className="w-full min-w-0 min-h-[44px] sm:min-h-[40px] px-3 py-2 rounded-xl border border-slate-300/90 bg-white disabled:bg-slate-100 disabled:text-slate-500 text-sm sm:text-xs font-medium text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-600"
        >
          {documentOptions.map((opt) => (
            <option key={opt.value} value={opt.value}>
              {opt.label}
            </option>
          ))}
        </select>

        <input
          type="text"
          maxLength={100}
          disabled={uploading}
          aria-label="Nomor dokumen"
          placeholder="Nomor Dokumen (opsional)"
          value={docNumber}
          onChange={(e) => setDocNumber(e.target.value)}
          className="w-full min-w-0 min-h-[44px] sm:min-h-[40px] px-3 py-2 rounded-xl border border-slate-300/90 bg-white disabled:bg-slate-100 disabled:text-slate-500 text-sm sm:text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-600"
        />

        <input
          type="text"
          maxLength={160}
          disabled={uploading}
          aria-label="Keterangan atau judul dokumen"
          placeholder="Keterangan / Judul (opsional)"
          value={docTitle}
          onChange={(e) => setDocTitle(e.target.value)}
          className="w-full min-w-0 min-h-[44px] sm:min-h-[40px] px-3 py-2 rounded-xl border border-slate-300/90 bg-white disabled:bg-slate-100 disabled:text-slate-500 text-sm sm:text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-600"
        />

        <label
          aria-busy={uploading || undefined}
          className={`min-h-[44px] sm:min-h-[40px] inline-flex items-center justify-center gap-2 px-3.5 py-2 rounded-xl bg-emerald-600 text-white text-xs font-semibold transition focus-within:ring-2 focus-within:ring-emerald-500/40 focus-within:ring-offset-1 ${
            uploading
              ? 'opacity-60 pointer-events-none'
              : 'hover:bg-emerald-700 cursor-pointer shadow-xs'
          }`}
        >
          {uploading ? (
            <>
              <Loader2 className="w-3.5 h-3.5 animate-spin" /> Mengunggah...
            </>
          ) : (
            <>
              <Upload className="w-3.5 h-3.5" /> Pilih &amp; Upload
            </>
          )}
          <input
            type="file"
            accept=".jpg,.jpeg,.png,.webp,.pdf,image/jpeg,image/png,image/webp,application/pdf"
            disabled={uploading}
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void handleUpload(f);
              e.target.value = '';
            }}
            className="sr-only"
          />
        </label>
      </div>
      )}

      {documents.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-200 bg-slate-50/60 py-8 px-4 text-center space-y-1.5">
          <FileText className="w-6 h-6 text-slate-300 mx-auto" />
          <p className="text-xs font-medium text-slate-500">
            Belum ada dokumen yang diunggah.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {documents.map((doc) => {
            const sizeLabel = formatFileSize(doc.file_size);
            return (
              <div
                key={doc.id}
                className="rounded-2xl border border-slate-200 p-3.5 flex flex-col sm:flex-row sm:items-start justify-between gap-3 text-xs min-w-0 hover:border-slate-300 transition"
              >
                <div className="space-y-1 min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <FileText className="w-4 h-4 text-emerald-600 shrink-0" />
                    <span className="font-bold text-slate-900 break-words">
                      {labelByType.get(doc.document_type) || doc.document_type.replace(/_/g, ' ')}
                    </span>
                    {supportsVerification && doc.verification_status && (
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-bold shrink-0 ${
                          doc.verification_status === 'TERVERIFIKASI'
                            ? 'bg-emerald-100 text-emerald-700'
                            : doc.verification_status === 'DITOLAK'
                            ? 'bg-rose-100 text-rose-700'
                            : 'bg-amber-100 text-amber-700'
                        }`}
                      >
                        {doc.verification_status}
                      </span>
                    )}
                  </div>
                  {doc.document_title && (
                    <p className="text-slate-700 font-medium break-words">{doc.document_title}</p>
                  )}
                  <p className="text-slate-500 break-all">
                    {doc.file_name}
                    {sizeLabel ? ` (${sizeLabel})` : ''}
                    {doc.document_number ? ` • No: ${doc.document_number}` : ''}
                  </p>
                </div>

                <div className="flex items-center justify-end gap-1.5 shrink-0 self-end sm:self-start">
                  {canManage && supportsVerification && (
                    <>
                      <button
                        type="button"
                        aria-busy={busyDocId === doc.id || undefined}
                        disabled={busyDocId === doc.id}
                        onClick={() => handleVerify(doc.id, 'TERVERIFIKASI')}
                        title="Verifikasi Dokumen"
                        aria-label={`Verifikasi ${doc.file_name}`}
                        className="min-w-[44px] min-h-[44px] sm:min-w-[36px] sm:min-h-[36px] inline-flex items-center justify-center p-2 rounded-xl text-emerald-600 hover:bg-emerald-50 disabled:opacity-40 transition cursor-pointer"
                      >
                        {busyDocId === doc.id ? (
                          <Loader2 className="w-4 h-4 animate-spin" />
                        ) : (
                          <CheckCircle2 className="w-4 h-4" />
                        )}
                      </button>
                      <button
                        type="button"
                        aria-busy={busyDocId === doc.id || undefined}
                        disabled={busyDocId === doc.id}
                        onClick={() => handleVerify(doc.id, 'DITOLAK')}
                        title="Tolak Dokumen"
                        aria-label={`Tolak ${doc.file_name}`}
                        className="min-w-[44px] min-h-[44px] sm:min-w-[36px] sm:min-h-[36px] inline-flex items-center justify-center p-2 rounded-xl text-amber-600 hover:bg-amber-50 disabled:opacity-40 transition cursor-pointer"
                      >
                        {busyDocId === doc.id ? (
                          <Loader2 className="w-4 h-4 animate-spin" />
                        ) : (
                          <XCircle className="w-4 h-4" />
                        )}
                      </button>
                    </>
                  )}
                  <a
                    href={`/api/sdm/documents/file?id=${encodeURIComponent(doc.id)}&entityType=${encodeURIComponent(entityType)}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="min-w-[44px] min-h-[44px] sm:min-w-[36px] sm:min-h-[36px] inline-flex items-center justify-center p-2 rounded-xl text-blue-600 hover:bg-blue-50 transition"
                    title="Buka / Pratinjau"
                    aria-label={`Buka ${doc.file_name}`}
                  >
                    <ExternalLink className="w-4 h-4" />
                  </a>
                  {canManage && (
                    <button
                      type="button"
                      disabled={Boolean(busyDocId)}
                      onClick={() => {
                        setDeleteError(null);
                        setDeleteTarget(doc);
                      }}
                      className="min-w-[44px] min-h-[44px] sm:min-w-[36px] sm:min-h-[36px] inline-flex items-center justify-center p-2 rounded-xl text-rose-600 hover:bg-rose-50 disabled:opacity-40 transition cursor-pointer"
                      title="Hapus"
                      aria-label={`Hapus ${doc.file_name}`}
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
      {reviewableEntityType && (canReview || reviews.length > 0) && (
        <div className="space-y-2.5 pt-2 border-t border-slate-100">
          <p className="text-xs font-bold text-slate-800">
            Catatan Perbaikan per Jenis Dokumen
          </p>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
            {documentOptions.map((opt) => {
              const matchedDocs = documents.filter((d) => d.document_type === opt.value);
              const docReview =
                reviewMap.get(reviewMapKey('DOCUMENT_TYPE', opt.value)) || null;
              if (!canReview && !docReview) return null;
              return (
                <div
                  key={opt.value}
                  id={`doc-card-${opt.value}`}
                  className={`rounded-2xl border border-slate-200 p-3 space-y-1.5 text-xs scroll-mt-24 ${getReviewBorderClass(docReview)}`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold text-slate-900 break-words">{opt.label}</span>
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-bold shrink-0 ${
                        matchedDocs.length > 0
                          ? 'bg-emerald-100 text-emerald-700'
                          : 'bg-slate-100 text-slate-500'
                      }`}
                    >
                      {matchedDocs.length > 0
                        ? `${matchedDocs.length} Berkas`
                        : 'Belum Diunggah'}
                    </span>
                  </div>
                  <FieldReviewControl
                    entityType={reviewableEntityType}
                    entityId={entityId}
                    targetKind="DOCUMENT_TYPE"
                    targetKey={opt.value}
                    review={docReview}
                    canReview={canReview}
                    currentValue={matchedDocs.map((d) => d.file_name).join(', ') || null}
                    onChanged={() => onRefresh()}
                    onReviewSaved={onReviewSaved}
                    onNotifyToast={onNotifyToast}
                  />
                </div>
              );
            })}
          </div>
        </div>
      )}
      <AkademikModal
        open={Boolean(deleteTarget)}
        onClose={() => {
          if (!busyDocId) {
            setDeleteTarget(null);
            setDeleteError(null);
          }
        }}
        disableClose={Boolean(busyDocId)}
        title="Hapus Dokumen?"
      >
        {deleteTarget && (
          <div className="space-y-4">
            {deleteError && (
              <div
                role="alert"
                className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs flex items-start gap-2"
              >
                <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                <span className="break-words">{deleteError}</span>
              </div>
            )}
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-full bg-rose-50 border border-rose-100 flex items-center justify-center shrink-0">
                <Trash2 className="w-5 h-5 text-rose-600" />
              </div>
              <div className="min-w-0 text-sm text-slate-600 leading-relaxed">
                <p>
                  Dokumen{' '}
                  <strong className="text-slate-900 break-all">{deleteTarget.file_name}</strong>{' '}
                  akan dihapus permanen.
                </p>
                <p className="text-xs text-slate-500 mt-1">
                  Tindakan ini tidak dapat dibatalkan.
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center justify-end gap-2 pt-3 border-t border-slate-100">
              <button
                type="button"
                disabled={Boolean(busyDocId)}
                onClick={() => {
                  setDeleteTarget(null);
                  setDeleteError(null);
                }}
                className="flex-1 sm:flex-none px-4 py-2 min-h-[44px] sm:min-h-[40px] rounded-xl border border-slate-200 text-slate-600 text-xs sm:text-sm font-semibold hover:bg-slate-50 disabled:opacity-40 transition cursor-pointer"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={Boolean(busyDocId)}
                aria-busy={Boolean(busyDocId) || undefined}
                onClick={() => void handleConfirmDelete()}
                className="flex-1 sm:flex-none inline-flex items-center justify-center gap-1.5 px-4 py-2 min-h-[44px] sm:min-h-[40px] rounded-xl bg-rose-600 text-white text-xs sm:text-sm font-semibold hover:bg-rose-700 disabled:opacity-50 transition cursor-pointer"
              >
                {Boolean(busyDocId) && <Loader2 className="w-4 h-4 animate-spin" />}
                {Boolean(busyDocId) ? 'Menghapus...' : 'Ya, Hapus'}
              </button>
            </div>
          </div>
        )}
      </AkademikModal>
    </div>
  );
}
