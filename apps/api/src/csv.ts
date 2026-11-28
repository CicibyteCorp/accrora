// CSV dışa aktarma: RFC 4180 tırnaklama, CRLF, UTF-8 BOM.
// Formül enjeksiyonu: metin hücresi = + - @ sekme veya CR ile başlıyorsa başına ' konur.
// Tutar hücreleri yalnız sunucunun ürettiği ondalık metinlerdir ve tam yazılır (64 biti aşsa da).
export type Cell = { text: string } | { amount: string };

const AMOUNT = /^-?\d+(\.\d+)?$/;
const DANGEROUS = /^[=+\-@\t\r]/;

function quote(value: string): string {
  return `"${value.replace(/"/g, '""')}"`;
}

export function csvRow(cells: readonly Cell[]): string {
  return cells
    .map((cell) => {
      if ('amount' in cell) {
        if (!AMOUNT.test(cell.amount)) throw new Error(`not an amount: ${cell.amount}`);
        return quote(cell.amount);
      }
      return quote(DANGEROUS.test(cell.text) ? `'${cell.text}` : cell.text);
    })
    .join(',');
}

export function csvDocument(rows: readonly (readonly Cell[])[]): string {
  return `\uFEFF${rows.map(csvRow).join('\r\n')}\r\n`;
}

export const text = (value: string | null | undefined): Cell => ({ text: value ?? '' });
export const amount = (value: string): Cell => ({ amount: value });
