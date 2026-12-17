export interface PublicNavItem {
  href: string;
  label: string;
  desc: string;
  newTab?: boolean;
}

export interface PublicFooterLink {
  href: string;
  label: string;
}

export interface SocialLinkItem {
  label: 'Facebook' | 'Instagram' | 'YouTube' | 'TikTok';
  href: string;
}

export interface PublicSocialLinksInput {
  facebook?: string | null;
  instagram?: string | null;
  youtube?: string | null;
  tiktok?: string | null;
}

export const PUBLIC_NAV_LINKS: readonly PublicNavItem[] = [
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
  {
    href: '/buku-tamu',
    label: 'Buku Tamu',
    desc: 'Pendaftaran tamu digital, cek status verifikasi & ulasan layanan',
  },
  {
    href: '/kelulusan',
    label: 'Pengumuman Kelulusan',
    desc: 'Cek hasil kelulusan peserta didik & bagikan kartu ber-QR validasi',
  },
  { href: '/verifikasi', label: 'Verifikasi', desc: 'Validasi dokumen & scan QR Code' },
  { href: '/transparansi', label: 'Transparansi', desc: 'Papan transparansi keuangan & RKAM/RKAS publik' },
  { href: '/ppdb', label: 'PPDB Online', desc: 'Pendaftaran peserta didik baru' },
  {
    href: '/cbt/login',
    label: 'Login CBT',
    desc: 'Login peserta ujian berbasis komputer (CBT)',
    newTab: true,
  },
  {
    href: '/evoting',
    label: 'eVoting',
    desc: 'Pemilihan Ketua OSIM & pemilihan elektronik resmi madrasah',
  },
  {
    href: '/koperasi',
    label: 'Koperasi',
    desc: 'Koperasi Madrasah — Katalog produk, simpanan, cicilan 0% & poin anggota',
  },
  { href: '/kontak', label: 'Kontak & FAQ', desc: 'Alamat, kontak & pertanyaan umum' },
];

export const DESKTOP_PRIMARY_HREFS = [
  '/',
  '/profil',
  '/transparansi',
  '/e-library',
  '/verifikasi',
  '/cbt/login',
] as const;

export const DESKTOP_PRIMARY_NAV_LINKS: readonly PublicNavItem[] = DESKTOP_PRIMARY_HREFS.map(
  (href) => PUBLIC_NAV_LINKS.find((item) => item.href === href)
).filter((item): item is PublicNavItem => Boolean(item));

export const PUBLIC_FOOTER_LINKS: readonly PublicFooterLink[] = [
  { href: '/persuratan-publik', label: 'Drop-box Surat' },
  { href: '/direktori', label: 'Direktori GTK' },
  { href: '/kontak', label: 'Kontak & FAQ' },
];

function normalizeRoutePath(rawPath: string): string {
  const trimmed = rawPath.trim();
  if (!trimmed || trimmed === '/') return '/';
  const withoutTrailing = trimmed.replace(/\/+$/, '');
  return withoutTrailing || '/';
}

/**
 * Checks whether a public navigation item matches the current route pathname.
 */
export function isPublicNavItemActive(pathname: string, href: string): boolean {
  const normalizedPathname = normalizeRoutePath(pathname || '/');
  const normalizedHref = normalizeRoutePath(href);
  if (normalizedHref === '/') {
    return normalizedPathname === '/';
  }
  return (
    normalizedPathname === normalizedHref ||
    normalizedPathname.startsWith(`${normalizedHref}/`)
  );
}

/**
 * Validates that an external link uses http: or https: and returns the trimmed URL.
 */
export function toSafeExternalHttpUrl(raw?: string | null): string | null {
  const trimmed = raw?.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:' ? trimmed : null;
  } catch {
    return null;
  }
}

const SOCIAL_LINK_LABELS: ReadonlyArray<{
  key: keyof PublicSocialLinksInput;
  label: SocialLinkItem['label'];
}> = [
  { key: 'facebook', label: 'Facebook' },
  { key: 'instagram', label: 'Instagram' },
  { key: 'youtube', label: 'YouTube' },
  { key: 'tiktok', label: 'TikTok' },
];

/**
 * Filters institution social links to only valid http(s) URLs.
 */
export function getSafeSocialLinks(
  socialLinks?: PublicSocialLinksInput | null
): SocialLinkItem[] {
  if (!socialLinks) return [];
  const items: SocialLinkItem[] = [];
  for (const { key, label } of SOCIAL_LINK_LABELS) {
    const safeHref = toSafeExternalHttpUrl(socialLinks[key]);
    if (safeHref) {
      items.push({ label, href: safeHref });
    }
  }
  return items;
}
