import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DESKTOP_PRIMARY_NAV_LINKS,
  getSafeSocialLinks,
  isPublicNavItemActive,
  PUBLIC_FOOTER_LINKS,
  PUBLIC_NAV_LINKS,
  toSafeExternalHttpUrl,
} from '../public-nav';
import { toSafeImageSrc } from '../../security/safe-image-src';

test('DESKTOP_PRIMARY_NAV_LINKS preserves the exact 6 items and order', () => {
  assert.deepEqual(
    DESKTOP_PRIMARY_NAV_LINKS.map((item) => ({
      href: item.href,
      label: item.label,
      newTab: Boolean(item.newTab),
    })),
    [
      { href: '/', label: 'Beranda', newTab: false },
      { href: '/profil', label: 'Profil', newTab: false },
      { href: '/transparansi', label: 'Transparansi', newTab: false },
      { href: '/e-library', label: 'E-Library', newTab: false },
      { href: '/verifikasi', label: 'Verifikasi', newTab: false },
      { href: '/cbt/login', label: 'Login CBT', newTab: true },
    ]
  );
});

test('PUBLIC_NAV_LINKS includes Login CBT opening /cbt/login in a new tab', () => {
  const cbtItem = PUBLIC_NAV_LINKS.find((item) => item.href === '/cbt/login');
  assert.ok(cbtItem);
  assert.equal(cbtItem.label, 'Login CBT');
  assert.equal(cbtItem.newTab, true);
});

test('PUBLIC_FOOTER_LINKS preserves the exact 3 public footer links', () => {
  assert.deepEqual(
    PUBLIC_FOOTER_LINKS.map((item) => ({ href: item.href, label: item.label })),
    [
      { href: '/persuratan-publik', label: 'Drop-box Surat' },
      { href: '/direktori', label: 'Direktori GTK' },
      { href: '/kontak', label: 'Kontak & FAQ' },
    ]
  );
});

test('isPublicNavItemActive handles root, exact, nested, trailing slash, and non-prefix collision', () => {
  assert.equal(isPublicNavItemActive('/', '/'), true);
  assert.equal(isPublicNavItemActive('/profil', '/'), false);
  assert.equal(isPublicNavItemActive('/profil', '/profil'), true);
  assert.equal(isPublicNavItemActive('/profil/', '/profil'), true);
  assert.equal(isPublicNavItemActive('/ppdb/mutasi', '/ppdb'), true);
  assert.equal(isPublicNavItemActive('/profil-lain', '/profil'), false);
});

test('toSafeExternalHttpUrl and getSafeSocialLinks allow only http(s) URLs', () => {
  assert.equal(toSafeExternalHttpUrl('  https://example.sch.id/fb  '), 'https://example.sch.id/fb');
  assert.equal(toSafeExternalHttpUrl('http://example.sch.id'), 'http://example.sch.id');
  assert.equal(toSafeExternalHttpUrl('javascript:alert(1)'), null);
  assert.equal(toSafeExternalHttpUrl('data:text/html,<script>'), null);
  assert.equal(toSafeExternalHttpUrl('   '), null);
  assert.equal(toSafeExternalHttpUrl(null), null);

  assert.deepEqual(
    getSafeSocialLinks({
      facebook: 'https://facebook.com/school',
      instagram: 'javascript:alert(1)',
      youtube: 'https://youtube.com/@school',
      tiktok: 'not-a-url',
    }),
    [
      { label: 'Facebook', href: 'https://facebook.com/school' },
      { label: 'YouTube', href: 'https://youtube.com/@school' },
    ]
  );
});

test('toSafeImageSrc validates relative paths, image data URIs, and http(s) URLs', () => {
  assert.equal(toSafeImageSrc('/images/logo.png'), '/images/logo.png');
  assert.equal(toSafeImageSrc('https://cdn.example.com/a.webp'), 'https://cdn.example.com/a.webp');
  assert.equal(
    toSafeImageSrc('data:image/png;base64,iVBORw0KGgo='),
    'data:image/png;base64,iVBORw0KGgo='
  );
  assert.equal(toSafeImageSrc('//evil.example.com/a.png'), null);
  assert.equal(toSafeImageSrc('javascript:alert(1)'), null);
  assert.equal(toSafeImageSrc('data:text/html;base64,PHNjcmlwdD4='), null);
  assert.equal(toSafeImageSrc('   '), null);
});
