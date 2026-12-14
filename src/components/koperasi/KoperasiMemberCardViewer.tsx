'use client';

import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import {
  AlertTriangle,
  Download,
  Layers,
  Loader2,
  ShieldCheck,
  Store,
  User,
} from 'lucide-react';
import { KoperasiLightboxImage } from '@/components/koperasi/KoperasiLightboxImage';
import {
  buildKoperasiMemberQrPayload,
  combineFrontBackCanvases,
  downloadCanvasAsPng,
  renderKoperasiCardBackCanvas,
  renderKoperasiCardFrontCanvas,
  type KoperasiCardBranding,
  type KoperasiMemberCardData,
} from '@/lib/koperasi/member-card-canvas';

function formatDateShort(dateStr?: string | null): string {
  if (!dateStr) return '-';
  const d = new Date(dateStr);
  if (Number.isNaN(d.getTime())) return dateStr;
  return d.toLocaleDateString('id-ID', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

function formatStaffRole(role?: string | null): string {
  if (!role) return '';
  return role
    .replace(/_/g, ' ')
    .toLowerCase()
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

function sanitizeSlug(raw: string): string {
  return (
    raw
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 40) || 'anggota'
  );
}

export function KoperasiMemberCardViewer({
  member,
  branding,
  isAdminView = false,
}: {
  member: KoperasiMemberCardData;
  branding: KoperasiCardBranding;
  isAdminView?: boolean;
}) {
  const [viewMode, setViewMode] = useState<'both' | 'front' | 'back'>('both');
  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const [brokenAvatar, setBrokenAvatar] = useState(false);
  const [brokenLogo, setBrokenLogo] = useState(false);
  const [downloading, setDownloading] = useState<'front' | 'back' | 'both' | null>(null);
  const [downloadError, setDownloadError] = useState<string | null>(null);

  const hasProfilePhoto = Boolean(member.avatarUrl?.trim()) && !brokenAvatar;
  const statusText = (member.status || 'Aktif').toUpperCase();
  const isActive = statusText === 'AKTIF';

  useEffect(() => {
    const payload = buildKoperasiMemberQrPayload(member.memberCode);
    QRCode.toDataURL(payload, {
      width: 200,
      margin: 1,
      errorCorrectionLevel: 'M',
      color: { dark: '#064e3b', light: '#ffffff' },
    })
      .then(setQrDataUrl)
      .catch(() => setQrDataUrl(''));
  }, [member.memberCode]);

  const handleDownload = async (side: 'front' | 'back' | 'both') => {
    if (!hasProfilePhoto) {
      setDownloadError(
        isAdminView
          ? 'Unduhan ditolak: Anggota ini belum memiliki foto profil. Foto profil wajib tersedia sebelum Kartu Anggota dapat diunduh.'
          : member.isUmum
            ? 'Unduhan ditolak: Anda belum mengunggah foto profil. Silakan unggah foto profil terlebih dahulu pada halaman Profil Koperasi.'
            : 'Unduhan ditolak: Foto profil Anda belum tersedia. Silakan lengkapi foto profil melalui Portal SiM-M terlebih dahulu.'
      );
      return;
    }

    setDownloadError(null);
    setDownloading(side);
    try {
      const slug = sanitizeSlug(member.fullName || member.memberCode);
      if (side === 'front') {
        const canvas = await renderKoperasiCardFrontCanvas(member, branding);
        downloadCanvasAsPng(canvas, `kartu-anggota-koperasi-${slug}-depan.png`);
      } else if (side === 'back') {
        const canvas = await renderKoperasiCardBackCanvas(member, branding);
        downloadCanvasAsPng(canvas, `kartu-anggota-koperasi-${slug}-belakang.png`);
      } else {
        const [front, back] = await Promise.all([
          renderKoperasiCardFrontCanvas(member, branding),
          renderKoperasiCardBackCanvas(member, branding),
        ]);
        const combined = combineFrontBackCanvases(front, back);
        downloadCanvasAsPng(combined, `kartu-anggota-koperasi-${slug}-lengkap.png`);
      }
    } catch (err) {
      setDownloadError(
        err instanceof Error ? err.message : 'Gagal membuat gambar PNG Kartu Anggota Koperasi.'
      );
    } finally {
      setDownloading(null);
    }
  };

  return (
    <div className="space-y-4">
      {/* Peringatan Wajib Foto Profil / Error Unduhan */}
      {(!hasProfilePhoto || downloadError) && (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-2xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" aria-hidden="true" />
          <p className="leading-relaxed">
            {downloadError ||
              (isAdminView
                ? 'Anggota ini belum memiliki foto profil. Foto profil wajib tersedia sebelum Kartu Anggota dapat diunduh sebagai PNG.'
                : member.isUmum
                  ? 'Foto profil wajib tersedia sebelum Kartu Anggota dapat diunduh. Silakan unggah foto profil di halaman Profil Koperasi.'
                  : 'Foto profil wajib tersedia sebelum Kartu Anggota dapat diunduh. Silakan lengkapi foto profil melalui Portal SiM-M.')}
          </p>
        </div>
      )}

      {/* Toolbar Tab Tampilan & 3 Tombol Unduh PNG */}
      <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between min-w-0">
        <div className="inline-flex max-w-full self-start overflow-x-auto no-scrollbar rounded-xl bg-slate-100 p-1 text-[11px] font-semibold">
          {(
            [
              { id: 'both', label: 'Depan & Belakang' },
              { id: 'front', label: 'Depan' },
              { id: 'back', label: 'Belakang' },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setViewMode(t.id)}
              className={`rounded-lg px-2.5 py-1.5 transition ${
                viewMode === t.id
                  ? 'bg-white text-emerald-700 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <button
            type="button"
            disabled={!hasProfilePhoto || downloading !== null}
            onClick={() => void handleDownload('front')}
            className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-1.5 font-semibold text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-45 transition"
          >
            {downloading === 'front' ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Download className="h-3.5 w-3.5" />
            )}
            <span>Unduh Depan</span>
          </button>
          <button
            type="button"
            disabled={!hasProfilePhoto || downloading !== null}
            onClick={() => void handleDownload('back')}
            className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-1.5 font-semibold text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-45 transition"
          >
            {downloading === 'back' ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Download className="h-3.5 w-3.5" />
            )}
            <span>Unduh Belakang</span>
          </button>
          <button
            type="button"
            disabled={!hasProfilePhoto || downloading !== null}
            onClick={() => void handleDownload('both')}
            className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 py-1.5 font-bold text-white hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-45 transition shadow-xs"
          >
            {downloading === 'both' ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Layers className="h-3.5 w-3.5" />
            )}
            <span>Unduh Lengkap (PNG)</span>
          </button>
        </div>
      </div>

      {/* Preview Kartu 2 Sisi */}
      <div
        className={`grid gap-4 ${
          viewMode === 'both' ? 'grid-cols-1 lg:grid-cols-2' : 'grid-cols-1 max-w-xl mx-auto'
        }`}
      >
        {/* SISI DEPAN — Emerald Executive */}
        {(viewMode === 'both' || viewMode === 'front') && (
          <div className="relative overflow-hidden rounded-2xl bg-gradient-to-br from-emerald-950 via-emerald-800 to-teal-800 text-white shadow-lg ring-1 ring-emerald-700/60 flex flex-col justify-between min-h-[248px]">
            {/* Aksen strip emas atas */}
            <div className="h-1.5 w-full bg-gradient-to-r from-amber-600 via-amber-300 to-amber-600" />

            <div className="p-4 sm:p-5 space-y-3.5 flex-1 flex flex-col justify-between">
              {/* Header */}
              <div className="flex flex-wrap items-start justify-between gap-2 border-b border-amber-300/25 pb-3">
                <div className="flex items-center gap-2.5 min-w-0 flex-1">
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-white p-1 shadow-xs">
                    {branding.logoUrl && !brokenLogo ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={branding.logoUrl}
                        alt={branding.namaKoperasi}
                        onError={() => setBrokenLogo(true)}
                        className="h-full w-full object-contain"
                      />
                    ) : (
                      <Store className="h-5 w-5 text-emerald-700" aria-hidden="true" />
                    )}
                  </div>
                  <div className="min-w-0">
                    <p className="text-[10px] font-bold uppercase tracking-widest text-amber-300">
                      Kartu Anggota Resmi
                    </p>
                    <p className="truncate text-sm font-extrabold text-white">
                      {branding.namaKoperasi || 'Koperasi Madrasah'}
                    </p>
                  </div>
                </div>
                <span
                  className={`shrink-0 rounded-full px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wide ring-1 ${
                    isActive
                      ? 'bg-emerald-500/25 text-emerald-100 ring-emerald-300/50'
                      : 'bg-rose-500/25 text-rose-100 ring-rose-300/50'
                  }`}
                >
                  {member.memberCategory} • {statusText}
                </span>
              </div>

              {/* Body: Foto + Identitas + QR (responsif tanpa overflow di layar sempit) */}
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:gap-3.5 min-w-0">
                <div className="flex items-center gap-3 min-w-0 flex-1">
                  {member.avatarUrl && !brokenAvatar ? (
                    <KoperasiLightboxImage
                      src={member.avatarUrl}
                      alt={member.fullName}
                      title={member.fullName}
                      subtitle={`${member.memberCode} • ${member.memberCategory}`}
                      downloadFileName={`foto-${member.memberCode}`}
                      compact
                      hideZoomInPrint
                      onError={() => setBrokenAvatar(true)}
                      className="h-24 w-20 shrink-0 overflow-hidden rounded-xl border-2 border-amber-300/60 bg-emerald-900 shadow-sm"
                      imgClassName="h-full w-full object-cover"
                      fallback={
                        <div className="flex h-24 w-20 items-center justify-center rounded-xl bg-white/15 shrink-0">
                          <User className="h-8 w-8 text-emerald-100" aria-hidden="true" />
                        </div>
                      }
                    />
                  ) : (
                    <div className="flex h-24 w-20 items-center justify-center rounded-xl border-2 border-white/25 bg-white/10 shrink-0">
                      <User className="h-8 w-8 text-emerald-200" aria-hidden="true" />
                    </div>
                  )}

                  <div className="min-w-0 flex-1 space-y-1">
                    <p className="text-[9px] font-semibold uppercase tracking-wider text-emerald-200">
                      Nama Anggota
                    </p>
                    <p className="break-words text-sm sm:text-base font-extrabold leading-tight text-white">
                      {member.fullName}
                    </p>
                    {member.classOrPosition && (
                      <p className="truncate text-[11px] text-emerald-100">
                        {member.classOrPosition}
                      </p>
                    )}
                    {member.staffRole && (
                      <span className="inline-block max-w-full truncate rounded-full border border-amber-300/50 bg-amber-400/20 px-2 py-0.5 text-[10px] font-bold text-amber-200">
                        {formatStaffRole(member.staffRole)}
                      </span>
                    )}
                    <div className="pt-1">
                      <span className="inline-block max-w-full break-all rounded-lg border border-emerald-300/35 bg-emerald-950/65 px-2.5 py-0.5 font-mono text-xs font-bold text-amber-300">
                        {member.memberCode}
                      </span>
                    </div>
                    <p className="text-[10px] text-emerald-200/90">
                      Bergabung: {formatDateShort(member.joinedAt)}
                    </p>
                  </div>
                </div>

                {qrDataUrl && (
                  <div className="self-start sm:self-center shrink-0 rounded-xl bg-white p-1.5 text-center shadow-sm">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={qrDataUrl}
                      alt="QR Verifikasi Anggota"
                      className="h-16 w-16 sm:h-20 sm:w-20"
                    />
                    <p className="mt-0.5 text-[8px] font-bold text-emerald-900">
                      /verifikasi
                    </p>
                  </div>
                )}
              </div>
            </div>

            <div className="bg-emerald-950/55 px-4 py-2 text-[10px] text-emerald-100/90">
              Kartu identitas resmi anggota koperasi • Scan QR untuk verifikasi keabsahan
            </div>
          </div>
        )}

        {/* SISI BELAKANG */}
        {(viewMode === 'both' || viewMode === 'back') && (
          <div className="overflow-hidden rounded-2xl border border-emerald-200 bg-slate-50 text-slate-800 shadow-lg flex flex-col justify-between min-h-[248px]">
            <div>
              <div className="bg-gradient-to-r from-emerald-950 via-emerald-800 to-teal-800 px-4 py-2.5 text-white flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-amber-300 truncate">
                  <ShieldCheck className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span className="truncate">Ketentuan &amp; Validasi Kartu Anggota</span>
                </span>
                <span className="shrink-0 text-[10px] font-semibold text-emerald-200 truncate max-w-[140px]">
                  {branding.namaKoperasi}
                </span>
              </div>
              <div className="h-1 w-full bg-gradient-to-r from-amber-600 via-amber-300 to-amber-600" />
            </div>

            <div className="grid grid-cols-1 gap-3 p-4 text-[10px] flex-1 sm:grid-cols-12 min-w-0">
              <div className="sm:col-span-7 space-y-2 flex flex-col justify-between min-w-0">
                <div>
                  <p className="font-bold text-emerald-900 mb-1">Ketentuan Keanggotaan:</p>
                  <ol className="list-decimal pl-3.5 space-y-1 text-slate-600 leading-snug">
                    <li>Identitas resmi anggota koperasi dan tidak dapat dipindahtangankan.</li>
                    <li>Digunakan untuk transaksi, simpanan, cicilan 0%, dan poin loyalitas.</li>
                    <li>Keabsahan dapat diverifikasi kapan saja via QR di /verifikasi.</li>
                    <li>Jika ditemukan, mohon kembalikan kepada Pengurus Koperasi.</li>
                  </ol>
                </div>

                <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-2 text-[9.5px] text-slate-700 space-y-0.5 min-w-0">
                  <p className="font-bold text-emerald-900">Kontak Layanan:</p>
                  <p className="break-words">Alamat: {branding.alamat || '-'}</p>
                  <p className="break-words">
                    WA: {branding.noWa || '-'} • Email: {branding.emailKoperasi || '-'}
                  </p>
                  {branding.jamOperasional && (
                    <p className="break-words">Jam: {branding.jamOperasional}</p>
                  )}
                </div>
              </div>

              <div className="sm:col-span-5 flex flex-col items-center justify-center rounded-xl border border-slate-200 bg-white p-2.5 text-center space-y-1.5 min-w-0">
                <p className="text-[9px] font-bold uppercase tracking-wider text-emerald-800">
                  Pengesahan Resmi
                </p>
                <p className="text-[9.5px] text-slate-500">Pengurus Koperasi</p>
                {qrDataUrl && (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={qrDataUrl}
                    alt="QR Validasi Pengurus"
                    className="h-16 w-16 sm:h-20 sm:w-20"
                  />
                )}
                <p className="text-[10px] font-bold text-slate-900 leading-tight line-clamp-2">
                  {branding.namaKoperasi}
                </p>
                <p className="font-mono text-[9.5px] font-bold text-emerald-700">
                  {member.memberCode}
                </p>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
