'use client';

import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  Banknote,
  Calculator,
  CheckCircle2,
  ClipboardCheck,
  Loader2,
  PiggyBank,
  RefreshCw,
  Send,
  UserX,
  Users,
  X,
} from 'lucide-react';
import { formatRupiah, getTodayWibIso } from '@/components/portal/keuangan/kas-rkas/types';

interface StudentAccountRow {
  id: string;
  account_number: string;
  owner_name: string;
  owner_type: string;
  balance: number;
  student_id: string | null;
  classroom_id: string | null;
  auto_save_from_honorarium?: boolean;
  auto_save_amount?: number;
}

interface BatchDepositRow {
  id: string;
  batch_code: string;
  classroom_name: string;
  submitted_by_name: string;
  deposit_date: string;
  total_amount: number;
  item_count: number;
  status: 'MENUNGGU_SETOR_TELLER' | 'DIVERIFIKASI' | 'DITOLAK';
  notes?: string | null;
  rejection_reason?: string | null;
}

interface WithdrawalRequestRow {
  id: string;
  account_id: string;
  owner_name: string;
  requested_amount: number;
  planned_date: string;
  notes?: string | null;
  status: 'MENUNGGU' | 'DICAIRKAN' | 'DITOLAK';
  reviewer_notes?: string | null;
  account?: {
    id: string;
    account_number: string;
    owner_name: string;
    owner_type: string;
    balance: number;
  } | null;
}

interface DailyClosingRow {
  id: string;
  closing_date: string;
  total_deposit: number;
  total_withdrawal: number;
  total_fee: number;
  net_cash_flow: number;
  physical_cash_counted: number;
  cash_discrepancy: number;
  closed_by_name?: string | null;
  notes?: string | null;
}

const INPUT_CLS =
  'w-full min-h-[40px] rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-600';

export default function TabunganPengayaanPage() {
  const [tab, setTab] = useState<'BATCH' | 'PENARIKAN' | 'TELLER' | 'GTK_CLOSE'>('BATCH');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const [perms, setPerms] = useState({
    canManageSavings: false,
    canViewSavings: false,
    canManageHonor: false,
    isWaliKelas: false,
  });
  const [batchDeposits, setBatchDeposits] = useState<BatchDepositRow[]>([]);
  const [withdrawalRequests, setWithdrawalRequests] = useState<WithdrawalRequestRow[]>([]);
  const [dailyClosings, setDailyClosings] = useState<DailyClosingRow[]>([]);
  const [todaySummary, setTodaySummary] = useState({
    totalDeposit: 0,
    totalWithdrawal: 0,
    totalFee: 0,
    netCashFlow: 0,
  });
  const [studentAccounts, setStudentAccounts] = useState<StudentAccountRow[]>([]);
  const [gtkAccounts, setGtkAccounts] = useState<StudentAccountRow[]>([]);
  const [activeAccounts, setActiveAccounts] = useState<StudentAccountRow[]>([]);
  const [classrooms, setClassrooms] = useState<Array<{ id: string; name: string }>>([]);

  // Batch Deposit Form
  const [selectedClassroomId, setSelectedClassroomId] = useState('');
  const [batchAmounts, setBatchAmounts] = useState<Record<string, number>>({});
  const [batchNotes, setBatchNotes] = useState('');

  // Teller Closing Form
  const [closingDate, setClosingDate] = useState(() => getTodayWibIso());
  const [physicalCash, setPhysicalCash] = useState<number>(0);
  const [closingNotes, setClosingNotes] = useState('');

  // Close Account Form
  const [closeAccountId, setCloseAccountId] = useState('');
  const [closeReason, setCloseReason] = useState('Siswa Lulus / Akhir Tahun Ajaran');

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/keuangan/tabungan/enrichment', { cache: 'no-store' });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        if (data.permissions) setPerms(data.permissions);
        setBatchDeposits(Array.isArray(data.batchDeposits) ? data.batchDeposits : []);
        setWithdrawalRequests(Array.isArray(data.withdrawalRequests) ? data.withdrawalRequests : []);
        setDailyClosings(Array.isArray(data.dailyClosings) ? data.dailyClosings : []);
        if (data.todaySummary) {
          setTodaySummary(data.todaySummary);
          setPhysicalCash(data.todaySummary.netCashFlow || 0);
        }
        setStudentAccounts(Array.isArray(data.studentSavingsAccounts) ? data.studentSavingsAccounts : []);
        setGtkAccounts(Array.isArray(data.gtkAutoSaveAccounts) ? data.gtkAutoSaveAccounts : []);
        setActiveAccounts(Array.isArray(data.activeAccounts) ? data.activeAccounts : []);
        setClassrooms(Array.isArray(data.classrooms) ? data.classrooms : []);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadData();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [loadData]);

  const classroomStudents = useMemo(() => {
    if (!selectedClassroomId) return studentAccounts.slice(0, 40);
    return studentAccounts.filter((s) => s.classroom_id === selectedClassroomId);
  }, [studentAccounts, selectedClassroomId]);

  const batchTotal = useMemo(
    () =>
      classroomStudents.reduce((sum, s) => sum + (Number(batchAmounts[s.id]) || 0), 0),
    [classroomStudents, batchAmounts]
  );

  async function postAction(payload: Record<string, unknown>, okText: string) {
    setBusy(true);
    try {
      const res = await fetch('/api/keuangan/tabungan/enrichment', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setToast({ type: 'err', text: data.error || 'Terjadi kesalahan.' });
        return null;
      }
      setToast({ type: 'ok', text: okText });
      await loadData();
      return data;
    } finally {
      setBusy(false);
    }
  }

  async function handleSubmitBatch(e: FormEvent) {
    e.preventDefault();
    const items = classroomStudents
      .filter((s) => Number(batchAmounts[s.id]) >= 1000)
      .map((s) => ({
        account_id: s.id,
        student_id: s.student_id,
        owner_name: s.owner_name,
        amount: Number(batchAmounts[s.id]),
      }));
    if (items.length === 0) return;

    const clsObj = classrooms.find((c) => c.id === selectedClassroomId);
    const ok = await postAction(
      {
        action: 'SUBMIT_BATCH_DEPOSIT',
        classroom_id: selectedClassroomId || null,
        classroom_name: clsObj?.name || 'Kolektif Siswa',
        deposit_date: getTodayWibIso(),
        notes: batchNotes || null,
        items,
      },
      `Setoran kolektif (${items.length} siswa, ${formatRupiah(batchTotal)}) berhasil dikirim ke Pengelola Tabungan.`
    );
    if (ok) {
      setBatchAmounts({});
      setBatchNotes('');
    }
  }

  return (
    <div className="space-y-6">
      <div className="glass-card rounded-3xl p-6 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-emerald-100 text-emerald-800 text-[11px] font-bold">
            <PiggyBank className="w-3.5 h-3.5" />
            Pengayaan Tabungan Digital Multi-Segmen
          </span>
          <h1 className="text-xl sm:text-2xl font-extrabold text-slate-900 mt-1.5">
            Setoran Kolektif Wali Kelas, Penarikan Terencana &amp; Tutup Kas Teller
          </h1>
          <p className="text-xs text-slate-600 mt-0.5">
            Rekonsiliasi cepat setoran harian kelas, pencairan pengajuan penarikan ber-notifikasi
            Orang Tua, tutup kas harian teller, potong sukarela honorarium GTK, &amp; tutup rekening lulusan.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadData()}
          className="px-3.5 py-2 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 inline-flex items-center gap-1.5 self-start"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          Muat Ulang
        </button>
      </div>

      {toast && (
        <div
          className={`rounded-2xl px-4 py-3 text-xs font-semibold flex items-center justify-between gap-2 ${
            toast.type === 'ok'
              ? 'bg-emerald-50 border border-emerald-200 text-emerald-800'
              : 'bg-rose-50 border border-rose-200 text-rose-800'
          }`}
        >
          <span className="flex items-center gap-2">
            {toast.type === 'ok' ? <CheckCircle2 className="w-4 h-4" /> : <AlertCircle className="w-4 h-4" />}
            {toast.text}
          </span>
          <button type="button" onClick={() => setToast(null)}>
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Tabs */}
      <div className="glass-card rounded-2xl p-3 flex flex-wrap gap-1.5">
        {(
          [
            {
              id: 'BATCH',
              label: `Setoran Kolektif Kelas (${batchDeposits.filter((b) => b.status === 'MENUNGGU_SETOR_TELLER').length})`,
              icon: Users,
              show: perms.isWaliKelas || perms.canViewSavings,
            },
            {
              id: 'PENARIKAN',
              label: `Pengajuan Penarikan (${withdrawalRequests.filter((w) => w.status === 'MENUNGGU').length})`,
              icon: Banknote,
              show: perms.canViewSavings,
            },
            {
              id: 'TELLER',
              label: 'Tutup Kas Harian Teller',
              icon: ClipboardCheck,
              show: perms.canViewSavings,
            },
            {
              id: 'GTK_CLOSE',
              label: 'Honorarium GTK & Tutup Rekening',
              icon: Calculator,
              show: perms.canViewSavings || perms.canManageHonor,
            },
          ] as const
        )
          .filter((t) => t.show)
          .map((t) => {
            const Icon = t.icon;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setTab(t.id)}
                className={`px-3.5 py-2 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 transition ${
                  tab === t.id
                    ? 'bg-emerald-700 text-white shadow-sm'
                    : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                {t.label}
              </button>
            );
          })}
      </div>

      {/* TAB 1: SETORAN KOLEKTIF WALI KELAS */}
      {tab === 'BATCH' && (
        <div className="space-y-5">
          {(perms.isWaliKelas || perms.canManageSavings) && (
            <form onSubmit={handleSubmitBatch} className="glass-card rounded-2xl p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-bold text-slate-900">
                    Input Setoran Kolektif per Rombel (Wali Kelas → Pengelola Tabungan)
                  </h3>
                  <p className="text-xs text-slate-500">
                    Isi nominal setoran (kelipatan Rp 1.000) bagi siswa yang menabung hari ini.
                  </p>
                </div>
                <select
                  value={selectedClassroomId}
                  onChange={(e) => {
                    setSelectedClassroomId(e.target.value);
                    setBatchAmounts({});
                  }}
                  className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold"
                >
                  <option value="">-- Pilih Rombel / Semua --</option>
                  {classrooms.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="max-h-72 overflow-y-auto border border-slate-200 rounded-xl divide-y divide-slate-100">
                {classroomStudents.length === 0 ? (
                  <p className="text-xs text-slate-500 p-6 text-center">
                    Belum ada siswa dengan rekening tabungan aktif di rombel ini.
                  </p>
                ) : (
                  classroomStudents.map((s) => (
                    <div key={s.id} className="px-3 py-2 flex items-center justify-between gap-3 text-xs">
                      <div>
                        <p className="font-bold text-slate-900">{s.owner_name}</p>
                        <p className="text-[10px] text-slate-500">
                          {s.account_number} • Saldo {formatRupiah(s.balance)}
                        </p>
                      </div>
                      <input
                        type="number"
                        step={1000}
                        min={0}
                        placeholder="0"
                        value={batchAmounts[s.id] || ''}
                        onChange={(e) =>
                          setBatchAmounts((prev) => ({
                            ...prev,
                            [s.id]: Number(e.target.value) || 0,
                          }))
                        }
                        className="w-32 rounded-lg border border-slate-300 px-2.5 py-1.5 text-right font-semibold"
                      />
                    </div>
                  ))
                )}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3">
                <input
                  type="text"
                  placeholder="Catatan setoran kelas (opsional)..."
                  value={batchNotes}
                  onChange={(e) => setBatchNotes(e.target.value)}
                  className="flex-1 min-w-[200px] rounded-xl border border-slate-300 px-3 py-2 text-xs"
                />
                <div className="flex items-center gap-3">
                  <p className="text-xs font-bold text-slate-700">
                    Total Setor Fisik:{' '}
                    <span className="text-emerald-700 text-sm">{formatRupiah(batchTotal)}</span>
                  </p>
                  <button
                    type="submit"
                    disabled={busy || batchTotal < 1000}
                    className="px-4 py-2 rounded-xl bg-emerald-700 text-white text-xs font-bold hover:bg-emerald-800 inline-flex items-center gap-1.5 disabled:opacity-50"
                  >
                    <Send className="w-3.5 h-3.5" /> Kirim Setoran Kolektif
                  </button>
                </div>
              </div>
            </form>
          )}

          <div className="glass-card rounded-2xl p-5 overflow-x-auto">
            <h3 className="text-sm font-bold text-slate-900 mb-3">
              Daftar Berita Acara Setoran Kolektif ({batchDeposits.length})
            </h3>
            {batchDeposits.length === 0 ? (
              <p className="text-xs text-slate-500 py-6 text-center">Belum ada setoran kolektif.</p>
            ) : (
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500 text-left">
                    <th className="py-2 pr-3">Kode &amp; Tanggal</th>
                    <th className="py-2 pr-3">Kelas &amp; Pengirim</th>
                    <th className="py-2 pr-3 text-right">Jumlah Siswa &amp; Total</th>
                    <th className="py-2 pr-3">Status</th>
                    <th className="py-2 text-right">Aksi Teller</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {batchDeposits.map((b) => (
                    <tr key={b.id}>
                      <td className="py-2.5 pr-3 whitespace-nowrap">
                        <p className="font-mono font-bold text-emerald-700">{b.batch_code}</p>
                        <p className="text-[10px] text-slate-500">{b.deposit_date}</p>
                      </td>
                      <td className="py-2.5 pr-3">
                        <p className="font-bold text-slate-900">{b.classroom_name}</p>
                        <p className="text-[10px] text-slate-500">Wali Kelas: {b.submitted_by_name}</p>
                      </td>
                      <td className="py-2.5 pr-3 text-right whitespace-nowrap">
                        <p className="font-extrabold text-slate-900">{formatRupiah(b.total_amount)}</p>
                        <p className="text-[10px] text-slate-500">{b.item_count} siswa</p>
                      </td>
                      <td className="py-2.5 pr-3">
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                            b.status === 'DIVERIFIKASI'
                              ? 'bg-emerald-100 text-emerald-800'
                              : b.status === 'DITOLAK'
                                ? 'bg-rose-100 text-rose-800'
                                : 'bg-amber-100 text-amber-800'
                          }`}
                        >
                          {b.status.replace(/_/g, ' ')}
                        </span>
                      </td>
                      <td className="py-2.5 text-right whitespace-nowrap space-x-1.5">
                        {b.status === 'MENUNGGU_SETOR_TELLER' && perms.canManageSavings && (
                          <>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() =>
                                void postAction(
                                  {
                                    action: 'VERIFY_BATCH_DEPOSIT',
                                    batch_id: b.id,
                                    decision: 'DIVERIFIKASI',
                                  },
                                  `Setoran kolektif ${b.batch_code} diverifikasi & saldo seluruh siswa telah diperbarui.`
                                )
                              }
                              className="px-2.5 py-1 rounded-lg bg-emerald-700 text-white text-[11px] font-bold"
                            >
                              Verifikasi &amp; Catat Semua
                            </button>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() =>
                                void postAction(
                                  {
                                    action: 'VERIFY_BATCH_DEPOSIT',
                                    batch_id: b.id,
                                    decision: 'DITOLAK',
                                    reason: 'Uang fisik belum sesuai daftar',
                                  },
                                  'Setoran kolektif ditolak.'
                                )
                              }
                              className="px-2.5 py-1 rounded-lg border border-rose-200 text-rose-700 text-[11px] font-bold"
                            >
                              Tolak
                            </button>
                          </>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      )}

      {/* TAB 2: PENGAJUAN PENARIKAN TERENCANA */}
      {tab === 'PENARIKAN' && perms.canViewSavings && (
        <div className="glass-card rounded-2xl p-5 overflow-x-auto">
          <h3 className="text-sm font-bold text-slate-900 mb-3">
            Antrean Pengajuan Penarikan Terencana ({withdrawalRequests.length})
          </h3>
          {withdrawalRequests.length === 0 ? (
            <p className="text-xs text-slate-500 py-8 text-center">
              Belum ada pengajuan penarikan terencana dari nasabah.
            </p>
          ) : (
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500 text-left">
                  <th className="py-2 pr-3">Nasabah &amp; Rekening</th>
                  <th className="py-2 pr-3">Tanggal Rencana</th>
                  <th className="py-2 pr-3 text-right">Nominal Diajukan</th>
                  <th className="py-2 pr-3">Status</th>
                  <th className="py-2 text-right">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {withdrawalRequests.map((w) => (
                  <tr key={w.id}>
                    <td className="py-2.5 pr-3">
                      <p className="font-bold text-slate-900">{w.owner_name}</p>
                      <p className="text-[10px] text-slate-500">
                        {w.account?.account_number || '-'} • Saldo:{' '}
                        {formatRupiah(Number(w.account?.balance || 0))}
                        {w.notes ? ` • ${w.notes}` : ''}
                      </p>
                    </td>
                    <td className="py-2.5 pr-3 whitespace-nowrap">{w.planned_date}</td>
                    <td className="py-2.5 pr-3 text-right font-extrabold text-rose-700">
                      {formatRupiah(w.requested_amount)}
                    </td>
                    <td className="py-2.5 pr-3">
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                          w.status === 'DICAIRKAN'
                            ? 'bg-emerald-100 text-emerald-800'
                            : w.status === 'DITOLAK'
                              ? 'bg-rose-100 text-rose-800'
                              : 'bg-amber-100 text-amber-800'
                        }`}
                      >
                        {w.status}
                      </span>
                    </td>
                    <td className="py-2.5 text-right whitespace-nowrap space-x-1.5">
                      {w.status === 'MENUNGGU' && perms.canManageSavings && (
                        <>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() =>
                              void postAction(
                                {
                                  action: 'PROCESS_WITHDRAWAL_REQUEST',
                                  id: w.id,
                                  decision: 'DICAIRKAN',
                                },
                                'Penarikan berhasil dicairkan, fee masuk antrean BKU, & notifikasi real-time terkirim ke Orang Tua/Nasabah.'
                              )
                            }
                            className="px-2.5 py-1 rounded-lg bg-emerald-700 text-white text-[11px] font-bold"
                          >
                            Cairkan
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() =>
                              void postAction(
                                {
                                  action: 'PROCESS_WITHDRAWAL_REQUEST',
                                  id: w.id,
                                  decision: 'DITOLAK',
                                  reviewer_notes: 'Ditolak oleh Pengelola Tabungan',
                                },
                                'Pengajuan penarikan ditolak.'
                              )
                            }
                            className="px-2.5 py-1 rounded-lg border border-rose-200 text-rose-700 text-[11px] font-bold"
                          >
                            Tolak
                          </button>
                        </>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}

      {/* TAB 3: TUTUP KAS HARIAN TELLER */}
      {tab === 'TELLER' && perms.canViewSavings && (
        <div className="space-y-5">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
            <div className="glass-card rounded-2xl p-4">
              <p className="text-[11px] font-semibold text-emerald-700">Setoran Hari Ini</p>
              <p className="text-lg font-extrabold text-emerald-700 mt-1">
                {formatRupiah(todaySummary.totalDeposit)}
              </p>
            </div>
            <div className="glass-card rounded-2xl p-4">
              <p className="text-[11px] font-semibold text-rose-700">Penarikan Hari Ini</p>
              <p className="text-lg font-extrabold text-rose-700 mt-1">
                {formatRupiah(todaySummary.totalWithdrawal)}
              </p>
            </div>
            <div className="glass-card rounded-2xl p-4">
              <p className="text-[11px] font-semibold text-indigo-700">Fee Penarikan Hari Ini</p>
              <p className="text-lg font-extrabold text-indigo-700 mt-1">
                {formatRupiah(todaySummary.totalFee)}
              </p>
            </div>
            <div className="glass-card rounded-2xl p-4 bg-emerald-50/40 border border-emerald-200">
              <p className="text-[11px] font-semibold text-emerald-900">Arus Kas Bersih Teller</p>
              <p className="text-lg font-extrabold text-emerald-900 mt-1">
                {formatRupiah(todaySummary.netCashFlow)}
              </p>
            </div>
          </div>

          {perms.canManageSavings && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void postAction(
                  {
                    action: 'CLOSE_DAILY_TELLER',
                    closing_date: closingDate,
                    physical_cash_counted: physicalCash,
                    notes: closingNotes || null,
                  },
                  'Tutup Kas Harian Teller berhasil dicatat.'
                );
              }}
              className="glass-card rounded-2xl p-5 space-y-3"
            >
              <h3 className="text-sm font-bold text-slate-900">
                Catat Rekonsiliasi &amp; Tutup Kas Harian Teller
              </h3>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                    Tanggal Tutup Kas
                  </label>
                  <input
                    type="date"
                    value={closingDate}
                    onChange={(e) => setClosingDate(e.target.value)}
                    className={INPUT_CLS}
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                    Uang Fisik Dihitung (Rp)
                  </label>
                  <input
                    type="number"
                    value={physicalCash}
                    onChange={(e) => setPhysicalCash(Number(e.target.value) || 0)}
                    className={INPUT_CLS}
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                    Catatan Rekonsiliasi
                  </label>
                  <input
                    type="text"
                    value={closingNotes}
                    onChange={(e) => setClosingNotes(e.target.value)}
                    placeholder="Cocok / penjelasan selisih..."
                    className={INPUT_CLS}
                  />
                </div>
              </div>
              <button
                type="submit"
                disabled={busy}
                className="px-4 py-2 rounded-xl bg-emerald-700 text-white text-xs font-bold hover:bg-emerald-800 inline-flex items-center gap-1.5"
              >
                {busy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                Simpan Tutup Kas Harian
              </button>
            </form>
          )}

          <div className="glass-card rounded-2xl p-5 overflow-x-auto">
            <h4 className="text-sm font-bold text-slate-900 mb-3">
              Riwayat Tutup Kas Harian ({dailyClosings.length})
            </h4>
            {dailyClosings.length === 0 ? (
              <p className="text-xs text-slate-500 py-6 text-center">Belum ada riwayat tutup kas harian.</p>
            ) : (
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500 text-left">
                    <th className="py-2 pr-3">Tanggal</th>
                    <th className="py-2 pr-3 text-right">Setor / Tarik</th>
                    <th className="py-2 pr-3 text-right">Fee</th>
                    <th className="py-2 pr-3 text-right">Kas Bersih / Fisik</th>
                    <th className="py-2 text-right">Selisih</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {dailyClosings.map((c) => (
                    <tr key={c.id}>
                      <td className="py-2.5 pr-3 font-bold text-slate-900">{c.closing_date}</td>
                      <td className="py-2.5 pr-3 text-right">
                        +{formatRupiah(c.total_deposit)} / -{formatRupiah(c.total_withdrawal)}
                      </td>
                      <td className="py-2.5 pr-3 text-right font-semibold text-indigo-700">
                        {formatRupiah(c.total_fee)}
                      </td>
                      <td className="py-2.5 pr-3 text-right">
                        {formatRupiah(c.net_cash_flow)} / {formatRupiah(c.physical_cash_counted)}
                      </td>
                      <td
                        className={`py-2.5 text-right font-bold ${
                          Number(c.cash_discrepancy) === 0 ? 'text-emerald-700' : 'text-rose-700'
                        }`}
                      >
                        {Number(c.cash_discrepancy) === 0
                          ? 'Cocok (Rp 0)'
                          : formatRupiah(c.cash_discrepancy)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      )}

      {/* TAB 4: POTONG SUKARELA HONORARIUM GTK & TUTUP REKENING LULUSAN */}
      {tab === 'GTK_CLOSE' && (
        <div className="grid lg:grid-cols-2 gap-5">
          <div className="glass-card rounded-2xl p-5 space-y-3">
            <h3 className="text-sm font-bold text-slate-900">
              Setoran Sukarela Honorarium GTK → Tabungan GTK
            </h3>
            <p className="text-xs text-slate-500">
              Daftar rekening GTK yang mengaktifkan penyisihan sukarela dari honorarium bulanan.
            </p>
            {gtkAccounts.filter((g) => g.auto_save_from_honorarium && (g.auto_save_amount || 0) > 0)
              .length === 0 ? (
              <p className="text-xs text-slate-500 py-6 text-center">
                Belum ada GTK yang mengaktifkan opsi tabungan sukarela dari Portal Personal GTK.
              </p>
            ) : (
              <div className="space-y-2">
                {gtkAccounts
                  .filter((g) => g.auto_save_from_honorarium && (g.auto_save_amount || 0) > 0)
                  .map((g) => (
                    <div
                      key={g.id}
                      className="rounded-xl border border-slate-200 p-3 flex items-center justify-between gap-2 text-xs"
                    >
                      <div>
                        <p className="font-bold text-slate-900">{g.owner_name}</p>
                        <p className="text-[10px] text-slate-500">
                          {g.account_number} • Setoran Sukarela:{' '}
                          <strong>{formatRupiah(g.auto_save_amount || 0)}</strong>
                        </p>
                      </div>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() =>
                          void postAction(
                            {
                              action: 'EXECUTE_GTK_AUTO_SAVE_DEPOSIT',
                              account_id: g.id,
                              amount: g.auto_save_amount || 0,
                              period_label: getTodayWibIso().slice(0, 7),
                            },
                            `Setoran sukarela honorarium ${g.owner_name} (${formatRupiah(g.auto_save_amount || 0)}) berhasil dicatat.`
                          )
                        }
                        className="px-3 py-1.5 rounded-lg bg-emerald-700 text-white text-[11px] font-bold"
                      >
                        Setor Bulan Ini
                      </button>
                    </div>
                  ))}
              </div>
            )}
          </div>

          {perms.canManageSavings && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!closeAccountId) return;
                void postAction(
                  {
                    action: 'CLOSE_ACCOUNT',
                    account_id: closeAccountId,
                    reason: closeReason,
                  },
                  'Rekening berhasil ditutup resmi & seluruh sisa saldo dicairkan (fee 0%).'
                );
                setCloseAccountId('');
              }}
              className="glass-card rounded-2xl p-5 space-y-3"
            >
              <h3 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                <UserX className="w-4 h-4 text-rose-600" />
                Penutupan Rekening Resmi (Siswa Lulus / Mutasi / Berhenti)
              </h3>
              <p className="text-xs text-slate-500">
                Mencairkan 100% sisa saldo (fee 0%), menonaktifkan rekening, mengirim notifikasi ke
                keluarga, dan mencatatnya di Audit Log.
              </p>
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                  Pilih Rekening Aktif
                </label>
                <select
                  required
                  value={closeAccountId}
                  onChange={(e) => setCloseAccountId(e.target.value)}
                  className={INPUT_CLS}
                >
                  <option value="">-- Pilih Rekening --</option>
                  {activeAccounts.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.owner_name} ({a.account_number}) — Saldo {formatRupiah(a.balance)}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                  Alasan Penutupan Rekening
                </label>
                <input
                  type="text"
                  required
                  value={closeReason}
                  onChange={(e) => setCloseReason(e.target.value)}
                  className={INPUT_CLS}
                />
              </div>
              <button
                type="submit"
                disabled={busy || !closeAccountId}
                className="px-4 py-2 rounded-xl bg-rose-600 text-white text-xs font-bold hover:bg-rose-700 disabled:opacity-50"
              >
                Cairkan Penuh &amp; Tutup Rekening
              </button>
            </form>
          )}
        </div>
      )}
    </div>
  );
}
