// PDF'ten metin çıkarır (yalnız testler için): FlateDecode akışlarını açar, gömülü yazı tiplerinin ToUnicode
// eşlemesiyle TJ/Tj glif kodlarını Unicode'a çevirir. pdfkit çıktısını hedefler; genel amaçlı bir ayrıştırıcı değildir.
import { inflateSync } from 'node:zlib';

interface PdfObject { dict: string; stream: Buffer | null }

function objects(pdf: Buffer): Map<number, PdfObject> {
  const text = pdf.toString('latin1');
  const out = new Map<number, PdfObject>();
  const re = /(\d+) 0 obj\s*/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    const start = m.index + m[0].length;
    const end = text.indexOf('endobj', start);
    const body = text.slice(start, end);
    const s = body.indexOf('stream');
    let dict = body;
    let stream: Buffer | null = null;
    if (s >= 0 && body.lastIndexOf('>>', s) >= 0) {
      dict = body.slice(0, s);
      let dataStart = start + s + 'stream'.length;
      if (text[dataStart] === '\r') dataStart++;
      if (text[dataStart] === '\n') dataStart++;
      const lengthMatch = /\/Length (\d+)/.exec(dict);
      const length = lengthMatch ? Number(lengthMatch[1]) : text.indexOf('endstream', dataStart) - dataStart;
      const raw = pdf.subarray(dataStart, dataStart + length);
      stream = /\/FlateDecode/.test(dict) ? inflateSync(raw) : raw;
    }
    out.set(Number(m[1]), { dict, stream });
  }
  return out;
}

function cmapOf(data: string): Map<number, string> {
  const map = new Map<number, string>();
  const hex = (h: string) => String.fromCharCode(...(h.match(/[0-9a-f]{4}/gi) ?? []).map((x) => parseInt(x, 16)));
  for (const r of data.matchAll(/<([0-9a-f]+)>\s*<([0-9a-f]+)>\s*\[([^\]]*)\]/gi)) {
    const start = parseInt(r[1]!, 16);
    const entries = [...r[3]!.matchAll(/<([^>]*)>/g)].map((e) => hex(e[1]!.replace(/\s+/g, '')));
    entries.forEach((e, i) => map.set(start + i, e));
  }
  return map;
}

/** Sayfaların çizdiği metin parçaları (her TJ/Tj bir parça), sırayla. */
export function pdfTextRuns(pdf: Buffer): string[] {
  const objs = objects(pdf);
  const fontMaps = new Map<number, Map<number, string>>();
  const mapFor = (fontObj: number) => {
    if (!fontMaps.has(fontObj)) {
      const font = objs.get(fontObj);
      const ref = font && /\/ToUnicode (\d+) 0 R/.exec(font.dict);
      const cm = ref ? objs.get(Number(ref[1]))?.stream : null;
      fontMaps.set(fontObj, cm ? cmapOf(cm.toString('latin1')) : new Map());
    }
    return fontMaps.get(fontObj)!;
  };
  const runs: string[] = [];
  for (const [, page] of objs) {
    if (!/\/Type \/Page\b/.test(page.dict)) continue;
    const resRef = /\/Resources (\d+) 0 R/.exec(page.dict);
    const resources = resRef ? objs.get(Number(resRef[1]))!.dict : page.dict;
    const fonts = new Map<string, number>();
    const fontBlock = /\/Font\s*<<([^>]*)>>/.exec(resources)?.[1] ?? '';
    for (const f of fontBlock.matchAll(/\/(\w+) (\d+) 0 R/g)) fonts.set(f[1]!, Number(f[2]));
    const contentRefs = [.../\/Contents (?:\[([^\]]*)\]|(\d+) 0 R)/.exec(page.dict)?.slice(1).filter(Boolean).join(' ').matchAll(/(\d+)(?: 0 R)?/g) ?? []].map((x) => Number(x[1]));
    for (const ref of contentRefs) {
      const content = objs.get(ref)?.stream?.toString('latin1') ?? '';
      let current: Map<number, string> = new Map();
      for (const op of content.matchAll(/\/(\w+) [\d.]+ Tf|\[((?:[^\]])*)\] TJ|<([0-9a-f]+)> Tj/gi)) {
        if (op[1]) { const obj = fonts.get(op[1]); current = obj ? mapFor(obj) : new Map(); continue; }
        const hexes = op[2] !== undefined ? [...op[2].matchAll(/<([0-9a-f]+)>/gi)].map((h) => h[1]!) : [op[3]!];
        let s = '';
        for (const h of hexes) for (let i = 0; i + 4 <= h.length; i += 4) s += current.get(parseInt(h.slice(i, i + 4), 16)) ?? '�';
        runs.push(s);
      }
    }
  }
  return runs;
}

/** Tüm sayfaların metni tek dizgide (parçalar boşlukla). */
export const pdfText = (pdf: Buffer) => pdfTextRuns(pdf).join(' ');
