'use client';

import { useState, type FormEvent } from 'react';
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
import { buildVerificationUrl } from '@/lib/verification/document-verify';
import type { PersonalPayload } from './types';

export function SppPersonalEnrichmentPanel({ data }: { data: PersonalPayload }) {
  const channels = data.financePaymentChannels || [];
  const dispensations = data.sppDispensations || [];
  const unpaidBills = data.bills.filter((b) => b.status !== 'LUNAS');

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
  const [issuingCert, setIssuingCert] = useState(false);
  const [msg, setMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  async function handleSubmitDispensation(e: FormEvent) {
    e.preventDefault();
    if (!dispForm.bill_id || submittingDisp) return;
    setSubmittingDisp(true);
    setMsg(null);
    try {
      const res = await fetch('/api/keuangan/spp/enrichment', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'SUBMIT_DISPENSATION',
          bill_id: dispForm.bill_id,
          request_type: dispForm.request_type,
          requested_due_date: dispForm.requested_due_date || null,
          proposed_installment_count:
            dispForm.request_type === 'RENCANA_CICILAN' ? dispForm.proposed_installment_count : null,
          reason: dispForm.reason,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setMsg({ type: 'err', text: json.error || 'Gagal mengajukan dispensasi.' });
        return;
      }
      setMsg({
        type: 'ok',
        text: 'Permohonan dispensasi/cicilan berhasil dikirim dan akan ditinjau oleh Bendahara/Kepala Lembaga.',
      });
      setDispModalOpen(false);
      setDispForm((prev) => ({ ...prev, reason: '' }));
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
        setMsg({
          type: 'err',
          text: json.error || 'Surat Bebas Tunggakan belum dapat diterbitkan.',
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
    } finally {
      setIssuingCert(false);
    }
  }

  return (
    <div className="space-y-4">
      {msg && (
        <div
          className={`rounded-2xl px-4 py-3 text-xs font-semibold flex items-center justify-between gap-2 ${
            msg.type === 'ok'
              ? 'bg-emerald-50 border border-emerald-200 text-emerald-800'
              : 'bg-rose-50 border border-rose-200 text-rose-800'
          }`}
        >
          <span className="flex items-center gap-2">
            {msg.type === 'ok' ? <CheckCircle2 className="w-4 h-4" /> : <AlertCircle className="w-4 h-4" />}
            {msg.text}
          </span>
          <button type="button" onClick={() => setMsg(null)}>
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Aksi Mandiri Orang Tua & Siswa */}
      <div className="glass-card rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-xs sm:text-sm font-bold text-slate-900">
            Layanan Mandiri Keuangan Orang Tua &amp; Siswa
          </h3>
          <p className="text-[11px] text-slate-500">
            Ajukan keringanan/penangguhan jatuh tempo secara resmi atau unduh Surat Keterangan Bebas
            Tunggakan ber-QR Verifikasi.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {unpaidBills.length > 0 && (
            <button
              type="button"
              onClick={() => {
                setDispForm((prev) => ({ ...prev, bill_id: prev.bill_id || unpaidBills[0]?.id || '' }));
                setDispModalOpen(true);
              }}
              className="px-3.5 py-2 rounded-xl border border-amber-200 bg-amber-50 text-amber-800 text-xs font-bold hover:bg-amber-100 inline-flex items-center gap-1.5"
            >
              <HeartHandshake className="w-3.5 h-3.5" />
              Ajukan Dispensasi / Cicilan
            </button>
          )}
          {data.student?.id && (
            <button
              type="button"
              disabled={issuingCert}
              onClick={() => void handleDownloadFreeArrearsPdf()}
              className="px-3.5 py-2 rounded-xl bg-emerald-700 text-white text-xs font-bold hover:bg-emerald-800 inline-flex items-center gap-1.5 disabled:opacity-60"
            >
              {issuingCert ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <FileCheck2 className="w-3.5 h-3.5" />
              )}
              Unduh Surat Bebas Tunggakan (QR)
            </button>
          )}
        </div>
      </div>

      {/* Info Kanal Pembayaran Resmi (Hanya tampil di Portal Personal setelah login) */}
      {channels.length > 0 && (
        <div className="glass-card rounded-2xl p-4 space-y-2.5 border border-emerald-200/70 bg-emerald-50/30">
          <h3 className="text-xs font-bold text-emerald-900 flex items-center gap-1.5">
            <Building2 className="w-4 h-4 text-emerald-700" />
            Kanal Pembayaran Resmi Lembaga (Khusus Portal Terautentikasi)
          </h3>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
            {channels.map((ch) => (
              <div key={ch.id} className="rounded-xl bg-white border border-emerald-100 p-3 text-xs">
                <p className="font-bold text-slate-900">
                  {ch.bank_name} — <span className="font-mono text-emerald-700">{ch.account_number}</span>
                </p>
                <p className="text-[11px] text-slate-600">
                  a.n. {ch.account_holder} • Peruntukan: <strong>{ch.purpose}</strong>
                </p>
                {ch.notes && <p className="text-[10px] text-slate-500 mt-0.5">{ch.notes}</p>}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Riwayat Dispensasi */}
      {dispensations.length > 0 && (
        <div className="glass-card rounded-2xl p-4 space-y-2">
          <h4 className="text-xs font-bold text-slate-800">
            Status Permohonan Dispensasi ({dispensations.length})
          </h4>
          <div className="space-y-1.5">
            {dispensations.slice(0, 5).map((d) => (
              <div
                key={d.id}
                className="rounded-xl bg-slate-50 px-3 py-2 text-[11px] flex flex-wrap items-center justify-between gap-2"
              >
                <div>
                  <span className="font-bold text-slate-800">
                    {d.request_type.replace(/_/g, ' ')}
                  </span>
                  <span className="text-slate-600 ml-2">{d.reason}</span>
                  {d.reviewer_notes && (
                    <p className="text-[10px] text-slate-500">Catatan: {d.reviewer_notes}</p>
                  )}
                </div>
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
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Modal Pengajuan Dispensasi */}
      {dispModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <form
            onSubmit={handleSubmitDispensation}
            className="bg-white rounded-2xl max-w-md w-full p-5 shadow-xl space-y-4"
          >
            <div className="flex items-center justify-between">
              <h4 className="text-sm font-bold text-slate-900">
                Ajukan Dispensasi / Cicilan Tagihan
              </h4>
              <button type="button" onClick={() => setDispModalOpen(false)}>
                <X className="w-4 h-4 text-slate-400" />
              </button>
            </div>

            <div className="space-y-3">
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                  Pilih Tagihan
                </label>
                <select
                  required
                  value={dispForm.bill_id}
                  onChange={(e) => setDispForm({ ...dispForm, bill_id: e.target.value })}
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs"
                >
                  {unpaidBills.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.fee_type?.name || b.title || 'SPP'} — Rp{' '}
                      {Math.max(0, Number(b.amount) - Number(b.paid_amount || 0)).toLocaleString('id-ID')}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                  Jenis Permohonan
                </label>
                <select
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
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs"
                >
                  <option value="PENANGGUHAN_JATUH_TEMPO">Penangguhan Tanggal Jatuh Tempo</option>
                  <option value="RENCANA_CICILAN">Rencana Pembayaran Cicilan</option>
                  <option value="PERMOHONAN_KERINGANAN">Permohonan Keringanan Biaya</option>
                </select>
              </div>
              {dispForm.request_type === 'PENANGGUHAN_JATUH_TEMPO' && (
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                    Usulan Tanggal Jatuh Tempo Baru
                  </label>
                  <input
                    type="date"
                    value={dispForm.requested_due_date}
                    onChange={(e) => setDispForm({ ...dispForm, requested_due_date: e.target.value })}
                    className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs"
                  />
                </div>
              )}
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                  Alasan Permohonan (min. 10 karakter)
                </label>
                <textarea
                  rows={3}
                  required
                  value={dispForm.reason}
                  onChange={(e) => setDispForm({ ...dispForm, reason: e.target.value })}
                  placeholder="Sampaikan kendala atau rencana pembayaran keluarga secara singkat..."
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs"
                />
              </div>
            </div>

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setDispModalOpen(false)}
                className="px-3 py-2 rounded-xl border border-slate-200 text-xs font-semibold"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={submittingDisp || dispForm.reason.trim().length < 10}
                className="px-4 py-2 rounded-xl bg-emerald-700 text-white text-xs font-bold disabled:opacity-50"
              >
                {submittingDisp ? 'Mengirim...' : 'Kirim Permohonan'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
