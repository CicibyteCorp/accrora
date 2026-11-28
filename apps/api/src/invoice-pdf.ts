// Fatura / alacak dekontu PDF'i: sunucuda pdfkit ile, tarayıcı (headless) yok.
// - Yazı tipi depoda (Noto Sans, SIL Open Font License 1.1, assets/fonts/OFL.txt) ve PDF'e gömülür: Türkçe
//   karakterler (ğ, ş, ı, İ, ç, ö, ü) doğru çizilir. Uzak kaynak yüklenmez; bağlantı (URI) eklenmez.
// - Kullanıcı metni temizlenir (denetim, yön değiştiren ve sıfır genişlikli karakterler silinir), alan başına
//   kısaltılır ve sabit yükseklikte, taşarsa "…" ile kesilerek sarılır: düzeni bozamaz.
// - Bellek sınırlı: satır sayısı (en çok 200) ve metin uzunlukları sözleşmede sınırlı, aynı anda en çok
//   MAX_CONCURRENT_PDF çizim yapılır, kuyruk dolarsa istek reddedilir.
// - PDF yasal geçerlilik iddiası taşımaz (e-belge değildir; böyle bir ifade de yazılmaz).
import { fileURLToPath } from 'node:url';
import PDFDocument from 'pdfkit';

const FONT_REGULAR = fileURLToPath(new URL('../assets/fonts/NotoSans-Regular.ttf', import.meta.url));
const FONT_BOLD = fileURLToPath(new URL('../assets/fonts/NotoSans-Bold.ttf', import.meta.url));

export const MAX_CONCURRENT_PDF = 2;
export const MAX_QUEUED_PDF = 8;

export interface PdfParty {
  name: string;
  lines: string[];
}

export interface PdfInvoice {
  locale: 'tr' | 'en';
  kind: 'sales' | 'credit_note';
  number: string;
  issueDate: string;
  dueDate: string | null;
  originalNumber: string | null;
  currency: string;
  seller: PdfParty;
  buyer: PdfParty;
  terms: string | null;
  notes: string;
  footer: string;
  lines: { description: string; quantity: number; unitPrice: string; amount: string; isTax: boolean }[];
  subtotal: string;
  tax: string;
  total: string;
  /** İptal edilmiş veya iptali onay bekleyen belge damgalı basılır (K66). */
  stamp?: 'void' | 'void_pending' | null;
}

const LABELS = {
  tr: {
    sales: 'FATURA', credit_note: 'ALACAK DEKONTU', number: 'Numara', issueDate: 'Düzenleme tarihi', dueDate: 'Vade tarihi',
    original: 'İlgili fatura', billTo: 'Alıcı', description: 'Açıklama', quantity: 'Miktar', unitPrice: 'Birim fiyat', amount: 'Tutar',
    taxLine: 'vergi', subtotal: 'Ara toplam', tax: 'Vergi', total: 'Toplam', terms: 'Koşullar', notes: 'Notlar', page: 'Sayfa',
    void: 'İPTAL EDİLDİ', void_pending: 'İPTAL BEKLİYOR',
  },
  en: {
    sales: 'INVOICE', credit_note: 'CREDIT NOTE', number: 'Number', issueDate: 'Issue date', dueDate: 'Due date',
    original: 'Related invoice', billTo: 'Bill to', description: 'Description', quantity: 'Qty', unitPrice: 'Unit price', amount: 'Amount',
    taxLine: 'tax', subtotal: 'Subtotal', tax: 'Tax', total: 'Total', terms: 'Terms', notes: 'Notes', page: 'Page',
    void: 'VOID', void_pending: 'VOID PENDING',
  },
} as const;

/** Basılacak metinden bilinen etiket kümesi (testler yasal iddia içermediğini bununla denetler). */
export const pdfLabels = LABELS;

// Denetim (satır sonu hariç), yön değiştiren, sıfır genişlikli ve özel kullanım karakterleri.
const UNSAFE = /[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u00ad\u061c\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff\ufff9-\ufffb\ue000-\uf8ff]/gu;

/** Kullanıcı metnini PDF için güvenli hale getirir: NFC, tehlikeli karakterler silinir, uzunluk sınırlanır. */
export function pdfText(value: string | null | undefined, max: number, multiline = false): string {
  let v = (value ?? '').normalize('NFC').replace(/\r\n?/g, '\n').replace(UNSAFE, '');
  v = multiline ? v.replace(/\n{3,}/g, '\n\n') : v.replace(/\n/g, ' ');
  v = v.replace(/[ \t]+/g, ' ').trim();
  const chars = [...v];
  return chars.length > max ? `${chars.slice(0, max - 1).join('')}…` : v;
}

/** "1234567.50" → "1.234.567,50" (tr) / "1,234,567.50" (en); bigint güvenli, kayan nokta yok. */
export function formatAmount(decimal: string, locale: 'tr' | 'en'): string {
  const negative = decimal.startsWith('-');
  const [whole = '0', fraction] = (negative ? decimal.slice(1) : decimal).split('.');
  const group = locale === 'tr' ? '.' : ',';
  const point = locale === 'tr' ? ',' : '.';
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, group);
  return `${negative ? '-' : ''}${grouped}${fraction !== undefined ? point + fraction : ''}`;
}

function formatDate(iso: string, locale: 'tr' | 'en'): string {
  const [y, m, d] = iso.split('-');
  return locale === 'tr' ? `${d}.${m}.${y}` : iso;
}

// ---------------------------------------------------------------- eşzamanlılık sınırı
let running = 0;
const waiting: (() => void)[] = [];

export class PdfBusyError extends Error {}

async function withSlot<T>(fn: () => Promise<T>): Promise<T> {
  if (running >= MAX_CONCURRENT_PDF) {
    if (waiting.length >= MAX_QUEUED_PDF) throw new PdfBusyError('pdf queue full');
    await new Promise<void>((resolve) => waiting.push(resolve));
  }
  running++;
  try {
    return await fn();
  } finally {
    running--;
    waiting.shift()?.();
  }
}

// ---------------------------------------------------------------- çizim
export interface RenderedPdf {
  pdf: Buffer;
  /** Çizilen tüm metinler (sırasıyla); testler ve denetim için. */
  text: string[];
}

export function renderInvoicePdf(data: PdfInvoice, options: { compress?: boolean } = {}): Promise<RenderedPdf> {
  return withSlot(() => render(data, options.compress ?? true));
}

function render(data: PdfInvoice, compress: boolean): Promise<RenderedPdf> {
  const L = LABELS[data.locale];
  const loc = data.locale;
  const doc = new PDFDocument({
    size: 'A4',
    margins: { top: 50, bottom: 60, left: 50, right: 50 },
    compress,
    bufferPages: true,
    info: { Title: `${L[data.kind]} ${data.number}`, Producer: 'Accrora', Creator: 'Accrora' },
    lang: data.locale === 'tr' ? 'tr-TR' : 'en-US',
  });
  doc.registerFont('body', FONT_REGULAR);
  doc.registerFont('bold', FONT_BOLD);
  const text: string[] = [];
  const chunks: Buffer[] = [];
  const done = new Promise<RenderedPdf>((resolve, reject) => {
    doc.on('data', (c: Buffer) => chunks.push(c));
    doc.on('end', () => resolve({ pdf: Buffer.concat(chunks), text }));
    doc.on('error', reject);
  });

  const left = doc.page.margins.left;
  const right = doc.page.width - doc.page.margins.right;
  const width = right - left;
  const bottom = () => doc.page.height - doc.page.margins.bottom;

  /** Metni kutuya yazar: genişlik ve en çok satır sabit, taşan kısım "…" ile kesilir. */
  const put = (value: string, x: number, y: number, w: number, opts: { font?: 'body' | 'bold'; size?: number; align?: 'left' | 'right'; maxLines?: number } = {}) => {
    if (!value) return 0;
    const size = opts.size ?? 9;
    doc.font(opts.font ?? 'body').fontSize(size);
    const lineHeight = doc.currentLineHeight(true);
    const maxHeight = lineHeight * (opts.maxLines ?? 1) + 0.5;
    const h = Math.min(doc.heightOfString(value, { width: w }), maxHeight);
    doc.text(value, x, y, { width: w, height: maxHeight, ellipsis: true, align: opts.align ?? 'left', lineBreak: true });
    text.push(value);
    return h;
  };

  // ---- başlık: satıcı ve belge bilgileri
  let y = doc.page.margins.top;
  let sellerY = y + put(data.seller.name, left, y, width * 0.55, { font: 'bold', size: 12, maxLines: 2 }) + 2;
  for (const line of data.seller.lines) sellerY += put(line, left, sellerY, width * 0.55, { maxLines: 3 }) + 1;
  let metaY = y;
  metaY += put(L[data.kind], left + width * 0.6, metaY, width * 0.4, { font: 'bold', size: 16, align: 'right' }) + 4;
  const meta: [string, string][] = [[L.number, data.number], [L.issueDate, formatDate(data.issueDate, loc)]];
  if (data.dueDate) meta.push([L.dueDate, formatDate(data.dueDate, loc)]);
  if (data.originalNumber) meta.push([L.original, data.originalNumber]);
  for (const [k, v] of meta) {
    put(k, left + width * 0.6, metaY, width * 0.2, { size: 9 });
    metaY += put(v, left + width * 0.8, metaY, width * 0.2, { font: 'bold', size: 9, align: 'right' }) + 2;
  }
  y = Math.max(sellerY, metaY) + 16;

  // ---- alıcı
  y += put(L.billTo, left, y, width, { font: 'bold', size: 9 }) + 2;
  y += put(data.buyer.name, left, y, width * 0.6, { size: 10, maxLines: 2 }) + 1;
  for (const line of data.buyer.lines) y += put(line, left, y, width * 0.6, { maxLines: 2 }) + 1;
  y += 14;

  // ---- satırlar
  const col = { desc: width * 0.52, qty: width * 0.1, unit: width * 0.19, amount: width * 0.19 };
  const x = { desc: left, qty: left + col.desc, unit: left + col.desc + col.qty, amount: left + col.desc + col.qty + col.unit };
  const header = () => {
    put(L.description, x.desc, y, col.desc - 6, { font: 'bold' });
    put(L.quantity, x.qty, y, col.qty - 6, { font: 'bold', align: 'right' });
    put(L.unitPrice, x.unit, y, col.unit - 6, { font: 'bold', align: 'right' });
    put(`${L.amount} (${data.currency})`, x.amount, y, col.amount, { font: 'bold', align: 'right' });
    y += 14;
    doc.moveTo(left, y).lineTo(right, y).lineWidth(0.5).stroke();
    y += 5;
  };
  header();
  for (const line of data.lines) {
    const description = line.isTax ? `${line.description || L.tax} (${L.taxLine})` : line.description;
    doc.font('body').fontSize(9);
    const rowHeight = Math.min(doc.heightOfString(description || ' ', { width: col.desc - 6 }), doc.currentLineHeight(true) * 4 + 0.5);
    if (y + rowHeight > bottom() - 20) {
      doc.addPage();
      y = doc.page.margins.top;
      header();
    }
    put(description, x.desc, y, col.desc - 6, { maxLines: 4 });
    put(String(line.quantity), x.qty, y, col.qty - 6, { align: 'right' });
    put(formatAmount(line.unitPrice, loc), x.unit, y, col.unit - 6, { align: 'right' });
    put(formatAmount(line.amount, loc), x.amount, y, col.amount, { align: 'right' });
    y += Math.max(rowHeight, 12) + 4;
  }

  // ---- toplamlar
  if (y + 70 > bottom()) {
    doc.addPage();
    y = doc.page.margins.top;
  }
  doc.moveTo(left + width * 0.55, y).lineTo(right, y).lineWidth(0.5).stroke();
  y += 6;
  for (const [k, v, bold] of [[L.subtotal, data.subtotal, false], [L.tax, data.tax, false], [L.total, data.total, true]] as const) {
    put(k, left + width * 0.55, y, width * 0.25, { font: bold ? 'bold' : 'body', size: bold ? 11 : 9 });
    y += put(`${formatAmount(v, loc)} ${data.currency}`, left + width * 0.8, y, width * 0.2, { font: bold ? 'bold' : 'body', size: bold ? 11 : 9, align: 'right' }) + 3;
  }
  y += 14;

  // ---- koşullar, notlar, alt bilgi (kullanıcı metni; sınırlı satır)
  for (const [k, v, lines] of [[L.terms, data.terms ?? '', 2], [L.notes, data.notes, 12]] as const) {
    if (!v) continue;
    if (y + 40 > bottom()) {
      doc.addPage();
      y = doc.page.margins.top;
    }
    y += put(k, left, y, width, { font: 'bold' }) + 2;
    y += put(v, left, y, width, { maxLines: lines }) + 8;
  }

  // ---- sayfa altı: kullanıcının alt bilgisi ve sayfa numarası; iptal damgası her sayfada
  const range = doc.bufferedPageRange();
  for (let i = range.start; i < range.start + range.count; i++) {
    doc.switchToPage(i);
    if (data.stamp) {
      const label = L[data.stamp];
      doc.save();
      doc.rotate(-30, { origin: [doc.page.width / 2, doc.page.height / 2] });
      doc.fillColor('#c00000').fillOpacity(0.35).font('bold').fontSize(56);
      const savedBottom = doc.page.margins.bottom;
      doc.page.margins.bottom = 0;
      doc.text(label, 0, doc.page.height / 2 - 40, { width: doc.page.width, align: 'center', lineBreak: false });
      doc.page.margins.bottom = savedBottom;
      text.push(label);
      doc.restore();
      doc.fillColor('black').fillOpacity(1);
    }
    const footY = doc.page.height - doc.page.margins.bottom + 15;
    // Alt kenar boşluğuna yazarken otomatik sayfa eklenmesin.
    const savedBottom = doc.page.margins.bottom;
    doc.page.margins.bottom = 0;
    if (data.footer) put(data.footer, left, footY, width * 0.8, { size: 8, maxLines: 2 });
    put(`${L.page} ${i - range.start + 1}/${range.count}`, left + width * 0.8, footY, width * 0.2, { size: 8, align: 'right' });
    doc.page.margins.bottom = savedBottom;
  }
  doc.end();
  return done;
}
