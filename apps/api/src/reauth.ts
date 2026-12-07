// Hassas işlem için yeniden kimlik doğrulama (K171; ilk kullanıcı sahiplik devri): oturum açık olsa da mevcut parola,
// hesapta 2FA açıksa doğrulama uygulamasının kodu istenir. Parolasız (yalnız Google ile giren) hesap için daha zayıf
// bir yol yoktur: istek 403 `password_required` ile durur, kullanıcı önce sıfırlama bağlantısıyla parola belirler (K91).
// Yanlış parola veya kod giriş sınırı kovalarını (K78/K79: hesap + ağ, hesap geneli, IP) tüketir; tamamı doğruysa geri
// verilir. Kod, Better Auth'un sakladığı şifreli TOTP sırrıyla (RFC 6238, SHA-1, 6 hane, 30 sn, ±1 adım) denetlenir.
import { createHmac, timingSafeEqual } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { symmetricDecrypt } from 'better-auth/crypto';
import type { Auth } from './auth.ts';
import type { Db } from './db/client.ts';
import { HttpError } from './http.ts';
import type { RateLimiter } from './rate-limit.ts';

const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

function base32Decode(input: string): Buffer {
  let bits = '';
  for (const ch of input.replace(/=+$/, '').toUpperCase()) {
    const v = BASE32.indexOf(ch);
    if (v < 0) throw new Error('bad base32');
    bits += v.toString(2).padStart(5, '0');
  }
  const bytes: number[] = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) bytes.push(parseInt(bits.slice(i, i + 8), 2));
  return Buffer.from(bytes);
}

function hotp(key: Buffer, counter: number): string {
  const c = Buffer.alloc(8);
  c.writeBigUInt64BE(BigInt(counter));
  const h = createHmac('sha1', key).update(c).digest();
  const offset = h[h.length - 1]! & 0x0f;
  return ((h.readUInt32BE(offset) & 0x7fffffff) % 1_000_000).toString().padStart(6, '0');
}

/** Better Auth ile aynı kural: sır UTF-8 bayt olarak anahtar; içe aktarılmış sırlar `base32:` önekli. */
export function verifyTotp(secret: string, code: string, now = Date.now()): boolean {
  const key = secret.startsWith('base32:') ? base32Decode(secret.slice(7)) : Buffer.from(secret, 'utf8');
  const counter = Math.floor(now / 30_000);
  let ok = false;
  for (let i = -1; i <= 1; i++) ok = timingSafeEqual(Buffer.from(hotp(key, counter + i)), Buffer.from(code.padEnd(6, ' ').slice(0, 6))) || ok;
  return ok;
}

export async function reauthenticate(o: {
  db: Db; auth: Auth; limiter: RateLimiter; ip: string;
  user: { id: string; email: string; twoFactorEnabled: boolean };
  password: string; code: string | undefined;
}): Promise<void> {
  const r = await o.db.execute<{ password: string | null; secret: string | null }>(sql`
    select (select a.password from auth_account a where a.user_id = ${o.user.id} and a.provider_id = 'credential' limit 1) as password,
           (select f.secret from auth_two_factor f where f.user_id = ${o.user.id} limit 1) as secret`);
  const row = r.rows[0];
  if (!row?.password) {
    throw new HttpError(403, 'password_required', 'this account has no password (Google sign-in only); set one with a password reset first');
  }
  const slots = await o.limiter.reserveSignIn(o.ip, o.user.email);
  if (!slots) throw new HttpError(429, 'rate_limited', 'too many requests');
  let failed = true;
  try {
    const ctx = await o.auth.$context;
    if (!(await ctx.password.verify({ hash: row.password, password: o.password }))) {
      throw new HttpError(401, 'INVALID_PASSWORD', 'invalid password');
    }
    if (o.user.twoFactorEnabled) {
      if (!o.code) {
        // Parola doğru, kod hiç gönderilmedi: tahmin değil, ikinci adımın istenmesi; hak geri verilir.
        failed = false;
        throw new HttpError(401, 'two_factor_required', 'a verification code is required');
      }
      if (!row.secret) throw new HttpError(401, 'INVALID_CODE', 'invalid code');
      const secret = await symmetricDecrypt({ key: ctx.secretConfig as Parameters<typeof symmetricDecrypt>[0]['key'], data: row.secret });
      if (!verifyTotp(secret, o.code)) throw new HttpError(401, 'INVALID_CODE', 'invalid code');
    }
    failed = false;
  } finally {
    if (!failed) await o.limiter.releaseSignIn(slots);
  }
}
