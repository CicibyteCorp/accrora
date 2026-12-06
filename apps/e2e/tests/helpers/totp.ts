// RFC 6238 TOTP (SHA-1, 6 hane, 30 sn) — e2e testlerinde doğrulayıcı uygulamanın yerine (apps/api/test/helpers/totp.ts ile aynı; apps/api/test/totp-helper.test.ts ikisini de sınar).
import { createHmac } from 'node:crypto';

function base32Decode(input: string): Buffer {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = '';
  for (const ch of input.replace(/=+$/, '').toUpperCase()) {
    const v = alphabet.indexOf(ch);
    if (v < 0) throw new Error('bad base32');
    bits += v.toString(2).padStart(5, '0');
  }
  const bytes = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) bytes.push(parseInt(bits.slice(i, i + 8), 2));
  return Buffer.from(bytes);
}

export function totp(secret: string, at = Date.now()): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(at / 1000 / 30)));
  const h = createHmac('sha1', base32Decode(secret)).update(counter).digest();
  const offset = h[h.length - 1]! & 0x0f;
  const code = (h.readUInt32BE(offset) & 0x7fffffff) % 1_000_000;
  return code.toString().padStart(6, '0');
}

export const TOTP_STEP_MS = 30_000;
/** Adımın sonuna bundan az kaldıysa kod üretilmez: istek sunucuya varmadan adım değişebilir (INVALID_CODE). */
export const TOTP_MARGIN_MS = 3_000;

export interface TotpClock {
  now(): number;
  sleep(ms: number): Promise<void>;
}

const realClock: TotpClock = { now: () => Date.now(), sleep: (ms) => new Promise((r) => setTimeout(r, ms)) };

/**
 * Göndermek için TOTP kodu: geçerli 30 sn adımının sonuna TOTP_MARGIN_MS'den az kaldıysa önce sonraki adımın başını
 * bekler, sonra üretir. Sunucunun doğrulama penceresi değişmez; yalnız test kodu adım sınırında üretmez.
 * `steps`: geçerli adıma göre kaç adım ötesinin kodu (-1 önceki, +1 sonraki).
 */
export async function freshTotp(secret: string, steps = 0, clock: TotpClock = realClock): Promise<string> {
  let at = clock.now();
  const left = TOTP_STEP_MS - (at % TOTP_STEP_MS);
  if (left < TOTP_MARGIN_MS) {
    await clock.sleep(left + 1);
    at = clock.now();
  }
  return totp(secret, at + steps * TOTP_STEP_MS);
}
