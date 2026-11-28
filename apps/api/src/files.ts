// Fiş eki güvenliği: tür içerikten (sihirli baytlar) belirlenir; ad yalnız görüntü içindir ve temizlenir.
export const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024;

export type AllowedType = 'application/pdf' | 'image/png' | 'image/jpeg' | 'image/webp';

const EXTENSION: Record<AllowedType, string> = {
  'application/pdf': 'pdf',
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
};

const startsWith = (buf: Buffer, bytes: number[], offset = 0) =>
  buf.length >= offset + bytes.length && bytes.every((b, i) => buf[offset + i] === b);

/** İzinli türlerden biri değilse null. Uzantıya veya istemcinin bildirdiği türe bakılmaz. */
export function detectFileType(buf: Buffer): AllowedType | null {
  if (startsWith(buf, [0x25, 0x50, 0x44, 0x46, 0x2d])) return 'application/pdf'; // %PDF-
  if (startsWith(buf, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'image/png';
  if (startsWith(buf, [0xff, 0xd8, 0xff])) return 'image/jpeg';
  if (startsWith(buf, [0x52, 0x49, 0x46, 0x46]) && startsWith(buf, [0x57, 0x45, 0x42, 0x50], 8)) return 'image/webp'; // RIFF....WEBP
  return null;
}

// Denetim karakterleri, sıfır genişlikli ve yön değiştiren (bidi) karakterler.
const UNSAFE = /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g;

/** Kullanıcının gönderdiği adı görüntülenebilir, yol içermeyen bir ada çevirir; uzantı içerikten gelir. */
export function safeDisplayName(raw: string, type: AllowedType): string {
  const ext = EXTENSION[type];
  let name = raw.normalize('NFC').replace(UNSAFE, '');
  name = name.split(/[\\/]/).pop() ?? '';
  name = name.trim().replace(/^\.+/, '').trim();
  const lower = name.toLowerCase();
  const known = type === 'image/jpeg' ? ['.jpg', '.jpeg'] : [`.${ext}`];
  const match = known.find((k) => lower.endsWith(k));
  let stem = match ? name.slice(0, -match.length) : name;
  stem = stem.trim().replace(/[.\s]+$/, '');
  if (!stem) stem = 'receipt';
  const max = 200 - ext.length - 1;
  stem = [...stem].slice(0, max).join('');
  return `${stem}.${ext}`;
}

/** Her zaman "attachment"; ASCII yedek ad ve RFC 5987 UTF-8 adı. */
export function contentDisposition(name: string): string {
  const ascii = name.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
  const star = encodeURIComponent(name).replace(/['()*!]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
  return `attachment; filename="${ascii}"; filename*=UTF-8''${star}`;
}
