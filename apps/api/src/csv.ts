// CSV dışa aktarma: RFC 4180 tırnaklama, CRLF, UTF-8 BOM.
// Formül enjeksiyonu: metin hücresi = + - @ ile (baştaki boşluklardan sonra da) başlıyorsa, ya da sekme,
// CR veya LF ile başlıyorsa başına ' konur; aynı kural hücre içindeki her satırın başına da uygulanır.
// Tutar hücreleri yalnız sunucunun ürettiği ondalık metinlerdir ve tam yazılır (64 biti aşsa da).
export type Cell = { text: string } | { amount: string };

const AMOUNT = /^-?\d+(\.\d+)?$/;
// Hücre başında ya da satır sonundan sonra (baştaki boşluklar atlanarak) gelen formül karakteri.
const FORMULA_LINE = /(^|[\r\n])([ \t]*[=+\-@])/g;
const CONTROL_START = /^[\t\r\n]/;

function escapeText(value: string): string {
  let v = value.replace(FORMULA_LINE, "$1'$2");
  if (CONTROL_START.test(v)) v = `'${v}`;
  return v;
}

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
      return quote(escapeText(cell.text));
    })
    .join(',');
}

export function csvDocument(rows: readonly (readonly Cell[])[]): string {
  return `\uFEFF${rows.map(csvRow).join('\r\n')}\r\n`;
}

export const text = (value: string | null | undefined): Cell => ({ text: value ?? '' });
export const amount = (value: string): Cell => ({ amount: value });
