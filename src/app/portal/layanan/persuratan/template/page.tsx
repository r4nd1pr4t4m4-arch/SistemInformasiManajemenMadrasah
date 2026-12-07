'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  FileText,
  Layers,
  Loader2,
  Plus,
  RefreshCw,
  Search,
  ShieldAlert,
  Trash2,
  X,
} from 'lucide-react';
import { PERMISSIONS } from '@/lib/auth/rbac';
import { useFocusTrap } from '@/lib/hooks/use-focus-trap';
import { usePortalSession } from '@/lib/hooks/use-portal-session';
import {
  EmptyState,
  ErrorState,
  LoadingState,
  NoSearchResultState,
  PermissionDeniedState,
  SessionExpiredModal,
} from '@/components/ui/state-views';

interface TemplateRow {
  id: string;
  name: string;
  category: string;
  classification_code: string | null;
  subject_template: string;
  body_template: string;
}

const TEMPLATE_PAGE_SIZE = 12;

const DYNAMIC_VARIABLES = [
  '{{nama_siswa}}',
  '{{nis}}',
  '{{nisn}}',
  '{{kelas}}',
  '{{nama_gtk}}',
  '{{nip}}',
  '{{tanggal}}',
] as const;

const CATEGORY_LABELS: Record<string, string> = {
  SURAT_KETERANGAN_AKTIF: 'Surat Keterangan Aktif',
  SURAT_UNDANGAN: 'Surat Undangan',
  SURAT_EDARAN: 'Surat Edaran',
  SURAT_TUGAS: 'Surat Tugas / SK',
  SURAT_REKOMENDASI: 'Surat Rekomendasi',
};

const INPUT_CLASS =
  'w-full min-w-0 min-h-[40px] rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-600 disabled:bg-slate-100 disabled:opacity-60';

function getTodayWibIso(): string {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Jakarta',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date());
  } catch {
    return new Date().toISOString().slice(0, 10);
  }
}

export default function PersuratanTemplatePage() {
  const { hasPermission } = usePortalSession();
  const canManage = hasPermission(PERMISSIONS.PERSURATAN_MANAGE);

  const [templates, setTemplates] = useState<TemplateRow[]>([]);
  const [classrooms, setClassrooms] = useState<Array<{ id: string; name: string }>>([]);
  const [loading, setLoading] = useState(true);
  const [hasLoadedOnce, setHasLoadedOnce] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [sessionExpired, setSessionExpired] = useState(false);
  const [accessDenied, setAccessDenied] = useState(false);
  const [submittingAction, setSubmittingAction] = useState<'CREATE' | 'MERGE' | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [confirmDeleteTpl, setConfirmDeleteTpl] = useState<TemplateRow | null>(null);
  const [toast, setToast] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [page, setPage] = useState(1);

  const [tplForm, setTplForm] = useState({
    name: '',
    category: 'SURAT_KETERANGAN_AKTIF',
    classification_code: 'PP.00.6',
    subject_template: 'Surat Keterangan Siswa Aktif — {{nama_siswa}}',
    body_template:
      'Menerangkan bahwa {{nama_siswa}} (NIS: {{nis}}, Kelas: {{kelas}}) adalah peserta didik aktif pada tanggal {{tanggal}}.',
  });

  const [mergeForm, setMergeForm] = useState(() => ({
    template_id: '',
    target_type: 'CLASSROOM_STUDENTS' as 'CLASSROOM_STUDENTS' | 'ALL_GTK',
    classroom_id: '',
    letter_date: getTodayWibIso(),
    number_prefix: 'MM',
  }));

  const abortRef = useRef<AbortController | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const deleteModalRef = useRef<HTMLDivElement | null>(null);

  const isDeleteModalOpen = Boolean(canManage && confirmDeleteTpl);
  useFocusTrap(deleteModalRef, isDeleteModalOpen);

  const showToast = useCallback((text: string, type: 'ok' | 'err' = 'ok') => {
    setToast({ type, text });
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), 5000);
  }, []);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
      abortRef.current?.abort();
    };
  }, []);

  const loadData = useCallback(async () => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setLoading(true);
    setLoadError(null);
    try {
      const res = await fetch('/api/layanan/persuratan/templates', {
        cache: 'no-store',
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      if (res.status === 401) {
        setSessionExpired(true);
        return;
      }
      if (res.status === 403) {
        setAccessDenied(true);
        return;
      }
      const data = await res.json().catch(() => ({}));
      if (controller.signal.aborted) return;

      if (!res.ok) {
        setLoadError(data.error || 'Gagal memuat daftar template surat.');
      } else {
        setAccessDenied(false);
        setHasLoadedOnce(true);
        setTemplates(Array.isArray(data.templates) ? data.templates : []);
        setClassrooms(Array.isArray(data.classrooms) ? data.classrooms : []);
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      if (err instanceof Error && err.name === 'AbortError') return;
      if (!controller.signal.aborted) {
        setLoadError('Tidak dapat terhubung ke server. Periksa koneksi jaringan Anda.');
      }
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadData();
    }, 0);
    return () => {
      window.clearTimeout(timer);
      abortRef.current?.abort();
    };
  }, [loadData]);

  useEffect(() => {
    if (!isDeleteModalOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !deletingId) setConfirmDeleteTpl(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isDeleteModalOpen, deletingId]);

  const filteredTemplates = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return templates;
    return templates.filter((t) => {
      const hay = `${t.name} ${t.category} ${t.classification_code || ''} ${t.subject_template} ${t.body_template}`.toLowerCase();
      return hay.includes(q);
    });
  }, [templates, searchQuery]);

  const totalPages = Math.max(1, Math.ceil(filteredTemplates.length / TEMPLATE_PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const paginatedTemplates = useMemo(() => {
    const start = (safePage - 1) * TEMPLATE_PAGE_SIZE;
    return filteredTemplates.slice(start, start + TEMPLATE_PAGE_SIZE);
  }, [filteredTemplates, safePage]);

  async function handleCreateTemplate(e: FormEvent) {
    e.preventDefault();
    if (!canManage || submittingAction) return;
    if (tplForm.name.trim().length < 3) {
      showToast('Nama template minimal 3 karakter.', 'err');
      return;
    }
    if (tplForm.subject_template.trim().length < 3) {
      showToast('Template perihal minimal 3 karakter.', 'err');
      return;
    }
    if (tplForm.body_template.trim().length < 10) {
      showToast('Isi naskah template minimal 10 karakter.', 'err');
      return;
    }
    setSubmittingAction('CREATE');
    try {
      const res = await fetch('/api/layanan/persuratan/templates', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'CREATE_TEMPLATE', ...tplForm }),
      });
      if (res.status === 401) {
        setSessionExpired(true);
        return;
      }
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        showToast(data.error || 'Gagal menyimpan template.', 'err');
      } else {
        showToast('Template surat kustom berhasil disimpan.');
        setTplForm((p) => ({ ...p, name: '' }));
        await loadData();
      }
    } catch {
      showToast('Terjadi kesalahan jaringan saat menyimpan template.', 'err');
    } finally {
      setSubmittingAction(null);
    }
  }

  async function handleMailMerge(e: FormEvent) {
    e.preventDefault();
    if (!canManage || submittingAction) return;
    if (!mergeForm.template_id) {
      showToast('Pilih template surat terlebih dahulu.', 'err');
      return;
    }
    if (mergeForm.target_type === 'CLASSROOM_STUDENTS' && !mergeForm.classroom_id) {
      showToast('Pilih rombel target untuk Mail Merge siswa.', 'err');
      return;
    }
    if (mergeForm.number_prefix.trim().length < 2) {
      showToast('Prefix nomor surat minimal 2 karakter.', 'err');
      return;
    }
    setSubmittingAction('MERGE');
    try {
      const res = await fetch('/api/layanan/persuratan/templates', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'MAIL_MERGE_BATCH',
          ...mergeForm,
          classroom_id:
            mergeForm.target_type === 'CLASSROOM_STUDENTS' ? mergeForm.classroom_id || null : null,
          number_prefix: mergeForm.number_prefix.trim().toUpperCase(),
        }),
      });
      if (res.status === 401) {
        setSessionExpired(true);
        return;
      }
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        showToast(data.error || 'Gagal menjalankan Mail Merge.', 'err');
      } else {
        showToast(
          `Berhasil menerbitkan ${data.generatedCount} surat massal ke Buku Agenda Persuratan!`
        );
      }
    } catch {
      showToast('Terjadi kesalahan jaringan saat menjalankan Mail Merge.', 'err');
    } finally {
      setSubmittingAction(null);
    }
  }

  async function handleConfirmDeleteTpl() {
    if (!canManage || !confirmDeleteTpl || deletingId) return;
    const deletedId = confirmDeleteTpl.id;
    const deletedName = confirmDeleteTpl.name;
    setDeletingId(deletedId);
    try {
      const res = await fetch(
        `/api/layanan/persuratan/templates?id=${encodeURIComponent(deletedId)}`,
        { method: 'DELETE' }
      );
      if (res.status === 401) {
        setSessionExpired(true);
        return;
      }
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        showToast(data.error || 'Gagal menghapus template surat.', 'err');
        return;
      }
      if (mergeForm.template_id === deletedId) {
        setMergeForm((prev) => ({ ...prev, template_id: '' }));
      }
      showToast(`Template "${deletedName}" berhasil dihapus.`);
      setConfirmDeleteTpl(null);
      await loadData();
    } catch {
      showToast('Terjadi kesalahan jaringan saat menghapus template.', 'err');
    } finally {
      setDeletingId(null);
    }
  }

  if (accessDenied) {
    return (
      <>
        <PermissionDeniedState
          title="Akses Template Persuratan Dibatasi"
          description="Peran akun Anda tidak memiliki izin untuk melihat halaman Template & Mail Merge Persuratan."
        />
        <SessionExpiredModal
          open={sessionExpired}
          loginHref="/login?next=/portal/layanan/persuratan/template"
        />
      </>
    );
  }

  if (loading && !hasLoadedOnce) {
    return (
      <>
        <LoadingState title="Memuat template surat & daftar rombel..." />
        <SessionExpiredModal
          open={sessionExpired}
          loginHref="/login?next=/portal/layanan/persuratan/template"
        />
      </>
    );
  }

  if (loadError && !hasLoadedOnce) {
    return (
      <>
        <ErrorState
          title="Gagal Memuat Template Persuratan"
          message={loadError}
          onRetry={() => void loadData()}
        />
        <SessionExpiredModal
          open={sessionExpired}
          loginHref="/login?next=/portal/layanan/persuratan/template"
        />
      </>
    );
  }

  return (
    <div className="max-w-6xl mx-auto space-y-6 min-w-0">
      {!canManage && (
        <div className="rounded-2xl bg-amber-50 border border-amber-200 px-4 py-3 text-xs text-amber-900 flex items-center gap-2">
          <ShieldAlert className="w-4 h-4 text-amber-700 shrink-0" />
          <span>
            Mode Lihat Saja: Anda dapat meninjau daftar template surat tersimpan, namun hanya Staf
            TU / Operator / Superadmin yang dapat membuat, menghapus, atau menjalankan Mail Merge.
          </span>
        </div>
      )}

      {toast && (
        <div
          role={toast.type === 'err' ? 'alert' : 'status'}
          aria-live="polite"
          className={`p-3.5 rounded-2xl border text-xs font-medium flex items-center justify-between gap-2 ${
            toast.type === 'ok'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
              : 'bg-rose-50 border-rose-200 text-rose-900'
          }`}
        >
          <div className="flex items-center gap-2 min-w-0">
            {toast.type === 'ok' ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            ) : (
              <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
            )}
            <span className="break-words">{toast.text}</span>
          </div>
          <button
            type="button"
            onClick={() => setToast(null)}
            aria-label="Tutup notifikasi"
            className="min-h-[32px] min-w-[32px] inline-flex items-center justify-center rounded-lg hover:bg-black/5 shrink-0 transition"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {loadError && (
        <div
          role="alert"
          className="p-4 rounded-2xl border border-rose-200 bg-rose-50 text-rose-900 text-xs flex flex-wrap items-center justify-between gap-3"
        >
          <div className="flex items-center gap-2 min-w-0">
            <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
            <span className="break-words">{loadError}</span>
          </div>
          <button
            type="button"
            onClick={() => void loadData()}
            className="min-h-[34px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-semibold shrink-0 transition"
          >
            <RefreshCw className="w-3.5 h-3.5" /> Coba Lagi
          </button>
        </div>
      )}

      {canManage && (
        <div className="grid lg:grid-cols-2 gap-6 min-w-0">
          {/* Template Builder */}
          <form
            onSubmit={handleCreateTemplate}
            noValidate
            className="glass-card rounded-3xl p-5 sm:p-6 space-y-3.5 text-xs min-w-0"
          >
            <h1 className="text-base font-extrabold text-slate-900 flex items-center gap-2">
              <FileText className="w-5 h-5 text-emerald-700 shrink-0" />
              <span>Custom Template Builder Surat</span>
            </h1>

            <div className="space-y-1.5">
              <p className="text-[11px] text-slate-500">
                Klik variabel dinamis di bawah untuk menyisipkan ke isi naskah:
              </p>
              <div className="flex flex-wrap gap-1.5">
                {DYNAMIC_VARIABLES.map((v) => (
                  <button
                    key={v}
                    type="button"
                    disabled={Boolean(submittingAction)}
                    onClick={() =>
                      setTplForm((prev) => ({
                        ...prev,
                        body_template: prev.body_template
                          ? `${prev.body_template} ${v}`
                          : v,
                      }))
                    }
                    className="px-2 py-1 rounded-lg bg-slate-100 hover:bg-emerald-50 hover:text-emerald-800 border border-slate-200 font-mono text-[11px] text-slate-700 transition disabled:opacity-50"
                  >
                    {v}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label htmlFor="tpl-name" className="block text-[11px] font-semibold text-slate-700 mb-1">
                Nama Template
              </label>
              <input
                id="tpl-name"
                required
                disabled={Boolean(submittingAction)}
                value={tplForm.name}
                onChange={(e) => setTplForm({ ...tplForm, name: e.target.value })}
                placeholder="mis. Surat Undangan Rapat Wali Murid"
                className={INPUT_CLASS}
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label
                  htmlFor="tpl-category"
                  className="block text-[11px] font-semibold text-slate-700 mb-1"
                >
                  Kategori Surat
                </label>
                <select
                  id="tpl-category"
                  disabled={Boolean(submittingAction)}
                  value={tplForm.category}
                  onChange={(e) => setTplForm({ ...tplForm, category: e.target.value })}
                  className={INPUT_CLASS}
                >
                  {Object.entries(CATEGORY_LABELS).map(([val, label]) => (
                    <option key={val} value={val}>
                      {label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label
                  htmlFor="tpl-class-code"
                  className="block text-[11px] font-semibold text-slate-700 mb-1"
                >
                  Kode Klasifikasi
                </label>
                <input
                  id="tpl-class-code"
                  disabled={Boolean(submittingAction)}
                  value={tplForm.classification_code}
                  onChange={(e) =>
                    setTplForm({ ...tplForm, classification_code: e.target.value })
                  }
                  placeholder="mis. PP.00.6"
                  className={`${INPUT_CLASS} font-mono`}
                />
              </div>
            </div>

            <div>
              <label
                htmlFor="tpl-subject"
                className="block text-[11px] font-semibold text-slate-700 mb-1"
              >
                Template Perihal / Subjek
              </label>
              <input
                id="tpl-subject"
                required
                disabled={Boolean(submittingAction)}
                value={tplForm.subject_template}
                onChange={(e) => setTplForm({ ...tplForm, subject_template: e.target.value })}
                placeholder="Template Perihal / Subjek *"
                className={INPUT_CLASS}
              />
            </div>

            <div>
              <label
                htmlFor="tpl-body"
                className="block text-[11px] font-semibold text-slate-700 mb-1"
              >
                Isi Naskah Template
              </label>
              <textarea
                id="tpl-body"
                required
                rows={4}
                disabled={Boolean(submittingAction)}
                value={tplForm.body_template}
                onChange={(e) => setTplForm({ ...tplForm, body_template: e.target.value })}
                placeholder="Isi naskah template..."
                className={INPUT_CLASS}
              />
            </div>

            <button
              type="submit"
              disabled={Boolean(submittingAction)}
              className="w-full sm:w-auto min-h-[42px] inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white font-semibold transition"
            >
              {submittingAction === 'CREATE' ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Plus className="w-3.5 h-3.5" />
              )}
              <span>Simpan Template</span>
            </button>
          </form>

          {/* Mail Merge Massal */}
          <form
            onSubmit={handleMailMerge}
            noValidate
            className="glass-card rounded-3xl p-5 sm:p-6 space-y-3.5 text-xs min-w-0"
          >
            <h2 className="text-base font-extrabold text-slate-900 flex items-center gap-2">
              <Layers className="w-5 h-5 text-emerald-700 shrink-0" />
              <span>Penerbitan Surat Massal (Mail Merge)</span>
            </h2>
            <p className="text-slate-500">
              Terbitkan surat keluar secara otomatis untuk seluruh siswa dalam 1 rombel atau
              seluruh GTK aktif sekaligus.
            </p>

            <div>
              <label
                htmlFor="merge-template"
                className="block text-[11px] font-semibold text-slate-700 mb-1"
              >
                Template Surat
              </label>
              <select
                id="merge-template"
                required
                disabled={Boolean(submittingAction)}
                value={mergeForm.template_id}
                onChange={(e) => setMergeForm({ ...mergeForm, template_id: e.target.value })}
                className={INPUT_CLASS}
              >
                <option value="">-- Pilih Template Surat --</option>
                {templates.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name} ({CATEGORY_LABELS[t.category] || t.category})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label
                htmlFor="merge-target-type"
                className="block text-[11px] font-semibold text-slate-700 mb-1"
              >
                Target Penerima
              </label>
              <select
                id="merge-target-type"
                disabled={Boolean(submittingAction)}
                value={mergeForm.target_type}
                onChange={(e) => {
                  const nextType = e.target.value as 'CLASSROOM_STUDENTS' | 'ALL_GTK';
                  setMergeForm({
                    ...mergeForm,
                    target_type: nextType,
                    classroom_id: nextType === 'ALL_GTK' ? '' : mergeForm.classroom_id,
                  });
                }}
                className={INPUT_CLASS}
              >
                <option value="CLASSROOM_STUDENTS">Siswa pada 1 Rombel</option>
                <option value="ALL_GTK">Seluruh GTK Aktif</option>
              </select>
            </div>

            {mergeForm.target_type === 'CLASSROOM_STUDENTS' && (
              <div>
                <label
                  htmlFor="merge-classroom"
                  className="block text-[11px] font-semibold text-slate-700 mb-1"
                >
                  Rombel Target
                </label>
                <select
                  id="merge-classroom"
                  required
                  disabled={Boolean(submittingAction)}
                  value={mergeForm.classroom_id}
                  onChange={(e) => setMergeForm({ ...mergeForm, classroom_id: e.target.value })}
                  className={INPUT_CLASS}
                >
                  <option value="">-- Pilih Rombel Target --</option>
                  {classrooms.map((c) => (
                    <option key={c.id} value={c.id}>
                      Kelas {c.name}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label
                  htmlFor="merge-date"
                  className="block text-[11px] font-semibold text-slate-700 mb-1"
                >
                  Tanggal Surat
                </label>
                <input
                  id="merge-date"
                  type="date"
                  required
                  disabled={Boolean(submittingAction)}
                  value={mergeForm.letter_date}
                  onChange={(e) => setMergeForm({ ...mergeForm, letter_date: e.target.value })}
                  className={`${INPUT_CLASS} font-mono`}
                />
              </div>
              <div>
                <label
                  htmlFor="merge-prefix"
                  className="block text-[11px] font-semibold text-slate-700 mb-1"
                >
                  Prefix Nomor Surat
                </label>
                <input
                  id="merge-prefix"
                  required
                  disabled={Boolean(submittingAction)}
                  value={mergeForm.number_prefix}
                  onChange={(e) => setMergeForm({ ...mergeForm, number_prefix: e.target.value })}
                  placeholder="mis. SKA"
                  className={`${INPUT_CLASS} font-mono uppercase`}
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={Boolean(submittingAction) || templates.length === 0}
              className="w-full sm:w-auto min-h-[42px] inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-slate-900 hover:bg-emerald-700 disabled:opacity-50 text-white font-semibold transition"
            >
              {submittingAction === 'MERGE' ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Layers className="w-3.5 h-3.5" />
              )}
              <span>Terbitkan Surat Massal</span>
            </button>
          </form>
        </div>
      )}

      <div className="glass-card rounded-3xl p-5 sm:p-6 space-y-4 text-xs min-w-0">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <h3 className="text-sm font-bold text-slate-900 tabular-nums">
            Daftar Template Tersimpan ({filteredTemplates.length})
          </h3>
          <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
            <div className="relative flex-1 sm:flex-none min-w-[180px] sm:w-60">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                aria-label="Cari template surat"
                value={searchQuery}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                  setPage(1);
                }}
                placeholder="Cari nama, kategori, perihal..."
                className="w-full min-h-[36px] rounded-xl border border-slate-300 bg-white pl-8 pr-8 py-1.5 text-xs focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-600"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => {
                    setSearchQuery('');
                    setPage(1);
                  }}
                  aria-label="Hapus pencarian template"
                  className="absolute right-1.5 top-1/2 -translate-y-1/2 p-1 rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-100 transition"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
            <button
              type="button"
              disabled={loading || Boolean(submittingAction)}
              onClick={() => void loadData()}
              className="min-h-[36px] inline-flex items-center gap-1 px-3 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-50 font-semibold text-slate-700 transition shrink-0"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>Segarkan</span>
            </button>
          </div>
        </div>

        <div className="space-y-2.5">
          {filteredTemplates.length === 0 ? (
            templates.length === 0 ? (
              <EmptyState
                icon={<FileText className="w-6 h-6" />}
                title="Belum ada template surat tersimpan"
                description="Buat template surat kustom pada formulir di atas untuk memudahkan penerbitan surat massal."
              />
            ) : (
              <NoSearchResultState
                query={searchQuery}
                onReset={() => {
                  setSearchQuery('');
                  setPage(1);
                }}
              />
            )
          ) : (
            <>
              {paginatedTemplates.map((t) => (
                <div
                  key={t.id}
                  className="modular-card rounded-2xl p-4 flex items-start justify-between gap-3 border border-slate-200/80 min-w-0"
                >
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <p className="font-bold text-slate-900 break-words">{t.name}</p>
                      <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 text-[10px] font-semibold">
                        {CATEGORY_LABELS[t.category] || t.category}
                      </span>
                      {t.classification_code && (
                        <span className="px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-800 font-mono text-[10px] font-semibold">
                          {t.classification_code}
                        </span>
                      )}
                    </div>
                    <p className="text-emerald-700 font-semibold break-words">
                      {t.subject_template}
                    </p>
                    <p className="text-slate-600 line-clamp-2 break-words">{t.body_template}</p>
                  </div>
                  {canManage && (
                    <button
                      type="button"
                      disabled={Boolean(deletingId) || Boolean(submittingAction)}
                      onClick={() => setConfirmDeleteTpl(t)}
                      aria-label={`Hapus template ${t.name}`}
                      className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-lg text-rose-600 hover:bg-rose-50 disabled:opacity-40 shrink-0 transition"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              ))}

              {totalPages > 1 && (
                <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100 text-xs">
                  <p className="text-[11px] text-slate-500 tabular-nums">
                    Halaman <span className="font-semibold text-slate-800">{safePage}</span> dari{' '}
                    <span className="font-semibold text-slate-800">{totalPages}</span> (
                    {filteredTemplates.length} template)
                  </p>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={safePage <= 1}
                      onClick={() => setPage((p) => Math.max(1, p - 1))}
                      className="min-h-[34px] inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-[11px] font-semibold transition disabled:opacity-50"
                    >
                      <ChevronLeft className="w-3.5 h-3.5" />
                      <span>Sebelumnya</span>
                    </button>
                    <button
                      type="button"
                      disabled={safePage >= totalPages}
                      onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                      className="min-h-[34px] inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-[11px] font-semibold transition disabled:opacity-50"
                    >
                      <span>Berikutnya</span>
                      <ChevronRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      </div>

      {/* Modal Konfirmasi Hapus Template */}
      {isDeleteModalOpen && confirmDeleteTpl && (
        <div
          role="alertdialog"
          aria-modal="true"
          aria-labelledby="tpl-delete-modal-title"
          aria-describedby="tpl-delete-modal-desc"
          onClick={(e) => {
            if (e.target === e.currentTarget && !deletingId) setConfirmDeleteTpl(null);
          }}
          className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 overflow-y-auto overscroll-contain"
        >
          <div
            ref={deleteModalRef}
            className="bg-white rounded-3xl max-w-md w-full max-h-[90dvh] overflow-y-auto shadow-2xl border border-slate-200 p-5 sm:p-6 space-y-4 my-auto"
          >
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-2xl bg-rose-100 text-rose-600 flex items-center justify-center shrink-0">
                <Trash2 className="w-5 h-5" />
              </div>
              <div className="space-y-1 min-w-0">
                <h2 id="tpl-delete-modal-title" className="text-base font-bold text-slate-900">
                  Hapus Template Surat?
                </h2>
                <p
                  id="tpl-delete-modal-desc"
                  className="text-xs text-slate-600 leading-relaxed break-words"
                >
                  Anda akan menghapus template{' '}
                  <strong className="text-slate-900">{confirmDeleteTpl.name}</strong>. Tindakan ini
                  permanen dan tercatat di Audit Log.
                </p>
              </div>
            </div>
            <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2 pt-3 border-t border-slate-100">
              <button
                type="button"
                disabled={Boolean(deletingId)}
                onClick={() => setConfirmDeleteTpl(null)}
                className="min-h-[44px] sm:min-h-[38px] px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold transition disabled:opacity-40"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={Boolean(deletingId)}
                onClick={() => void handleConfirmDeleteTpl()}
                className="min-h-[44px] sm:min-h-[38px] inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold transition disabled:opacity-50"
              >
                {deletingId ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Trash2 className="w-3.5 h-3.5" />
                )}
                <span>Ya, Hapus</span>
              </button>
            </div>
          </div>
        </div>
      )}

      <SessionExpiredModal
        open={sessionExpired}
        loginHref="/login?next=/portal/layanan/persuratan/template"
      />
    </div>
  );
}
