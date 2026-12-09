'use client';

import { useEffect, useRef } from 'react';
import Link from 'next/link';
import {
  HelpCircle,
  IdCard,
  Lock,
  ShieldAlert,
  UserCheck,
  Wifi,
  X,
} from 'lucide-react';
import { useFocusTrap } from '@/lib/hooks/use-focus-trap';
import type { CbtLoginHelpTopic } from '@/lib/cbt/login-helpers';

interface CbtLoginHelpModalProps {
  open: boolean;
  focusTopic?: CbtLoginHelpTopic;
  allowQrLogin?: boolean;
  onClose: () => void;
}

function CbtLoginHelpModalBody({
  focusTopic = 'general',
  allowQrLogin = false,
  onClose,
}: {
  focusTopic?: CbtLoginHelpTopic;
  allowQrLogin?: boolean;
  onClose: () => void;
}) {
  const modalRef = useRef<HTMLDivElement>(null);
  useFocusTrap(modalRef, true);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [onClose]);

  const highlightSingleSession = focusTopic === 'single-session';
  const highlightStaffRole = focusTopic === 'staff-role';

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="cbt-login-help-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          onClose();
        }
      }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-[2px] p-3 sm:p-4"
    >
      <div
        ref={modalRef}
        className="w-full max-w-lg max-h-[90dvh] flex flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl animate-in fade-in zoom-in-95 duration-150"
      >
        {/* Sticky Header */}
        <div className="shrink-0 flex items-center justify-between gap-3 border-b border-slate-100 px-4 py-3.5 sm:px-5">
          <div className="min-w-0 flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-emerald-50 border border-emerald-200/80 text-emerald-700 flex items-center justify-center shrink-0">
              <HelpCircle className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h3 id="cbt-login-help-title" className="text-sm font-bold text-slate-900 truncate">
                Bantuan Login CBT Siswa
              </h3>
              <p className="text-[11px] text-slate-500 truncate">
                Panduan kendala masuk &amp; aturan sesi ujian
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup bantuan login"
            className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-xl text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 overflow-y-auto px-4 py-4 sm:px-5 space-y-3 text-xs text-slate-700 [overflow-wrap:anywhere]">
          <div className="rounded-xl border border-slate-200/80 bg-slate-50/80 p-3.5 space-y-1.5">
            <p className="font-bold text-slate-900 flex items-center gap-1.5">
              <IdCard className="w-4 h-4 text-emerald-700 shrink-0" />
              <span>1. Kredensial Kartu Peserta &amp; QR Code</span>
            </p>
            <p className="text-slate-600 leading-relaxed">
              Username (umumnya berawalan <code className="px-1 py-0.5 rounded bg-slate-200/70 font-mono text-[11px]">S-</code>)
              dan Password CBT dibuat oleh <strong>Operator/Superadmin</strong> pada{' '}
              <strong>Kartu Peserta Ujian</strong>. Perhatikan huruf besar/kecil serta tombol{' '}
              <code>Caps Lock</code>.{' '}
              {allowQrLogin ? (
                <>
                  Sekolah Anda mengaktifkan fitur <strong>Login Cepat QR</strong>: pindai QR pada
                  kartu cetak lewat tombol <strong>Masuk dengan Scan QR Kartu</strong> atau kamera
                  HP lalu konfirmasi identitas Anda.
                </>
              ) : (
                <>
                  Jika QR hanya mengisi username secara otomatis, silakan lengkapi{' '}
                  <strong>Password CBT</strong> dari kartu ujian Anda.
                </>
              )}
            </p>
          </div>

          <div
            className={`rounded-xl border p-3.5 space-y-1.5 transition-colors ${
              highlightSingleSession
                ? 'border-amber-300 bg-amber-50/90 ring-2 ring-amber-400/25'
                : 'border-slate-200/80 bg-slate-50/80'
            }`}
          >
            <p className="font-bold text-slate-900 flex items-center gap-1.5">
              <Lock className="w-4 h-4 text-amber-600 shrink-0" />
              <span>2. Akun Aktif di Perangkat Lain (Single-Session Lock)</span>
            </p>
            <p className="text-slate-600 leading-relaxed">
              Demi mencegah kecurangan, 1 akun peserta hanya dapat aktif di 1 perangkat saat ujian
              berlangsung. Jika muncul pesan <em>&ldquo;Akun sedang aktif di perangkat lain&rdquo;</em>{' '}
              karena HP/laptop mati atau pindah perangkat, lapor ke <strong>Pengawas Ruang</strong>{' '}
              untuk menekan tombol <strong>Reset Login</strong>.
            </p>
          </div>

          <div className="rounded-xl border border-slate-200/80 bg-slate-50/80 p-3.5 space-y-1.5">
            <p className="font-bold text-slate-900 flex items-center gap-1.5">
              <ShieldAlert className="w-4 h-4 text-rose-600 shrink-0" />
              <span>3. Batas Percobaan Gagal &amp; Koneksi Internet</span>
            </p>
            <p className="text-slate-600 leading-relaxed">
              Salah memasukkan password sebanyak <strong>5 kali berturut-turut</strong> akan menahan
              akses login sementara selama <strong>5 menit</strong>. Pastikan indikator status di atas
              berwarna hijau (<span className="inline-flex items-center gap-0.5 font-semibold text-emerald-700"><Wifi className="w-3 h-3" /> Online</span>).
              Selama ujian, jawaban tersimpan otomatis di server dan cadangan lokal.
            </p>
          </div>

          <div
            className={`rounded-xl border p-3.5 space-y-2 transition-colors ${
              highlightStaffRole
                ? 'border-emerald-300 bg-emerald-50/90 ring-2 ring-emerald-500/25'
                : 'border-slate-200/80 bg-slate-50/80'
            }`}
          >
            <p className="font-bold text-slate-900 flex items-center gap-1.5">
              <UserCheck className="w-4 h-4 text-emerald-700 shrink-0" />
              <span>4. Halaman Khusus Peserta Didik (Guru/Admin Masuk via /login)</span>
            </p>
            <p className="text-slate-600 leading-relaxed">
              Guru, Pengawas Ruang, Panitia Ujian, dan Operator tidak menggunakan halaman ini.
              Silakan masuk menggunakan email &amp; kata sandi akun GTK melalui{' '}
              <Link
                href="/login"
                onClick={onClose}
                className="font-semibold text-emerald-700 underline underline-offset-2 hover:text-emerald-800"
              >
                Portal Utama SiM-M (/login)
              </Link>
              .
            </p>
          </div>
        </div>

        {/* Sticky Footer */}
        <div className="shrink-0 border-t border-slate-100 bg-slate-50/80 px-4 py-3 sm:px-5 flex flex-col-reverse sm:flex-row sm:items-center sm:justify-between gap-2">
          <Link
            href="/login"
            onClick={onClose}
            className="min-h-[42px] px-4 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold inline-flex items-center justify-center transition-colors"
          >
            Portal Guru / Admin (/login)
          </Link>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[42px] px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold transition-colors"
          >
            Mengerti, Tutup
          </button>
        </div>
      </div>
    </div>
  );
}

export function CbtLoginHelpModal({
  open,
  focusTopic = 'general',
  allowQrLogin = false,
  onClose,
}: CbtLoginHelpModalProps) {
  if (!open) return null;
  return (
    <CbtLoginHelpModalBody
      focusTopic={focusTopic}
      allowQrLogin={allowQrLogin}
      onClose={onClose}
    />
  );
}
