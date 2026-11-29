// Vekil arkasında istemci adresi (DECISIONS K70). Fastify `trustProxy` yalnız açık IP/CIDR listesiyle kurulur:
// X-Forwarded-For yalnız bu adreslerden gelen istekte okunur ve en sağdaki güvenilmeyen adres istemcidir
// (proxy-addr). `true`, `*`, ad ve "loopback" gibi geniş anahtar sözcükler reddedilir: herkese güvenmek,
// sahte başlıkla hız sınırını atlatmak demektir. CF-Connecting-IP API'de okunmaz; yalnız kenar vekili, yalnız
// tünel ağından gelen istekte onu X-Forwarded-For'a çevirir (infra/prod/nginx.conf).
import { isIP } from 'node:net';

function validEntry(entry: string): boolean {
  const [addr, bits, ...rest] = entry.split('/');
  if (rest.length || !addr) return false;
  const family = isIP(addr);
  if (!family) return false;
  if (bits === undefined) return true;
  if (!/^\d{1,3}$/.test(bits)) return false;
  return Number(bits) <= (family === 4 ? 32 : 128);
}

/** TRUST_PROXY ortam değişkeni: virgülle ayrılmış IP veya CIDR; tanımsızsa hiçbir vekile güvenilmez. */
export function parseTrustProxy(value: string | undefined): string[] | undefined {
  if (value === undefined) return undefined;
  const entries = value.split(',').map((s) => s.trim()).filter(Boolean);
  if (entries.length === 0) throw new Error('TRUST_PROXY is empty; leave it unset or list IP addresses / CIDR ranges');
  for (const e of entries) {
    if (!validEntry(e)) throw new Error(`TRUST_PROXY accepts only IP addresses and CIDR ranges, not "${e.slice(0, 60)}"`);
  }
  return entries;
}

/**
 * Bir IPv6 adresini 8 grupluk tam biçime açar (küçük harf, baştaki sıfırlar, `::`, sonda noktalı IPv4, bölge
 * dizini). Geçersizse null.
 */
function expandIPv6(input: string): number[] | null {
  let ip = input.split('%')[0]!.toLowerCase();
  if (isIP(ip) !== 6) return null;
  const dotted = /(\d+\.\d+\.\d+\.\d+)$/.exec(ip);
  if (dotted) {
    const o = dotted[1]!.split('.').map(Number);
    ip = `${ip.slice(0, dotted.index)}${((o[0]! << 8) | o[1]!).toString(16)}:${((o[2]! << 8) | o[3]!).toString(16)}`;
  }
  const [head, tail] = ip.includes('::') ? ip.split('::') as [string, string] : [ip, undefined];
  const left = head ? head.split(':') : [];
  const right = tail ? tail.split(':') : [];
  const fill = tail === undefined ? 0 : 8 - left.length - right.length;
  const groups = [...left, ...Array(fill).fill('0'), ...right].map((g) => Number.parseInt(g, 16));
  return groups.length === 8 && groups.every((g) => g >= 0 && g <= 0xffff) ? groups : null;
}

/** Adresin kanonik biçimi: IPv4 (eşlenmiş IPv6 dahil) noktalı; IPv6 8 tam grup. Geçersizse null. */
function canonical(ip: string): { v4: number[] } | { v6: number[] } | null {
  const trimmed = ip.trim();
  if (isIP(trimmed) === 4) return { v4: trimmed.split('.').map(Number) };
  const g = expandIPv6(trimmed);
  if (!g) return null;
  if (g.slice(0, 5).every((x) => x === 0) && g[5] === 0xffff) return { v4: [g[6]! >> 8, g[6]! & 0xff, g[7]! >> 8, g[7]! & 0xff] };
  return { v6: g };
}

const hex4 = (g: number[]) => g.map((x) => x.toString(16).padStart(4, '0')).join(':');

/**
 * Hız sınırı kovası için istemci anahtarı (K78): IPv4 tam adres; IPv6 /64 (bir abonenin tüm adres bloğu);
 * `::ffff:a.b.c.d` IPv4 sayılır; aynı adresin farklı yazımları aynı anahtar.
 */
export function ipBucketKey(ip: string): string {
  const c = canonical(ip);
  if (!c) return `?:${ip.slice(0, 64)}`;
  return 'v4' in c ? `4:${c.v4.join('.')}` : `6:${hex4(c.v6.slice(0, 4))}::/64`;
}

/** Kilitleme kovası için ağ anahtarı (K79): IPv4 /24, IPv6 /64. */
export function ipNetworkKey(ip: string): string {
  const c = canonical(ip);
  if (!c) return `?:${ip.slice(0, 64)}`;
  return 'v4' in c ? `4:${c.v4.slice(0, 3).join('.')}.0/24` : `6:${hex4(c.v6.slice(0, 4))}::/64`;
}
