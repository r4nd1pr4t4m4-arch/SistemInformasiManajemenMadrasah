'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  Award,
  Bell,
  Building2,
  CheckCircle2,
  HeartHandshake,
  Layers,
  Loader2,
  PiggyBank,
  Plus,
  RefreshCw,
  ShieldAlert,
  Trash2,
  X,
} from 'lucide-react';
import { INDONESIAN_MONTHS } from '@/lib/domain/finance-terminology';
import { formatRupiah, getCurrentWibYear } from '@/components/portal/keuangan/kas-rkas/types';
import type { EwsFinanceStudentRisk, FinancePaymentChannel } from '@/lib/domain/spp-enrichment';

interface SchemeRow {
  id: string;
  name: string;
  scheme_type: string;
  discount_type: 'PERCENT' | 'FIXED';
  discount_value: number;
  applies_to_categories: string[];
  is_public_visible: boolean;
  is_active: boolean;
}

interface StudentScholarshipRow {
  id: string;
  student_id: string;
  scheme_id: string;
  valid_from: string;
  valid_until: string | null;
  status: string;
  notes: string | null;
  student?: { id: string; full_name: string; nis: string | null } | null;
  scheme?: { id: string; name: string; discount_type: string; discount_value: number } | null;
}

interface DispensationRow {
  id: string;
  bill_id: string;
  request_type: string;
  requested_due_date: string | null;
  proposed_installment_count: number | null;
  reason: string;
  status: 'MENUNGGU' | 'DISETUJUI' | 'DITOLAK';
  reviewer_notes: string | null;
  created_at: string;
  student?: { id: string; full_name: string; nis: string | null } | null;
  bill?: {
    id: string;
    amount: number;
    paid_amount: number;
    due_date: string | null;
    billing_month: number | null;
    billing_year: number | null;
    fee_type?: { name: string } | null;
  } | null;
}

interface UnpaidWithSavingsRow {
  bill_id: string;
  student_id: string;
  student_name: string;
  nis: string | null;
  fee_name: string;
  billing_month: number | null;
  billing_year: number | null;
  remaining_amount: number;
  savings_account_id: string;
  savings_account_number: string;
  savings_balance: number;
}

interface FeeTypeOption {
  id: string;
  name: string;
  category: string;
  default_amount: number;
}

interface ClassroomOption {
  id: string;
  name: string;
  grade_level?: string | null;
}

interface StudentOption {
  id: string;
  full_name: string;
  nis: string | null;
  classroom_name: string | null;
}

const INPUT_CLS =
  'w-full min-h-[40px] rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-600';

export default function SppPengayaanPage() {
  const [tab, setTab] = useState<'BEASISWA' | 'BATCH' | 'TABUNGAN' | 'DISPENSASI' | 'EWS' | 'KANAL'>(
    'BEASISWA'
  );
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const [perms, setPerms] = useState({
    isSppView: false,
    isSppManage: false,
    canReviewDispensation: false,
    canPayFromSavings: false,
    isEwsViewer: false,
  });
  const [schemes, setSchemes] = useState<SchemeRow[]>([]);
  const [studentScholarships, setStudentScholarships] = useState<StudentScholarshipRow[]>([]);
  const [dispensations, setDispensations] = useState<DispensationRow[]>([]);
  const [channels, setChannels] = useState<FinancePaymentChannel[]>([]);
  const [feeTypes, setFeeTypes] = useState<FeeTypeOption[]>([]);
  const [classrooms, setClassrooms] = useState<ClassroomOption[]>([]);
  const [activeStudents, setActiveStudents] = useState<StudentOption[]>([]);
  const [unpaidWithSavings, setUnpaidWithSavings] = useState<UnpaidWithSavingsRow[]>([]);
  const [agingSummary, setAgingSummary] = useState({
    belumJatuhTempo: { count: 0, amount: 0 },
    lewat1_30: { count: 0, amount: 0 },
    lewat31_90: { count: 0, amount: 0 },
    lewat90Plus: { count: 0, amount: 0 },
  });
  const [ewsStudents, setEwsStudents] = useState<EwsFinanceStudentRisk[]>([]);

  // Form States
  const [schemeForm, setSchemeForm] = useState({
    name: '',
    scheme_type: 'BEASISWA',
    discount_type: 'PERCENT' as 'PERCENT' | 'FIXED',
    discount_value: 50,
    is_public_visible: true,
  });
  const [assignForm, setAssignForm] = useState({
    student_id: '',
    scheme_id: '',
    notes: '',
  });
  const [batchForm, setBatchForm] = useState({
    fee_type_id: '',
    classroom_id: '',
    billing_year: getCurrentWibYear(),
    months: [new Date().getMonth() + 1] as number[],
    due_day: 10,
  });
  const [newChannel, setNewChannel] = useState({
    bank_name: '',
    account_number: '',
    account_holder: '',
    purpose: 'SEMUA' as 'SPP' | 'KOMITE' | 'SEMUA',
    qris_image_url: '',
    notes: '',
  });

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/keuangan/spp/enrichment', { cache: 'no-store' });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        if (data.permissions) {
          setPerms(data.permissions);
          if (!data.permissions.isSppView && data.permissions.isEwsViewer) {
            setTab('EWS');
          }
        }
        setSchemes(Array.isArray(data.schemes) ? data.schemes : []);
        setStudentScholarships(Array.isArray(data.studentScholarships) ? data.studentScholarships : []);
        setDispensations(Array.isArray(data.dispensations) ? data.dispensations : []);
        setChannels(Array.isArray(data.paymentChannels) ? data.paymentChannels : []);
        setFeeTypes(Array.isArray(data.feeTypes) ? data.feeTypes : []);
        setClassrooms(Array.isArray(data.classrooms) ? data.classrooms : []);
        setActiveStudents(Array.isArray(data.activeStudents) ? data.activeStudents : []);
        setUnpaidWithSavings(Array.isArray(data.unpaidBillsWithSavings) ? data.unpaidBillsWithSavings : []);
        if (data.agingSummary) setAgingSummary(data.agingSummary);
        setEwsStudents(Array.isArray(data.ewsStudents) ? data.ewsStudents : []);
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

  async function postAction(payload: Record<string, unknown>, successText: string) {
    setBusy(true);
    try {
      const res = await fetch('/api/keuangan/spp/enrichment', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setToast({ type: 'err', text: data.error || 'Terjadi kesalahan.' });
        return null;
      }
      setToast({ type: 'ok', text: successText });
      await loadData();
      return data;
    } finally {
      setBusy(false);
    }
  }

  async function handleCreateScheme(e: FormEvent) {
    e.preventDefault();
    const ok = await postAction(
      { action: 'CREATE_SCHEME', ...schemeForm },
      'Skema beasiswa/keringanan berhasil ditambahkan.'
    );
    if (ok) setSchemeForm({ ...schemeForm, name: '' });
  }

  async function handleAssignScholarship(e: FormEvent) {
    e.preventDefault();
    if (!assignForm.student_id || !assignForm.scheme_id) return;
    const ok = await postAction(
      { action: 'ASSIGN_SCHOLARSHIP', ...assignForm },
      'Beasiswa/keringanan berhasil ditetapkan ke siswa.'
    );
    if (ok) setAssignForm({ student_id: '', scheme_id: '', notes: '' });
  }

  async function handleBatchGenerate(e: FormEvent) {
    e.preventDefault();
    if (!batchForm.fee_type_id || batchForm.months.length === 0) return;
    setBusy(true);
    try {
      const res = await fetch('/api/keuangan/spp/enrichment', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'BATCH_GENERATE_BILLS',
          fee_type_id: batchForm.fee_type_id,
          classroom_id: batchForm.classroom_id || null,
          billing_year: batchForm.billing_year,
          months: batchForm.months,
          due_day: batchForm.due_day,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setToast({ type: 'err', text: data.error || 'Gagal menerbitkan tagihan massal.' });
        return;
      }
      setToast({
        type: 'ok',
        text: `Berhasil menerbitkan ${data.createdCount} tagihan (dilewati ${data.skippedCount}, bebas 100%: ${data.freeCount}, total subsidi silang: ${formatRupiah(data.totalSubsidy || 0)}).`,
      });
      await loadData();
    } finally {
      setBusy(false);
    }
  }

  async function handleSaveChannel(e: FormEvent) {
    e.preventDefault();
    if (!newChannel.bank_name || !newChannel.account_number) return;
    const nextChannels: FinancePaymentChannel[] = [
      ...channels,
      {
        id: `ch-${Date.now()}`,
        ...newChannel,
        qris_image_url: newChannel.qris_image_url || null,
        notes: newChannel.notes || null,
      },
    ];
    const ok = await postAction(
      { action: 'SAVE_PAYMENT_CHANNELS', channels: nextChannels },
      'Kanal pembayaran resmi (khusus Portal Personal) berhasil disimpan.'
    );
    if (ok) {
      setNewChannel({
        bank_name: '',
        account_number: '',
        account_holder: '',
        purpose: 'SEMUA',
        qris_image_url: '',
        notes: '',
      });
    }
  }

  return (
    <div className="space-y-6">
      <div className="glass-card rounded-3xl p-6 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-emerald-100 text-emerald-800 text-[11px] font-bold">
            <Award className="w-3.5 h-3.5" />
            Pengayaan SPP &amp; Iuran Komite
          </span>
          <h1 className="text-xl sm:text-2xl font-extrabold text-slate-900 mt-1.5">
            Beasiswa Stackable, Batch Billing, Dispensasi &amp; EWS Humanis
          </h1>
          <p className="text-xs text-slate-600 mt-0.5">
            Kelola subsidi silang berurutan (Kelompok Saudara + Beasiswa), penerbitan massal,
            bayar SPP dari saldo tabungan, dispensasi orang tua, hingga pemantauan EWS bagi BK/Wali Kelas.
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

      {/* Navigasi Tab */}
      <div className="glass-card rounded-2xl p-3 flex flex-wrap gap-1.5">
        {(
          [
            { id: 'BEASISWA', label: 'Beasiswa & Keringanan', icon: Award, show: perms.isSppView },
            { id: 'BATCH', label: 'Batch Billing Massal', icon: Layers, show: perms.isSppManage },
            {
              id: 'TABUNGAN',
              label: `Bayar dari Tabungan (${unpaidWithSavings.length})`,
              icon: PiggyBank,
              show: perms.canPayFromSavings,
            },
            {
              id: 'DISPENSASI',
              label: `Dispensasi & Reminder (${dispensations.filter((d) => d.status === 'MENUNGGU').length})`,
              icon: HeartHandshake,
              show: perms.isSppView,
            },
            {
              id: 'EWS',
              label: `Aging & EWS Humanis (${ewsStudents.length})`,
              icon: ShieldAlert,
              show: perms.isEwsViewer,
            },
            { id: 'KANAL', label: 'Kanal Bayar (Portal Personal)', icon: Building2, show: perms.isSppManage },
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

      {/* TAB 1: BEASISWA & KERINGANAN */}
      {tab === 'BEASISWA' && perms.isSppView && (
        <div className="space-y-5">
          {perms.isSppManage && (
            <div className="grid lg:grid-cols-2 gap-5">
              <form onSubmit={handleCreateScheme} className="glass-card rounded-2xl p-5 space-y-3">
                <h3 className="text-sm font-bold text-slate-900">Tambah Skema Beasiswa / Keringanan</h3>
                <div className="grid grid-cols-2 gap-3">
                  <div className="col-span-2">
                    <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                      Nama Skema
                    </label>
                    <input
                      type="text"
                      required
                      value={schemeForm.name}
                      onChange={(e) => setSchemeForm({ ...schemeForm, name: e.target.value })}
                      placeholder="Contoh: Beasiswa Yatim / Keringanan Dhuafa / PIP"
                      className={INPUT_CLS}
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-700 mb-1">Jenis</label>
                    <select
                      value={schemeForm.scheme_type}
                      onChange={(e) => setSchemeForm({ ...schemeForm, scheme_type: e.target.value })}
                      className={INPUT_CLS}
                    >
                      <option value="BEASISWA">Beasiswa Prestasi</option>
                      <option value="KERINGANAN">Keringanan Yatim/Dhuafa</option>
                      <option value="PIP_KIP">PIP / KIP</option>
                      <option value="SUBSIDI_ORANG_TUA_ASUH">Subsidi Orang Tua Asuh</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                      Tipe Potongan
                    </label>
                    <select
                      value={schemeForm.discount_type}
                      onChange={(e) =>
                        setSchemeForm({
                          ...schemeForm,
                          discount_type: e.target.value as 'PERCENT' | 'FIXED',
                        })
                      }
                      className={INPUT_CLS}
                    >
                      <option value="PERCENT">Persentase (%)</option>
                      <option value="FIXED">Nominal Tetap (Rp)</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                      Nilai Potongan ({schemeForm.discount_type === 'PERCENT' ? '%' : 'Rp'})
                    </label>
                    <input
                      type="number"
                      min={0}
                      max={schemeForm.discount_type === 'PERCENT' ? 100 : undefined}
                      required
                      value={schemeForm.discount_value}
                      onChange={(e) =>
                        setSchemeForm({ ...schemeForm, discount_value: Number(e.target.value) || 0 })
                      }
                      className={INPUT_CLS}
                    />
                  </div>
                  <div className="flex items-end pb-2">
                    <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={schemeForm.is_public_visible}
                        onChange={(e) =>
                          setSchemeForm({ ...schemeForm, is_public_visible: e.target.checked })
                        }
                      />
                      Tampilkan di /transparansi
                    </label>
                  </div>
                </div>
                <button
                  type="submit"
                  disabled={busy}
                  className="px-4 py-2 rounded-xl bg-emerald-700 text-white text-xs font-bold hover:bg-emerald-800 inline-flex items-center gap-1.5"
                >
                  <Plus className="w-3.5 h-3.5" /> Simpan Skema
                </button>
              </form>

              <form onSubmit={handleAssignScholarship} className="glass-card rounded-2xl p-5 space-y-3">
                <h3 className="text-sm font-bold text-slate-900">
                  Tetapkan Penerima Beasiswa (Stackable dengan Kelompok Saudara)
                </h3>
                <div className="space-y-3">
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                      Pilih Siswa Aktif
                    </label>
                    <select
                      required
                      value={assignForm.student_id}
                      onChange={(e) => setAssignForm({ ...assignForm, student_id: e.target.value })}
                      className={INPUT_CLS}
                    >
                      <option value="">-- Pilih Siswa --</option>
                      {activeStudents.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.full_name} {s.nis ? `(${s.nis})` : ''}{' '}
                          {s.classroom_name ? `• ${s.classroom_name}` : ''}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                      Pilih Skema Beasiswa / Keringanan
                    </label>
                    <select
                      required
                      value={assignForm.scheme_id}
                      onChange={(e) => setAssignForm({ ...assignForm, scheme_id: e.target.value })}
                      className={INPUT_CLS}
                    >
                      <option value="">-- Pilih Skema --</option>
                      {schemes
                        .filter((sc) => sc.is_active)
                        .map((sc) => (
                          <option key={sc.id} value={sc.id}>
                            {sc.name} (
                            {sc.discount_type === 'PERCENT'
                              ? `${sc.discount_value}%`
                              : formatRupiah(sc.discount_value)}
                            )
                          </option>
                        ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                      Catatan / Dasar SK (Opsional)
                    </label>
                    <input
                      type="text"
                      value={assignForm.notes}
                      onChange={(e) => setAssignForm({ ...assignForm, notes: e.target.value })}
                      placeholder="Mis. SK Kepala No. 12/2026"
                      className={INPUT_CLS}
                    />
                  </div>
                </div>
                <button
                  type="submit"
                  disabled={busy}
                  className="px-4 py-2 rounded-xl bg-indigo-600 text-white text-xs font-bold hover:bg-indigo-700 inline-flex items-center gap-1.5"
                >
                  <CheckCircle2 className="w-3.5 h-3.5" /> Tetapkan ke Siswa
                </button>
              </form>
            </div>
          )}

          <div className="glass-card rounded-2xl p-5 overflow-x-auto">
            <h3 className="text-sm font-bold text-slate-900 mb-3">
              Daftar Siswa Penerima Beasiswa / Keringanan ({studentScholarships.length})
            </h3>
            {studentScholarships.length === 0 ? (
              <p className="text-xs text-slate-500 py-6 text-center">Belum ada penerima beasiswa tercatat.</p>
            ) : (
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500 text-left">
                    <th className="py-2 pr-3">Siswa</th>
                    <th className="py-2 pr-3">Skema &amp; Potongan</th>
                    <th className="py-2 pr-3">Status</th>
                    <th className="py-2 text-right">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {studentScholarships.map((row) => (
                    <tr key={row.id}>
                      <td className="py-2.5 pr-3 font-semibold text-slate-900">
                        {row.student?.full_name || '-'}
                        {row.student?.nis ? (
                          <span className="text-slate-500 font-normal ml-1">({row.student.nis})</span>
                        ) : null}
                      </td>
                      <td className="py-2.5 pr-3">
                        <span className="font-bold text-emerald-700">{row.scheme?.name || '-'}</span>
                        {row.notes && <p className="text-[10px] text-slate-500">{row.notes}</p>}
                      </td>
                      <td className="py-2.5 pr-3">
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                            row.status === 'AKTIF'
                              ? 'bg-emerald-100 text-emerald-800'
                              : 'bg-slate-100 text-slate-600'
                          }`}
                        >
                          {row.status}
                        </span>
                      </td>
                      <td className="py-2.5 text-right">
                        {row.status === 'AKTIF' && perms.isSppManage && (
                          <button
                            type="button"
                            onClick={() =>
                              void postAction(
                                { action: 'REVOKE_SCHOLARSHIP', id: row.id },
                                'Beasiswa siswa dicabut.'
                              )
                            }
                            className="text-rose-600 text-[11px] font-bold hover:underline"
                          >
                            Cabut
                          </button>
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

      {/* TAB 2: BATCH BILLING MASSAL */}
      {tab === 'BATCH' && perms.isSppManage && (
        <form onSubmit={handleBatchGenerate} className="glass-card rounded-2xl p-5 space-y-4">
          <div>
            <h3 className="text-sm font-bold text-slate-900">
              Terbitkan Tagihan Massal (Idempoten + Auto Potongan Saudara &amp; Beasiswa Stackable)
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Tagihan yang sudah pernah diterbitkan pada bulan &amp; tahun sama akan dilewati otomatis.
            </p>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
            <div>
              <label className="block text-[11px] font-semibold text-slate-700 mb-1">Jenis Biaya</label>
              <select
                required
                value={batchForm.fee_type_id}
                onChange={(e) => setBatchForm({ ...batchForm, fee_type_id: e.target.value })}
                className={INPUT_CLS}
              >
                <option value="">-- Pilih Jenis Biaya --</option>
                {feeTypes.map((ft) => (
                  <option key={ft.id} value={ft.id}>
                    {ft.name} ({formatRupiah(ft.default_amount)})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                Target Rombel (Kosong = Semua Siswa Aktif)
              </label>
              <select
                value={batchForm.classroom_id}
                onChange={(e) => setBatchForm({ ...batchForm, classroom_id: e.target.value })}
                className={INPUT_CLS}
              >
                <option value="">Semua Siswa Aktif</option>
                {classrooms.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-700 mb-1">Tahun Tagihan</label>
              <input
                type="number"
                min={2020}
                max={2100}
                value={batchForm.billing_year}
                onChange={(e) =>
                  setBatchForm({ ...batchForm, billing_year: Number(e.target.value) || getCurrentWibYear() })
                }
                className={INPUT_CLS}
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                Tanggal Jatuh Tempo (1–28)
              </label>
              <input
                type="number"
                min={1}
                max={28}
                value={batchForm.due_day}
                onChange={(e) => setBatchForm({ ...batchForm, due_day: Number(e.target.value) || 10 })}
                className={INPUT_CLS}
              />
            </div>
          </div>

          <div>
            <label className="block text-[11px] font-semibold text-slate-700 mb-2">
              Pilih Bulan Tagihan ({batchForm.months.length} bulan dipilih)
            </label>
            <div className="flex flex-wrap gap-1.5">
              {INDONESIAN_MONTHS.map((mName, idx) => {
                const mNum = idx + 1;
                const active = batchForm.months.includes(mNum);
                return (
                  <button
                    key={mName}
                    type="button"
                    onClick={() =>
                      setBatchForm((prev) => ({
                        ...prev,
                        months: active
                          ? prev.months.filter((x) => x !== mNum)
                          : [...prev.months, mNum].sort((a, b) => a - b),
                      }))
                    }
                    className={`px-3 py-1.5 rounded-xl text-xs font-bold transition ${
                      active
                        ? 'bg-emerald-700 text-white'
                        : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                    }`}
                  >
                    {mName}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={busy || !batchForm.fee_type_id || batchForm.months.length === 0}
              className="px-5 py-2.5 rounded-xl bg-emerald-700 text-white text-xs font-bold hover:bg-emerald-800 inline-flex items-center gap-2 disabled:opacity-50"
            >
              {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Layers className="w-4 h-4" />}
              Terbitkan Tagihan Massal Sekarang
            </button>
          </div>
        </form>
      )}

      {/* TAB 3: BAYAR SPP DARI SALDO TABUNGAN */}
      {tab === 'TABUNGAN' && perms.canPayFromSavings && (
        <div className="glass-card rounded-2xl p-5 overflow-x-auto space-y-3">
          <div>
            <h3 className="text-sm font-bold text-slate-900">
              Bayar Tagihan SPP/Komite dari Saldo Tabungan Siswa
            </h3>
            <p className="text-xs text-slate-500">
              Memotong saldo tabungan siswa tanpa fee penarikan, melunasi tagihan, memasukkan ke
              Antrean Posting BKU, dan mengirim notifikasi real-time ke Orang Tua/Wali.
            </p>
          </div>
          {unpaidWithSavings.length === 0 ? (
            <p className="text-xs text-slate-500 py-8 text-center">
              Tidak ada tagihan belum lunas milik siswa yang memiliki saldo tabungan aktif.
            </p>
          ) : (
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500 text-left">
                  <th className="py-2 pr-3">Siswa &amp; Rekening</th>
                  <th className="py-2 pr-3">Tagihan</th>
                  <th className="py-2 pr-3 text-right">Sisa Tagihan</th>
                  <th className="py-2 pr-3 text-right">Saldo Tabungan</th>
                  <th className="py-2 text-right">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {unpaidWithSavings.map((row) => {
                  const payable = Math.min(row.remaining_amount, row.savings_balance);
                  return (
                    <tr key={row.bill_id}>
                      <td className="py-2.5 pr-3">
                        <p className="font-bold text-slate-900">{row.student_name}</p>
                        <p className="text-[10px] font-mono text-slate-500">
                          Rek: {row.savings_account_number}
                        </p>
                      </td>
                      <td className="py-2.5 pr-3">
                        <p className="font-semibold text-slate-800">{row.fee_name}</p>
                        <p className="text-[10px] text-slate-500">
                          {row.billing_month ? `${INDONESIAN_MONTHS[row.billing_month - 1]} ` : ''}
                          {row.billing_year || ''}
                        </p>
                      </td>
                      <td className="py-2.5 pr-3 text-right font-bold text-rose-700">
                        {formatRupiah(row.remaining_amount)}
                      </td>
                      <td className="py-2.5 pr-3 text-right font-bold text-emerald-700">
                        {formatRupiah(row.savings_balance)}
                      </td>
                      <td className="py-2.5 text-right">
                        <button
                          type="button"
                          disabled={busy || payable <= 0}
                          onClick={() =>
                            void postAction(
                              {
                                action: 'PAY_BILL_FROM_SAVINGS',
                                bill_id: row.bill_id,
                                savings_account_id: row.savings_account_id,
                                amount_paid: payable,
                              },
                              `Berhasil membayar ${formatRupiah(payable)} dari saldo tabungan ${row.student_name} & notifikasi terkirim ke Orang Tua.`
                            )
                          }
                          className="px-3 py-1.5 rounded-xl bg-emerald-700 text-white text-[11px] font-bold hover:bg-emerald-800 disabled:opacity-50"
                        >
                          Bayar {formatRupiah(payable)}
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      )}

      {/* TAB 4: DISPENSASI & REMINDER */}
      {tab === 'DISPENSASI' && perms.isSppView && (
        <div className="space-y-4">
          {perms.isSppManage && (
            <div className="glass-card rounded-2xl p-5 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-bold text-slate-900">
                  Pengingat Jatuh Tempo Santun (H-3 / H-0 / Lewat Jatuh Tempo)
                </h3>
                <p className="text-xs text-slate-500">
                  Mengirim notifikasi pengingat berkala ke Portal Orang Tua secara otomatis (ter-deduplikasi per bulan).
                </p>
              </div>
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  void postAction(
                    { action: 'SEND_DUE_REMINDERS' },
                    'Pengingat jatuh tempo berhasil diproses dan dikirim ke akun Orang Tua terkait.'
                  )
                }
                className="px-4 py-2 rounded-xl bg-amber-600 text-white text-xs font-bold hover:bg-amber-700 inline-flex items-center gap-1.5"
              >
                <Bell className="w-3.5 h-3.5" /> Kirim Pengingat Sekarang
              </button>
            </div>
          )}

          <div className="glass-card rounded-2xl p-5 overflow-x-auto">
            <h3 className="text-sm font-bold text-slate-900 mb-3">
              Permohonan Dispensasi / Cicilan Orang Tua ({dispensations.length})
            </h3>
            {dispensations.length === 0 ? (
              <p className="text-xs text-slate-500 py-8 text-center">
                Belum ada pengajuan dispensasi dari orang tua/wali.
              </p>
            ) : (
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500 text-left">
                    <th className="py-2 pr-3">Siswa</th>
                    <th className="py-2 pr-3">Jenis &amp; Alasan</th>
                    <th className="py-2 pr-3">Status</th>
                    <th className="py-2 text-right">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {dispensations.map((d) => (
                    <tr key={d.id}>
                      <td className="py-2.5 pr-3 font-bold text-slate-900">
                        {d.student?.full_name || '-'}
                      </td>
                      <td className="py-2.5 pr-3">
                        <span className="px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-700 text-[10px] font-bold">
                          {d.request_type.replace(/_/g, ' ')}
                        </span>
                        {d.requested_due_date && (
                          <span className="ml-2 text-[10px] text-slate-600">
                            Usulan Jatuh Tempo: <strong>{d.requested_due_date}</strong>
                          </span>
                        )}
                        <p className="text-slate-700 mt-1">{d.reason}</p>
                      </td>
                      <td className="py-2.5 pr-3">
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                            d.status === 'DISETUJUI'
                              ? 'bg-emerald-100 text-emerald-800'
                              : d.status === 'DITOLAK'
                                ? 'bg-rose-100 text-rose-800'
                                : 'bg-amber-100 text-amber-800'
                          }`}
                        >
                          {d.status}
                        </span>
                      </td>
                      <td className="py-2.5 text-right whitespace-nowrap space-x-1.5">
                        {d.status === 'MENUNGGU' && perms.canReviewDispensation && (
                          <>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() =>
                                void postAction(
                                  { action: 'REVIEW_DISPENSATION', id: d.id, decision: 'DISETUJUI' },
                                  'Dispensasi disetujui & notifikasi dikirim ke Orang Tua.'
                                )
                              }
                              className="px-2.5 py-1 rounded-lg bg-emerald-600 text-white text-[11px] font-bold"
                            >
                              Setujui
                            </button>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() =>
                                void postAction(
                                  { action: 'REVIEW_DISPENSATION', id: d.id, decision: 'DITOLAK' },
                                  'Dispensasi ditolak & notifikasi dikirim ke Orang Tua.'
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

      {/* TAB 5: AGING TUNGGAKAN & EWS HUMANIS (BK / WALI KELAS) */}
      {tab === 'EWS' && perms.isEwsViewer && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
            <div className="glass-card rounded-2xl p-4">
              <p className="text-[11px] font-semibold text-slate-500">Belum Jatuh Tempo</p>
              <p className="text-lg font-extrabold text-slate-900 mt-1">
                {formatRupiah(agingSummary.belumJatuhTempo.amount)}
              </p>
              <p className="text-[10px] text-slate-500">{agingSummary.belumJatuhTempo.count} tagihan</p>
            </div>
            <div className="glass-card rounded-2xl p-4">
              <p className="text-[11px] font-semibold text-amber-700">Lewat 1–30 Hari</p>
              <p className="text-lg font-extrabold text-amber-700 mt-1">
                {formatRupiah(agingSummary.lewat1_30.amount)}
              </p>
              <p className="text-[10px] text-slate-500">{agingSummary.lewat1_30.count} tagihan</p>
            </div>
            <div className="glass-card rounded-2xl p-4">
              <p className="text-[11px] font-semibold text-orange-700">Lewat 31–90 Hari</p>
              <p className="text-lg font-extrabold text-orange-700 mt-1">
                {formatRupiah(agingSummary.lewat31_90.amount)}
              </p>
              <p className="text-[10px] text-slate-500">{agingSummary.lewat31_90.count} tagihan</p>
            </div>
            <div className="glass-card rounded-2xl p-4 border border-rose-200 bg-rose-50/40">
              <p className="text-[11px] font-semibold text-rose-700">Lewat &gt; 90 Hari</p>
              <p className="text-lg font-extrabold text-rose-700 mt-1">
                {formatRupiah(agingSummary.lewat90Plus.amount)}
              </p>
              <p className="text-[10px] text-rose-600">{agingSummary.lewat90Plus.count} tagihan</p>
            </div>
          </div>

          <div className="glass-card rounded-2xl p-5 overflow-x-auto">
            <h3 className="text-sm font-bold text-slate-900">
              Sinyal Dini (EWS) Keuangan Humanis untuk BK &amp; Wali Kelas ({ewsStudents.length} siswa)
            </h3>
            <p className="text-xs text-slate-500 mt-0.5 mb-3">
              Daftar rahasia siswa dengan ≥ 2 tagihan melewati jatuh tempo sebagai bahan pendampingan
              empatik, asesmen home visit BK, atau rekomendasi skema beasiswa/keringanan.
            </p>
            {ewsStudents.length === 0 ? (
              <p className="text-xs text-slate-500 py-8 text-center">
                Tidak ada siswa yang masuk kategori EWS keuangan saat ini.
              </p>
            ) : (
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500 text-left">
                    <th className="py-2 pr-3">Siswa &amp; Kelas</th>
                    <th className="py-2 pr-3">Jumlah Tunggakan</th>
                    <th className="py-2 pr-3 text-right">Total Sisa</th>
                    <th className="py-2 text-right">Tingkat Prioritas Bantuan</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {ewsStudents.map((s) => (
                    <tr key={s.studentId}>
                      <td className="py-2.5 pr-3">
                        <p className="font-bold text-slate-900">{s.studentName}</p>
                        <p className="text-[10px] text-slate-500">
                          {s.nis || '-'} • {s.classroomName || '-'}
                        </p>
                      </td>
                      <td className="py-2.5 pr-3 font-bold text-slate-800">
                        {s.overdueCount} tagihan lewat tempo
                      </td>
                      <td className="py-2.5 pr-3 text-right font-extrabold text-rose-700">
                        {formatRupiah(s.totalArrears)}
                      </td>
                      <td className="py-2.5 text-right">
                        <span
                          className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold ${
                            s.riskLevel === 'PRIORITAS_BANTUAN'
                              ? 'bg-rose-100 text-rose-800'
                              : 'bg-amber-100 text-amber-800'
                          }`}
                        >
                          {s.riskLevel === 'PRIORITAS_BANTUAN'
                            ? 'Prioritas Pendampingan / Beasiswa'
                            : 'Perlu Perhatian'}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      )}

      {/* TAB 6: KANAL PEMBAYARAN RESMI (KHUSUS PORTAL PERSONAL) */}
      {tab === 'KANAL' && perms.isSppManage && (
        <div className="space-y-4">
          <form onSubmit={handleSaveChannel} className="glass-card rounded-2xl p-5 space-y-3">
            <h3 className="text-sm font-bold text-slate-900">
              Tambah Rekening Bank / QRIS Resmi (Hanya Tampil di Portal Orang Tua &amp; Siswa)
            </h3>
            <p className="text-xs text-slate-500">
              Demi keamanan, informasi rekening dan QRIS ini hanya tampil setelah Orang Tua/Siswa
              login dan tidak diekspos pada halaman publik `/transparansi`.
            </p>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <input
                type="text"
                required
                placeholder="Nama Bank (mis. BSI / BRI / Bank Jateng)"
                value={newChannel.bank_name}
                onChange={(e) => setNewChannel({ ...newChannel, bank_name: e.target.value })}
                className={INPUT_CLS}
              />
              <input
                type="text"
                required
                placeholder="Nomor Rekening"
                value={newChannel.account_number}
                onChange={(e) => setNewChannel({ ...newChannel, account_number: e.target.value })}
                className={INPUT_CLS}
              />
              <input
                type="text"
                required
                placeholder="Atas Nama Rekening"
                value={newChannel.account_holder}
                onChange={(e) => setNewChannel({ ...newChannel, account_holder: e.target.value })}
                className={INPUT_CLS}
              />
              <select
                value={newChannel.purpose}
                onChange={(e) =>
                  setNewChannel({
                    ...newChannel,
                    purpose: e.target.value as 'SPP' | 'KOMITE' | 'SEMUA',
                  })
                }
                className={INPUT_CLS}
              >
                <option value="SEMUA">Untuk SPP &amp; Komite</option>
                <option value="SPP">Khusus SPP</option>
                <option value="KOMITE">Khusus Iuran Komite</option>
              </select>
              <input
                type="text"
                placeholder="URL Gambar QRIS Resmi (opsional)"
                value={newChannel.qris_image_url}
                onChange={(e) => setNewChannel({ ...newChannel, qris_image_url: e.target.value })}
                className={INPUT_CLS}
              />
              <input
                type="text"
                placeholder="Catatan transfer (mis. cantumkan NIS siswa)"
                value={newChannel.notes}
                onChange={(e) => setNewChannel({ ...newChannel, notes: e.target.value })}
                className={INPUT_CLS}
              />
            </div>
            <button
              type="submit"
              disabled={busy}
              className="px-4 py-2 rounded-xl bg-emerald-700 text-white text-xs font-bold hover:bg-emerald-800 inline-flex items-center gap-1.5"
            >
              <Plus className="w-3.5 h-3.5" /> Tambah Kanal Pembayaran
            </button>
          </form>

          <div className="glass-card rounded-2xl p-5 space-y-2.5">
            <h4 className="text-sm font-bold text-slate-900">
              Kanal Pembayaran Aktif ({channels.length})
            </h4>
            {channels.length === 0 ? (
              <p className="text-xs text-slate-500 py-4">Belum ada rekening/QRIS yang dikonfigurasi.</p>
            ) : (
              channels.map((ch) => (
                <div
                  key={ch.id}
                  className="rounded-xl border border-slate-200 bg-white p-3.5 flex items-center justify-between gap-3"
                >
                  <div>
                    <p className="text-xs font-bold text-slate-900">
                      {ch.bank_name} — <span className="font-mono text-emerald-700">{ch.account_number}</span>
                    </p>
                    <p className="text-[11px] text-slate-600">
                      a.n. {ch.account_holder} • Peruntukan: <strong>{ch.purpose}</strong>
                      {ch.notes ? ` • ${ch.notes}` : ''}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      void postAction(
                        {
                          action: 'SAVE_PAYMENT_CHANNELS',
                          channels: channels.filter((x) => x.id !== ch.id),
                        },
                        'Kanal pembayaran dihapus.'
                      )
                    }
                    className="p-1.5 text-rose-600 hover:bg-rose-50 rounded-lg"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
}
