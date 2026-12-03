// İçe aktarma CSV'si (K134, K138): metin denetimi, kodlama (UTF-8 BOM'lu/BOM'suz, Windows-1254), ayırıcı tespiti
// (, ; sekme), RFC 4180 tırnaklama (tırnak içinde ayırıcı, satır sonu ve "" kaçışı). Hücreler NFC'ye çevrilir ve
// baştaki/sondaki boşluklar atılır. Dosya hiçbir zaman diske yazılmaz.
import { detectFileType } from './files.ts';

export type Encoding = 'utf-8' | 'windows-1254';
export type Delimiter = ',' | ';' | '\t';

export class CsvError extends Error {
  readonly status: number;
  readonly code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export interface ParsedCsv {
  encoding: Encoding;
  delimiter: Delimiter;
  headers: string[];
  /** [kayıt numarası (başlık 1), hücreler]; boş satırlar atlanır ama numara sayılır. */
  rows: [number, string[]][];
}

export const MAX_LINE_CHARS = 32 * 1024;
export const MAX_COLUMNS = 100;

// NUL dışındaki C0 denetim karakterleri (sekme, LF, CR hariç) ve DEL: metin dosyasında beklenmez.
const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/;

/** Metin değilse 415 not_text; kodlamayı çözer. */
export function decodeText(buf: Buffer): { text: string; encoding: Encoding } {
  const notText = () => new CsvError(415, 'not_text', 'the file must be a CSV text file');
  if (buf.length >= 2 && ((buf[0] === 0xff && buf[1] === 0xfe) || (buf[0] === 0xfe && buf[1] === 0xff))) throw notText();
  if (buf.includes(0) || detectFileType(buf) !== null) throw notText();
  let body = buf;
  let bom = false;
  if (buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) {
    body = buf.subarray(3);
    bom = true;
  }
  let text: string;
  let encoding: Encoding = 'utf-8';
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(body);
  } catch {
    if (bom) throw notText();
    text = new TextDecoder('windows-1254').decode(body);
    encoding = 'windows-1254';
  }
  if (CONTROL.test(text)) throw notText();
  return { text, encoding };
}

/** İlk kaydın (başlık) tırnak dışındaki ayırıcılarından en sık olanı; hiçbiri yoksa virgül. */
export function detectDelimiter(text: string): Delimiter {
  const counts: Record<Delimiter, number> = { ',': 0, ';': 0, '\t': 0 };
  let quoted = false;
  for (let i = 0; i < text.length && i < MAX_LINE_CHARS; i++) {
    const c = text[i]!;
    if (c === '"') quoted = !quoted;
    else if (!quoted && (c === '\n' || c === '\r')) break;
    else if (!quoted && (c === ',' || c === ';' || c === '\t')) counts[c]++;
  }
  const order: Delimiter[] = [';', '\t', ','];
  let best: Delimiter = ',';
  for (const d of order) if (counts[d] > counts[best]) best = d;
  return best;
}

const clean = (value: string) => value.normalize('NFC').trim();

/** RFC 4180 ayrıştırıcı. Kapanmayan tırnak ve aşırı uzun satır kayıt numarasıyla 400 döner. */
export function parseCsv(buf: Buffer, maxRows: number): ParsedCsv {
  const { text, encoding } = decodeText(buf);
  if (!text.trim()) throw new CsvError(400, 'csv_empty', 'the file is empty');
  const delimiter = detectDelimiter(text);
  const records: [number, string[]][] = [];
  let record: string[] = [];
  let field = '';
  let quoted = false;
  let atFieldStart = true;
  let recordNo = 1;
  let recordStart = 0;
  let dataRows = 0;

  const endRecord = (i: number) => {
    record.push(field);
    const blank = record.length === 1 && record[0]!.trim() === '';
    if (!blank) {
      if (record.length > MAX_COLUMNS) throw new CsvError(400, 'csv_too_many_columns', `row ${recordNo}: too many columns`);
      records.push([recordNo, record.map(clean)]);
      if (records.length > 1) dataRows++;
      if (dataRows > maxRows) throw new CsvError(413, 'too_many_rows', `the file has more than ${maxRows} rows`);
    }
    record = [];
    field = '';
    atFieldStart = true;
    recordNo++;
    recordStart = i + 1;
  };

  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (i - recordStart > MAX_LINE_CHARS) throw new CsvError(400, 'csv_line_too_long', `row ${recordNo}: the line is too long`);
    if (quoted) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          quoted = false;
        }
      } else {
        field += c;
      }
      continue;
    }
    if (c === '"' && atFieldStart) {
      quoted = true;
      atFieldStart = false;
    } else if (c === delimiter) {
      record.push(field);
      field = '';
      atFieldStart = true;
    } else if (c === '\r' || c === '\n') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      endRecord(i);
    } else {
      field += c;
      if (c !== ' ') atFieldStart = false;
    }
  }
  if (quoted) throw new CsvError(400, 'csv_unterminated_quote', `row ${recordNo}: a quoted field is not closed`);
  if (field !== '' || record.length) endRecord(text.length);

  const [header, ...rows] = records;
  if (!header) throw new CsvError(400, 'csv_empty', 'the file is empty');
  if (!rows.length) throw new CsvError(400, 'csv_no_rows', 'the file has a header but no rows');
  return { encoding, delimiter, headers: header[1], rows };
}
