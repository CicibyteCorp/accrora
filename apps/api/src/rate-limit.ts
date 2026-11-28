// IP ve hesap başına kalıcı hız sınırları (DECISIONS K71). Sayaç veritabanındadır (0017, app.rate_limit_hit):
// süreç yeniden başlasa da sıfırlanmaz, birden fazla API süreci aynı kovayı görür. Anahtar ham IP veya adres değil,
// kova adı + değerin SHA-256 özetidir. Better Auth'un dakikalık IP sınırları (auth.ts) ayrıca geçerlidir.
import { createHash } from 'node:crypto';
import { sql } from 'drizzle-orm';
import type { Db } from './db/client.ts';

export interface AuthLimits {
  /** Kayıt: IP başına (doğrulama havuzunu besler). */
  signUpPerIpHour: number;
  signUpPerIpDay: number;
  /** Doğrulama e-postasını yeniden gönderme: IP ve hesap (adres) başına. */
  verificationPerIpHour: number;
  verificationPerIpDay: number;
  verificationPerAccountHour: number;
  /** Parola sıfırlama isteği: IP ve hesap (adres) başına. */
  resetPerIpHour: number;
  resetPerIpDay: number;
  resetPerAccountHour: number;
  /** Giriş denemesi: IP başına (Better Auth dakikada 5'e ek olarak). */
  signInPerIpHour: number;
  /** Hesap başına başarısız giriş (pencere boyunca; başarılı giriş sayılmaz). */
  signInFailuresPerAccount: number;
  signInFailureWindowSeconds: number;
  /** Davet ve davet yeniden gönderme: IP başına (gönderen/organizasyon sınırları K50'de). */
  invitePerIpHour: number;
  invitePerIpDay: number;
}

export const defaultAuthLimits: Readonly<AuthLimits> = Object.freeze({
  signUpPerIpHour: 10,
  signUpPerIpDay: 30,
  verificationPerIpHour: 10,
  verificationPerIpDay: 30,
  verificationPerAccountHour: 5,
  resetPerIpHour: 10,
  resetPerIpDay: 30,
  resetPerAccountHour: 5,
  signInPerIpHour: 60,
  signInFailuresPerAccount: 10,
  signInFailureWindowSeconds: 15 * 60,
  invitePerIpHour: 20,
  invitePerIpDay: 60,
});

const HOUR = 3600;
const DAY = 86400;

/** Hesap anahtarı: büyük/küçük harf ve baş/son boşluk farkı yok sayılır. */
export const accountKey = (email: string) => email.trim().toLowerCase();

export class RateLimiter {
  readonly #db: Db;
  readonly limits: Readonly<AuthLimits>;

  constructor(db: Db, limits: Partial<AuthLimits> = {}) {
    this.#db = db;
    this.limits = Object.freeze({ ...defaultAuthLimits, ...limits });
  }

  #hash(bucket: string, value: string, windowSeconds: number): string {
    return createHash('sha256').update(`${bucket}\u0000${windowSeconds}\u0000${value}`).digest('hex');
  }

  /** Sınırın altındaysa bir hak tüketir (true); sınırdaysa tüketmez (false). */
  async take(bucket: string, value: string, windowSeconds: number, max: number): Promise<boolean> {
    const r = await this.#db.execute<{ ok: boolean }>(sql`select app.rate_limit_hit(${this.#hash(bucket, value, windowSeconds)}, ${windowSeconds}, ${max}, true) as ok`);
    return r.rows[0]?.ok === true;
  }

  /** Yalnız bakar: kovada hak kaldı mı. */
  async peek(bucket: string, value: string, windowSeconds: number, max: number): Promise<boolean> {
    const r = await this.#db.execute<{ ok: boolean }>(sql`select app.rate_limit_hit(${this.#hash(bucket, value, windowSeconds)}, ${windowSeconds}, ${max}, false) as ok`);
    return r.rows[0]?.ok === true;
  }

  /** Saatlik ve günlük IP kovası birlikte; ilk dolan reddeder (sıra: saat, gün). */
  async takeIp(bucket: string, ip: string, perHour: number, perDay: number): Promise<boolean> {
    if (!(await this.take(`${bucket}:ip:h`, ip, HOUR, perHour))) return false;
    return this.take(`${bucket}:ip:d`, ip, DAY, perDay);
  }

  /**
   * Kimlik uç noktası isteğinden önce: IP ve hesap kovaları.
   *  - 'ok'      istek geçer
   *  - 'limited' 429 (IP kovası; giriş için hesap kovası — hesabın varlığından bağımsız)
   *  - 'silent'  sıfırlama/doğrulama isteğinde hesap kovası dolu: yanıt değişmez (K51), e-posta gönderilmez
   * Giriş için hesap kovası yalnız bakılır; başarısız girişte `signInFailed` tüketir.
   */
  async beforeAuth(endpoint: string, ip: string, email: string | undefined): Promise<'ok' | 'limited' | 'silent'> {
    const l = this.limits;
    const account = email === undefined ? undefined : accountKey(email);
    const ipOk = (ok: boolean) => (ok ? 'ok' as const : 'limited' as const);
    switch (endpoint) {
      case '/sign-up/email':
        return ipOk(await this.takeIp('sign-up', ip, l.signUpPerIpHour, l.signUpPerIpDay));
      case '/send-verification-email': {
        if (!(await this.takeIp('verification', ip, l.verificationPerIpHour, l.verificationPerIpDay))) return 'limited';
        if (account !== undefined && !(await this.take('verification:account', account, HOUR, l.verificationPerAccountHour))) return 'silent';
        return 'ok';
      }
      case '/request-password-reset': {
        if (!(await this.takeIp('reset', ip, l.resetPerIpHour, l.resetPerIpDay))) return 'limited';
        if (account !== undefined && !(await this.take('reset:account', account, HOUR, l.resetPerAccountHour))) return 'silent';
        return 'ok';
      }
      case '/sign-in/email':
        if (account !== undefined && !(await this.peek('sign-in-fail:account', account, l.signInFailureWindowSeconds, l.signInFailuresPerAccount))) return 'limited';
        return ipOk(await this.take('sign-in:ip:h', ip, HOUR, l.signInPerIpHour));
      default:
        return 'ok';
    }
  }

  async signInFailed(email: string): Promise<void> {
    const l = this.limits;
    await this.take('sign-in-fail:account', accountKey(email), l.signInFailureWindowSeconds, l.signInFailuresPerAccount);
  }

  /** Davet ve davet yeniden gönderme (IP başına). */
  async invitation(ip: string): Promise<boolean> {
    return this.takeIp('invite', ip, this.limits.invitePerIpHour, this.limits.invitePerIpDay);
  }
}
