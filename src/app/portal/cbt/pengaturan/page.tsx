'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  History,
  Loader2,
  RefreshCw,
  Save,
  Search,
  Settings,
  Sparkles,
} from 'lucide-react';
import type { CbtAdminLogRow, CbtAiProvider, CbtConfigRow } from '@/lib/cbt/types';

function toLocalInput(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(
    d.getMinutes()
  )}`;
}

export default function CbtSettingsAndLogsPage() {
  const [activeTab, setActiveTab] = useState<'CONFIG' | 'LOGS'>('CONFIG');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [configured, setConfigured] = useState(true);
  const [canEditConfig, setCanEditConfig] = useState(false);
  const [statusMsg, setStatusMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Config state
  const [appTitle, setAppTitle] = useState('CBT SiM-M');
  const [appSubtitle, setAppSubtitle] = useState('Sistem Ujian Berbasis Komputer');
  const [maxViolations, setMaxViolations] = useState(3);
  const [showExamResult, setShowExamResult] = useState(true);
  const [enableEssayCanvas, setEnableEssayCanvas] = useState(true);
  const [enablePortraitLock, setEnablePortraitLock] = useState(false);
  const [portraitGraceSeconds, setPortraitGraceSeconds] = useState(20);
  const [questionInputStart, setQuestionInputStart] = useState('');
  const [questionInputEnd, setQuestionInputEnd] = useState('');
  const [enableTeacherReminder, setEnableTeacherReminder] = useState(false);
  const [autoActivateExams, setAutoActivateExams] = useState(true);
  const [autoTimeoutAttempts, setAutoTimeoutAttempts] = useState(true);
  const [allowStudentExamCard, setAllowStudentExamCard] = useState(false);
  const [aiProvider, setAiProvider] = useState<CbtAiProvider>('NONE');
  const [aiModel, setAiModel] = useState('');
  const [aiApiKey, setAiApiKey] = useState('');
  const [hasAiApiKey, setHasAiApiKey] = useState(false);
  const [clearAiKey, setClearAiKey] = useState(false);

  // Logs state
  const [logs, setLogs] = useState<CbtAdminLogRow[]>([]);
  const [logsTotal, setLogsTotal] = useState(0);
  const [logsPage, setLogsPage] = useState(1);
  const [logsSearch, setLogsSearch] = useState('');
  const [logsAction, setLogsAction] = useState('');
  const [logsLoading, setLogsLoading] = useState(false);

  const loadConfig = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/cbt/config', { cache: 'no-store' });
      const json = (await res.json()) as {
        ok?: boolean;
        configured?: boolean;
        canEditConfig?: boolean;
        message?: string;
        config?: CbtConfigRow | null;
      };
      setCanEditConfig(Boolean(json.canEditConfig));
      if (json.configured === false) {
        setConfigured(false);
        setStatusMsg({ type: 'err', text: json.message || 'DB-3 CBT belum dikonfigurasi.' });
      } else if (json.config) {
        setConfigured(true);
        const c = json.config;
        setAppTitle(c.app_title);
        setAppSubtitle(c.app_subtitle);
        setMaxViolations(c.max_violations);
        setShowExamResult(c.show_exam_result);
        setEnableEssayCanvas(c.enable_essay_canvas);
        setEnablePortraitLock(c.enable_portrait_lock);
        setPortraitGraceSeconds(c.portrait_grace_seconds);
        setQuestionInputStart(toLocalInput(c.question_input_start_at));
        setQuestionInputEnd(toLocalInput(c.question_input_end_at));
        setEnableTeacherReminder(c.enable_teacher_reminder);
        setAutoActivateExams(c.auto_activate_exams);
        setAutoTimeoutAttempts(c.auto_timeout_attempts);
        setAllowStudentExamCard(Boolean(c.allow_student_exam_card));
        setAiProvider(c.ai_provider);
        setAiModel(c.ai_model || '');
        setHasAiApiKey(Boolean(c.has_ai_api_key));
        setAiApiKey('');
        setClearAiKey(false);
      }
    } catch {
      setStatusMsg({ type: 'err', text: 'Gagal memuat konfigurasi CBT.' });
    } finally {
      setLoading(false);
    }
  }, []);

  const loadLogs = useCallback(async () => {
    setLogsLoading(true);
    try {
      const params = new URLSearchParams({
        page: String(logsPage),
        pageSize: '25',
      });
      if (logsSearch.trim()) params.set('search', logsSearch.trim());
      if (logsAction) params.set('action', logsAction);
      const res = await fetch(`/api/cbt/logs?${params.toString()}`, { cache: 'no-store' });
      const json = (await res.json()) as {
        configured?: boolean;
        logs?: CbtAdminLogRow[];
        total?: number;
      };
      if (json.configured === false) {
        setConfigured(false);
      } else {
        setLogs(json.logs || []);
        setLogsTotal(json.total ?? 0);
      }
    } finally {
      setLogsLoading(false);
    }
  }, [logsPage, logsSearch, logsAction]);

  useEffect(() => {
    const id = window.setTimeout(() => {
      const params = new URLSearchParams(window.location.search);
      if (params.get('tab') === 'logs') {
        setActiveTab('LOGS');
      }
      void loadConfig();
    }, 0);
    return () => window.clearTimeout(id);
  }, [loadConfig]);

  useEffect(() => {
    if (activeTab !== 'LOGS') return;
    const id = window.setTimeout(() => {
      void loadLogs();
    }, 0);
    return () => window.clearTimeout(id);
  }, [activeTab, loadLogs]);

  async function handleSaveConfig(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setStatusMsg(null);
    try {
      const res = await fetch('/api/cbt/config', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          app_title: appTitle,
          app_subtitle: appSubtitle,
          max_violations: Number(maxViolations),
          show_exam_result: showExamResult,
          enable_essay_canvas: enableEssayCanvas,
          enable_portrait_lock: enablePortraitLock,
          portrait_grace_seconds: Number(portraitGraceSeconds),
          question_input_start_at: questionInputStart ? new Date(questionInputStart).toISOString() : null,
          question_input_end_at: questionInputEnd ? new Date(questionInputEnd).toISOString() : null,
          enable_teacher_reminder: enableTeacherReminder,
          auto_activate_exams: autoActivateExams,
          auto_timeout_attempts: autoTimeoutAttempts,
          allow_student_exam_card: allowStudentExamCard,
          ai_provider: aiProvider,
          ai_model: aiModel.trim() || null,
          ai_api_key: aiApiKey.trim() || undefined,
          clear_ai_api_key: clearAiKey,
        }),
      });
      const json = (await res.json()) as { ok?: boolean; error?: string; config?: CbtConfigRow };
      if (!res.ok) {
        setStatusMsg({ type: 'err', text: json.error || 'Gagal menyimpan konfigurasi.' });
      } else {
        setHasAiApiKey(Boolean(json.config?.has_ai_api_key));
        setAiApiKey('');
        setClearAiKey(false);
        setStatusMsg({ type: 'ok', text: 'Konfigurasi sistem CBT berhasil disimpan.' });
      }
    } catch {
      setStatusMsg({ type: 'err', text: 'Terjadi kesalahan jaringan saat menyimpan.' });
    } finally {
      setSaving(false);
    }
  }

  function handleExportLogsCsv() {
    if (logs.length === 0) return;
    const header = ['Waktu', 'Aktor', 'Peran', 'Aksi', 'Target', 'Ringkasan'];
    const escape = (val: string) => `"${String(val || '').replace(/"/g, '""')}"`;
    const rows = logs.map((l) => [
      new Date(l.created_at).toLocaleString('id-ID'),
      l.actor_name,
      l.actor_role,
      l.action,
      `${l.target_type}${l.target_id ? `:${l.target_id}` : ''}`,
      l.summary,
    ]);
    const csv = [header, ...rows].map((r) => r.map(escape).join(',')).join('\n');
    const blob = new Blob([`\uFEFF${csv}`], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `log-aktivitas-cbt-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="space-y-5">
      {/* Header & Tabs */}
      <div className="bg-white rounded-2xl border border-slate-200/80 p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="text-base sm:text-lg font-extrabold text-slate-900">
            Konfigurasi Sistem & Log Aktivitas CBT
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Atur perilaku ujian, integrasi AI opsional, periode input soal, dan pantau audit trail modul CBT.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setActiveTab('CONFIG')}
            className={`min-h-[38px] inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold transition ${
              activeTab === 'CONFIG'
                ? 'bg-emerald-700 text-white'
                : 'bg-white border border-slate-200 text-slate-600 hover:bg-slate-50'
            }`}
          >
            <Settings className="w-3.5 h-3.5" />
            Konfigurasi Sistem
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('LOGS')}
            className={`min-h-[38px] inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold transition ${
              activeTab === 'LOGS'
                ? 'bg-emerald-700 text-white'
                : 'bg-white border border-slate-200 text-slate-600 hover:bg-slate-50'
            }`}
          >
            <History className="w-3.5 h-3.5" />
            Log Aktivitas
          </button>
        </div>
      </div>

      {statusMsg && (
        <div
          className={`rounded-2xl border p-3.5 text-xs flex items-center gap-2 ${
            statusMsg.type === 'ok'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
              : 'border-rose-200 bg-rose-50 text-rose-800'
          }`}
        >
          {statusMsg.type === 'ok' ? (
            <CheckCircle2 className="w-4 h-4 shrink-0" />
          ) : (
            <AlertTriangle className="w-4 h-4 shrink-0" />
          )}
          <span>{statusMsg.text}</span>
        </div>
      )}

      {activeTab === 'CONFIG' ? (
        loading ? (
          <div className="bg-white rounded-2xl border border-slate-200/80 p-12 flex justify-center">
            <Loader2 className="w-6 h-6 animate-spin text-emerald-600" />
          </div>
        ) : (
          <form onSubmit={handleSaveConfig} className="space-y-4">
            {/* Seksi 1: Tampilan & Perilaku Ujian */}
            <div className="bg-white rounded-2xl border border-slate-200/80 p-4 sm:p-5 space-y-4">
              <h2 className="text-sm font-bold text-slate-900">1. Tampilan & Perilaku Ujian</h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                    Nama Aplikasi CBT (Halaman Login Siswa)
                  </label>
                  <input
                    type="text"
                    value={appTitle}
                    onChange={(e) => setAppTitle(e.target.value)}
                    required
                    className="w-full min-h-[40px] rounded-xl border border-slate-300 px-3 py-2 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                    Subjudul Halaman CBT
                  </label>
                  <input
                    type="text"
                    value={appSubtitle}
                    onChange={(e) => setAppSubtitle(e.target.value)}
                    required
                    className="w-full min-h-[40px] rounded-xl border border-slate-300 px-3 py-2 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                    Batas Maksimal Pelanggaran Default (Diskualifikasi / Kunci)
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={50}
                    value={maxViolations}
                    onChange={(e) => setMaxViolations(Number(e.target.value))}
                    className="w-full min-h-[40px] rounded-xl border border-slate-300 px-3 py-2 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                    Toleransi Kunci Orientasi Portrait (Detik)
                  </label>
                  <input
                    type="number"
                    min={5}
                    max={120}
                    value={portraitGraceSeconds}
                    onChange={(e) => setPortraitGraceSeconds(Number(e.target.value))}
                    className="w-full min-h-[40px] rounded-xl border border-slate-300 px-3 py-2 text-xs"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-1">
                <label className="flex items-start gap-2.5 p-3 rounded-xl border border-slate-200 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={showExamResult}
                    onChange={(e) => setShowExamResult(e.target.checked)}
                    className="mt-0.5 rounded text-emerald-600"
                  />
                  <span className="text-xs text-slate-700">
                    <strong className="block text-slate-900">Tampilkan Hasil ke Siswa</strong>
                    Siswa dapat melihat nilai & detail setelah selesai.
                  </span>
                </label>
                <label className="flex items-start gap-2.5 p-3 rounded-xl border border-slate-200 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={enableEssayCanvas}
                    onChange={(e) => setEnableEssayCanvas(e.target.checked)}
                    className="mt-0.5 rounded text-emerald-600"
                  />
                  <span className="text-xs text-slate-700">
                    <strong className="block text-slate-900">Aktifkan Kanvas Esai</strong>
                    Izinkan siswa menulis/menggambar rumus di kanvas esai.
                  </span>
                </label>
                <label className="flex items-start gap-2.5 p-3 rounded-xl border border-slate-200 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={enablePortraitLock}
                    onChange={(e) => setEnablePortraitLock(e.target.checked)}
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
              <h2 className="text-sm font-bold text-slate-900">2. Periode Input Soal & Otomatisasi Cron</h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                    Mulai Periode Input Soal Guru (Opsional)
                  </label>
                  <input
                    type="datetime-local"
                    value={questionInputStart}
                    onChange={(e) => setQuestionInputStart(e.target.value)}
                    className="w-full min-h-[40px] rounded-xl border border-slate-300 px-3 py-2 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                    Batas Akhir Input Soal Guru (Opsional)
                  </label>
                  <input
                    type="datetime-local"
                    value={questionInputEnd}
                    onChange={(e) => setQuestionInputEnd(e.target.value)}
                    className="w-full min-h-[40px] rounded-xl border border-slate-300 px-3 py-2 text-xs"
                  />
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <label className="flex items-start gap-2.5 p-3 rounded-xl border border-slate-200 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={autoActivateExams}
                    onChange={(e) => setAutoActivateExams(e.target.checked)}
                    className="mt-0.5 rounded text-emerald-600"
                  />
                  <span className="text-xs text-slate-700">
                    <strong className="block text-slate-900">Auto-Activate Jadwal</strong>
                    Aktifkan & tutup ujian otomatis sesuai waktu jadwal.
                  </span>
                </label>
                <label className="flex items-start gap-2.5 p-3 rounded-xl border border-slate-200 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={autoTimeoutAttempts}
                    onChange={(e) => setAutoTimeoutAttempts(e.target.checked)}
                    className="mt-0.5 rounded text-emerald-600"
                  />
                  <span className="text-xs text-slate-700">
                    <strong className="block text-slate-900">Auto-Timeout Sesi</strong>
                    Kumpulkan otomatis sesi siswa yang melewati batas waktu.
                  </span>
                </label>
                <label className="flex items-start gap-2.5 p-3 rounded-xl border border-slate-200 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={enableTeacherReminder}
                    onChange={(e) => setEnableTeacherReminder(e.target.checked)}
                    className="mt-0.5 rounded text-emerald-600"
                  />
                  <span className="text-xs text-slate-700">
                    <strong className="block text-slate-900">Pengingat Email &amp; In-App</strong>
                    Kirim pengingat berkala H-72/H-24 ke guru &amp; admin jika soal belum lengkap.
                  </span>
                </label>
                <label className="flex items-start gap-2.5 p-3 rounded-xl border border-slate-200 cursor-pointer sm:col-span-3">
                  <input
                    type="checkbox"
                    checked={allowStudentExamCard}
                    onChange={(e) => setAllowStudentExamCard(e.target.checked)}
                    className="mt-0.5 rounded text-emerald-600"
                  />
                  <span className="text-xs text-slate-700">
                    <strong className="block text-slate-900">Izinkan Peserta Lihat Kartu Ujian (Semester Aktif)</strong>
                    Membuka akses global kartu ujian CBT bagi siswa di portal siswa dan /cbt (tetap dikombinasikan dengan izin per siswa &amp; otomatis tertutup saat berganti semester).
                  </span>
                </label>
              </div>
            </div>

            {/* Seksi 3: Integrasi AI Opsional */}
            <div className="bg-white rounded-2xl border border-slate-200/80 p-4 sm:p-5 space-y-4">
              <h2 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                <Sparkles className="w-4 h-4 text-violet-600" />
                3. Integrasi AI Opsional (Koreksi Esai & Kanvas ke LaTeX)
              </h2>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                    Provider AI
                  </label>
                  <select
                    value={aiProvider}
                    onChange={(e) => setAiProvider(e.target.value as CbtAiProvider)}
                    className="w-full min-h-[40px] rounded-xl border border-slate-300 px-3 py-2 text-xs bg-white"
                  >
                    <option value="NONE">Nonaktif (Koreksi Manual)</option>
                    <option value="ANTHROPIC">Anthropic Claude API</option>
                    <option value="GEMINI">Google Gemini API</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                    Nama Model (Opsional)
                  </label>
                  <input
                    type="text"
                    value={aiModel}
                    onChange={(e) => setAiModel(e.target.value)}
                    placeholder={
                      aiProvider === 'ANTHROPIC'
                        ? 'claude-3-5-haiku-latest'
                        : aiProvider === 'GEMINI'
                        ? 'gemini-2.5-flash'
                        : 'Kosongkan jika nonaktif'
                    }
                    className="w-full min-h-[40px] rounded-xl border border-slate-300 px-3 py-2 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                    API Key {hasAiApiKey ? '(Sudah Tersimpan Terenkripsi)' : '(Opsional)'}
                  </label>
                  <input
                    type="password"
                    value={aiApiKey}
                    onChange={(e) => setAiApiKey(e.target.value)}
                    placeholder={hasAiApiKey ? 'Isi hanya jika ingin mengganti key' : 'Tempel API Key...'}
                    className="w-full min-h-[40px] rounded-xl border border-slate-300 px-3 py-2 text-xs"
                  />
                  {hasAiApiKey && (
                    <label className="mt-1.5 inline-flex items-center gap-1.5 text-[11px] text-rose-700 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={clearAiKey}
                        onChange={(e) => setClearAiKey(e.target.checked)}
                      />
                      Hapus API Key tersimpan
                    </label>
                  )}
                </div>
              </div>
            </div>

            <div className="flex items-center justify-between gap-3">
              {!canEditConfig ? (
                <p className="text-xs text-amber-700 font-medium">
                  Mode baca saja — perubahan konfigurasi hanya dapat disimpan oleh Superadmin / Operator.
                </p>
              ) : (
                <span />
              )}
              {canEditConfig && (
                <button
                  type="submit"
                  disabled={saving || !configured}
                  className="min-h-[42px] inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold shadow-xs transition disabled:opacity-50"
                >
                  {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
                  Simpan Konfigurasi CBT
                </button>
              )}
            </div>
          </form>
        )
      ) : (
        /* Tab Log Aktivitas */
        <div className="bg-white rounded-2xl border border-slate-200/80 p-4 sm:p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex flex-wrap items-center gap-2 flex-1 min-w-[240px]">
              <div className="relative flex-1 min-w-[200px]">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="search"
                  value={logsSearch}
                  onChange={(e) => {
                    setLogsSearch(e.target.value);
                    setLogsPage(1);
                  }}
                  placeholder="Cari nama aktor, aksi, atau ringkasan..."
                  className="w-full min-h-[38px] rounded-xl border border-slate-300 pl-9 pr-3 py-1.5 text-xs"
                />
              </div>
              <select
                value={logsAction}
                onChange={(e) => {
                  setLogsAction(e.target.value);
                  setLogsPage(1);
                }}
                className="min-h-[38px] rounded-xl border border-slate-300 px-3 py-1.5 text-xs bg-white"
              >
                <option value="">Semua Aksi</option>
                <option value="UPDATE_CONFIG">UPDATE_CONFIG</option>
                <option value="GENERATE_ACCOUNTS">GENERATE_ACCOUNTS</option>
                <option value="PRINT_CARDS">PRINT_CARDS</option>
                <option value="CREATE_EXAM">CREATE_EXAM</option>
                <option value="SAVE_QUESTIONS">SAVE_QUESTIONS</option>
                <option value="UNLOCK_ATTEMPT">UNLOCK_ATTEMPT</option>
                <option value="RESET_ATTEMPT">RESET_ATTEMPT</option>
                <option value="BROADCAST_NOTIF">BROADCAST_NOTIF</option>
                <option value="SYNC_GRADES">SYNC_GRADES</option>
              </select>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => void loadLogs()}
                disabled={logsLoading}
                className="min-h-[38px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${logsLoading ? 'animate-spin' : ''}`} />
                Segarkan
              </button>
              <button
                type="button"
                onClick={handleExportLogsCsv}
                disabled={logs.length === 0}
                className="min-h-[38px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold disabled:opacity-40"
              >
                <Download className="w-3.5 h-3.5" />
                Export CSV
              </button>
            </div>
          </div>

          <div className="overflow-x-auto rounded-xl border border-slate-200">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 text-slate-600 font-semibold border-b border-slate-200">
                <tr>
                  <th className="px-3 py-2.5">Waktu</th>
                  <th className="px-3 py-2.5">Aktor</th>
                  <th className="px-3 py-2.5">Aksi</th>
                  <th className="px-3 py-2.5">Ringkasan</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {logsLoading ? (
                  <tr>
                    <td colSpan={4} className="px-3 py-10 text-center text-slate-400">
                      <Loader2 className="w-5 h-5 animate-spin mx-auto" />
                    </td>
                  </tr>
                ) : logs.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="px-3 py-10 text-center text-slate-400">
                      Tidak ada log aktivitas ditemukan.
                    </td>
                  </tr>
                ) : (
                  logs.map((log) => (
                    <tr key={log.id} className="hover:bg-slate-50/70">
                      <td className="px-3 py-2.5 whitespace-nowrap text-slate-500">
                        {new Date(log.created_at).toLocaleString('id-ID')}
                      </td>
                      <td className="px-3 py-2.5">
                        <div className="font-semibold text-slate-800">{log.actor_name}</div>
                        <div className="text-[10px] text-slate-400">{log.actor_role}</div>
                      </td>
                      <td className="px-3 py-2.5 whitespace-nowrap">
                        <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-700 font-mono text-[10px]">
                          {log.action}
                        </span>
                      </td>
                      <td className="px-3 py-2.5 text-slate-700">{log.summary}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          {logsTotal > 25 && (
            <div className="flex items-center justify-between text-xs text-slate-600">
              <span>
                Menampilkan {logs.length} dari {logsTotal} log
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={logsPage <= 1}
                  onClick={() => setLogsPage((p) => Math.max(1, p - 1))}
                  className="px-3 py-1.5 rounded-lg border border-slate-200 disabled:opacity-40"
                >
                  Sebelumnya
                </button>
                <span className="font-semibold">Hal {logsPage}</span>
                <button
                  type="button"
                  disabled={logsPage * 25 >= logsTotal}
                  onClick={() => setLogsPage((p) => p + 1)}
                  className="px-3 py-1.5 rounded-lg border border-slate-200 disabled:opacity-40"
                >
                  Berikutnya
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
