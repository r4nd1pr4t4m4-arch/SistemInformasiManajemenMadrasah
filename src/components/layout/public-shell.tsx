'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  ArrowUpRight,
  Building2,
  Mail,
  MapPin,
  Menu,
  Phone,
  ShieldCheck,
  X,
} from 'lucide-react';
import { useInstitutionSettings } from '@/lib/hooks/use-institution-settings';
import { useFocusTrap } from '@/lib/hooks/use-focus-trap';
import { InstitutionLogo } from '@/components/ui/institution-logo';

const PUBLIC_NAV_LINKS = [
  { href: '/', label: 'Beranda', desc: 'Halaman utama website resmi lembaga' },
  { href: '/profil', label: 'Profil', desc: 'Visi, misi, sejarah & sarana prasarana' },
  { href: '/berita', label: 'Berita', desc: 'Berita, pengumuman & artikel terbaru' },
  { href: '/galeri', label: 'Galeri', desc: 'Dokumentasi foto & video kegiatan' },
  { href: '/direktori', label: 'Direktori', desc: 'Direktori GTK & prestasi siswa' },
  { href: '/e-library', label: 'E-Library', desc: 'Perpustakaan digital koleksi E-Book' },
  { href: '/alumni', label: 'Tracer Alumni', desc: 'Sebaran studi lanjut & dunia kerja alumni' },
  {
    href: '/persuratan-publik',
    label: 'Drop-Box Surat',
    desc: 'Kirim surat masuk eksternal, lacak disposisi & surat edaran',
  },
  { href: '/verifikasi', label: 'Verifikasi', desc: 'Validasi dokumen & scan QR Code' },
  { href: '/transparansi', label: 'Transparansi', desc: 'Papan transparansi keuangan & RKAM/RKAS publik' },
  { href: '/ppdb', label: 'PPDB Online', desc: 'Pendaftaran peserta didik baru' },
  { href: '/kontak', label: 'Kontak & FAQ', desc: 'Alamat, kontak & pertanyaan umum' },
];

const DESKTOP_PRIMARY_HREFS = new Set([
  '/',
  '/profil',
  '/berita',
  '/e-library',
  '/persuratan-publik',
  '/verifikasi',
  '/ppdb',
]);

export function PublicNavbar() {
  const pathname = usePathname() || '/';
  const [openPathname, setOpenPathname] = useState<string | null>(null);
  const [menuTop, setMenuTop] = useState(64);
  const headerRef = useRef<HTMLElement | null>(null);
  const menuButtonRef = useRef<HTMLButtonElement | null>(null);
  const drawerRef = useRef<HTMLDivElement | null>(null);
  const mobileOpen = openPathname === pathname;
  const school = useInstitutionSettings();

  useFocusTrap(drawerRef, mobileOpen);

  function syncMenuTop() {
    if (!headerRef.current) return;
    const rect = headerRef.current.getBoundingClientRect();
    setMenuTop(Math.max(0, Math.round(rect.bottom)));
  }

  function closeMenu(restoreFocus = false) {
    setOpenPathname(null);
    if (restoreFocus) {
      requestAnimationFrame(() => {
        menuButtonRef.current?.focus();
      });
    }
  }

  function handleToggleMenu() {
    if (!mobileOpen) {
      syncMenuTop();
      setOpenPathname(pathname);
    } else {
      closeMenu(false);
    }
  }

  useEffect(() => {
    if (!mobileOpen) return;
    syncMenuTop();
    const html = document.documentElement;
    const body = document.body;
    const prevHtmlOverflow = html.style.overflow;
    const prevBodyOverflow = body.style.overflow;
    html.style.overflow = 'hidden';
    body.style.overflow = 'hidden';

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        closeMenu(true);
      }
    };
    const handleViewportChange = () => syncMenuTop();

    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('resize', handleViewportChange);
    window.addEventListener('orientationchange', handleViewportChange);
    window.addEventListener('scroll', handleViewportChange, { passive: true });
    window.visualViewport?.addEventListener('resize', handleViewportChange);

    return () => {
      html.style.overflow = prevHtmlOverflow === 'hidden' ? '' : prevHtmlOverflow;
      body.style.overflow = prevBodyOverflow === 'hidden' ? '' : prevBodyOverflow;
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('resize', handleViewportChange);
      window.removeEventListener('orientationchange', handleViewportChange);
      window.removeEventListener('scroll', handleViewportChange);
      window.visualViewport?.removeEventListener('resize', handleViewportChange);
    };
  }, [mobileOpen]);

  const isLoadingBrand = !school.name && !school.short_name;
  const desktopLinks = PUBLIC_NAV_LINKS.filter((item) => DESKTOP_PRIMARY_HREFS.has(item.href));
  const hasTopBarContent = Boolean(
    isLoadingBrand ||
      school.phone ||
      school.email ||
      school.npsn ||
      (school.institution_type === 'MADRASAH' && school.nsm) ||
      school.accreditation
  );
  const institutionLabel = school.institution_type === 'MADRASAH' ? 'Madrasah' : 'Sekolah';

  return (
    <>
      {/* Top Info Strip */}
      {hasTopBarContent && (
        <div className="bg-slate-900/95 text-slate-200 text-[11px] sm:text-xs py-2 px-4 border-b border-slate-800">
          <div className="max-w-7xl mx-auto flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
            <div className="flex flex-wrap items-center gap-x-4 sm:gap-x-5 gap-y-1 min-w-0">
              {school.phone ? (
                <a
                  href={`tel:${school.phone.replace(/[^+\d]/g, '')}`}
                  className="inline-flex items-center gap-1.5 min-w-0 max-w-full truncate hover:text-emerald-300 transition"
                >
                  <Phone className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                  <span className="truncate">{school.phone}</span>
                </a>
              ) : isLoadingBrand ? (
                <span className="h-3.5 w-28 rounded bg-slate-800 animate-pulse" />
              ) : null}
              {school.email ? (
                <a
                  href={`mailto:${school.email}`}
                  className="hidden sm:inline-flex items-center gap-1.5 min-w-0 max-w-full truncate hover:text-emerald-300 transition"
                >
                  <Mail className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                  <span className="truncate">{school.email}</span>
                </a>
              ) : isLoadingBrand ? (
                <span className="hidden sm:inline-block h-3.5 w-36 rounded bg-slate-800 animate-pulse" />
              ) : null}
            </div>
            <div className="flex flex-wrap items-center gap-x-2.5 sm:gap-x-3 gap-y-1 min-w-0">
              {school.npsn && (
                <span className="text-slate-300 whitespace-nowrap">NPSN {school.npsn}</span>
              )}
              {school.institution_type === 'MADRASAH' && school.nsm && (
                <span className="hidden sm:inline text-slate-300 whitespace-nowrap">
                  • NSM {school.nsm}
                </span>
              )}
              {school.accreditation && (
                <span className="bg-emerald-500/20 text-emerald-300 border border-emerald-400/30 px-2.5 py-0.5 rounded-full font-medium whitespace-nowrap">
                  Akreditasi {school.accreditation}
                </span>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Sticky Glassmorphic Navbar */}
      <header ref={headerRef} className="sticky top-0 z-50 glass-nav border-b border-slate-200/70">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-3 sm:gap-4 relative">
          <Link href="/" className="flex items-center gap-2.5 sm:gap-3 min-w-0 group">
            <InstitutionLogo
              logoUrl={school.logo_url}
              alt={school.name || 'Logo Lembaga'}
              className="w-9 h-9 rounded-xl object-contain bg-white border border-slate-200/80 p-0.5 shadow-sm shrink-0 group-hover:scale-105 transition"
              fallback={
                <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-emerald-600 to-teal-700 text-white flex items-center justify-center font-bold text-base shadow-sm shrink-0 group-hover:scale-105 transition">
                  {(school.short_name || school.name || 'S').slice(0, 1).toUpperCase()}
                </div>
              }
            />
            <div className="min-w-0">
              {isLoadingBrand ? (
                <div className="space-y-1.5">
                  <div className="h-3.5 w-36 sm:w-44 rounded bg-slate-200 animate-pulse" />
                  <div className="h-2.5 w-28 sm:w-36 rounded bg-slate-200/80 animate-pulse" />
                </div>
              ) : (
                <>
                  <p className="font-bold text-slate-900 text-sm leading-tight tracking-tight truncate">
                    {school.name || school.short_name}
                  </p>
                  <p className="text-[11px] text-slate-500 truncate">
                    Website Resmi &amp; Portal {institutionLabel}
                  </p>
                </>
              )}
            </div>
          </Link>

          <div className="flex items-center gap-2 shrink-0">
            <nav
              className="hidden xl:flex items-center gap-1 text-xs font-semibold mr-1"
              aria-label="Navigasi Utama"
            >
              {desktopLinks.map((item) => {
                const active =
                  item.href === '/'
                    ? pathname === '/'
                    : pathname === item.href || pathname.startsWith(`${item.href}/`);
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    aria-current={active ? 'page' : undefined}
                    className={`px-3 py-2 rounded-xl transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 ${
                      active
                        ? 'bg-emerald-600 text-white shadow-xs'
                        : 'text-slate-600 hover:text-emerald-700 hover:bg-emerald-50/70'
                    }`}
                  >
                    {item.label}
                  </Link>
                );
              })}
            </nav>

            <Link
              href="/portal"
              className="hidden sm:inline-flex items-center gap-1.5 min-h-[40px] bg-slate-900 hover:bg-emerald-700 text-white px-3.5 py-2 rounded-xl font-semibold text-xs transition shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
            >
              <ShieldCheck className="w-4 h-4" />
              <span>Portal Terpadu</span>
            </Link>

            <button
              ref={menuButtonRef}
              type="button"
              onClick={handleToggleMenu}
              className={`inline-flex items-center justify-center gap-1.5 min-h-[40px] min-w-[40px] px-3 py-2 rounded-xl border text-xs font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 ${
                mobileOpen
                  ? 'bg-emerald-600 border-emerald-600 text-white'
                  : 'bg-white/90 hover:bg-white border-slate-200/80 text-slate-700'
              }`}
              aria-label={mobileOpen ? 'Tutup Menu Halaman Publik' : 'Buka Menu Semua Halaman Publik'}
              aria-expanded={mobileOpen}
              aria-controls="public-nav-drawer"
            >
              {mobileOpen ? <X className="w-4 h-4" /> : <Menu className="w-4 h-4" />}
              <span className="hidden md:inline">Menu</span>
            </button>
          </div>
        </div>
      </header>

      {mobileOpen && (
        <>
          <div
            onClick={() => closeMenu(false)}
            className="fixed inset-0 z-40 bg-slate-900/30 backdrop-blur-[1px]"
            aria-hidden="true"
          />
          <div
            ref={drawerRef}
            id="public-nav-drawer"
            role="dialog"
            aria-modal="true"
            aria-label="Navigasi Semua Halaman Publik"
            style={{ top: `${menuTop}px`, maxHeight: `calc(100dvh - ${menuTop}px)` }}
            className="fixed left-0 right-0 z-50 border-t border-slate-200/70 bg-white/98 backdrop-blur-md shadow-2xl overflow-y-auto overscroll-contain"
          >
            <div className="max-w-7xl mx-auto px-4 sm:px-6 pt-4 pb-8 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                  Semua Halaman Publik
                </p>
                <button
                  type="button"
                  onClick={() => closeMenu(true)}
                  className="inline-flex items-center gap-1.5 min-h-[40px] text-xs font-semibold text-slate-600 hover:text-slate-900 px-3 py-2 rounded-xl hover:bg-slate-100 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
                >
                  <span>Tutup</span>
                  <kbd className="hidden sm:inline-block px-1.5 py-0.5 text-[10px] font-mono rounded bg-slate-100 border border-slate-200 text-slate-500">
                    Esc
                  </kbd>
                </button>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                {PUBLIC_NAV_LINKS.map((item) => {
                  const active =
                    item.href === '/'
                      ? pathname === '/'
                      : pathname === item.href || pathname.startsWith(`${item.href}/`);
                  return (
                    <Link
                      key={item.href}
                      href={item.href}
                      aria-current={active ? 'page' : undefined}
                      onClick={() => closeMenu(false)}
                      className={`flex items-start justify-between gap-2 px-3.5 py-3 rounded-2xl border transition ${
                        active
                          ? 'bg-emerald-50 border-emerald-300 text-emerald-900'
                          : 'bg-white border-slate-200/70 hover:border-emerald-300 hover:bg-emerald-50/40 text-slate-700'
                      }`}
                    >
                      <div className="min-w-0">
                        <p className="text-sm font-bold">{item.label}</p>
                        <p className="text-[11px] text-slate-500 mt-0.5 leading-snug">{item.desc}</p>
                      </div>
                      <ArrowUpRight className="w-3.5 h-3.5 text-slate-400 shrink-0 mt-1" />
                    </Link>
                  );
                })}
              </div>
              <div className="sm:hidden pt-2 border-t border-slate-200/70">
                <Link
                  href="/portal"
                  onClick={() => closeMenu(false)}
                  className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 bg-slate-900 hover:bg-emerald-700 text-white px-4 py-3 rounded-2xl font-bold text-sm transition shadow-sm"
                >
                  <ShieldCheck className="w-4 h-4" />
                  <span>Masuk Portal Terpadu</span>
                </Link>
              </div>
            </div>
          </div>
        </>
      )}
    </>
  );
}

export function PublicFooter() {
  const school = useInstitutionSettings();
  const [currentYear, setCurrentYear] = useState(2026);

  useEffect(() => {
    const id = requestAnimationFrame(() => {
      setCurrentYear(new Date().getFullYear());
    });
    return () => cancelAnimationFrame(id);
  }, []);

  return (
    <footer className="border-t border-slate-200/80 bg-white/85 backdrop-blur mt-auto">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 py-10 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-8 text-xs text-slate-600">
        <div className="space-y-3">
          <div className="flex items-center gap-2.5">
            <InstitutionLogo
              logoUrl={school.logo_url}
              alt={school.name || 'Logo Lembaga'}
              className="w-8 h-8 rounded-xl object-contain bg-white border border-slate-200/80 p-0.5 shadow-xs shrink-0"
              fallback={
                <div className="w-8 h-8 rounded-xl bg-gradient-to-br from-emerald-600 to-teal-700 text-white flex items-center justify-center shrink-0 shadow-xs">
                  <Building2 className="w-4 h-4" />
                </div>
              }
            />
            <p className="font-bold text-slate-900 text-sm leading-tight">
              {school.name || school.short_name || 'SiM-M'}
            </p>
          </div>
          {school.vision && <p className="leading-relaxed text-slate-600">{school.vision}</p>}
          {school.accreditation && (
            <span className="inline-block px-2.5 py-0.5 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-800 text-[11px] font-semibold">
              Terakreditasi {school.accreditation}
            </span>
          )}
        </div>

        <div className="space-y-2.5">
          <p className="font-bold text-slate-900 uppercase tracking-wider text-[11px]">
            Informasi Publik
          </p>
          <ul className="space-y-2">
            <li>
              <Link href="/profil" className="hover:text-emerald-700 transition">
                Profil &amp; Fasilitas
              </Link>
            </li>
            <li>
              <Link href="/berita" className="hover:text-emerald-700 transition">
                Berita &amp; Artikel
              </Link>
            </li>
            <li>
              <Link href="/galeri" className="hover:text-emerald-700 transition">
                Galeri &amp; Multimedia
              </Link>
            </li>
            <li>
              <Link href="/direktori" className="hover:text-emerald-700 transition">
                Direktori GTK &amp; Prestasi
              </Link>
            </li>
            <li>
              <Link href="/e-library" className="hover:text-emerald-700 transition">
                Perpustakaan Digital (E-Library)
              </Link>
            </li>
            <li>
              <Link href="/alumni" className="hover:text-emerald-700 transition">
                Tracer Study Alumni
              </Link>
            </li>
          </ul>
        </div>

        <div className="space-y-2.5">
          <p className="font-bold text-slate-900 uppercase tracking-wider text-[11px]">
            Layanan Digital
          </p>
          <ul className="space-y-2">
            <li>
              <Link href="/ppdb" className="hover:text-emerald-700 transition">
                PPDB Siswa Baru
              </Link>
            </li>
            <li>
              <Link href="/ppdb/mutasi" className="hover:text-emerald-700 transition">
                PPDB Mutasi Masuk
              </Link>
            </li>
            <li>
              <Link href="/persuratan-publik" className="hover:text-emerald-700 transition">
                Drop-Box Surat Masuk &amp; Edaran
              </Link>
            </li>
            <li>
              <Link href="/verifikasi" className="hover:text-emerald-700 transition">
                Verifikasi Dokumen &amp; QR Code
              </Link>
            </li>
            <li>
              <Link href="/transparansi" className="hover:text-emerald-700 transition">
                Transparansi Keuangan Publik
              </Link>
            </li>
            <li>
              <Link href="/kontak" className="hover:text-emerald-700 transition">
                Pengaduan &amp; FAQ
              </Link>
            </li>
            <li>
              <Link href="/portal" className="hover:text-emerald-700 transition">
                Portal Akademik &amp; TU
              </Link>
            </li>
            <li>
              <Link href="/login" className="hover:text-emerald-700 transition">
                Login Akun
              </Link>
            </li>
          </ul>
        </div>

        <div className="space-y-2.5">
          <p className="font-bold text-slate-900 uppercase tracking-wider text-[11px]">
            Kontak Resmi
          </p>
          {school.address && (
            <p className="flex items-start gap-2">
              <MapPin className="w-3.5 h-3.5 text-emerald-700 shrink-0 mt-0.5" />
              <span className="leading-relaxed break-words">{school.address}</span>
            </p>
          )}
          {school.phone && (
            <p className="flex items-center gap-2">
              <Phone className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
              <a
                href={`tel:${school.phone.replace(/[^+\d]/g, '')}`}
                className="hover:text-emerald-700 transition"
              >
                {school.phone}
              </a>
            </p>
          )}
          {school.email && (
            <p className="flex items-center gap-2">
              <Mail className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
              <a
                href={`mailto:${school.email}`}
                className="hover:text-emerald-700 transition break-all"
              >
                {school.email}
              </a>
            </p>
          )}
          {(() => {
            const safeUrl = (raw?: string) => {
              if (!raw) return null;
              try {
                const u = new URL(raw);
                return u.protocol === 'http:' || u.protocol === 'https:' ? raw : null;
              } catch {
                return null;
              }
            };
            const fb = safeUrl(school.social_links?.facebook);
            const ig = safeUrl(school.social_links?.instagram);
            const yt = safeUrl(school.social_links?.youtube);
            const tt = safeUrl(school.social_links?.tiktok);
            if (!fb && !ig && !yt && !tt) return null;
            return (
              <div className="flex flex-wrap gap-2 pt-1.5">
                {fb && (
                  <a
                    href={fb}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-emerald-50 hover:text-emerald-700 text-slate-700 font-medium transition"
                  >
                    Facebook
                  </a>
                )}
                {ig && (
                  <a
                    href={ig}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-emerald-50 hover:text-emerald-700 text-slate-700 font-medium transition"
                  >
                    Instagram
                  </a>
                )}
                {yt && (
                  <a
                    href={yt}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-emerald-50 hover:text-emerald-700 text-slate-700 font-medium transition"
                  >
                    YouTube
                  </a>
                )}
                {tt && (
                  <a
                    href={tt}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-emerald-50 hover:text-emerald-700 text-slate-700 font-medium transition"
                  >
                    TikTok
                  </a>
                )}
              </div>
            );
          })()}
        </div>
      </div>

      <div className="border-t border-slate-200/70 py-4 px-4 text-center text-[11px] text-slate-500">
        © {currentYear} {school.name || 'SiM-M'}. SiM-M — Sistem Informasi Manajemen Madrasah &amp;
        Sekolah.
      </div>
    </footer>
  );
}

export function PublicShell({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-screen flex flex-col simms-ambient">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 focus:px-4 focus:py-2 focus:rounded-xl focus:bg-emerald-700 focus:text-white focus:text-xs focus:font-semibold focus:shadow-lg"
      >
        Lewati ke konten utama
      </a>
      <PublicNavbar />
      <main id="main-content" className="flex-1">
        {children}
      </main>
      <PublicFooter />
    </div>
  );
}
