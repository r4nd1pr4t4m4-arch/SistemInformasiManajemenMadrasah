'use client';

import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import Link from 'next/link';
import QRCode from 'qrcode';
import {
  Award,
  Briefcase,
  CalendarOff,
  CheckCircle2,
  CreditCard,
  Loader2,
  Lock,
  LogIn,
  Plus,
  RefreshCw,
  ShieldAlert,
  XCircle,
} from 'lucide-react';
import { clearPortalSessionCache } from '@/lib/hooks/use-portal-session';
import {
  AkademikErrorBanner,
  AkademikModal,
  AkademikToast,
  useAkademikToast,
} from '@/components/portal/akademik/akademik-ui';
import { buildVerificationUrl } from '@/lib/verification/document-verify';
import { parseDecimalInput } from '@/lib/validation/decimal';
import { DecimalInput } from '@/components/ui/decimal-input';

interface TeacherOpt {
  id: string;
  full_name: string;
  nip: string | null;
  nuptk: string | null;
  staff_type: string;
  employment_status: string | null;
}

interface LeaveRow {
  id: string;
  leave_type: string;
  start_date: string;
  end_date: string;
  reason: string;
  reviewer_notes?: string | null;
  status: 'MENUNGGU' | 'DISETUJUI' | 'DITOLAK';
  teacher?: { full_name: string; nip: string | null } | null;
}

interface HistoryRow {
  id: string;
  position_title: string;
  unit_or_institution: string | null;
  start_date: string | null;
  end_date: string | null;
  teacher?: { full_name: string } | null;
}

interface EvalRow {
  id: string;
  record_type: string;
  title: string;
  period_year: number;
  score: number | null;
  teacher?: { full_name: string } | null;
}

interface LeaveReviewTarget {
  leave: LeaveRow;
  decision: 'DISETUJUI' | 'DITOLAK';
}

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

async function parseJsonSafe(res: Response): Promise<Record<string, unknown>> {
  try {
    const parsed: unknown = await res.json();
    if (parsed && typeof parsed === 'object') {
      return parsed as Record<string, unknown>;
    }
    return {};
  } catch {
    return {};
  }
}

export default function SdmGtkModernPage() {
  const [tab, setTab] = useState<'CUTI' | 'RIWAYAT' | 'PKG' | 'IDCARD'>('CUTI');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [authStatus, setAuthStatus] = useState<null | 'unauthenticated' | 'forbidden'>(null);

  const [saving, setSaving] = useState(false);
  const [canManage, setCanManage] = useState(false);
  const [canViewAll, setCanViewAll] = useState(false);
  const [myTeacherId, setMyTeacherId] = useState<string | null>(null);

  const { toast, showToast, dismissToast } = useAkademikToast();

  const [teachers, setTeachers] = useState<TeacherOpt[]>([]);
  const [leaves, setLeaves] = useState<LeaveRow[]>([]);
  const [histories, setHistories] = useState<HistoryRow[]>([]);
  const [evaluations, setEvaluations] = useState<EvalRow[]>([]);

  const [selectedCardTeacherId, setSelectedCardTeacherId] = useState('');
  const [cardQrUrl, setCardQrUrl] = useState('');

  const [reviewTarget, setReviewTarget] = useState<LeaveReviewTarget | null>(null);
  const [reviewerNotes, setReviewerNotes] = useState('');

  const [leaveForm, setLeaveForm] = useState(() => {
    const today = getTodayWibIso();
    return {
      teacher_id: '',
      leave_type: 'TAHUNAN' as 'TAHUNAN' | 'SAKIT' | 'MELAHIRKAN' | 'DINAS' | 'LAINNYA',
      start_date: today,
      end_date: today,
      reason: '',
    };
  });
  const [histForm, setHistForm] = useState({
    teacher_id: '',
    position_title: '',
    unit_or_institution: '',
    start_date: '',
  });
  const [evalForm, setEvalForm] = useState({
    teacher_id: '',
    record_type: 'PKG' as 'PKG' | 'SUPERVISI' | 'DIKLAT' | 'SERTIFIKASI',
    title: '',
    period_year: new Date().getFullYear(),
    score: '90',
  });

  const abortRef = useRef<AbortController | null>(null);
  const requestIdRef = useRef(0);
  const hasLoadedOnceRef = useRef(false);
  const savingRef = useRef(false);

  const loadData = useCallback(async (isManualRefresh = false) => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    const reqId = ++requestIdRef.current;
    if (isManualRefresh || hasLoadedOnceRef.current) {
      setRefreshing(true);
    } else {
      setLoading(true);
    }
    setLoadError(null);

    try {
      const res = await fetch('/api/sdm/gtk-modern', {
        cache: 'no-store',
        signal: controller.signal,
      });
      const data = await parseJsonSafe(res);
      if (reqId !== requestIdRef.current || controller.signal.aborted) return;

      if (res.status === 401) {
        clearPortalSessionCache();
        setAuthStatus('unauthenticated');
        return;
      }
      if (res.status === 403) {
        setAuthStatus('forbidden');
        return;
      }
      if (!res.ok) {
        setLoadError(
          typeof data.error === 'string' ? data.error : 'Gagal memuat data SDM GTK.'
        );
        return;
      }

      hasLoadedOnceRef.current = true;
      setAuthStatus(null);
      setCanManage(Boolean(data.canManage ?? data.isAdmin));
      setCanViewAll(Boolean(data.canViewAll ?? data.isAdmin));
      setMyTeacherId(typeof data.myTeacherId === 'string' ? data.myTeacherId : null);

      const tList = Array.isArray(data.teachers) ? (data.teachers as TeacherOpt[]) : [];
      setTeachers(tList);
      setLeaves(Array.isArray(data.leaves) ? (data.leaves as LeaveRow[]) : []);
      setHistories(Array.isArray(data.histories) ? (data.histories as HistoryRow[]) : []);
      setEvaluations(Array.isArray(data.evaluations) ? (data.evaluations as EvalRow[]) : []);
      if (tList.length > 0) {
        setSelectedCardTeacherId((prev) =>
          prev && tList.some((t) => t.id === prev) ? prev : tList[0].id
        );
      }
    } catch (err) {
      if (
        (err instanceof DOMException && err.name === 'AbortError') ||
        controller.signal.aborted ||
        reqId !== requestIdRef.current
      ) {
        return;
      }
      setLoadError('Tidak dapat terhubung ke server. Periksa koneksi jaringan Anda.');
    } finally {
      if (reqId === requestIdRef.current) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadData(false);
    }, 0);
    return () => {
      window.clearTimeout(timer);
      abortRef.current?.abort();
    };
  }, [loadData]);

  const activeCardTeacher =
    teachers.find((t) => t.id === selectedCardTeacherId) || teachers[0] || null;

  useEffect(() => {
    if (!activeCardTeacher) return;
    let cancelled = false;
    const ref = activeCardTeacher.nip || activeCardTeacher.nuptk || activeCardTeacher.id;
    const url = buildVerificationUrl({ ref });
    QRCode.toDataURL(url, { width: 160, margin: 1 })
      .then((u) => {
        if (!cancelled) setCardQrUrl(u);
      })
      .catch(() => {
        if (!cancelled) setCardQrUrl('');
      });
    return () => {
      cancelled = true;
    };
  }, [activeCardTeacher]);

  async function postAction(payload: Record<string, unknown>, msg: string) {
    if (savingRef.current) return false;
    savingRef.current = true;
    setSaving(true);
    try {
      const res = await fetch('/api/sdm/gtk-modern', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await parseJsonSafe(res);
      if (res.status === 401) {
        clearPortalSessionCache();
        setReviewTarget(null);
        setAuthStatus('unauthenticated');
        return false;
      }
      if (res.status === 403) {
        setCanManage(false);
        showToast(
          'error',
          typeof data.error === 'string'
            ? data.error
            : 'Akses ditolak. Peran Anda tidak memiliki izin melakukan aksi ini.'
        );
        return false;
      }
      if (!res.ok) {
        showToast(
          'error',
          typeof data.error === 'string' ? data.error : 'Gagal menyimpan data.'
        );
        return false;
      }
      showToast('success', msg);
      await loadData(true);
      return true;
    } catch {
      showToast('error', 'Terjadi kesalahan jaringan saat menyimpan data.');
      return false;
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }

  async function handleConfirmReview() {
    if (!reviewTarget) return;
    if (!canManage) {
      showToast('error', 'Hanya Admin/TU yang dapat menyetujui atau menolak cuti.');
      setReviewTarget(null);
      return;
    }
    const ok = await postAction(
      {
        action: 'REVIEW_LEAVE',
        id: reviewTarget.leave.id,
        status: reviewTarget.decision,
        reviewer_notes: reviewerNotes.trim() || null,
      },
      reviewTarget.decision === 'DISETUJUI'
        ? 'Pengajuan cuti berhasil disetujui.'
        : 'Pengajuan cuti berhasil ditolak.'
    );
    if (ok) {
      setReviewTarget(null);
      setReviewerNotes('');
    }
  }

  if (authStatus === 'unauthenticated') {
    return (
      <div className="max-w-lg mx-auto my-12 bg-white rounded-2xl border border-slate-200 p-6 sm:p-8 text-center space-y-4 shadow-sm">
        <div className="w-12 h-12 rounded-2xl bg-amber-50 text-amber-600 flex items-center justify-center mx-auto">
          <LogIn className="w-6 h-6" />
        </div>
        <div className="space-y-1">
          <h1 className="text-lg font-bold text-slate-900">Sesi Berakhir</h1>
          <p className="text-sm text-slate-500">
            Sesi login Anda telah habis. Silakan masuk kembali untuk mengakses modul SDM GTK.
          </p>
        </div>
        <Link
          href="/login?next=/portal/sdm/gtk-kinerja"
          className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-emerald-600 text-white text-sm font-semibold hover:bg-emerald-700 transition"
        >
          <LogIn className="w-4 h-4" />
          Masuk Kembali
        </Link>
      </div>
    );
  }

  if (authStatus === 'forbidden') {
    return (
      <div className="max-w-lg mx-auto my-12 bg-white rounded-2xl border border-rose-200 p-6 sm:p-8 text-center space-y-4 shadow-sm">
        <div className="w-12 h-12 rounded-2xl bg-rose-50 text-rose-600 flex items-center justify-center mx-auto">
          <ShieldAlert className="w-6 h-6" />
        </div>
        <div className="space-y-1">
          <h1 className="text-lg font-bold text-slate-900">Akses Ditolak</h1>
          <p className="text-sm text-slate-500">
            Peran akun Anda tidak memiliki izin untuk mengakses halaman SDM GTK Modern.
          </p>
        </div>
        <Link
          href="/portal"
          className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl border border-slate-200 bg-white text-slate-700 text-sm font-semibold hover:bg-slate-50 transition"
        >
          Kembali ke Beranda Portal
        </Link>
      </div>
    );
  }

  const canSubmitLeave = canManage || Boolean(myTeacherId);

  return (
    <div className="w-full min-w-0 max-w-6xl mx-auto space-y-5 sm:space-y-6">
      <AkademikToast toast={toast} onDismiss={dismissToast} />

      <AkademikErrorBanner error={loadError} onRetry={() => void loadData(true)} />

      <div className="glass-card rounded-3xl p-4 sm:p-6 space-y-4 min-w-0">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-base sm:text-lg font-extrabold text-slate-900 flex items-center gap-2">
                <Briefcase className="w-5 h-5 text-emerald-700 shrink-0" />
                <span>Manajemen SDM GTK Modern (Cuti, Riwayat, PKG &amp; ID Card)</span>
              </h1>
              {canViewAll && !canManage && !loading && (
                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-slate-100 text-slate-600 border border-slate-200">
                  <Lock className="w-3 h-3" />
                  Mode Lihat Saja
                </span>
              )}
            </div>
            <p className="text-xs text-slate-500 mt-0.5 leading-relaxed">
              Kelola cuti/izin GTK, riwayat jabatan kepegawaian, PKG/Supervisi/Diklat, dan Kartu
              Identitas Digital GTK ber-QR.
            </p>
          </div>
          <button
            type="button"
            disabled={loading || refreshing}
            onClick={() => void loadData(true)}
            className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 min-h-[38px] rounded-xl border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-50 text-xs font-semibold text-slate-700 transition shrink-0 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading || refreshing ? 'animate-spin' : ''}`} />
            Segarkan
          </button>
        </div>

        <div
          role="tablist"
          aria-label="Tab SDM GTK Modern"
          className="flex flex-wrap gap-2 border-b border-slate-200 pb-3"
        >
          {(
            [
              { id: 'CUTI', label: `Cuti & Izin (${leaves.length})`, icon: CalendarOff },
              { id: 'RIWAYAT', label: `Riwayat Jabatan (${histories.length})`, icon: Briefcase },
              { id: 'PKG', label: `PKG & Diklat (${evaluations.length})`, icon: Award },
              { id: 'IDCARD', label: 'ID Card Digital GTK', icon: CreditCard },
            ] as const
          ).map((t) => {
            const Icon = t.icon;
            const active = tab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setTab(t.id)}
                className={`inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[38px] rounded-xl text-xs font-semibold transition cursor-pointer ${
                  active
                    ? 'bg-emerald-700 text-white shadow-xs'
                    : 'bg-white border border-slate-200 text-slate-600 hover:bg-slate-50'
                }`}
              >
                <Icon className="w-3.5 h-3.5 shrink-0" /> {t.label}
              </button>
            );
          })}
        </div>

        <div className={`transition-opacity ${refreshing ? 'opacity-65' : ''}`}>
          {tab === 'CUTI' && (
            <div className="space-y-4 text-xs">
              {canSubmitLeave && (
                <form
                  onSubmit={async (e: FormEvent) => {
                    e.preventDefault();
                    if (savingRef.current) return;
                    if (canManage && !leaveForm.teacher_id && !myTeacherId) {
                      showToast('error', 'Pilih GTK terlebih dahulu.');
                      return;
                    }
                    if (leaveForm.end_date < leaveForm.start_date) {
                      showToast(
                        'error',
                        'Tanggal selesai tidak boleh lebih awal dari tanggal mulai.'
                      );
                      return;
                    }
                    const trimmedReason = leaveForm.reason.trim();
                    if (trimmedReason.length < 3) {
                      showToast('error', 'Alasan cuti/izin minimal 3 karakter.');
                      return;
                    }
                    const ok = await postAction(
                      {
                        action: 'CREATE_LEAVE',
                        leave_type: leaveForm.leave_type,
                        start_date: leaveForm.start_date,
                        end_date: leaveForm.end_date,
                        reason: trimmedReason,
                        teacher_id: canManage ? leaveForm.teacher_id || undefined : undefined,
                      },
                      'Pengajuan cuti/izin GTK berhasil dikirim.'
                    );
                    if (ok) setLeaveForm((p) => ({ ...p, reason: '' }));
                  }}
                  className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5 p-4 rounded-2xl bg-slate-50 border border-slate-200/80"
                >
                  {canManage && (
                    <select
                      aria-label="Pilih GTK untuk cuti"
                      value={leaveForm.teacher_id}
                      onChange={(e) => setLeaveForm({ ...leaveForm, teacher_id: e.target.value })}
                      className="w-full min-w-0 max-w-full min-h-[38px] rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm sm:text-xs"
                    >
                      <option value="">
                        {myTeacherId ? '-- Diri Sendiri / Pilih GTK --' : '-- Pilih GTK --'}
                      </option>
                      {teachers.map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.full_name}
                        </option>
                      ))}
                    </select>
                  )}
                  <select
                    aria-label="Jenis cuti atau izin"
                    value={leaveForm.leave_type}
                    onChange={(e) =>
                      setLeaveForm({
                        ...leaveForm,
                        leave_type: e.target.value as typeof leaveForm.leave_type,
                      })
                    }
                    className="w-full min-w-0 max-w-full min-h-[38px] rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm sm:text-xs"
                  >
                    <option value="TAHUNAN">Cuti Tahunan</option>
                    <option value="SAKIT">Cuti Sakit</option>
                    <option value="MELAHIRKAN">Cuti Melahirkan</option>
                    <option value="DINAS">Tugas Dinas</option>
                    <option value="LAINNYA">Lainnya</option>
                  </select>
                  <input
                    type="date"
                    aria-label="Tanggal mulai cuti"
                    required
                    value={leaveForm.start_date}
                    onChange={(e) => {
                      const nextStart = e.target.value;
                      setLeaveForm((prev) => ({
                        ...prev,
                        start_date: nextStart,
                        end_date:
                          prev.end_date && nextStart && prev.end_date < nextStart
                            ? nextStart
                            : prev.end_date,
                      }));
                    }}
                    className="w-full min-w-0 max-w-full min-h-[38px] rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm sm:text-xs"
                  />
                  <input
                    type="date"
                    aria-label="Tanggal selesai cuti"
                    required
                    min={leaveForm.start_date}
                    value={leaveForm.end_date}
                    onChange={(e) => setLeaveForm({ ...leaveForm, end_date: e.target.value })}
                    className="w-full min-w-0 max-w-full min-h-[38px] rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm sm:text-xs"
                  />
                  <input
                    required
                    minLength={3}
                    aria-label="Alasan cuti atau izin"
                    value={leaveForm.reason}
                    onChange={(e) => setLeaveForm({ ...leaveForm, reason: e.target.value })}
                    placeholder="Alasan cuti/izin *"
                    className="w-full min-w-0 max-w-full min-h-[38px] rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm sm:text-xs"
                  />
                  <div className="sm:col-span-2 lg:col-span-5 flex justify-end">
                    <button
                      type="submit"
                      disabled={saving}
                      className="inline-flex items-center gap-1.5 px-4 py-2 min-h-[38px] rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white font-semibold transition cursor-pointer"
                    >
                      {saving ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Plus className="w-3.5 h-3.5" />
                      )}
                      Ajukan Cuti / Izin
                    </button>
                  </div>
                </form>
              )}

              <div className="space-y-2">
                {leaves.length === 0 ? (
                  <div className="rounded-2xl bg-slate-50 border border-dashed border-slate-200 p-8 text-center text-slate-500">
                    {loading
                      ? 'Memuat data cuti & izin...'
                      : 'Belum ada pengajuan cuti atau izin GTK.'}
                  </div>
                ) : (
                  leaves.map((l) => (
                    <div
                      key={l.id}
                      className="modular-card rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 border border-slate-200/80"
                    >
                      <div className="min-w-0 space-y-0.5">
                        <p className="font-bold text-slate-900 break-words">
                          {l.teacher?.full_name || 'GTK'} — {l.leave_type} ({l.start_date} s/d{' '}
                          {l.end_date})
                        </p>
                        <p className="text-slate-600 break-words">{l.reason}</p>
                        {l.reviewer_notes && (
                          <p className="text-[11px] text-slate-500 italic break-words">
                            Catatan reviewer: {l.reviewer_notes}
                          </p>
                        )}
                      </div>
                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        <span
                          className={`px-2.5 py-1 rounded-full text-[10px] font-bold ${
                            l.status === 'DISETUJUI'
                              ? 'bg-emerald-100 text-emerald-800'
                              : l.status === 'DITOLAK'
                                ? 'bg-rose-100 text-rose-800'
                                : 'bg-amber-100 text-amber-800'
                          }`}
                        >
                          {l.status}
                        </span>
                        {canManage && l.status === 'MENUNGGU' && (
                          <>
                            <button
                              type="button"
                              disabled={saving}
                              onClick={() => {
                                setReviewerNotes('');
                                setReviewTarget({ leave: l, decision: 'DISETUJUI' });
                              }}
                              className="px-3 py-1.5 min-h-[34px] rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white font-semibold transition cursor-pointer"
                            >
                              Setujui
                            </button>
                            <button
                              type="button"
                              disabled={saving}
                              onClick={() => {
                                setReviewerNotes('');
                                setReviewTarget({ leave: l, decision: 'DITOLAK' });
                              }}
                              className="px-3 py-1.5 min-h-[34px] rounded-lg bg-rose-50 hover:bg-rose-100 disabled:opacity-50 text-rose-700 border border-rose-200 font-semibold transition cursor-pointer"
                            >
                              Tolak
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}

          {tab === 'RIWAYAT' && (
            <div className="space-y-4 text-xs">
              {canManage && (
                <form
                  onSubmit={async (e: FormEvent) => {
                    e.preventDefault();
                    if (savingRef.current) return;
                    if (!histForm.teacher_id) {
                      showToast('error', 'Pilih GTK terlebih dahulu.');
                      return;
                    }
                    const trimmedTitle = histForm.position_title.trim();
                    if (trimmedTitle.length < 2) {
                      showToast('error', 'Nama jabatan minimal 2 karakter.');
                      return;
                    }
                    const ok = await postAction(
                      {
                        action: 'CREATE_HISTORY',
                        teacher_id: histForm.teacher_id,
                        position_title: trimmedTitle,
                        unit_or_institution: histForm.unit_or_institution.trim() || null,
                        start_date: histForm.start_date || null,
                      },
                      'Riwayat jabatan kepegawaian berhasil ditambahkan.'
                    );
                    if (ok) {
                      setHistForm({
                        teacher_id: '',
                        position_title: '',
                        unit_or_institution: '',
                        start_date: '',
                      });
                    }
                  }}
                  className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5 p-4 rounded-2xl bg-slate-50 border border-slate-200/80"
                >
                  <select
                    required
                    aria-label="Pilih GTK untuk riwayat jabatan"
                    value={histForm.teacher_id}
                    onChange={(e) => setHistForm({ ...histForm, teacher_id: e.target.value })}
                    className="w-full min-w-0 max-w-full min-h-[38px] rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm sm:text-xs"
                  >
                    <option value="">-- Pilih GTK --</option>
                    {teachers.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.full_name}
                      </option>
                    ))}
                  </select>
                  <input
                    required
                    minLength={2}
                    aria-label="Nama jabatan"
                    value={histForm.position_title}
                    onChange={(e) => setHistForm({ ...histForm, position_title: e.target.value })}
                    placeholder="Jabatan (mis. Waka Kurikulum) *"
                    className="w-full min-w-0 max-w-full min-h-[38px] rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm sm:text-xs"
                  />
                  <input
                    aria-label="Unit atau lembaga"
                    value={histForm.unit_or_institution}
                    onChange={(e) =>
                      setHistForm({ ...histForm, unit_or_institution: e.target.value })
                    }
                    placeholder="Unit / Lembaga"
                    className="w-full min-w-0 max-w-full min-h-[38px] rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm sm:text-xs"
                  />
                  <input
                    type="date"
                    aria-label="Tanggal mulai jabatan"
                    value={histForm.start_date}
                    onChange={(e) => setHistForm({ ...histForm, start_date: e.target.value })}
                    className="w-full min-w-0 max-w-full min-h-[38px] rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm sm:text-xs"
                  />
                  <button
                    type="submit"
                    disabled={saving}
                    className="inline-flex items-center justify-center gap-1 px-3 py-2 min-h-[38px] rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white font-semibold transition cursor-pointer"
                  >
                    {saving ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Plus className="w-3.5 h-3.5" />
                    )}{' '}
                    Tambah
                  </button>
                </form>
              )}
              <div className="space-y-2">
                {histories.length === 0 ? (
                  <div className="rounded-2xl bg-slate-50 border border-dashed border-slate-200 p-8 text-center text-slate-500">
                    {loading
                      ? 'Memuat riwayat jabatan...'
                      : 'Belum ada riwayat jabatan kepegawaian tercatat.'}
                  </div>
                ) : (
                  histories.map((h) => (
                    <div
                      key={h.id}
                      className="modular-card rounded-2xl p-4 border border-slate-200/80 space-y-0.5"
                    >
                      <p className="font-bold text-slate-900 break-words">
                        {h.teacher?.full_name || 'GTK'} — {h.position_title}
                      </p>
                      <p className="text-slate-500 text-[11px] break-words">
                        {h.unit_or_institution || '-'} • {h.start_date || '-'} s/d{' '}
                        {h.end_date || 'Sekarang'}
                      </p>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}

          {tab === 'PKG' && (
            <div className="space-y-4 text-xs">
              {canManage && (
                <form
                  onSubmit={async (e: FormEvent) => {
                    e.preventDefault();
                    if (savingRef.current) return;
                    if (!evalForm.teacher_id) {
                      showToast('error', 'Pilih GTK terlebih dahulu.');
                      return;
                    }
                    const trimmedTitle = evalForm.title.trim();
                    if (trimmedTitle.length < 3) {
                      showToast('error', 'Judul PKG/Diklat minimal 3 karakter.');
                      return;
                    }
                    const trimmedScore = evalForm.score.trim();
                    const parsedScore =
                      trimmedScore === '' ? null : parseDecimalInput(trimmedScore);
                    if (
                      trimmedScore !== '' &&
                      (parsedScore === null || parsedScore < 0 || parsedScore > 100)
                    ) {
                      showToast('error', 'Nilai harus berupa angka antara 0 sampai 100.');
                      return;
                    }
                    const ok = await postAction(
                      {
                        action: 'CREATE_EVALUATION',
                        teacher_id: evalForm.teacher_id,
                        record_type: evalForm.record_type,
                        title: trimmedTitle,
                        period_year: evalForm.period_year,
                        score:
                          parsedScore !== null ? Math.round(parsedScore * 100) / 100 : null,
                      },
                      'Data PKG / Supervisi / Diklat berhasil disimpan.'
                    );
                    if (ok) setEvalForm((p) => ({ ...p, title: '' }));
                  }}
                  className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2.5 p-4 rounded-2xl bg-slate-50 border border-slate-200/80"
                >
                  <select
                    required
                    aria-label="Pilih GTK untuk PKG atau diklat"
                    value={evalForm.teacher_id}
                    onChange={(e) => setEvalForm({ ...evalForm, teacher_id: e.target.value })}
                    className="w-full min-w-0 max-w-full min-h-[38px] rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm sm:text-xs"
                  >
                    <option value="">-- Pilih GTK --</option>
                    {teachers.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.full_name}
                      </option>
                    ))}
                  </select>
                  <select
                    aria-label="Jenis evaluasi atau diklat"
                    value={evalForm.record_type}
                    onChange={(e) =>
                      setEvalForm({
                        ...evalForm,
                        record_type: e.target.value as typeof evalForm.record_type,
                      })
                    }
                    className="w-full min-w-0 max-w-full min-h-[38px] rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm sm:text-xs"
                  >
                    <option value="PKG">PKG (Kinerja Guru)</option>
                    <option value="SUPERVISI">Supervisi Kelas</option>
                    <option value="DIKLAT">Diklat / Pelatihan</option>
                    <option value="SERTIFIKASI">Sertifikasi</option>
                  </select>
                  <input
                    required
                    minLength={3}
                    aria-label="Judul PKG atau diklat"
                    value={evalForm.title}
                    onChange={(e) => setEvalForm({ ...evalForm, title: e.target.value })}
                    placeholder="Judul PKG / Diklat *"
                    className="lg:col-span-2 w-full min-w-0 max-w-full min-h-[38px] rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm sm:text-xs"
                  />
                  <DecimalInput
                    maxDecimals={2}
                    aria-label="Nilai evaluasi"
                    value={evalForm.score}
                    onValueChange={(next) => setEvalForm({ ...evalForm, score: next })}
                    placeholder="Nilai (0-100, mis. 88.5)"
                    className="w-full min-w-0 max-w-full min-h-[38px] rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm sm:text-xs font-mono"
                  />
                  <button
                    type="submit"
                    disabled={saving}
                    className="inline-flex items-center justify-center gap-1 px-3 py-2 min-h-[38px] rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white font-semibold transition cursor-pointer"
                  >
                    {saving ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Plus className="w-3.5 h-3.5" />
                    )}{' '}
                    Simpan
                  </button>
                </form>
              )}
              <div className="space-y-2">
                {evaluations.length === 0 ? (
                  <div className="rounded-2xl bg-slate-50 border border-dashed border-slate-200 p-8 text-center text-slate-500">
                    {loading
                      ? 'Memuat data PKG & diklat...'
                      : 'Belum ada data PKG, supervisi, atau diklat tercatat.'}
                  </div>
                ) : (
                  evaluations.map((ev) => (
                    <div
                      key={ev.id}
                      className="modular-card rounded-2xl p-4 flex flex-wrap items-center justify-between gap-2 border border-slate-200/80"
                    >
                      <div className="min-w-0">
                        <span className="px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-700 font-bold text-[10px] mr-2">
                          {ev.record_type} {ev.period_year}
                        </span>
                        <span className="font-bold text-slate-900 break-words">
                          {ev.teacher?.full_name || 'GTK'} — {ev.title}
                        </span>
                      </div>
                      {ev.score !== null && (
                        <span className="px-2.5 py-1 rounded-xl bg-emerald-50 text-emerald-800 font-mono font-bold shrink-0">
                          Nilai: {ev.score}
                        </span>
                      )}
                    </div>
                  ))
                )}
              </div>
            </div>
          )}

          {tab === 'IDCARD' && (
            <div className="space-y-4 text-xs">
              {teachers.length > 1 && (
                <select
                  aria-label="Pilih GTK untuk ID Card"
                  value={selectedCardTeacherId}
                  onChange={(e) => setSelectedCardTeacherId(e.target.value)}
                  className="w-full sm:w-auto min-h-[38px] rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm sm:text-xs font-semibold max-w-full"
                >
                  {teachers.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.full_name} ({t.staff_type})
                    </option>
                  ))}
                </select>
              )}
              {activeCardTeacher ? (
                <div className="max-w-md w-full rounded-3xl overflow-hidden shadow-xl border border-emerald-200 bg-gradient-to-br from-emerald-800 via-emerald-900 to-teal-950 text-white p-5 sm:p-6 space-y-4">
                  <div className="flex items-center justify-between gap-2 border-b border-white/15 pb-3">
                    <div className="min-w-0">
                      <p className="text-[10px] uppercase tracking-widest text-emerald-200 font-bold">
                        Kartu Identitas Digital GTK
                      </p>
                      <p className="text-sm font-extrabold">SiM-M — Resmi Lembaga</p>
                    </div>
                    <span className="px-2.5 py-0.5 rounded-full bg-white/15 text-[10px] font-bold shrink-0">
                      {activeCardTeacher.staff_type}
                    </span>
                  </div>
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                    <div className="space-y-1.5 min-w-0">
                      <p className="text-lg font-black leading-tight break-words">
                        {activeCardTeacher.full_name}
                      </p>
                      <p className="text-xs text-emerald-100 font-mono break-all">
                        NIP: {activeCardTeacher.nip || '-'}
                      </p>
                      <p className="text-xs text-emerald-100 font-mono break-all">
                        NUPTK: {activeCardTeacher.nuptk || '-'}
                      </p>
                      <p className="text-[11px] text-emerald-200">
                        Status: {activeCardTeacher.employment_status || 'AKTIF'}
                      </p>
                    </div>
                    {cardQrUrl && (
                      <div className="bg-white p-2 rounded-2xl shrink-0 self-start sm:self-center">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={cardQrUrl} alt="QR GTK" className="w-24 h-24" />
                      </div>
                    )}
                  </div>
                </div>
              ) : (
                <div className="rounded-2xl bg-slate-50 border border-dashed border-slate-200 p-8 text-center text-slate-500">
                  {loading ? 'Memuat data GTK...' : 'Belum ada data GTK untuk ditampilkan.'}
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {canManage && (
        <AkademikModal
          open={Boolean(reviewTarget)}
          onClose={() => {
            if (!saving) {
              setReviewTarget(null);
              setReviewerNotes('');
            }
          }}
          disableClose={saving}
          title={
            reviewTarget?.decision === 'DISETUJUI'
              ? 'Setujui Pengajuan Cuti?'
              : 'Tolak Pengajuan Cuti?'
          }
        >
          {reviewTarget && (
            <div className="space-y-4">
              <div className="flex items-start gap-3">
                <div
                  className={`w-10 h-10 rounded-full flex items-center justify-center shrink-0 ${
                    reviewTarget.decision === 'DISETUJUI'
                      ? 'bg-emerald-50 text-emerald-600 border border-emerald-100'
                      : 'bg-rose-50 text-rose-600 border border-rose-100'
                  }`}
                >
                  {reviewTarget.decision === 'DISETUJUI' ? (
                    <CheckCircle2 className="w-5 h-5" />
                  ) : (
                    <XCircle className="w-5 h-5" />
                  )}
                </div>
                <div className="min-w-0 text-sm text-slate-600 leading-relaxed space-y-1">
                  <p>
                    Anda akan{' '}
                    <strong className="text-slate-900">
                      {reviewTarget.decision === 'DISETUJUI' ? 'menyetujui' : 'menolak'}
                    </strong>{' '}
                    pengajuan cuti <strong>{reviewTarget.leave.leave_type}</strong> atas nama{' '}
                    <strong className="text-slate-900 break-words">
                      {reviewTarget.leave.teacher?.full_name || 'GTK'}
                    </strong>
                    .
                  </p>
                  <p className="text-xs text-slate-500">
                    Periode: {reviewTarget.leave.start_date} s/d {reviewTarget.leave.end_date}
                  </p>
                </div>
              </div>

              <div>
                <label
                  htmlFor="leave-reviewer-notes"
                  className="block text-xs font-semibold text-slate-600 mb-1"
                >
                  Catatan Reviewer (opsional)
                </label>
                <textarea
                  id="leave-reviewer-notes"
                  rows={2}
                  value={reviewerNotes}
                  onChange={(e) => setReviewerNotes(e.target.value)}
                  placeholder="Tambahkan catatan persetujuan atau alasan penolakan..."
                  className="w-full min-w-0 px-3 py-2 rounded-xl border border-slate-200 text-xs focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-500"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-100">
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => {
                    setReviewTarget(null);
                    setReviewerNotes('');
                  }}
                  className="px-4 py-2 min-h-[38px] rounded-xl border border-slate-200 text-slate-600 text-xs sm:text-sm font-semibold hover:bg-slate-50 disabled:opacity-40 transition cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void handleConfirmReview()}
                  className={`inline-flex items-center gap-1.5 px-4 py-2 min-h-[38px] rounded-xl text-white text-xs sm:text-sm font-semibold disabled:opacity-50 transition cursor-pointer ${
                    reviewTarget.decision === 'DISETUJUI'
                      ? 'bg-emerald-600 hover:bg-emerald-700'
                      : 'bg-rose-600 hover:bg-rose-700'
                  }`}
                >
                  {saving && <Loader2 className="w-4 h-4 animate-spin" />}
                  {saving
                    ? 'Memproses...'
                    : reviewTarget.decision === 'DISETUJUI'
                      ? 'Ya, Setujui'
                      : 'Ya, Tolak'}
                </button>
              </div>
            </div>
          )}
        </AkademikModal>
      )}
    </div>
  );
}
