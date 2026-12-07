'use client';

import { useEffect, useMemo, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import {
  CreditCard,
  Eye,
  ExternalLink,
  FileCheck2,
  FileText,
  Loader2,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { DigitalStudentCard } from '@/components/portal/cards/digital-card-viewer';
import { FieldReviewControl } from '@/components/sdm/biodata-reviews/field-review-control';
import {
  buildReviewMap,
  getReviewBorderClass,
  reviewMapKey,
  type BiodataReviewItem,
} from '@/components/sdm/biodata-reviews/types';
import { useFocusTrap } from '@/lib/hooks/use-focus-trap';
import type { StudentCardData } from '@/lib/cards/card-png-renderer';
import {
  STANDARD_DOCUMENTS,
  type DocFilter,
  type DocumentType,
  type StudentDocument,
} from './types';

interface DigitalStudentCardSectionProps {
  studentRecord: StudentCardData;
}

export function DigitalStudentCardSection({ studentRecord }: DigitalStudentCardSectionProps) {
  return (
    <div className="glass-card rounded-3xl p-4 sm:p-6 space-y-4">
      <div className="space-y-0.5">
        <h2 className="text-sm sm:text-base font-bold text-slate-900 flex items-center gap-2">
          <CreditCard className="w-4 h-4 text-emerald-700 shrink-0" />
          <span>Kartu Pelajar Digital Resmi</span>
        </h2>
        <p className="text-xs text-slate-500">
          Pratinjau sisi depan &amp; belakang kartu pelajar Anda, siap diunduh sebagai file PNG.
        </p>
      </div>
      <div className="w-full max-w-xl">
        <DigitalStudentCard student={studentRecord} />
      </div>
    </div>
  );
}

interface DokumenSectionProps {
  studentId: string | null;
  canManage: boolean;
  docByType: Map<string, StudentDocument>;
  otherDocs: StudentDocument[];
  docNumbers: Record<string, string>;
  setDocNumbers: Dispatch<SetStateAction<Record<string, string>>>;
  otherTitle: string;
  setOtherTitle: Dispatch<SetStateAction<string>>;
  docFilter: DocFilter;
  setDocFilter: Dispatch<SetStateAction<DocFilter>>;
  uploadingType: string | null;
  deletingDocId: string | null;
  onUploadDocument: (docType: DocumentType, file: File) => void | Promise<void>;
  onDeleteDocument: (doc: StudentDocument) => void | Promise<void>;
  reviews?: BiodataReviewItem[];
  canReview?: boolean;
  onRefreshReviews?: () => Promise<void> | void;
  onReviewSaved?: (reviewId?: string) => void;
  onNotifyToast?: (type: 'ok' | 'err', text: string) => void;
}

const FILTER_TABS: ReadonlyArray<{ key: DocFilter; label: string }> = [
  { key: 'ALL', label: 'Semua' },
  { key: 'MISSING', label: 'Belum Upload' },
  { key: 'UPLOADED', label: 'Sudah Upload' },
  { key: 'VERIFIED', label: 'Terverifikasi' },
];

function formatFileSize(bytes?: number | null): string {
  if (!bytes || bytes <= 0) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function DokumenSection({
  studentId,
  canManage,
  docByType,
  otherDocs,
  docNumbers,
  setDocNumbers,
  otherTitle,
  setOtherTitle,
  docFilter,
  setDocFilter,
  uploadingType,
  deletingDocId,
  onUploadDocument,
  onDeleteDocument,
  reviews = [],
  canReview = false,
  onRefreshReviews,
  onReviewSaved,
  onNotifyToast,
}: DokumenSectionProps) {
  const [docSearch, setDocSearch] = useState('');
  const [previewDoc, setPreviewDoc] = useState<{ doc: StudentDocument; label: string } | null>(
    null
  );
  const previewModalRef = useRef<HTMLDivElement | null>(null);
  const previewBackdropDownRef = useRef(false);

  useFocusTrap(previewModalRef, Boolean(previewDoc));

  useEffect(() => {
    if (!previewDoc) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setPreviewDoc(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [previewDoc]);

  const reviewMap = useMemo(() => buildReviewMap(reviews), [reviews]);
  const getDocReview = (docType: string) =>
    reviewMap.get(reviewMapKey('DOCUMENT_TYPE', docType)) || null;
  const counts: Record<DocFilter, number> = {
    ALL: STANDARD_DOCUMENTS.length,
    UPLOADED: STANDARD_DOCUMENTS.filter((d) => docByType.has(d.type)).length,
    MISSING: STANDARD_DOCUMENTS.filter((d) => !docByType.has(d.type)).length,
    VERIFIED: STANDARD_DOCUMENTS.filter(
      (d) => docByType.get(d.type)?.verification_status === 'TERVERIFIKASI'
    ).length,
  };

  const filteredStdDocs = STANDARD_DOCUMENTS.filter((docDef) => {
    const existing = docByType.get(docDef.type);
    if (docFilter === 'UPLOADED' && !existing) return false;
    if (docFilter === 'MISSING' && existing) return false;
    if (docFilter === 'VERIFIED' && existing?.verification_status !== 'TERVERIFIKASI') {
      return false;
    }
    const q = docSearch.trim().toLowerCase();
    if (!q) return true;
    return [
      docDef.label,
      docDef.description,
      existing?.file_name || '',
      existing?.document_number || '',
      docNumbers[docDef.type] || '',
    ]
      .join(' ')
      .toLowerCase()
      .includes(q);
  });

  const uploadDisabled = uploadingType !== null || !studentId;

  return (
    <div className="space-y-5 sm:space-y-6">
      {!studentId && (
        <div className="rounded-2xl bg-amber-50 border border-amber-200 p-4 text-xs text-amber-900 leading-relaxed">
          Data biodata siswa belum tersimpan. Silakan lengkapi dan klik{' '}
          <strong>Simpan Biodata Lengkap</strong> pada tab Biodata Lengkap terlebih dahulu agar
          dapat mengunggah scan dokumen.
        </div>
      )}

      <div className="space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5">
          <p className="text-xs font-semibold text-slate-600">
            Menampilkan {filteredStdDocs.length} dari {STANDARD_DOCUMENTS.length} dokumen standar
          </p>
          <div className="flex flex-wrap items-center gap-1.5">
            {FILTER_TABS.map((tabItem) => (
              <button
                key={tabItem.key}
                type="button"
                aria-pressed={docFilter === tabItem.key}
                onClick={() => setDocFilter(tabItem.key)}
                className={`px-3 py-1.5 min-h-[36px] rounded-xl text-[11px] font-semibold border transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40 ${
                  docFilter === tabItem.key
                    ? 'bg-slate-900 text-white border-slate-900'
                    : 'bg-white text-slate-600 border-slate-200 hover:border-emerald-300'
                }`}
              >
                {tabItem.label} ({counts[tabItem.key]})
              </button>
            ))}
          </div>
        </div>

        <div className="relative">
          <label htmlFor="siswa-doc-search" className="sr-only">
            Cari dokumen standar siswa
          </label>
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            id="siswa-doc-search"
            type="search"
            value={docSearch}
            onChange={(e) => setDocSearch(e.target.value)}
            placeholder="Cari nama dokumen, nomor dokumen, atau nama berkas..."
            className="w-full min-w-0 rounded-xl border border-slate-300 bg-white pl-8 pr-3 py-2 text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-600"
          />
        </div>
      </div>

      {filteredStdDocs.length === 0 ? (
        <div className="glass-card rounded-2xl p-8 text-center space-y-2">
          <p className="text-xs font-semibold text-slate-700">
            Tidak ada dokumen standar yang cocok dengan filter atau pencarian ini.
          </p>
          <button
            type="button"
            onClick={() => {
              setDocFilter('ALL');
              setDocSearch('');
            }}
            className="text-[11px] font-semibold text-emerald-700 hover:underline"
          >
            Reset filter &amp; pencarian
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {filteredStdDocs.map((docDef) => {
            const existing = docByType.get(docDef.type);
            const isUploading = uploadingType === docDef.type;
            const sizeLabel = formatFileSize(existing?.file_size);
            const docReview = getDocReview(docDef.type);

            return (
              <div
                key={docDef.type}
                id={`doc-card-${docDef.type}`}
                className={`glass-card rounded-2xl p-4 space-y-3 min-w-0 flex flex-col justify-between scroll-mt-24 ${getReviewBorderClass(docReview)}`}
              >
                <div className="space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <h3 className="font-bold text-slate-900 text-sm flex items-center gap-1.5 break-words">
                        {existing ? (
                          <FileCheck2 className="w-4 h-4 text-emerald-600 shrink-0" />
                        ) : (
                          <FileText className="w-4 h-4 text-slate-400 shrink-0" />
                        )}
                        <span className="min-w-0">{docDef.label}</span>
                      </h3>
                      <p className="text-[11px] text-slate-500 mt-0.5 leading-relaxed">
                        {docDef.description}
                      </p>
                    </div>
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-bold shrink-0 ${
                        existing
                          ? existing.verification_status === 'TERVERIFIKASI'
                            ? 'bg-emerald-100 text-emerald-700'
                            : existing.verification_status === 'DITOLAK'
                              ? 'bg-rose-100 text-rose-700'
                              : 'bg-blue-100 text-blue-700'
                          : 'bg-slate-100 text-slate-500'
                      }`}
                    >
                      {existing ? existing.verification_status : 'BELUM UPLOAD'}
                    </span>
                  </div>

                  {canManage && (
                    <div className="flex items-center gap-2">
                      <input
                        type="text"
                        maxLength={100}
                        disabled={uploadDisabled}
                        aria-label={`Nomor dokumen ${docDef.label}`}
                        placeholder="Nomor Dokumen (opsional)"
                        value={docNumbers[docDef.type] || ''}
                        onChange={(e) =>
                          setDocNumbers((prev) => ({
                            ...prev,
                            [docDef.type]: e.target.value,
                          }))
                        }
                        className="w-full min-w-0 px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs text-slate-900 disabled:bg-slate-100 disabled:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-600"
                      />
                    </div>
                  )}

                  {existing && (
                    <div className="space-y-1.5">
                      <div className="rounded-xl bg-slate-50 border border-slate-200 px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs min-w-0">
                        <div className="min-w-0 flex-1">
                          <p className="truncate font-medium text-slate-700">
                            {existing.file_name}
                          </p>
                          {sizeLabel && (
                            <p className="text-[10px] text-slate-400">{sizeLabel}</p>
                          )}
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => setPreviewDoc({ doc: existing, label: docDef.label })}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 min-h-[34px] rounded-lg bg-emerald-50 hover:bg-emerald-100 text-emerald-700 font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40"
                          >
                            <Eye className="w-3.5 h-3.5 shrink-0" />
                            <span>Pratinjau</span>
                          </button>
                          {canManage && (
                            <button
                              type="button"
                              aria-busy={deletingDocId === existing.id || undefined}
                              disabled={deletingDocId === existing.id}
                              onClick={() => void onDeleteDocument(existing)}
                              className="p-2 min-w-[34px] min-h-[34px] inline-flex items-center justify-center rounded-lg text-rose-600 hover:bg-rose-50 hover:text-rose-700 disabled:opacity-50 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500/40"
                              aria-label={`Hapus dokumen ${docDef.label}`}
                              title="Hapus Dokumen"
                            >
                              {deletingDocId === existing.id ? (
                                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                              ) : (
                                <Trash2 className="w-3.5 h-3.5" />
                              )}
                            </button>
                          )}
                        </div>
                      </div>
                      {existing.verification_notes && (
                        <p className="text-[11px] text-slate-600 bg-amber-50/70 border border-amber-200/80 rounded-lg px-2.5 py-1.5 break-words">
                          Catatan Verifikasi: {existing.verification_notes}
                        </p>
                      )}
                    </div>
                  )}

                  <FieldReviewControl
                    entityType="SISWA"
                    entityId={studentId}
                    targetKind="DOCUMENT_TYPE"
                    targetKey={docDef.type}
                    review={docReview}
                    canReview={canReview}
                    currentValue={existing?.file_name || null}
                    onChanged={() => onRefreshReviews?.()}
                    onReviewSaved={onReviewSaved}
                    onNotifyToast={onNotifyToast}
                  />
                </div>

                {canManage && (
                  <label
                    className={`inline-flex items-center justify-center gap-2 w-full min-h-[42px] py-2.5 px-3 rounded-xl border border-dashed border-emerald-400 bg-emerald-50/50 hover:bg-emerald-50 text-emerald-700 text-xs font-semibold transition focus-within:ring-2 focus-within:ring-emerald-500/40 ${
                      uploadDisabled ? 'opacity-60 cursor-not-allowed' : 'cursor-pointer'
                    }`}
                  >
                    {isUploading ? (
                      <>
                        <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                        <span>Mengunggah Scan...</span>
                      </>
                    ) : (
                      <>
                        <Upload className="w-3.5 h-3.5 shrink-0" />
                        <span className="truncate">
                          {existing
                            ? 'Ganti Scan Dokumen (JPG/PNG/PDF)'
                            : 'Upload Scan (JPG/PNG/PDF)'}
                        </span>
                      </>
                    )}
                    <input
                      type="file"
                      accept=".jpg,.jpeg,.png,.webp,.pdf,image/jpeg,image/png,image/webp,application/pdf"
                      disabled={uploadDisabled}
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        if (file) void onUploadDocument(docDef.type, file);
                        e.target.value = '';
                      }}
                      className="sr-only"
                    />
                  </label>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Dokumen Pendukung Lainnya */}
      <div
        id="doc-card-LAINNYA"
        className={`glass-card rounded-3xl p-4 sm:p-5 space-y-4 scroll-mt-24 ${getReviewBorderClass(getDocReview('LAINNYA'))}`}
      >
        <div className="space-y-0.5">
          <h3 className="text-sm font-bold text-slate-900">Dokumen Pendukung Lainnya</h3>
          <p className="text-[11px] text-slate-500">
            Unggah sertifikat prestasi, piagam, surat pindah, atau dokumen tambahan lainnya (maks. 5 MB).
          </p>
          <FieldReviewControl
            entityType="SISWA"
            entityId={studentId}
            targetKind="DOCUMENT_TYPE"
            targetKey="LAINNYA"
            review={getDocReview('LAINNYA')}
            canReview={canReview}
            currentValue={otherDocs.map((d) => d.file_name).join(', ') || null}
            onChanged={() => onRefreshReviews?.()}
            onReviewSaved={onReviewSaved}
            onNotifyToast={onNotifyToast}
          />
        </div>

        {canManage && (
          <div className="flex flex-col sm:flex-row gap-2">
            <input
              type="text"
              maxLength={150}
              disabled={uploadDisabled}
              aria-label="Nama dokumen pendukung lainnya"
              placeholder="Nama Dokumen (cth: Sertifikat Prestasi / Surat Pindah)"
              value={otherTitle}
              onChange={(e) => setOtherTitle(e.target.value)}
              className="flex-1 min-w-0 px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs text-slate-900 disabled:bg-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-600"
            />
            <label
              className={`inline-flex items-center justify-center gap-2 min-h-[42px] px-4 py-2.5 sm:py-2 rounded-xl bg-slate-900 text-white text-xs font-semibold transition shrink-0 focus-within:ring-2 focus-within:ring-emerald-500/40 ${
                uploadDisabled
                  ? 'opacity-60 cursor-not-allowed'
                  : 'cursor-pointer hover:bg-slate-800'
              }`}
            >
              {uploadingType === 'LAINNYA' ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
              ) : (
                <Upload className="w-3.5 h-3.5 shrink-0" />
              )}
              <span>
                {uploadingType === 'LAINNYA' ? 'Mengunggah...' : 'Upload Dokumen Lainnya'}
              </span>
              <input
                type="file"
                accept=".jpg,.jpeg,.png,.webp,.pdf,image/jpeg,image/png,image/webp,application/pdf"
                disabled={uploadDisabled}
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) void onUploadDocument('LAINNYA', file);
                  e.target.value = '';
                }}
                className="sr-only"
              />
            </label>
          </div>
        )}

        {otherDocs.length === 0 ? (
          <p className="text-xs text-slate-400 text-center py-4">
            Belum ada dokumen pendukung lainnya yang diunggah.
          </p>
        ) : (
          <div className="space-y-2">
            {otherDocs.map((d) => (
              <div
                key={d.id}
                className="rounded-xl border border-slate-200 bg-white px-3 py-2.5 space-y-1.5 text-xs min-w-0"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 min-w-0">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <p className="font-semibold text-slate-900 break-words">
                        {d.document_title || d.file_name}
                      </p>
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-bold shrink-0 ${
                          d.verification_status === 'TERVERIFIKASI'
                            ? 'bg-emerald-100 text-emerald-700'
                            : d.verification_status === 'DITOLAK'
                              ? 'bg-rose-100 text-rose-700'
                              : 'bg-blue-100 text-blue-700'
                        }`}
                      >
                        {d.verification_status}
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-400 truncate">
                      {d.file_name}
                      {d.file_size ? ` • ${formatFileSize(d.file_size)}` : ''}
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() =>
                        setPreviewDoc({
                          doc: d,
                          label: d.document_title || 'Dokumen Pendukung Lainnya',
                        })
                      }
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 min-h-[34px] rounded-lg bg-emerald-50 hover:bg-emerald-100 text-emerald-700 font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40"
                    >
                      <Eye className="w-3.5 h-3.5 shrink-0" />
                      <span>Pratinjau</span>
                    </button>
                    {canManage && (
                      <button
                        type="button"
                        aria-busy={deletingDocId === d.id || undefined}
                        disabled={deletingDocId === d.id}
                        onClick={() => void onDeleteDocument(d)}
                        className="p-2 min-w-[34px] min-h-[34px] inline-flex items-center justify-center rounded-lg text-rose-600 hover:bg-rose-50 hover:text-rose-700 disabled:opacity-50 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500/40"
                        aria-label={`Hapus dokumen ${d.document_title || d.file_name}`}
                        title="Hapus Dokumen"
                      >
                        {deletingDocId === d.id ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Trash2 className="w-3.5 h-3.5" />
                        )}
                      </button>
                    )}
                  </div>
                </div>
                {d.verification_notes && (
                  <p className="text-[11px] text-slate-600 bg-amber-50/70 border border-amber-200/80 rounded-lg px-2.5 py-1.5 break-words">
                    Catatan Verifikasi: {d.verification_notes}
                  </p>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Modal Pratinjau Scan Dokumen */}
      {previewDoc && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="modal-preview-doc-title"
          onMouseDown={(e) => {
            previewBackdropDownRef.current = e.target === e.currentTarget;
          }}
          onClick={(e) => {
            if (e.target === e.currentTarget && previewBackdropDownRef.current) {
              setPreviewDoc(null);
            }
            previewBackdropDownRef.current = false;
          }}
          className="fixed inset-0 z-50 bg-slate-900/65 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4"
        >
          <div
            ref={previewModalRef}
            className="bg-white rounded-3xl max-w-3xl w-full max-h-[90dvh] flex flex-col overflow-hidden shadow-2xl border border-slate-200"
          >
            <div className="flex items-start justify-between gap-3 border-b border-slate-200 px-5 py-4 shrink-0">
              <div className="space-y-0.5 min-w-0">
                <h3
                  id="modal-preview-doc-title"
                  className="text-sm sm:text-base font-bold text-slate-900 break-words"
                >
                  {previewDoc.label}
                </h3>
                <p className="text-[11px] text-slate-500 truncate">
                  {previewDoc.doc.file_name}
                  {previewDoc.doc.file_size ? ` • ${formatFileSize(previewDoc.doc.file_size)}` : ''}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPreviewDoc(null)}
                aria-label="Tutup pratinjau dokumen"
                className="p-2 min-w-[36px] min-h-[36px] inline-flex items-center justify-center rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-600 shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="overflow-y-auto p-4 bg-slate-100/80 flex-1 min-h-0 flex items-center justify-center">
              {(() => {
                const fileUrl = `/api/siswa/biodata-dokumen/file?id=${encodeURIComponent(previewDoc.doc.id)}`;
                const isPdf =
                  previewDoc.doc.mime_type === 'application/pdf' ||
                  previewDoc.doc.file_name.toLowerCase().endsWith('.pdf');
                if (isPdf) {
                  return (
                    <iframe
                      src={fileUrl}
                      title={`Pratinjau ${previewDoc.label}`}
                      className="w-full h-[60dvh] rounded-xl border border-slate-200 bg-white"
                    />
                  );
                }
                return (
                  /* eslint-disable-next-line @next/next/no-img-element */
                  <img
                    src={fileUrl}
                    alt={`Pratinjau ${previewDoc.label}`}
                    className="max-w-full max-h-[65dvh] rounded-xl object-contain shadow-sm bg-white"
                  />
                );
              })()}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 bg-slate-50/80 px-5 py-3.5 shrink-0">
              <span
                className={`px-2.5 py-1 rounded-full text-[10px] font-bold ${
                  previewDoc.doc.verification_status === 'TERVERIFIKASI'
                    ? 'bg-emerald-100 text-emerald-700'
                    : previewDoc.doc.verification_status === 'DITOLAK'
                      ? 'bg-rose-100 text-rose-700'
                      : 'bg-blue-100 text-blue-700'
                }`}
              >
                Status: {previewDoc.doc.verification_status}
              </span>
              <div className="flex items-center gap-2">
                <a
                  href={`/api/siswa/biodata-dokumen/file?id=${encodeURIComponent(previewDoc.doc.id)}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[38px] rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40"
                >
                  <span>Buka di Tab Baru</span>
                  <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                </a>
                <button
                  type="button"
                  onClick={() => setPreviewDoc(null)}
                  className="px-4 py-2 min-h-[38px] rounded-xl bg-slate-200/80 hover:bg-slate-200 text-slate-800 text-xs font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-400"
                >
                  Tutup
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
