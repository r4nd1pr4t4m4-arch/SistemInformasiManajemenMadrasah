'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useToast } from '@/components/providers/toast-provider';
import {
  AlertTriangle,
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  Download,
  Eye,
  History,
  KeyRound,
  Loader2,
  Lock,
  LogIn,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  Settings,
  Smartphone,
  Sparkles,
  Trash2,
  Upload,
} from 'lucide-react';
import { CBT_EXAM_APP_MAX_APK_BYTES } from '@/lib/cbt/exam-app-guard';
import type { CbtAdminLogRow, CbtAiProvider, CbtConfigRow } from '@/lib/cbt/types';
import {
  clearPortalSessionCache,
  usePortalSession,
} from '@/lib/hooks/use-portal-session';
import { PERMISSIONS } from '@/lib/auth/rbac';
import {
  CBT_AUDIT_ACTION_OPTIONS,
  DEFAULT_CBT_CONFIG_FORM,
  escapeCsvCellSafe,
  mapConfigRowToFormState,
  validateCbtConfigFormInput,
  type CbtConfigFormState,
  type CbtCryptoStatus,
} from '@/lib/cbt/pengaturan-helpers';
import {
  ConfirmClearAiKeyModal,
  LogDetailModal,
} from '@/components/portal/cbt/pengaturan-modals';
import {
  NoSearchResultState,
  PermissionDeniedState,
} from '@/components/ui/state-views';

function isAbortError(err: unknown): boolean {
  return err instanceof DOMException && err.name === 'AbortError';
}

export default function CbtSettingsAndLogsPage() {
  const { user, loading: sessionLoading, hasPermission } = usePortalSession();
  const canViewPage = hasPermission(PERMISSIONS.CBT_DASHBOARD_VIEW);
  const canManageConfig = hasPermission(PERMISSIONS.CBT_CONFIG_MANAGE);

  const [authState, setAuthState] = useState<'OK' | 'UNAUTHENTICATED' | 'FORBIDDEN'>('OK');
  const [activeTab, setActiveTab] = useState<'CONFIG' | 'LOGS'>('CONFIG');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [configured, setConfigured] = useState(true);
  const [serverCanEditConfig, setServerCanEditConfig] = useState(false);
  const [r2Configured, setR2Configured] = useState(false);
  const [cryptoStatus, setCryptoStatus] = useState<CbtCryptoStatus | null>(null);
  const [apkUploading, setApkUploading] = useState(false);
  const [apkUploadProgress, setApkUploadProgress] = useState(0);
  const [apkDeleting, setApkDeleting] = useState(false);
  const apkInputRef = useRef<HTMLInputElement | null>(null);
  const globalToast = useToast();
  const setStatusMsg = useCallback(
    (next: { type: 'ok' | 'err' | 'warn'; text: string } | null) => {
      if (!next) return;
      if (next.type === 'err') {
        globalToast.error(next.text);
      } else if (next.type === 'warn') {
        globalToast.warning(next.text);
      } else {
        globalToast.success(next.text);
      }
    },
    [globalToast]
  );

  // Config state
  const [form, setForm] = useState<CbtConfigFormState>(DEFAULT_CBT_CONFIG_FORM);
  const [savedForm, setSavedForm] = useState<CbtConfigFormState>(DEFAULT_CBT_CONFIG_FORM);
  const [hasAiApiKey, setHasAiApiKey] = useState(false);
  const [confirmClearOpen, setConfirmClearOpen] = useState(false);

  // Logs state
  const [logs, setLogs] = useState<CbtAdminLogRow[]>([]);
  const [logsTotal, setLogsTotal] = useState(0);
  const [logsPage, setLogsPage] = useState(1);
  const [logsPageSize, setLogsPageSize] = useState(25);
  const [logsSearch, setLogsSearch] = useState('');
  const [debouncedLogsSearch, setDebouncedLogsSearch] = useState('');
  const [logsAction, setLogsAction] = useState('');
  const [logsLoading, setLogsLoading] = useState(false);
  const [logsError, setLogsError] = useState<string | null>(null);
  const [selectedLog, setSelectedLog] = useState<CbtAdminLogRow | null>(null);

  const consumedUrlTabRef = useRef(false);
  const submittingRef = useRef(false);
  const configAbortRef = useRef<AbortController | null>(null);
  const logsAbortRef = useRef<AbortController | null>(null);
  const configReqIdRef = useRef(0);
  const logsReqIdRef = useRef(0);

  const effectiveCanEdit = canManageConfig && serverCanEditConfig;

  const isDirty = useMemo(
    () => JSON.stringify(form) !== JSON.stringify(savedForm),
    [form, savedForm]
  );

  const handleApiAuthError = useCallback(
    (status: number, context: 'READ' | 'WRITE'): boolean => {
      if (status === 401) {
        clearPortalSessionCache();
        setAuthState('UNAUTHENTICATED');
        setLogs([]);
        setSelectedLog(null);
        setConfirmClearOpen(false);
        return true;
      }
      if (status === 403) {
        if (context === 'WRITE') {
          setServerCanEditConfig(false);
          setConfirmClearOpen(false);
          setStatusMsg({
            type: 'err',
            text: 'Anda tidak memiliki izin mengubah konfigurasi sistem CBT.',
          });
        } else {
          setAuthState('FORBIDDEN');
          setLogs([]);
          setSelectedLog(null);
          setConfirmClearOpen(false);
        }
        return true;
      }
      return false;
    },
    [setSelectedLog, setConfirmClearOpen, setStatusMsg]
  );

  const loadConfig = useCallback(async () => {
    if (!canViewPage) return;
    configAbortRef.current?.abort();
    const controller = new AbortController();
    configAbortRef.current = controller;
    const reqId = ++configReqIdRef.current;

    setLoading(true);
    try {
      const res = await fetch('/api/cbt/config', {
        cache: 'no-store',
        signal: controller.signal,
      });
      if (handleApiAuthError(res.status, 'READ')) return;

      const json = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        configured?: boolean;
        canEditConfig?: boolean;
        r2Configured?: boolean;
        crypto?: CbtCryptoStatus;
        message?: string;
        error?: string;
        config?: CbtConfigRow | null;
      };
      if (reqId !== configReqIdRef.current) return;

      if (!res.ok) {
        setStatusMsg({
          type: 'err',
          text: json.error || json.message || 'Gagal memuat konfigurasi CBT.',
        });
        return;
      }

      setServerCanEditConfig(Boolean(json.canEditConfig));
      setR2Configured(Boolean(json.r2Configured));
      setCryptoStatus(json.crypto ?? null);

      if (json.configured === false) {
        setConfigured(false);
        setStatusMsg({ type: 'err', text: json.message || 'DB-3 CBT belum dikonfigurasi.' });
      } else {
        setConfigured(true);
        if (json.config) {
          const mapped = mapConfigRowToFormState(json.config);
          setForm(mapped);
          setSavedForm(mapped);
          setHasAiApiKey(Boolean(json.config.has_ai_api_key));
        }
      }
    } catch (err) {
      if (isAbortError(err)) return;
      if (reqId === configReqIdRef.current) {
        setStatusMsg({ type: 'err', text: 'Koneksi jaringan bermasalah saat memuat konfigurasi CBT.' });
      }
    } finally {
      if (reqId === configReqIdRef.current) {
        setLoading(false);
      }
    }
  }, [canViewPage, handleApiAuthError, setStatusMsg]);

  const loadLogs = useCallback(async () => {
    if (!canViewPage) return;
    logsAbortRef.current?.abort();
    const controller = new AbortController();
    logsAbortRef.current = controller;
    const reqId = ++logsReqIdRef.current;

    setLogsLoading(true);
    setLogsError(null);
    try {
      const params = new URLSearchParams({
        page: String(logsPage),
        pageSize: String(logsPageSize),
      });
      if (debouncedLogsSearch.trim()) params.set('search', debouncedLogsSearch.trim());
      if (logsAction) params.set('action', logsAction);

      const res = await fetch(`/api/cbt/logs?${params.toString()}`, {
        cache: 'no-store',
        signal: controller.signal,
      });
      if (handleApiAuthError(res.status, 'READ')) return;

      const json = (await res.json().catch(() => ({}))) as {
        configured?: boolean;
        logs?: CbtAdminLogRow[];
        total?: number;
        message?: string;
        error?: string;
      };
      if (reqId !== logsReqIdRef.current) return;

      if (!res.ok) {
        setLogsError(json.error || json.message || 'Gagal memuat log aktivitas CBT.');
        return;
      }

      if (json.configured === false) {
        setConfigured(false);
        setLogs([]);
        setLogsTotal(0);
        setLogsError(json.message || 'DB-3 CBT belum dikonfigurasi.');
      } else {
        setLogs(json.logs || []);
        setLogsTotal(json.total ?? 0);
      }
    } catch (err) {
      if (isAbortError(err)) return;
      if (reqId === logsReqIdRef.current) {
        setLogsError('Koneksi jaringan bermasalah saat memuat log aktivitas CBT.');
      }
    } finally {
      if (reqId === logsReqIdRef.current) {
        setLogsLoading(false);
      }
    }
  }, [canViewPage, logsPage, logsPageSize, debouncedLogsSearch, logsAction, handleApiAuthError]);

  useEffect(() => {
    return () => {
      configAbortRef.current?.abort();
      logsAbortRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    if (sessionLoading || !user || !canViewPage) return;
    const id = window.setTimeout(() => {
      if (!consumedUrlTabRef.current) {
        consumedUrlTabRef.current = true;
        const params = new URLSearchParams(window.location.search);
        if (params.get('tab') === 'logs') {
          setActiveTab('LOGS');
        }
      }
      void loadConfig();
    }, 0);
    return () => window.clearTimeout(id);
  }, [sessionLoading, user, canViewPage, loadConfig]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedLogsSearch(logsSearch);
    }, 300);
    return () => window.clearTimeout(timer);
  }, [logsSearch]);

  useEffect(() => {
    if (sessionLoading || !user || !canViewPage || activeTab !== 'LOGS') return;
    const id = window.setTimeout(() => {
      void loadLogs();
    }, 0);
    return () => window.clearTimeout(id);
  }, [sessionLoading, user, canViewPage, activeTab, loadLogs]);

  function updateForm(patch: Partial<CbtConfigFormState>) {
    setForm((prev) => ({ ...prev, ...patch }));
  }

  function handleResetForm() {
    setForm(savedForm);
    setStatusMsg(null);
  }

  async function handleApkFileSelected(file: File | null) {
    if (!file || !effectiveCanEdit || apkUploading) return;
    if (!file.name.toLowerCase().endsWith('.apk')) {
      setStatusMsg({ type: 'err', text: 'File yang dipilih harus berformat .apk.' });
      return;
    }
    if (file.size <= 0 || file.size > CBT_EXAM_APP_MAX_APK_BYTES) {
      setStatusMsg({
        type: 'err',
        text: 'Ukuran file APK melebihi batas maksimal 100 MB.',
      });
      return;
    }

    setApkUploading(true);
    setApkUploadProgress(0);
    setStatusMsg(null);

    try {
      const presignRes = await fetch('/api/cbt/config/apk-upload', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fileName: file.name, fileSize: file.size }),
      });
      if (handleApiAuthError(presignRes.status, 'WRITE')) return;
      const presignJson = (await presignRes.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        uploadUrl?: string;
        objectKey?: string;
        publicUrl?: string;
        contentType?: string;
      };
      if (!presignRes.ok || !presignJson.uploadUrl || !presignJson.objectKey || !presignJson.publicUrl) {
        setStatusMsg({
          type: 'err',
          text: presignJson.error || 'Gagal menyiapkan URL unggah APK ke Cloudflare R2.',
        });
        return;
      }

      await new Promise<void>((resolve, reject) => {
        const xhr = new XMLHttpRequest();
        xhr.open('PUT', presignJson.uploadUrl as string);
        xhr.setRequestHeader(
          'Content-Type',
          presignJson.contentType || 'application/vnd.android.package-archive'
        );
        xhr.upload.onprogress = (ev) => {
          if (ev.lengthComputable && ev.total > 0) {
            setApkUploadProgress(Math.min(99, Math.round((ev.loaded / ev.total) * 100)));
          }
        };
        xhr.onload = () => {
          if (xhr.status >= 200 && xhr.status < 300) {
            setApkUploadProgress(100);
            resolve();
          } else {
            reject(new Error(`Upload R2 gagal (HTTP ${xhr.status}).`));
          }
        };
        xhr.onerror = () => reject(new Error('Koneksi gagal saat mengunggah APK ke Cloudflare R2.'));
        xhr.send(file);
      });

      const confirmRes = await fetch('/api/cbt/config/apk-upload', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          objectKey: presignJson.objectKey,
          fileName: file.name,
          fileSize: file.size,
        }),
      });
      if (handleApiAuthError(confirmRes.status, 'WRITE')) return;
      const confirmJson = (await confirmRes.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        exam_app_download_url?: string;
        exam_app_download_object_key?: string;
      };
      if (!confirmRes.ok) {
        setStatusMsg({
          type: 'err',
          text: confirmJson.error || 'APK terunggah ke R2, tetapi gagal menyimpan ke konfigurasi CBT.',
        });
        return;
      }

      const nextUrl = confirmJson.exam_app_download_url || presignJson.publicUrl;
      const nextKey = confirmJson.exam_app_download_object_key || presignJson.objectKey;
      setForm((prev) => ({
        ...prev,
        examAppDownloadUrl: nextUrl,
        examAppDownloadObjectKey: nextKey,
      }));
      setSavedForm((prev) => ({
        ...prev,
        examAppDownloadUrl: nextUrl,
        examAppDownloadObjectKey: nextKey,
      }));
      setStatusMsg({
        type: 'ok',
        text: `File ${file.name} berhasil diunggah ke Cloudflare R2 dan ditetapkan sebagai URL Unduh Utama.`,
      });
    } catch (err) {
      setStatusMsg({
        type: 'err',
        text: err instanceof Error ? err.message : 'Gagal mengunggah file APK.',
      });
    } finally {
      setApkUploading(false);
      if (apkInputRef.current) apkInputRef.current.value = '';
    }
  }

  async function handleDeleteUploadedApk() {
    if (!effectiveCanEdit || apkDeleting) return;
    setApkDeleting(true);
    setStatusMsg(null);
    try {
      const res = await fetch('/api/cbt/config/apk-upload', { method: 'DELETE' });
      if (handleApiAuthError(res.status, 'WRITE')) return;
      const json = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (!res.ok) {
        setStatusMsg({ type: 'err', text: json.error || 'Gagal menghapus file APK.' });
        return;
      }
      setForm((prev) => ({
        ...prev,
        examAppDownloadUrl: '',
        examAppDownloadObjectKey: null,
      }));
      setSavedForm((prev) => ({
        ...prev,
        examAppDownloadUrl: '',
        examAppDownloadObjectKey: null,
      }));
      setStatusMsg({ type: 'ok', text: 'File APK UjianGuard berhasil dihapus dari Cloudflare R2.' });
    } catch {
      setStatusMsg({ type: 'err', text: 'Terjadi kesalahan jaringan saat menghapus APK.' });
    } finally {
      setApkDeleting(false);
    }
  }

  const executeSaveConfig = useCallback(async () => {
    if (!effectiveCanEdit || submittingRef.current) return;
    const validation = validateCbtConfigFormInput(form);
    if (!validation.ok) {
      setStatusMsg({ type: 'err', text: validation.error });
      return;
    }

    submittingRef.current = true;
    setSaving(true);
    setStatusMsg(null);
    try {
      const res = await fetch('/api/cbt/config', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          app_title: form.appTitle.trim(),
          app_subtitle: form.appSubtitle.trim(),
          max_violations: Number(form.maxViolations),
          show_exam_result: form.showExamResult,
          enable_essay_canvas: form.enableEssayCanvas,
          enable_portrait_lock: form.enablePortraitLock,
          portrait_grace_seconds: Number(form.portraitGraceSeconds),
          question_input_start_at: validation.startIso,
          question_input_end_at: validation.endIso,
          enable_teacher_reminder: form.enableTeacherReminder,
          auto_activate_exams: form.autoActivateExams,
          auto_timeout_attempts: form.autoTimeoutAttempts,
          allow_student_exam_card: form.allowStudentExamCard,
          allow_qr_login: form.allowQrLogin,
          require_exam_app: form.requireExamApp,
          exam_app_min_version: form.examAppMinVersion.trim(),
          exam_app_download_url: form.examAppDownloadUrl.trim() || null,
          exam_app_mirror_url: form.examAppMirrorUrl.trim() || null,
          ai_provider: form.aiProvider,
          ai_model: form.aiModel.trim() || null,
          ai_api_key: form.aiApiKey.trim() || undefined,
          clear_ai_api_key: form.clearAiKey,
        }),
      });
      if (handleApiAuthError(res.status, 'WRITE')) return;

      const json = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        warning?: string;
        config?: CbtConfigRow;
      };
      if (!res.ok) {
        setStatusMsg({ type: 'err', text: json.error || 'Gagal menyimpan konfigurasi.' });
        return;
      }

      if (json.config) {
        const nextSnapshot = mapConfigRowToFormState(json.config);
        setForm(nextSnapshot);
        setSavedForm(nextSnapshot);
        setHasAiApiKey(Boolean(json.config.has_ai_api_key));
      } else {
        const nextSnapshot = { ...form, aiApiKey: '', clearAiKey: false };
        setForm(nextSnapshot);
        setSavedForm(nextSnapshot);
      }

      setConfirmClearOpen(false);
      setStatusMsg(
        json.warning
          ? { type: 'warn', text: `Konfigurasi tersimpan, namun ${json.warning}` }
          : { type: 'ok', text: 'Konfigurasi sistem CBT berhasil disimpan.' }
      );
    } catch {
      setStatusMsg({ type: 'err', text: 'Terjadi kesalahan jaringan saat menyimpan.' });
    } finally {
      submittingRef.current = false;
      setSaving(false);
    }
  }, [effectiveCanEdit, form, handleApiAuthError, setStatusMsg]);

  function handleSaveConfigSubmit(e: FormEvent) {
    e.preventDefault();
    if (!effectiveCanEdit || submittingRef.current) return;

    const validation = validateCbtConfigFormInput(form);
    if (!validation.ok) {
      setStatusMsg({ type: 'err', text: validation.error });
      return;
    }

    if (form.clearAiKey) {
      setConfirmClearOpen(true);
      return;
    }

    void executeSaveConfig();
  }

  function handleExportLogsCsv() {
    if (logs.length === 0) return;
    try {
      const header = ['Waktu', 'Aktor', 'Peran', 'Aksi', 'Target', 'Ringkasan'];
      const rows = logs.map((l) => [
        new Date(l.created_at).toLocaleString('id-ID'),
        l.actor_name,
        l.actor_role,
        l.action,
        `${l.target_type}${l.target_id ? `:${l.target_id}` : ''}`,
        l.summary,
      ]);
      const csv = [header, ...rows].map((r) => r.map(escapeCsvCellSafe).join(',')).join('\n');
      const blob = new Blob([`\uFEFF${csv}`], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `log-aktivitas-cbt-${new Date().toISOString().slice(0, 10)}.csv`;
      a.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      setStatusMsg({ type: 'ok', text: `Ekspor ${logs.length} baris log CSV berhasil dimulai.` });
    } catch {
      setStatusMsg({ type: 'err', text: 'Gagal mengekspor log aktivitas ke CSV.' });
    }
  }

  if (sessionLoading) {
    return (
      <div className="space-y-4">
        <div className="h-24 rounded-2xl bg-white border border-slate-200 animate-pulse" />
        <div className="h-44 rounded-2xl bg-white border border-slate-200 animate-pulse" />
        <div className="h-44 rounded-2xl bg-white border border-slate-200 animate-pulse" />
      </div>
    );
  }

  if (authState === 'UNAUTHENTICATED' || !user) {
    return (
      <div className="max-w-lg mx-auto my-8 bg-white rounded-2xl border border-amber-200 p-6 sm:p-8 text-center space-y-4 shadow-xs">
        <div className="w-12 h-12 rounded-2xl bg-amber-50 border border-amber-200 text-amber-700 flex items-center justify-center mx-auto">
          <LogIn className="w-6 h-6" />
        </div>
        <div className="space-y-1">
          <h1 className="text-base font-bold text-slate-900">Sesi Login Diperlukan</h1>
          <p className="text-xs text-slate-600">
            Sesi akun Anda telah berakhir atau belum terautentikasi. Silakan masuk kembali untuk
            mengakses pengaturan &amp; log aktivitas CBT.
          </p>
        </div>
        <Link
          href="/login?next=/portal/cbt/pengaturan"
          className="min-h-[40px] inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold"
        >
          <LogIn className="w-4 h-4" />
          Masuk ke Portal
        </Link>
      </div>
    );
  }

  if (authState === 'FORBIDDEN' || !canViewPage) {
    return (
      <PermissionDeniedState
        title="Akses Pengaturan & Log CBT Dibatasi"
        description="Hanya pengelola portal dan GTK yang berwenang yang dapat melihat konfigurasi sistem dan log aktivitas modul CBT."
        currentRoles={user.roles}
        backHref="/portal"
        backLabel="Kembali ke Portal"
      />
    );
  }

  const totalLogPages = Math.max(1, Math.ceil(logsTotal / logsPageSize));
  const hasLogsFilter = logsSearch.trim().length > 0 || logsAction.length > 0;
  const formInputsDisabled = !effectiveCanEdit || saving || !configured;

  return (
    <div className="space-y-5 max-w-full overflow-x-hidden">
      {/* Header & Tabs */}
      <div className="bg-white rounded-2xl border border-slate-200/80 p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
        <div className="flex items-start gap-3 min-w-0">
          <div className="w-10 h-10 rounded-2xl bg-slate-100 border border-slate-200 text-slate-700 flex items-center justify-center shrink-0">
            <Settings className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <h1 className="text-base sm:text-lg font-extrabold text-slate-900">
              Konfigurasi Sistem &amp; Log Aktivitas CBT
            </h1>
            <p className="text-xs text-slate-500 mt-0.5">
              Atur perilaku ujian, integrasi AI opsional, periode input soal, dan pantau audit trail
              modul CBT.
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <Link
            href="/portal/cbt"
            className="min-h-[40px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-200 hover:bg-slate-50 text-xs font-semibold text-slate-600 transition-colors"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            CBT
          </Link>
          <div
            role="tablist"
            aria-label="Sub-halaman pengaturan CBT"
            className="inline-flex items-center gap-1.5"
          >
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'CONFIG'}
              onClick={() => setActiveTab('CONFIG')}
              className={`min-h-[40px] inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold transition-colors ${
                activeTab === 'CONFIG'
                  ? 'bg-emerald-700 text-white shadow-xs'
                  : 'bg-white border border-slate-200 text-slate-600 hover:bg-slate-50'
              }`}
            >
              <Settings className="w-3.5 h-3.5" />
              Konfigurasi Sistem
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'LOGS'}
              onClick={() => setActiveTab('LOGS')}
              className={`min-h-[40px] inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold transition-colors ${
                activeTab === 'LOGS'
                  ? 'bg-emerald-700 text-white shadow-xs'
                  : 'bg-white border border-slate-200 text-slate-600 hover:bg-slate-50'
              }`}
            >
              <History className="w-3.5 h-3.5" />
              Log Aktivitas
            </button>
          </div>
        </div>
      </div>

      {activeTab === 'CONFIG' ? (
        loading ? (
          <div className="bg-white rounded-2xl border border-slate-200/80 p-12 flex flex-col items-center justify-center gap-2 text-xs text-slate-500">
            <Loader2 className="w-6 h-6 animate-spin text-emerald-600" />
            <span>Memuat konfigurasi sistem CBT...</span>
          </div>
        ) : (
          <form onSubmit={handleSaveConfigSubmit} className="space-y-4">
            {!effectiveCanEdit && (
              <div className="rounded-2xl border border-amber-200 bg-amber-50/90 p-3.5 flex items-start gap-2.5 text-xs text-amber-900">
                <Lock className="w-4 h-4 shrink-0 mt-0.5 text-amber-700" />
                <div>
                  <p className="font-bold">Mode Baca Saja (Read-Only)</p>
                  <p className="text-[11px] text-amber-800 mt-0.5">
                    Anda dapat meninjau konfigurasi CBT yang sedang berlaku, namun perubahan hanya
                    dapat disimpan oleh <strong>Superadmin</strong> atau <strong>Operator</strong>.
                  </p>
                </div>
              </div>
            )}

            {/* Seksi 1: Tampilan & Perilaku Ujian */}
            <div className="bg-white rounded-2xl border border-slate-200/80 p-4 sm:p-5 space-y-4">
              <h2 className="text-sm font-bold text-slate-900">1. Tampilan &amp; Perilaku Ujian</h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label
                    htmlFor="cbt-cfg-app-title"
                    className="block text-[11px] font-semibold text-slate-700 mb-1"
                  >
                    Nama Aplikasi CBT (Halaman Login Siswa)
                  </label>
                  <input
                    id="cbt-cfg-app-title"
                    type="text"
                    value={form.appTitle}
                    disabled={formInputsDisabled}
                    onChange={(e) => updateForm({ appTitle: e.target.value })}
                    required
                    minLength={2}
                    maxLength={100}
                    className="w-full min-h-[40px] rounded-xl border border-slate-300 px-3 py-2 text-xs disabled:bg-slate-50 disabled:text-slate-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500"
                  />
                </div>
                <div>
                  <label
                    htmlFor="cbt-cfg-app-subtitle"
                    className="block text-[11px] font-semibold text-slate-700 mb-1"
                  >
                    Subjudul Halaman CBT
                  </label>
                  <input
                    id="cbt-cfg-app-subtitle"
                    type="text"
                    value={form.appSubtitle}
                    disabled={formInputsDisabled}
                    onChange={(e) => updateForm({ appSubtitle: e.target.value })}
                    required
                    minLength={2}
                    maxLength={180}
                    className="w-full min-h-[40px] rounded-xl border border-slate-300 px-3 py-2 text-xs disabled:bg-slate-50 disabled:text-slate-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500"
                  />
                </div>
                <div>
                  <label
                    htmlFor="cbt-cfg-max-violations"
                    className="block text-[11px] font-semibold text-slate-700 mb-1"
                  >
                    Batas Maksimal Pelanggaran Default (Diskualifikasi / Kunci)
                  </label>
                  <input
                    id="cbt-cfg-max-violations"
                    type="number"
                    min={1}
                    max={50}
                    value={form.maxViolations}
                    disabled={formInputsDisabled}
                    onChange={(e) => updateForm({ maxViolations: Number(e.target.value) })}
                    className="w-full min-h-[40px] rounded-xl border border-slate-300 px-3 py-2 text-xs disabled:bg-slate-50 disabled:text-slate-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500"
                  />
                </div>
                <div>
                  <label
                    htmlFor="cbt-cfg-portrait-grace"
                    className="block text-[11px] font-semibold text-slate-700 mb-1"
                  >
                    Toleransi Kunci Orientasi Portrait (Detik)
                  </label>
                  <input
                    id="cbt-cfg-portrait-grace"
                    type="number"
                    min={5}
                    max={120}
                    value={form.portraitGraceSeconds}
                    disabled={formInputsDisabled}
                    onChange={(e) => updateForm({ portraitGraceSeconds: Number(e.target.value) })}
                    className="w-full min-h-[40px] rounded-xl border border-slate-300 px-3 py-2 text-xs disabled:bg-slate-50 disabled:text-slate-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-1">
                <label className="flex items-start gap-2.5 p-3 rounded-xl border border-slate-200 cursor-pointer hover:bg-slate-50/70 has-[:disabled]:opacity-75 has-[:disabled]:cursor-not-allowed">
                  <input
                    type="checkbox"
                    checked={form.showExamResult}
                    disabled={formInputsDisabled}
                    onChange={(e) => updateForm({ showExamResult: e.target.checked })}
                    className="mt-0.5 rounded text-emerald-600"
                  />
                  <span className="text-xs text-slate-700">
                    <strong className="block text-slate-900">Tampilkan Hasil ke Siswa</strong>
                    Siswa dapat melihat nilai &amp; detail setelah selesai.
                  </span>
                </label>
                <label className="flex items-start gap-2.5 p-3 rounded-xl border border-slate-200 cursor-pointer hover:bg-slate-50/70 has-[:disabled]:opacity-75 has-[:disabled]:cursor-not-allowed">
                  <input
                    type="checkbox"
                    checked={form.enableEssayCanvas}
                    disabled={formInputsDisabled}
                    onChange={(e) => updateForm({ enableEssayCanvas: e.target.checked })}
                    className="mt-0.5 rounded text-emerald-600"
                  />
                  <span className="text-xs text-slate-700">
                    <strong className="block text-slate-900">Aktifkan Kanvas Esai</strong>
                    Izinkan siswa menulis/menggambar rumus di kanvas esai.
                  </span>
                </label>
                <label className="flex items-start gap-2.5 p-3 rounded-xl border border-slate-200 cursor-pointer hover:bg-slate-50/70 has-[:disabled]:opacity-75 has-[:disabled]:cursor-not-allowed">
                  <input
                    type="checkbox"
                    checked={form.enablePortraitLock}
                    disabled={formInputsDisabled}
                    onChange={(e) => updateForm({ enablePortraitLock: e.target.checked })}
                    className="mt-0.5 rounded text-emerald-600"
                  />
                  <span className="text-xs text-slate-700">
                    <strong className="block text-slate-900">Kunci Orientasi Landscape</strong>
                    Peringatkan siswa di HP jika layar diputar ke portrait.
                  </span>
                </label>
              </div>
            </div>

            {/* Seksi 2: Periode Input Soal & Otomatisasi */}
            <div className="bg-white rounded-2xl border border-slate-200/80 p-4 sm:p-5 space-y-4">
              <h2 className="text-sm font-bold text-slate-900">
                2. Periode Input Soal &amp; Otomatisasi Cron
              </h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label
                    htmlFor="cbt-cfg-input-start"
                    className="block text-[11px] font-semibold text-slate-700 mb-1"
                  >
                    Mulai Periode Input Soal Guru (Opsional)
                  </label>
                  <input
                    id="cbt-cfg-input-start"
                    type="datetime-local"
                    value={form.questionInputStart}
                    disabled={formInputsDisabled}
                    onChange={(e) => updateForm({ questionInputStart: e.target.value })}
                    className="w-full min-h-[40px] rounded-xl border border-slate-300 px-3 py-2 text-xs disabled:bg-slate-50 disabled:text-slate-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500"
                  />
                </div>
                <div>
                  <label
                    htmlFor="cbt-cfg-input-end"
                    className="block text-[11px] font-semibold text-slate-700 mb-1"
                  >
                    Batas Akhir Input Soal Guru (Opsional)
                  </label>
                  <input
                    id="cbt-cfg-input-end"
                    type="datetime-local"
                    value={form.questionInputEnd}
                    disabled={formInputsDisabled}
                    onChange={(e) => updateForm({ questionInputEnd: e.target.value })}
                    className="w-full min-h-[40px] rounded-xl border border-slate-300 px-3 py-2 text-xs disabled:bg-slate-50 disabled:text-slate-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500"
                  />
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <label className="flex items-start gap-2.5 p-3 rounded-xl border border-slate-200 cursor-pointer hover:bg-slate-50/70 has-[:disabled]:opacity-75 has-[:disabled]:cursor-not-allowed">
                  <input
                    type="checkbox"
                    checked={form.autoActivateExams}
                    disabled={formInputsDisabled}
                    onChange={(e) => updateForm({ autoActivateExams: e.target.checked })}
                    className="mt-0.5 rounded text-emerald-600"
                  />
                  <span className="text-xs text-slate-700">
                    <strong className="block text-slate-900">Auto-Activate Jadwal</strong>
                    Aktifkan &amp; tutup ujian otomatis sesuai waktu jadwal.
                  </span>
                </label>
                <label className="flex items-start gap-2.5 p-3 rounded-xl border border-slate-200 cursor-pointer hover:bg-slate-50/70 has-[:disabled]:opacity-75 has-[:disabled]:cursor-not-allowed">
                  <input
                    type="checkbox"
                    checked={form.autoTimeoutAttempts}
                    disabled={formInputsDisabled}
                    onChange={(e) => updateForm({ autoTimeoutAttempts: e.target.checked })}
                    className="mt-0.5 rounded text-emerald-600"
                  />
                  <span className="text-xs text-slate-700">
                    <strong className="block text-slate-900">Auto-Timeout Sesi</strong>
                    Kumpulkan otomatis sesi siswa yang melewati batas waktu.
                  </span>
                </label>
                <label className="flex items-start gap-2.5 p-3 rounded-xl border border-slate-200 cursor-pointer hover:bg-slate-50/70 has-[:disabled]:opacity-75 has-[:disabled]:cursor-not-allowed">
                  <input
                    type="checkbox"
                    checked={form.enableTeacherReminder}
                    disabled={formInputsDisabled}
                    onChange={(e) => updateForm({ enableTeacherReminder: e.target.checked })}
                    className="mt-0.5 rounded text-emerald-600"
                  />
                  <span className="text-xs text-slate-700">
                    <strong className="block text-slate-900">Pengingat Email &amp; In-App</strong>
                    Kirim pengingat berkala H-72/H-24 ke guru &amp; admin jika soal belum lengkap.
                  </span>
                </label>
                <label className="flex items-start gap-2.5 p-3 rounded-xl border border-slate-200 cursor-pointer hover:bg-slate-50/70 has-[:disabled]:opacity-75 has-[:disabled]:cursor-not-allowed sm:col-span-3">
                  <input
                    type="checkbox"
                    checked={form.allowStudentExamCard}
                    disabled={formInputsDisabled}
                    onChange={(e) => updateForm({ allowStudentExamCard: e.target.checked })}
                    className="mt-0.5 rounded text-emerald-600"
                  />
                  <span className="text-xs text-slate-700">
                    <strong className="block text-slate-900">
                      Izinkan Peserta Lihat Kartu Ujian (Semester Aktif)
                    </strong>
                    Membuka akses global kartu ujian CBT bagi siswa di portal siswa dan /cbt (tetap
                    dikombinasikan dengan izin per siswa &amp; otomatis tertutup saat berganti
                    semester).
                  </span>
                </label>
                <label className="flex items-start gap-3 min-h-[44px] p-3.5 rounded-xl border border-slate-200 cursor-pointer hover:bg-slate-50/70 has-[:disabled]:opacity-75 has-[:disabled]:cursor-not-allowed sm:col-span-3">
                  <input
                    type="checkbox"
                    checked={form.allowQrLogin}
                    disabled={formInputsDisabled}
                    onChange={(e) => updateForm({ allowQrLogin: e.target.checked })}
                    className="mt-0.5 w-4 h-4 rounded text-emerald-600 shrink-0"
                  />
                  <span className="min-w-0 flex-1 text-xs text-slate-700 space-y-1">
                    <span className="flex flex-wrap items-center gap-2">
                      <strong className="text-slate-900">
                        Izinkan Login Cepat via QR Code Kartu Peserta
                      </strong>
                      <span
                        className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                          form.allowQrLogin
                            ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                            : 'bg-slate-100 text-slate-600 border-slate-200'
                        }`}
                      >
                        {form.allowQrLogin ? 'Aktif' : 'Nonaktif'}
                      </span>
                    </span>
                    <span className="block leading-relaxed">
                      Jika aktif, PDF kartu peserta menampilkan QR Code dan siswa dapat login via
                      kamera HP/laptop di /cbt/login dengan konfirmasi 1-klik. Jika nonaktif,
                      tombol scan disembunyikan dan PDF kartu dicetak tanpa QR Code.
                    </span>
                  </span>
                </label>
              </div>
            </div>

            {/* Seksi 3: Akses Aplikasi Android (UjianGuard) */}
            <div className="bg-white rounded-2xl border border-slate-200/80 p-4 sm:p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                  <Smartphone className="w-4 h-4 text-emerald-600" />
                  3. Akses Aplikasi Android (UjianGuard)
                </h2>
                <span
                  className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-bold border ${
                    form.requireExamApp
                      ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                      : 'bg-slate-100 text-slate-600 border-slate-200'
                  }`}
                >
                  {form.requireExamApp ? 'Global: Wajib UjianGuard' : 'Global: Boleh Browser Biasa'}
                </span>
              </div>

              <label className="flex items-start gap-3 min-h-[44px] p-3.5 rounded-xl border border-slate-200 cursor-pointer hover:bg-slate-50/70 has-[:disabled]:opacity-75 has-[:disabled]:cursor-not-allowed">
                <input
                  type="checkbox"
                  checked={form.requireExamApp}
                  disabled={formInputsDisabled}
                  onChange={(e) => updateForm({ requireExamApp: e.target.checked })}
                  className="mt-0.5 w-4 h-4 rounded text-emerald-600 shrink-0"
                />
                <span className="min-w-0 flex-1 text-xs text-slate-700 space-y-1">
                  <strong className="block text-slate-900">
                    Wajibkan Pengerjaan Ujian CBT Melalui Aplikasi Android UjianGuard (Global)
                  </strong>
                  <span className="block leading-relaxed">
                    Jika aktif, siswa hanya dapat mengerjakan soal ujian melalui aplikasi Android
                    UjianGuard (header <code className="text-[11px] bg-slate-100 px-1 rounded">X-Exam-App</code> &amp;{' '}
                    <code className="text-[11px] bg-slate-100 px-1 rounded">User-Agent</code>). Halaman login,
                    dashboard, nilai, dan kartu ujian tetap bisa dibuka di browser biasa. Pengaturan
                    per ujian tetap dapat di-override oleh Superadmin/Operator.
                  </span>
                </span>
              </label>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label
                    htmlFor="cbt-cfg-exam-app-min-ver"
                    className="block text-[11px] font-semibold text-slate-700 mb-1"
                  >
                    Versi Minimal Aplikasi
                  </label>
                  <input
                    id="cbt-cfg-exam-app-min-ver"
                    type="text"
                    value={form.examAppMinVersion}
                    disabled={formInputsDisabled}
                    onChange={(e) => updateForm({ examAppMinVersion: e.target.value })}
                    placeholder="1.0"
                    className="w-full min-h-[40px] rounded-xl border border-slate-300 px-3 py-2 text-xs disabled:bg-slate-50 disabled:text-slate-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500"
                  />
                  <p className="mt-1 text-[10px] text-slate-500">
                    Contoh: <code>1.0</code>, <code>1.2</code>, atau <code>1.2.1</code>. Versi di bawah ini
                    akan diminta pembaruan.
                  </p>
                </div>

                <div className="sm:col-span-2 min-w-0">
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                    Unggah File .APK ke Cloudflare R2 (Maks. 100 MB)
                  </label>
                  <div className="flex flex-wrap items-center gap-2 p-2.5 rounded-xl border border-dashed border-slate-300 bg-slate-50/70 min-w-0">
                    <input
                      ref={apkInputRef}
                      type="file"
                      accept=".apk,application/vnd.android.package-archive"
                      disabled={formInputsDisabled || apkUploading || !r2Configured}
                      onChange={(e) => void handleApkFileSelected(e.target.files?.[0] ?? null)}
                      className="hidden"
                    />
                    <button
                      type="button"
                      disabled={formInputsDisabled || apkUploading || !r2Configured}
                      onClick={() => apkInputRef.current?.click()}
                      className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold bg-emerald-600 text-white hover:bg-emerald-700 disabled:opacity-50 disabled:cursor-not-allowed transition shrink-0"
                    >
                      {apkUploading ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Upload className="w-3.5 h-3.5" />
                      )}
                      {apkUploading ? `Mengunggah ${apkUploadProgress}%` : 'Pilih & Unggah .APK'}
                    </button>
                    {form.examAppDownloadObjectKey && effectiveCanEdit && (
                      <button
                        type="button"
                        disabled={apkDeleting || apkUploading}
                        onClick={() => void handleDeleteUploadedApk()}
                        className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold border border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100 disabled:opacity-50 transition shrink-0"
                      >
                        {apkDeleting ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Trash2 className="w-3.5 h-3.5" />
                        )}
                        Hapus APK di R2
                      </button>
                    )}
                    <span className="text-[11px] text-slate-500 min-w-0 break-all">
                      {!r2Configured
                        ? 'Cloudflare R2 belum dikonfigurasi — isi URL manual di bawah.'
                        : form.examAppDownloadObjectKey
                          ? `Tersimpan di R2: ${form.examAppDownloadObjectKey.split('/').pop()}`
                          : 'File APK lama otomatis dihapus saat mengganti dengan unggahan baru.'}
                    </span>
                  </div>
                  {apkUploading && (
                    <div className="mt-2 h-1.5 w-full rounded-full bg-slate-200 overflow-hidden">
                      <div
                        className="h-full bg-emerald-600 transition-all duration-150"
                        style={{ width: `${apkUploadProgress}%` }}
                      />
                    </div>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label
                    htmlFor="cbt-cfg-exam-app-download"
                    className="block text-[11px] font-semibold text-slate-700 mb-1"
                  >
                    URL Unduh Utama (Website SiM-M / R2) — Opsional
                  </label>
                  <input
                    id="cbt-cfg-exam-app-download"
                    type="text"
                    value={form.examAppDownloadUrl}
                    disabled={formInputsDisabled || apkUploading}
                    onChange={(e) => updateForm({ examAppDownloadUrl: e.target.value })}
                    placeholder="https://cdn.example.com/cbt-apk/UjianGuard.apk"
                    className="w-full min-h-[40px] rounded-xl border border-slate-300 px-3 py-2 text-xs disabled:bg-slate-50 disabled:text-slate-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500"
                  />
                  <p className="mt-1 text-[10px] text-slate-500">
                    Otomatis terisi setelah unggah .APK di atas, atau isi manual (<code>https://...</code> / <code>/...</code>).
                  </p>
                </div>
                <div>
                  <label
                    htmlFor="cbt-cfg-exam-app-mirror"
                    className="block text-[11px] font-semibold text-slate-700 mb-1"
                  >
                    URL Alternatif / Mirror (Google Drive) — Opsional
                  </label>
                  <input
                    id="cbt-cfg-exam-app-mirror"
                    type="text"
                    value={form.examAppMirrorUrl}
                    disabled={formInputsDisabled}
                    onChange={(e) => updateForm({ examAppMirrorUrl: e.target.value })}
                    placeholder="https://drive.google.com/file/d/..."
                    className="w-full min-h-[40px] rounded-xl border border-slate-300 px-3 py-2 text-xs disabled:bg-slate-50 disabled:text-slate-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500"
                  />
                  <p className="mt-1 text-[10px] text-slate-500">
                    Ditampilkan sebagai tombol unduh cadangan di layar peringatan siswa.
                  </p>
                </div>
              </div>
            </div>

            {/* Seksi 4: Integrasi AI Opsional */}
            <div className="bg-white rounded-2xl border border-slate-200/80 p-4 sm:p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                  <Sparkles className="w-4 h-4 text-violet-600" />
                  4. Integrasi AI Opsional (Koreksi Esai &amp; Kanvas ke LaTeX)
                </h2>
                {effectiveCanEdit && cryptoStatus && (
                  <span
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-semibold border ${
                      cryptoStatus.encryptionKeyOk
                        ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                        : 'bg-rose-50 text-rose-700 border-rose-200'
                    }`}
                  >
                    <KeyRound className="w-3 h-3" />
                    {cryptoStatus.encryptionKeyOk
                      ? 'Enkripsi API Key Siap'
                      : 'Kunci Enkripsi Belum Siap'}
                  </span>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label
                    htmlFor="cbt-cfg-ai-provider"
                    className="block text-[11px] font-semibold text-slate-700 mb-1"
                  >
                    Provider AI
                  </label>
                  <select
                    id="cbt-cfg-ai-provider"
                    value={form.aiProvider}
                    disabled={formInputsDisabled}
                    onChange={(e) => updateForm({ aiProvider: e.target.value as CbtAiProvider })}
                    className="w-full min-h-[40px] rounded-xl border border-slate-300 px-3 py-2 text-xs bg-white disabled:bg-slate-50 disabled:text-slate-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500"
                  >
                    <option value="NONE">Nonaktif (Koreksi Manual)</option>
                    <option value="ANTHROPIC">Anthropic Claude API</option>
                    <option value="GEMINI">Google Gemini API</option>
                  </select>
                </div>
                <div>
                  <label
                    htmlFor="cbt-cfg-ai-model"
                    className="block text-[11px] font-semibold text-slate-700 mb-1"
                  >
                    Nama Model (Opsional)
                  </label>
                  <input
                    id="cbt-cfg-ai-model"
                    type="text"
                    value={form.aiModel}
                    disabled={formInputsDisabled}
                    maxLength={100}
                    onChange={(e) => updateForm({ aiModel: e.target.value })}
                    placeholder={
                      form.aiProvider === 'ANTHROPIC'
                        ? 'claude-3-5-haiku-latest'
                        : form.aiProvider === 'GEMINI'
                        ? 'gemini-2.5-flash'
                        : 'Kosongkan jika nonaktif'
                    }
                    className="w-full min-h-[40px] rounded-xl border border-slate-300 px-3 py-2 text-xs disabled:bg-slate-50 disabled:text-slate-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500"
                  />
                </div>
                <div>
                  <label
                    htmlFor="cbt-cfg-ai-key"
                    className="block text-[11px] font-semibold text-slate-700 mb-1"
                  >
                    API Key {hasAiApiKey ? '(Sudah Tersimpan Terenkripsi)' : '(Opsional)'}
                  </label>
                  <input
                    id="cbt-cfg-ai-key"
                    type="password"
                    autoComplete="new-password"
                    value={form.aiApiKey}
                    disabled={formInputsDisabled || !effectiveCanEdit}
                    maxLength={300}
                    onChange={(e) =>
                      updateForm({
                        aiApiKey: e.target.value,
                        clearAiKey: e.target.value.trim().length > 0 ? false : form.clearAiKey,
                      })
                    }
                    placeholder={
                      !effectiveCanEdit
                        ? 'Hanya Superadmin / Operator'
                        : hasAiApiKey
                        ? 'Isi hanya jika ingin mengganti key'
                        : 'Tempel API Key...'
                    }
                    className="w-full min-h-[40px] rounded-xl border border-slate-300 px-3 py-2 text-xs disabled:bg-slate-50 disabled:text-slate-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500"
                  />
                  {hasAiApiKey && effectiveCanEdit && (
                    <label className="mt-2 inline-flex items-center gap-1.5 text-[11px] text-rose-700 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={form.clearAiKey}
                        disabled={formInputsDisabled}
                        onChange={(e) =>
                          updateForm({
                            clearAiKey: e.target.checked,
                            aiApiKey: e.target.checked ? '' : form.aiApiKey,
                          })
                        }
                      />
                      Hapus API Key tersimpan
                    </label>
                  )}
                </div>
              </div>
            </div>

            {effectiveCanEdit && (
              <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                <div className="text-xs text-slate-500">
                  {isDirty ? (
                    <span className="font-semibold text-amber-700">
                      Terdapat perubahan yang belum disimpan.
                    </span>
                  ) : (
                    <span>Semua pengaturan sesuai data tersimpan.</span>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {isDirty && (
                    <button
                      type="button"
                      disabled={saving}
                      onClick={handleResetForm}
                      className="min-h-[42px] inline-flex items-center gap-1.5 px-4 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold disabled:opacity-50"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      Reset Perubahan
                    </button>
                  )}
                  <button
                    type="submit"
                    disabled={saving || !configured}
                    className="min-h-[42px] inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold shadow-xs transition disabled:opacity-50"
                  >
                    {saving ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <Save className="w-4 h-4" />
                    )}
                    Simpan Konfigurasi CBT
                  </button>
                </div>
              </div>
            )}
          </form>
        )
      ) : (
        /* Tab Log Aktivitas */
        <div className="bg-white rounded-2xl border border-slate-200/80 p-4 sm:p-5 space-y-4">
          {logsError && (
            <div
              role="alert"
              className="rounded-xl border border-rose-200 bg-rose-50 p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-rose-800"
            >
              <div className="flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
                <span>{logsError}</span>
              </div>
              <button
                type="button"
                onClick={() => void loadLogs()}
                className="min-h-[34px] self-start sm:self-auto px-3 py-1 rounded-lg bg-white border border-rose-200 hover:bg-rose-100 font-semibold text-rose-700 shrink-0"
              >
                Coba Lagi
              </button>
            </div>
          )}

          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2.5">
            <div className="flex flex-col sm:flex-row sm:items-center gap-2 flex-1">
              <div className="relative flex-1 min-w-0">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="search"
                  value={logsSearch}
                  onChange={(e) => {
                    setLogsSearch(e.target.value);
                    setLogsPage(1);
                  }}
                  placeholder="Cari nama aktor, target, atau ringkasan..."
                  aria-label="Cari log aktivitas CBT"
                  className="w-full min-h-[40px] rounded-xl border border-slate-300 pl-9 pr-3 py-1.5 text-xs focus:outline-none focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500"
                />
              </div>
              <select
                aria-label="Filter jenis aksi log"
                value={logsAction}
                onChange={(e) => {
                  setLogsAction(e.target.value);
                  setLogsPage(1);
                }}
                className="min-h-[40px] rounded-xl border border-slate-300 px-3 py-1.5 text-xs bg-white font-medium text-slate-700 focus:outline-none focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500"
              >
                <option value="">Semua Aksi</option>
                {CBT_AUDIT_ACTION_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => void loadLogs()}
                disabled={logsLoading}
                className="min-h-[40px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${logsLoading ? 'animate-spin' : ''}`} />
                Segarkan
              </button>
              <button
                type="button"
                onClick={handleExportLogsCsv}
                disabled={logs.length === 0}
                className="min-h-[40px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold disabled:opacity-40"
              >
                <Download className="w-3.5 h-3.5" />
                Export CSV
              </button>
            </div>
          </div>

          {logsLoading ? (
            <div className="py-12 flex flex-col items-center justify-center gap-2 text-xs text-slate-500 rounded-xl border border-slate-200">
              <Loader2 className="w-5 h-5 animate-spin text-emerald-600" />
              <span>Memuat log aktivitas...</span>
            </div>
          ) : logs.length === 0 ? (
            <div className="rounded-xl border border-slate-200 p-6">
              {hasLogsFilter ? (
                <NoSearchResultState
                  onReset={() => {
                    setLogsSearch('');
                    setDebouncedLogsSearch('');
                    setLogsAction('');
                    setLogsPage(1);
                  }}
                />
              ) : (
                <p className="py-8 text-center text-xs text-slate-500">
                  Belum ada log aktivitas admin CBT yang tercatat.
                </p>
              )}
            </div>
          ) : (
            <>
              {/* Desktop Table */}
              <div className="hidden md:block overflow-x-auto rounded-xl border border-slate-200">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 text-slate-600 font-semibold border-b border-slate-200">
                    <tr>
                      <th className="px-3 py-2.5">Waktu</th>
                      <th className="px-3 py-2.5">Aktor</th>
                      <th className="px-3 py-2.5">Aksi</th>
                      <th className="px-3 py-2.5">Ringkasan</th>
                      <th className="px-3 py-2.5 text-right">Detail</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {logs.map((log) => (
                      <tr key={log.id} className="hover:bg-slate-50/70">
                        <td className="px-3 py-2.5 whitespace-nowrap text-slate-500">
                          {new Date(log.created_at).toLocaleString('id-ID')}
                        </td>
                        <td className="px-3 py-2.5">
                          <div className="font-semibold text-slate-800">{log.actor_name}</div>
                          <div className="text-[10px] text-slate-400">{log.actor_role}</div>
                        </td>
                        <td className="px-3 py-2.5 whitespace-nowrap">
                          <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-700 font-mono text-[10px] font-semibold">
                            {log.action}
                          </span>
                        </td>
                        <td className="px-3 py-2.5 text-slate-700 max-w-md">{log.summary}</td>
                        <td className="px-3 py-2.5 text-right">
                          <button
                            type="button"
                            onClick={() => setSelectedLog(log)}
                            className="min-h-[34px] inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-[11px] font-semibold text-slate-700"
                          >
                            <Eye className="w-3.5 h-3.5" />
                            Detail
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {/* Mobile Card List */}
              <div className="md:hidden divide-y divide-slate-100 rounded-xl border border-slate-200 overflow-hidden">
                {logs.map((log) => (
                  <div key={log.id} className="p-3.5 space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-xs font-bold text-slate-900 truncate">
                          {log.actor_name}
                        </p>
                        <p className="text-[11px] text-slate-400">
                          {log.actor_role} · {new Date(log.created_at).toLocaleString('id-ID')}
                        </p>
                      </div>
                      <span className="shrink-0 px-2 py-0.5 rounded bg-slate-100 text-slate-700 font-mono text-[10px] font-semibold">
                        {log.action}
                      </span>
                    </div>
                    <p className="text-xs text-slate-700 leading-relaxed">{log.summary}</p>
                    <button
                      type="button"
                      onClick={() => setSelectedLog(log)}
                      className="w-full min-h-[38px] inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-xs font-semibold text-slate-700"
                    >
                      <Eye className="w-3.5 h-3.5" />
                      Lihat Detail Metadata
                    </button>
                  </div>
                ))}
              </div>
            </>
          )}

          {logsTotal > 0 && (
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-1 text-xs text-slate-600">
              <div className="flex flex-wrap items-center gap-2">
                <span>
                  Menampilkan <strong className="text-slate-900">{logs.length}</strong> dari{' '}
                  <strong className="text-slate-900">{logsTotal}</strong> log
                </span>
                <select
                  aria-label="Jumlah log per halaman"
                  value={logsPageSize}
                  onChange={(e) => {
                    setLogsPageSize(Number(e.target.value));
                    setLogsPage(1);
                  }}
                  className="min-h-[34px] rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs font-semibold text-slate-700"
                >
                  <option value={15}>15 / hal</option>
                  <option value={25}>25 / hal</option>
                  <option value={50}>50 / hal</option>
                </select>
              </div>
              {logsTotal > logsPageSize && (
                <div className="flex items-center gap-1.5 self-end sm:self-auto">
                  <button
                    type="button"
                    disabled={logsPage <= 1 || logsLoading}
                    onClick={() => setLogsPage((p) => Math.max(1, p - 1))}
                    aria-label="Halaman log sebelumnya"
                    className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-xl border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-40"
                  >
                    <ChevronLeft className="w-4 h-4" />
                  </button>
                  <span className="px-2 font-semibold text-slate-700">
                    Hal {logsPage} / {totalLogPages}
                  </span>
                  <button
                    type="button"
                    disabled={logsPage >= totalLogPages || logsLoading}
                    onClick={() => setLogsPage((p) => Math.min(totalLogPages, p + 1))}
                    aria-label="Halaman log berikutnya"
                    className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-xl border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-40"
                  >
                    <ChevronRight className="w-4 h-4" />
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Modals */}
      <LogDetailModal log={selectedLog} onClose={() => setSelectedLog(null)} />
      <ConfirmClearAiKeyModal
        open={confirmClearOpen}
        busy={saving}
        onConfirm={() => void executeSaveConfig()}
        onCancel={() => setConfirmClearOpen(false)}
      />
    </div>
  );
}
