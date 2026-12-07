'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import jsPDF from 'jspdf';
import QRCode from 'qrcode';
import {
  AlertCircle,
  Building2,
  CheckCircle2,
  FileCheck2,
  HeartHandshake,
  Loader2,
  X,
} from 'lucide-react';
import { getTodayWibIsoDate } from '@/lib/domain/savings-history-filter';
import { useFocusTrap } from '@/lib/hooks/use-focus-trap';
import { clearPortalSessionCache } from '@/lib/hooks/use-portal-session';
import { buildVerificationUrl } from '@/lib/verification/document-verify';
import type { PersonalPayload } from './types';

type DispensationRow = NonNullable<PersonalPayload['sppDispensations']>[number];

export function SppPersonalEnrichmentPanel({ data }: { data: PersonalPayload }) {
  const todayIso = useMemo(() => getTodayWibIsoDate(), []);
  const channels = useMemo(
    () => (Array.isArray(data.financePaymentChannels) ? data.financePaymentChannels : []),
    [data.financePaymentChannels]
  );
  const serverDispensations = useMemo(
    () => (Array.isArray(data.sppDispensations) ? data.sppDispensations : []),
    [data.sppDispensations]
  );
  const unpaidBills = useMemo(
    () => (Array.isArray(data.bills) ? data.bills.filter((b) => b.status !== 'LUNAS') : []),
    [data.bills]
  );

  const [addedDispensations, setAddedDispensations] = useState<DispensationRow[]>([]);
  const dispensations = useMemo(() => {
    const seen = new Set<string>();
    const merged: DispensationRow[] = [];
    for (const d of [...addedDispensations, ...serverDispensations]) {
      if (!seen.has(d.id)) {
        seen.add(d.id);
        merged.push(d);
      }
    }
    return merged;
  }, [addedDispensations, serverDispensations]);

  const [dispModalOpen, setDispModalOpen] = useState(false);
  const [dispForm, setDispForm] = useState({
    bill_id: unpaidBills[0]?.id || '',
    request_type: 'PENANGGUHAN_JATUH_TEMPO' as
      | 'PENANGGUHAN_JATUH_TEMPO'
      | 'RENCANA_CICILAN'
      | 'PERMOHONAN_KERINGANAN',
    requested_due_date: '',
    proposed_installment_count: 2,
    reason: '',
  });
  const [submittingDisp, setSubmittingDisp] = useState(false);
  const [dispModalErr, setDispModalErr] = useState<string | null>(null);
  const [issuingCert, setIssuingCert] = useState(false);
  const [msg, setMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const dispDialogRef = useRef<HTMLFormElement>(null);
  useFocusTrap(dispDialogRef, dispModalOpen);

  const closeDispModal = useCallback(() => {
    if (submittingDisp) return;
    setDispModalOpen(false);
    setDispModalErr(null);
  }, [submittingDisp]);

  useEffect(() => {
    if (!dispModalOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !submittingDisp) {
        e.preventDefault();
        setDispModalOpen(false);
        setDispModalErr(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [dispModalOpen, submittingDisp]);

  function openDispModal() {
    setDispForm({
      bill_id: unpaidBills[0]?.id || '',
      request_type: 'PENANGGUHAN_JATUH_TEMPO',
      requested_due_date: '',
      proposed_installment_count: 2,
      reason: '',
    });
    setDispModalErr(null);
    setDispModalOpen(true);
  }

  async function handleSubmitDispensation(e: FormEvent) {
    e.preventDefault();
    if (!dispForm.bill_id || submittingDisp) return;
    const trimmedReason = dispForm.reason.trim();
    if (trimmedReason.length < 10) {
      setDispModalErr('Alasan permohonan minimal 10 karakter.');
      return;
    }
    if (
      dispForm.request_type === 'PENANGGUHAN_JATUH_TEMPO' &&
      dispForm.requested_due_date &&
      dispForm.requested_due_date < todayIso
    ) {
      setDispModalErr('Usulan tanggal jatuh tempo tidak boleh lebih awal dari hari ini.');
      return;
    }
    const installmentCount = Math.min(
      12,
      Math.max(2, Math.round(Number(dispForm.proposed_installment_count) || 2))
    );

    setSubmittingDisp(true);
    setDispModalErr(null);
    setMsg(null);
    try {
      const res = await fetch('/api/keuangan/spp/enrichment', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'SUBMIT_DISPENSATION',
          bill_id: dispForm.bill_id,
          request_type: dispForm.request_type,
          requested_due_date:
            dispForm.request_type === 'PENANGGUHAN_JATUH_TEMPO'
              ? dispForm.requested_due_date || null
              : null,
          proposed_installment_count:
            dispForm.request_type === 'RENCANA_CICILAN' ? installmentCount : null,
          reason: trimmedReason,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (res.status === 401) clearPortalSessionCache();
        setDispModalErr(
          res.status === 401
            ? 'Sesi login Anda telah berakhir. Silakan masuk kembali.'
            : json.error || 'Gagal mengajukan dispensasi.'
        );
        return;
      }
      if (json.dispensation && typeof json.dispensation === 'object') {
        setAddedDispensations((prev) => [json.dispensation as DispensationRow, ...prev]);
      } else {
        setAddedDispensations((prev) => [
          {
            id: `local-${Date.now()}`,
            bill_id: dispForm.bill_id,
            request_type: dispForm.request_type,
            requested_due_date: dispForm.requested_due_date || null,
            proposed_installment_count:
              dispForm.request_type === 'RENCANA_CICILAN' ? installmentCount : null,
            reason: trimmedReason,
            status: 'MENUNGGU',
            reviewer_notes: null,
            created_at: new Date().toISOString(),
          },
          ...prev,
        ]);
      }
      setMsg({
        type: 'ok',
        text: 'Permohonan dispensasi/cicilan berhasil dikirim dan akan ditinjau oleh Bendahara/Kepala Lembaga.',
      });
      setDispModalOpen(false);
    } catch {
      setDispModalErr('Terjadi kesalahan jaringan. Periksa koneksi internet lalu coba lagi.');
    } finally {
      setSubmittingDisp(false);
    }
  }

  async function handleDownloadFreeArrearsPdf() {
    if (!data.student?.id || issuingCert) return;
    setIssuingCert(true);
    setMsg(null);
    try {
      const res = await fetch('/api/keuangan/spp/enrichment', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'ISSUE_FREE_ARREARS_CERTIFICATE',
          student_id: data.student.id,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.certificate) {
        if (res.status === 401) clearPortalSessionCache();
        setMsg({
          type: 'err',
          text:
            res.status === 401
              ? 'Sesi login Anda telah berakhir. Silakan masuk kembali.'
              : json.error || 'Surat Bebas Tunggakan belum dapat diterbitkan.',
        });
        return;
      }

      const cert = json.certificate as {
        verificationCode: string;
        issuedDate: string;
        studentName: string;
        nis: string;
        nisn: string;
        classroomName: string;
        institutionName: string;
        institutionAddress: string;
        headmasterName: string;
        headTitleLabel: string;
      };

      const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(14);
      doc.text(cert.institutionName.toUpperCase(), 105, 22, { align: 'center' });
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(9);
      if (cert.institutionAddress) {
        doc.text(cert.institutionAddress, 105, 28, { align: 'center' });
      }
      doc.setDrawColor(6, 95, 70);
      doc.setLineWidth(0.7);
      doc.line(18, 33, 192, 33);

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(13);
      doc.text('SURAT KETERANGAN BEBAS TUNGGAKAN ADMINISTRASI', 105, 45, { align: 'center' });
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(9.5);
      doc.text(`Nomor Referensi Verifikasi: ${cert.verificationCode}`, 105, 51, { align: 'center' });

      doc.setFontSize(10.5);
      doc.text(
        'Yang bertanda tangan di bawah ini menerangkan bahwa peserta didik berikut:',
        20,
        66
      );

      const rows = [
        ['Nama Lengkap', `: ${cert.studentName}`],
        ['NIS / NISN', `: ${cert.nis} / ${cert.nisn}`],
        ['Kelas / Rombel', `: ${cert.classroomName}`],
        ['Tanggal Pemeriksaan', `: ${cert.issuedDate}`],
        ['Status Keuangan', ': BEBAS TUNGGAKAN (LUNAS JATUH TEMPO)'],
      ];
      let y = 76;
      for (const [k, v] of rows) {
        doc.setFont('helvetica', 'bold');
        doc.text(k, 26, y);
        doc.setFont('helvetica', 'normal');
        doc.text(v, 72, y);
        y += 8;
      }

      doc.text(
        'Berdasarkan catatan Sistem Informasi Manajemen Keuangan resmi lembaga, peserta didik',
        20,
        y + 8
      );
      doc.text(
        'tersebut tidak memiliki tunggakan SPP/Iuran Komite yang telah melewati jatuh tempo.',
        20,
        y + 14
      );

      try {
        const verifyUrl = buildVerificationUrl({
          ref: cert.verificationCode,
          type: 'SURAT_BEBAS_TUNGGAKAN',
        });
        const qr = await QRCode.toDataURL(verifyUrl, { width: 120, margin: 1 });
        doc.addImage(qr, 'PNG', 22, y + 26, 28, 28);
        doc.setFontSize(8);
        doc.text('Pindai QR untuk verifikasi keaslian', 22, y + 58);
      } catch {
        // ignore QR error
      }

      doc.setFontSize(10);
      doc.text(`Diterbitkan pada ${cert.issuedDate}`, 128, y + 30);
      doc.text(cert.headTitleLabel, 128, y + 36);
      doc.setFont('helvetica', 'bold');
      doc.text(cert.headmasterName || '________________________', 128, y + 56);

      doc.save(`Surat-Bebas-Tunggakan-${cert.studentName.replace(/\s+/g, '-')}.pdf`);
      setMsg({
        type: 'ok',
        text: `Surat Keterangan Bebas Tunggakan (${cert.verificationCode}) berhasil diunduh & terdaftar di /verifikasi.`,
      });
    } catch {
      setMsg({
        type: 'err',
        text: 'Terjadi kesalahan jaringan saat menerbitkan Surat Bebas Tunggakan.',
      });
    } finally {
      setIssuingCert(false);
    }
  }

  return (
    <div className="space-y-4 min-w-0">
      {msg && (
        <div
          role={msg.type === 'err' ? 'alert' : 'status'}
          className={`rounded-2xl px-4 py-3 text-xs font-semibold flex items-center justify-between gap-2 ${
            msg.type === 'ok'
              ? 'bg-emerald-50 border border-emerald-200 text-emerald-800'
              : 'bg-rose-50 border border-rose-200 text-rose-800'
          }`}
        >
          <span className="flex items-start sm:items-center gap-2 min-w-0">
            {msg.type === 'ok' ? (
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 sm:mt-0" />
            ) : (
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 sm:mt-0" />
            )}
            <span className="break-words">{msg.text}</span>
          </span>
          <button
            type="button"
            onClick={() => setMsg(null)}
            aria-label="Tutup pesan notifikasi"
            className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg hover:bg-black/5 shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Aksi Mandiri Orang Tua & Siswa */}
      <div className="glass-card rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="min-w-0">
          <h3 className="text-xs sm:text-sm font-bold text-slate-900">
            Layanan Mandiri Keuangan Orang Tua &amp; Siswa
          </h3>
          <p className="text-[11px] text-slate-500 mt-0.5 leading-relaxed">
            Ajukan keringanan/penangguhan jatuh tempo secara resmi atau unduh Surat Keterangan Bebas
            Tunggakan ber-QR Verifikasi.
          </p>
        </div>
        <div className="flex flex-wrap gap-2 shrink-0">
          {unpaidBills.length > 0 && (
            <button
              type="button"
              onClick={openDispModal}
              className="min-h-[42px] sm:min-h-[38px] px-3.5 py-2 rounded-xl border border-amber-200 bg-amber-50 text-amber-800 text-xs font-bold hover:bg-amber-100 inline-flex items-center gap-1.5 transition"
            >
              <HeartHandshake className="w-3.5 h-3.5 shrink-0" />
              <span>Ajukan Dispensasi / Cicilan</span>
            </button>
          )}
          {data.student?.id && (
            <button
              type="button"
              disabled={issuingCert}
              aria-busy={issuingCert || undefined}
              onClick={() => void handleDownloadFreeArrearsPdf()}
              className="min-h-[42px] sm:min-h-[38px] px-3.5 py-2 rounded-xl bg-emerald-700 text-white text-xs font-bold hover:bg-emerald-800 inline-flex items-center gap-1.5 disabled:opacity-60 transition"
            >
              {issuingCert ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
              ) : (
                <FileCheck2 className="w-3.5 h-3.5 shrink-0" />
              )}
              <span>Unduh Surat Bebas Tunggakan (QR)</span>
            </button>
          )}
        </div>
      </div>

      {/* Info Kanal Pembayaran Resmi (Hanya tampil di Portal Personal setelah login) */}
      {channels.length > 0 && (
        <div className="glass-card rounded-2xl p-4 space-y-2.5 border border-emerald-200/70 bg-emerald-50/30">
          <h3 className="text-xs font-bold text-emerald-900 flex items-center gap-1.5">
            <Building2 className="w-4 h-4 text-emerald-700 shrink-0" />
            <span>Kanal Pembayaran Resmi Lembaga (Khusus Portal Terautentikasi)</span>
          </h3>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
            {channels.map((ch) => (
              <div key={ch.id} className="rounded-xl bg-white border border-emerald-100 p-3 text-xs min-w-0">
                <p className="font-bold text-slate-900 break-words">
                  {ch.bank_name} —{' '}
                  <span className="font-mono text-emerald-700 break-all">{ch.account_number}</span>
                </p>
                <p className="text-[11px] text-slate-600 break-words">
                  a.n. {ch.account_holder} • Peruntukan: <strong>{ch.purpose}</strong>
                </p>
                {ch.notes && (
                  <p className="text-[10px] text-slate-500 mt-0.5 break-words">{ch.notes}</p>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Riwayat Dispensasi */}
      {dispensations.length > 0 && (
        <div className="glass-card rounded-2xl p-4 space-y-2">
          <h4 className="text-xs font-bold text-slate-800 tabular-nums">
            Status Permohonan Dispensasi ({dispensations.length})
          </h4>
          <div className="space-y-1.5">
            {dispensations.slice(0, 5).map((d) => (
              <div
                key={d.id}
                className="rounded-xl bg-slate-50 border border-slate-100 px-3 py-2 text-[11px] flex flex-wrap items-start justify-between gap-2 min-w-0"
              >
                <div className="min-w-0 flex-1 space-y-0.5">
                  <p className="font-bold text-slate-800 break-words">
                    {d.request_type.replace(/_/g, ' ')}
                    {d.proposed_installment_count
                      ? ` (${d.proposed_installment_count}× cicilan)`
                      : ''}
                  </p>
                  <p className="text-slate-600 break-words">{d.reason}</p>
                  {d.reviewer_notes && (
                    <p className="text-[10px] text-slate-500 break-words">
                      Catatan: {d.reviewer_notes}
                    </p>
                  )}
                </div>
                <span
                  className={`px-2 py-0.5 rounded-full text-[10px] font-bold shrink-0 ${
                    d.status === 'DISETUJUI'
                      ? 'bg-emerald-100 text-emerald-800'
                      : d.status === 'DITOLAK'
                        ? 'bg-rose-100 text-rose-800'
                        : 'bg-amber-100 text-amber-800'
                  }`}
                >
                  {d.status}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Modal Pengajuan Dispensasi */}
      {dispModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="spp-disp-modal-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) closeDispModal();
          }}
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/55 backdrop-blur-xs p-0 sm:p-4 overflow-y-auto overscroll-contain"
        >
          <form
            ref={dispDialogRef}
            onSubmit={handleSubmitDispensation}
            className="bg-white rounded-t-3xl sm:rounded-3xl max-w-md w-full max-h-[90dvh] flex flex-col overflow-hidden shadow-2xl border border-slate-200 my-auto"
          >
            {/* Header */}
            <div className="flex items-center justify-between gap-3 px-5 py-4 border-b border-slate-100 shrink-0">
              <h4 id="spp-disp-modal-title" className="text-sm sm:text-base font-bold text-slate-900">
                Ajukan Dispensasi / Cicilan Tagihan
              </h4>
              <button
                type="button"
                disabled={submittingDisp}
                onClick={closeDispModal}
                aria-label="Tutup modal dispensasi"
                className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-500 disabled:opacity-50 shrink-0 transition"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Body (Scrollable) */}
            <div className="p-5 space-y-3 overflow-y-auto flex-1 min-h-0">
              {dispModalErr && (
                <div
                  role="alert"
                  className="rounded-xl bg-rose-50 border border-rose-200 px-3 py-2 text-xs text-rose-700 flex items-start gap-2"
                >
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span className="break-words">{dispModalErr}</span>
                </div>
              )}

              <div>
                <label
                  htmlFor="disp-bill-select"
                  className="block text-[11px] font-semibold text-slate-700 mb-1"
                >
                  Pilih Tagihan
                </label>
                <select
                  id="disp-bill-select"
                  required
                  disabled={submittingDisp}
                  value={dispForm.bill_id}
                  onChange={(e) => setDispForm({ ...dispForm, bill_id: e.target.value })}
                  className="w-full min-h-[42px] sm:min-h-[40px] rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm sm:text-xs disabled:bg-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-600"
                >
                  {unpaidBills.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.fee_type?.name || b.title || 'SPP'} — Rp{' '}
                      {Math.max(0, Number(b.amount) - Number(b.paid_amount || 0)).toLocaleString(
                        'id-ID'
                      )}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label
                  htmlFor="disp-type-select"
                  className="block text-[11px] font-semibold text-slate-700 mb-1"
                >
                  Jenis Permohonan
                </label>
                <select
                  id="disp-type-select"
                  disabled={submittingDisp}
                  value={dispForm.request_type}
                  onChange={(e) =>
                    setDispForm({
                      ...dispForm,
                      request_type: e.target.value as
                        | 'PENANGGUHAN_JATUH_TEMPO'
                        | 'RENCANA_CICILAN'
                        | 'PERMOHONAN_KERINGANAN',
                    })
                  }
                  className="w-full min-h-[42px] sm:min-h-[40px] rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm sm:text-xs disabled:bg-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-600"
                >
                  <option value="PENANGGUHAN_JATUH_TEMPO">Penangguhan Tanggal Jatuh Tempo</option>
                  <option value="RENCANA_CICILAN">Rencana Pembayaran Cicilan</option>
                  <option value="PERMOHONAN_KERINGANAN">Permohonan Keringanan Biaya</option>
                </select>
              </div>
              {dispForm.request_type === 'PENANGGUHAN_JATUH_TEMPO' && (
                <div>
                  <label
                    htmlFor="disp-due-date"
                    className="block text-[11px] font-semibold text-slate-700 mb-1"
                  >
                    Usulan Tanggal Jatuh Tempo Baru
                  </label>
                  <input
                    id="disp-due-date"
                    type="date"
                    min={todayIso}
                    disabled={submittingDisp}
                    value={dispForm.requested_due_date}
                    onChange={(e) =>
                      setDispForm({ ...dispForm, requested_due_date: e.target.value })
                    }
                    className="w-full min-h-[42px] sm:min-h-[40px] rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm sm:text-xs disabled:bg-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-600"
                  />
                </div>
              )}
              {dispForm.request_type === 'RENCANA_CICILAN' && (
                <div>
                  <label
                    htmlFor="disp-installment-count"
                    className="block text-[11px] font-semibold text-slate-700 mb-1"
                  >
                    Usulan Jumlah Cicilan (2–12 kali)
                  </label>
                  <input
                    id="disp-installment-count"
                    type="number"
                    min={2}
                    max={12}
                    step={1}
                    required
                    disabled={submittingDisp}
                    value={dispForm.proposed_installment_count}
                    onChange={(e) =>
                      setDispForm({
                        ...dispForm,
                        proposed_installment_count: Number(e.target.value) || 2,
                      })
                    }
                    className="w-full min-h-[42px] sm:min-h-[40px] rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm sm:text-xs tabular-nums disabled:bg-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-600"
                  />
                </div>
              )}
              <div>
                <label
                  htmlFor="disp-reason-textarea"
                  className="block text-[11px] font-semibold text-slate-700 mb-1"
                >
                  Alasan Permohonan (min. 10 karakter)
                </label>
                <textarea
                  id="disp-reason-textarea"
                  rows={3}
                  required
                  minLength={10}
                  maxLength={500}
                  disabled={submittingDisp}
                  value={dispForm.reason}
                  onChange={(e) => setDispForm({ ...dispForm, reason: e.target.value })}
                  placeholder="Sampaikan kendala atau rencana pembayaran keluarga secara singkat..."
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm sm:text-xs disabled:bg-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-600"
                />
              </div>
            </div>

            {/* Sticky Footer */}
            <div className="px-5 py-3.5 border-t border-slate-100 bg-slate-50/70 flex flex-col-reverse sm:flex-row sm:justify-end gap-2 shrink-0">
              <button
                type="button"
                disabled={submittingDisp}
                onClick={closeDispModal}
                className="min-h-[44px] sm:min-h-[40px] px-4 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-50 text-xs font-semibold text-slate-700 transition"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={submittingDisp || dispForm.reason.trim().length < 10}
                aria-busy={submittingDisp || undefined}
                className="min-h-[44px] sm:min-h-[40px] inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold disabled:opacity-50 transition"
              >
                {submittingDisp && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>{submittingDisp ? 'Mengirim...' : 'Kirim Permohonan'}</span>
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
