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
