import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyArabicSpanJoiners,
  groupLtrMultiStyleSpans,
  hasPdfArabicText,
  parseHtmlToPdfBlocks,
  splitArabicInlineRuns,
} from '@/lib/cbt/arabic-pdf';

test('hasPdfArabicText mendeteksi huruf Arab, harakat, angka Arab-Indic, simbol ayat, dan tanda waqaf', () => {
  assert.equal(hasPdfArabicText('Halo dunia 123'), false);
  assert.equal(hasPdfArabicText('بِسْمِ اللَّهِ الرَّحْمَٰنِ الرَّحِيمِ'), true);
  assert.equal(hasPdfArabicText('Ayat ١٢٣'), true);
  assert.equal(hasPdfArabicText('Tanda ayat ۝'), true);
  assert.equal(hasPdfArabicText('Tanda waqaf ۖ dan ۗ'), true);
});

test('parseHtmlToPdfBlocks mempertahankan dir="rtl", text-align, bold/italic/underline/color, dan mengabaikan <mark>', () => {
  const html =
    '<p dir="rtl" lang="ar" style="text-align: center"><mark>بِسْمِ</mark> <strong style="color: #dc2626">اللَّهِ</strong> <u>الرَّحْمَٰنِ</u> <em>الرَّحِيمِ</em></p>';
  const blocks = parseHtmlToPdfBlocks(html);
  assert.equal(blocks.length, 1);
  const b = blocks[0];
  assert.equal(b.dir, 'rtl');
  assert.equal(b.align, 'center');
  assert.equal(b.hasArabic, true);
  assert.equal(b.hasFormatting, true);

  // <mark> diabaikan (tidak memberi warna/highlight khusus)
  assert.equal(b.spans[0].text.trim(), 'بِسْمِ');
  assert.equal(b.spans[0].color, undefined);

  const boldSpan = b.spans.find((s) => s.bold);
  assert.ok(boldSpan);
  assert.equal(boldSpan.text, 'اللَّهِ');
  assert.equal(boldSpan.color, '#dc2626');

  const ulSpan = b.spans.find((s) => s.underline);
  assert.ok(ulSpan);
  assert.equal(ulSpan.text, 'الرَّحْمَٰنِ');

  const itSpan = b.spans.find((s) => s.italic);
  assert.ok(itSpan);
  assert.equal(itSpan.text, 'الرَّحِيمِ');
});

test('parseHtmlToPdfBlocks menghormati forceLeftAlign untuk opsi PG full-Arab sambil menjaga dir="rtl"', () => {
  const blocks = parseHtmlToPdfBlocks('<p dir="rtl" lang="ar">الْحَمْدُ لِلَّهِ رَبِّ الْعَالَمِينَ</p>', {
    forceLeftAlign: true,
  });
  assert.equal(blocks.length, 1);
  assert.equal(blocks[0].dir, 'rtl');
  assert.equal(blocks[0].align, 'left');
});

test('parseHtmlToPdfBlocks mendukung list (ul/ol), blockquote, dan format Cloze ISIAN_SINGKAT', () => {
  const html =
    '<blockquote><p dir="rtl">إِنَّمَا الْأَعْمَالُ {{1}}</p></blockquote><ul><li>Pertama</li><li>Kedua</li></ul>';
  const blocks = parseHtmlToPdfBlocks(html, {
    questionType: 'ISIAN_SINGKAT',
    optionsJson: [{ id: '1', label: 'Isian 1' }],
  });
  assert.equal(blocks.length, 3);
  assert.equal(blocks[0].isBlockquote, true);
  assert.equal(blocks[0].dir, 'rtl');
  assert.equal(blocks[0].align, 'right');
  assert.ok(blocks[0].plainText.includes('.....'));

  assert.equal(blocks[1].listMarker, '• ');
  assert.equal(blocks[1].plainText, '• Pertama');
  assert.equal(blocks[2].listMarker, '• ');
  assert.equal(blocks[2].plainText, '• Kedua');
});

test('applyArabicSpanJoiners menyisipkan ZWJ saat format memotong di tengah kata Arab yang bersambung', () => {
  // يَ + كْتُ (huruf ي dual-joining -> harus disisipi ZWJ)
  const joined = applyArabicSpanJoiners([
    { text: 'يَ' },
    { text: 'كْتُ', bold: true, underline: true },
    { text: 'بُ' },
  ]);
  assert.ok(joined[0].text.endsWith('\u200D'));
  assert.ok(joined[1].text.startsWith('\u200D'));
  assert.ok(joined[1].text.endsWith('\u200D'));
  assert.ok(joined[2].text.startsWith('\u200D'));

  // ا + ل (alif tidak menyambung ke kiri -> tidak boleh disisipi ZWJ)
  const nonJoined = applyArabicSpanJoiners([{ text: 'ا' }, { text: 'لْحَمْدُ', bold: true }]);
  assert.equal(nonJoined[0].text, 'ا');
  assert.equal(nonJoined[1].text, 'لْحَمْدُ');
});

test('splitArabicInlineRuns memisahkan teks Latin dan frasa Arab secara presisi', () => {
  const runs = splitArabicInlineRuns('Hukum bacaan مِنْ بَعْدِ adalah iqlab.');
  assert.equal(runs.length, 3);
  assert.deepEqual(runs[0], { kind: 'text', text: 'Hukum bacaan ' });
  assert.deepEqual(runs[1], { kind: 'arabic', text: 'مِنْ بَعْدِ' });
  assert.deepEqual(runs[2], { kind: 'text', text: ' adalah iqlab.' });
});

test('groupLtrMultiStyleSpans mengelompokkan potongan Arab berurutan dalam kalimat LTR menjadi 1 grup RTL', () => {
  const spans = [
    { text: 'Hukum bacaan ' },
    { text: 'يَ' },
    { text: 'كْتُ', bold: true, underline: true },
    { text: 'بُ' },
    { text: ' adalah fiil.' },
  ];
  const groups = groupLtrMultiStyleSpans(spans);
  assert.deepEqual(groups, [
    { isRtl: false, startIndex: 0, endIndex: 0 },
    { isRtl: true, startIndex: 1, endIndex: 3 },
    { isRtl: false, startIndex: 4, endIndex: 4 },
  ]);
});

test('parseHtmlToPdfBlocks menghormati <ol start="N"> dan isHtml=false untuk tanda < pada matematika', () => {
  const olBlocks = parseHtmlToPdfBlocks('<ol start="3"><li>Ketiga</li><li>Keempat</li></ol>', {
    isHtml: true,
  });
  assert.equal(olBlocks.length, 2);
  assert.equal(olBlocks[0].plainText, '3. Ketiga');
  assert.equal(olBlocks[1].plainText, '4. Keempat');

  const mathBlocks = parseHtmlToPdfBlocks('Jika x <b dan c> y maka benar', {
    isHtml: false,
  });
  assert.equal(mathBlocks.length, 1);
  assert.equal(mathBlocks[0].plainText, 'Jika x <b dan c> y maka benar');
});
