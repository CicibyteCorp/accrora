// PDF fatura: Türkçe karakterler gömülü yazı tipiyle çizilir, kullanıcı metni düzeni bozamaz, uzak kaynak
// yoktur, yasal geçerlilik iddiası yoktur, bellek ve eşzamanlılık sınırlıdır.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { formatAmount, MAX_CONCURRENT_PDF, MAX_QUEUED_PDF, PdfBusyError, pdfLabels, pdfText, renderInvoicePdf, type PdfInvoice } from '../src/invoice-pdf.ts';

const ch = (...codes: number[]) => String.fromCharCode(...codes);
const RLO = ch(0x202e);
const ZWSP = ch(0x200b);

function sample(over: Partial<PdfInvoice> = {}): PdfInvoice {
  return {
    locale: 'tr', kind: 'sales', number: 'INV-000001', issueDate: '2026-11-01', dueDate: '2026-11-30', originalNumber: null, currency: 'TRY',
    seller: { name: 'Çağrı Şükür İğdır Ltd. Şti.', lines: ['Gül Sok. No:1\nİstanbul', '1234567890'] },
    buyer: { name: 'Öykü Ünal', lines: ['ou@example.test'] },
    terms: 'Net 30', notes: 'Teşekkürler', footer: 'IBAN TR00 0000',
    lines: [{ description: 'Danışmanlık ğüşiöçĞÜŞİÖÇı', quantity: 2, unitPrice: '1500.50', amount: '3001.00', isTax: false },
      { description: 'KDV', quantity: 1, unitPrice: '600.20', amount: '600.20', isTax: true }],
    subtotal: '3001.00', tax: '600.20', total: '3601.20',
    ...over,
  };
}

test('Turkish characters are mapped to glyphs of the embedded Noto Sans font (OFL), none fall back to .notdef', async () => {
  const { pdf } = await renderInvoicePdf(sample(), { compress: false });
  const raw = pdf.toString('latin1');
  assert.equal(pdf.subarray(0, 5).toString(), '%PDF-');
  assert.match(raw, /\/BaseFont \/[A-Z]{6}\+NotoSans-Regular/);
  assert.match(raw, /\/FontFile2/);
  // ToUnicode eşlemesi her Türkçe harfi içerir (ğ ü ş ı İ ö ç ve büyükleri).
  for (const code of [0x011f, 0x00fc, 0x015f, 0x0131, 0x0130, 0x00f6, 0x00e7, 0x011e, 0x00dc, 0x015e, 0x00d6, 0x00c7]) {
    assert.match(raw, new RegExp(`<${code.toString(16).padStart(4, '0')}>`, 'i'), `U+${code.toString(16)}`);
  }
  const license = await readFile(new URL('../assets/fonts/OFL.txt', import.meta.url), 'utf8');
  assert.match(license, /SIL Open Font License, Version 1\.1/);
});

test('user text is sanitised and bounded: control, bidi and zero-width characters are removed, long text is cut', () => {
  assert.equal(pdfText(`a${RLO}b${ZWSP}c${ch(0)}d${ch(7)}`, 100), 'abcd');
  assert.equal(pdfText('line1\nline2', 100), 'line1 line2');
  assert.equal(pdfText('line1\r\nline2', 100, true), 'line1\nline2');
  const long = pdfText('x'.repeat(1000), 500);
  assert.equal([...long].length, 500);
  assert.ok(long.endsWith('…'));
  assert.equal(pdfText(null, 10), '');
});

test('hostile text does not break the layout or add links; huge line counts paginate within bounds', async () => {
  const word = 'W'.repeat(500);
  const rtl = ch(0x05d0, 0x05d1, 0x0627, 0x0644);
  const hostile = sample({
    seller: { name: pdfText(word, 300), lines: [pdfText(`http://evil.example ${RLO}moc.live${'\n'.repeat(50)}x`, 500, true)] },
    buyer: { name: pdfText(`${rtl} ${word}`, 200), lines: [] },
    notes: pdfText(`${'satır\n'.repeat(400)}`, 2000, true),
    footer: pdfText(word, 500),
    lines: Array.from({ length: 200 }, (_, i) => ({ description: pdfText(`${i} ${word} ${rtl}`, 500), quantity: 1_000_000, unitPrice: '999999999999999.99', amount: '92233720368547758.07', isTax: i % 50 === 0 })),
  });
  const { pdf, text } = await renderInvoicePdf(hostile, { compress: false });
  const raw = pdf.toString('latin1');
  assert.ok(!/\/URI|\/Launch|\/JavaScript|\/SubmitForm|\/GoToR|\/Annots/.test(raw), 'no annotations, links or actions');
  const pages = (raw.match(/\/Type \/Page\b/g) ?? []).length;
  assert.ok(pages >= 2 && pages <= 60, `pages: ${pages}`);
  assert.ok(pdf.length < 8 * 1024 * 1024, `size: ${pdf.length}`);
  assert.ok(text.every((t) => !t.includes(RLO)), 'no bidi override reaches the page');
});

test('the PDF makes no claim of legal validity', () => {
  const banned = /e-?fatura|e-?arşiv|e-?invoice|yasal|legal|official|resmi|geçerli|valid|certified|onaylı/i;
  for (const labels of Object.values(pdfLabels)) {
    for (const value of Object.values(labels)) assert.ok(!banned.test(value), value);
  }
});

test('amounts are formatted per locale without floating point', () => {
  assert.equal(formatAmount('184467440737095516.14', 'tr'), '184.467.440.737.095.516,14');
  assert.equal(formatAmount('-1234.50', 'en'), '-1,234.50');
  assert.equal(formatAmount('7', 'tr'), '7');
});

test('rendering is concurrency-bounded: beyond the queue the request is refused, not buffered', async () => {
  const jobs = Array.from({ length: MAX_CONCURRENT_PDF + MAX_QUEUED_PDF + 3 }, () => renderInvoicePdf(sample()).then(() => 'ok', (e) => (e instanceof PdfBusyError ? 'busy' : 'error')));
  const results = await Promise.all(jobs);
  assert.equal(results.filter((r) => r === 'error').length, 0);
  assert.ok(results.filter((r) => r === 'busy').length >= 3, results.join(','));
  assert.equal(results.filter((r) => r === 'ok').length, MAX_CONCURRENT_PDF + MAX_QUEUED_PDF);
});
