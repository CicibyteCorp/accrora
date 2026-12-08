// IP ve hesap başına kalıcı hız sınırları (DECISIONS K71). Sayaç veritabanındadır (0017, app.rate_limit_hit):
// süreç yeniden başlasa da sıfırlanmaz, birden fazla API süreci aynı kovayı görür. Anahtar ham IP veya adres değil,
// kova adı + değerin SHA-256 özetidir. Better Auth'un dakikalık IP sınırları (auth.ts) ayrıca geçerlidir.
import { createHash } from 'node:crypto';
import { sql } from 'drizzle-orm';
import type { Db } from './db/client.ts';
import { ipBucketKey, ipNetworkKey } from './client-ip.ts';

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
  /** Hesap + istemci ağı (/24, /64) başına başarısız giriş (pencere boyunca; başarılı giriş sayılmaz) — K79. */
  signInFailuresPerAccount: number;
  /** Hesap geneli tavan: tüm ağların toplamı (çok ağlı saldırıyı durdurur, tek ağdan kilitlemeyi zorlaştırır). */
  signInFailuresPerAccountTotal: number;
  signInFailureWindowSeconds: number;
  /** Davet ve davet yeniden gönderme: IP başına (gönderen/organizasyon sınırları K50'de). */
  invitePerIpHour: number;
  invitePerIpDay: number;
  /** Davet önizlemesi ve davetli logosu (K151): IP başına, ortak kova. */
  invitePreviewPerIpHour: number;
  invitePreviewPerIpDay: number;
  /** Google ile girişi başlatma (POST /sign-in/social) ve geri dönüş (GET /callback/google): IP başına (K78 kovası). */
  googleStartPerIpHour: number;
  googleStartPerIpDay: number;
  googleCallbackPerIpHour: number;
  googleCallbackPerIpDay: number;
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
  signInFailuresPerAccountTotal: 100,
  signInFailureWindowSeconds: 15 * 60,
  invitePerIpHour: 20,
  invitePerIpDay: 60,
  invitePreviewPerIpHour: 60,
  invitePreviewPerIpDay: 300,
  googleStartPerIpHour: 30,
  googleStartPerIpDay: 100,
  googleCallbackPerIpHour: 30,
  googleCallbackPerIpDay: 100,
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
    return RateLimiter.keyHash(bucket, value, windowSeconds);
  }

  static keyHash(bucket: string, value: string, windowSeconds: number): string {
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

  /**
   * Saatlik ve günlük IP kovası birlikte; ilk dolan reddeder (sıra: saat, gün). Anahtar ipBucketKey: IPv6 /64,
   * eşlenmiş IPv4 IPv4 sayılır, yazım farkı yok sayılır (K78).
   */
  async takeIp(bucket: string, ip: string, perHour: number, perDay: number): Promise<boolean> {
    const key = ipBucketKey(ip);
    if (!(await this.take(`${bucket}:ip:h`, key, HOUR, perHour))) return false;
    return this.take(`${bucket}:ip:d`, key, DAY, perDay);
  }

  async #release(keyHash: string): Promise<void> {
    await this.#db.execute(sql`select app.rate_limit_release(${keyHash})`);
  }

  /**
   * Giriş: hak parola denetiminden ÖNCE atomik olarak ayrılır (K79): hesap + ağ, hesap geneli, IP saatlik. Biri
   * doluysa önceden ayrılanlar geri verilir ve null döner (429). Dönen anahtarlar başarılı (401 olmayan) yanıtta
   * releaseSignIn ile geri verilir; böylece doğru parola sayacı tüketmez, eşzamanlı yanlış parolalar sınırı aşamaz.
   */
  async reserveSignIn(ip: string, email: string | undefined): Promise<string[] | null> {
    const l = this.limits;
    const w = l.signInFailureWindowSeconds;
    const steps: [string, string, number, number][] = [];
    if (email !== undefined) {
      const account = accountKey(email);
      steps.push(['sign-in-fail:account-net', `${account}\u0000${ipNetworkKey(ip)}`, w, l.signInFailuresPerAccount]);
      steps.push(['sign-in-fail:account', account, w, l.signInFailuresPerAccountTotal]);
    }
    const reserved: string[] = [];
    for (const [bucket, value, window, max] of steps) {
      if (!(await this.take(bucket, value, window, max))) {
        for (const k of reserved) await this.#release(k);
        return null;
      }
      reserved.push(this.#hash(bucket, value, window));
    }
    // IP sayacı başarıda geri verilmez (deneme sayısıdır, başarısızlık değil).
    if (!(await this.take('sign-in:ip:h', ipBucketKey(ip), HOUR, l.signInPerIpHour))) {
      for (const k of reserved) await this.#release(k);
      return null;
    }
    return reserved;
  }

  async releaseSignIn(reserved: string[]): Promise<void> {
    for (const k of reserved) await this.#release(k);
  }

  /** Başarılı parola sıfırlama: hesap geneli kilit ve sıfırlayanın ağındaki hesap kilidi kalkar (K79). */
  async clearAccount(email: string, ip: string): Promise<void> {
    const w = this.limits.signInFailureWindowSeconds;
    const account = accountKey(email);
    for (const [bucket, value] of [['sign-in-fail:account', account], ['sign-in-fail:account-net', `${account}\u0000${ipNetworkKey(ip)}`]] as const) {
      await this.#db.execute(sql`select app.rate_limit_clear(${this.#hash(bucket, value, w)})`);
    }
  }

  /**
   * Kimlik uç noktası isteğinden önce: IP ve hesap kovaları.
   *  - 'ok'      istek geçer
   *  - 'limited' 429 (IP kovası; giriş için hesap kovası — hesabın varlığından bağımsız)
   *  - 'silent'  sıfırlama/doğrulama isteğinde hesap kovası dolu: yanıt değişmez (K51), e-posta gönderilmez
   * Giriş bu yoldan değil, reserveSignIn ile (atomik) sınırlanır.
   */
  async beforeAuth(endpoint: string, ip: string, email: string | undefined): Promise<'ok' | 'limited' | 'silent'> {
    const l = this.limits;
    const account = email === undefined ? undefined : accountKey(email);
    const ipOk = (ok: boolean) => (ok ? 'ok' as const : 'limited' as const);
    switch (endpoint) {
      case '/sign-up/email':
        return ipOk(await this.takeIp('sign-up', ip, l.signUpPerIpHour, l.signUpPerIpDay));
      // Google ile kayıt da yeni hesap açar; kayıt kovasından ayrı tutulur, e-posta göndermez (K50 havuzlarına dokunmaz).
      case '/sign-in/social':
        return ipOk(await this.takeIp('google-start', ip, l.googleStartPerIpHour, l.googleStartPerIpDay));
      // Mobil Google nonce'u (K209): girişten ayrı kova, aynı sınırlar.
      case '/google/nonce':
        return ipOk(await this.takeIp('google-nonce', ip, l.googleStartPerIpHour, l.googleStartPerIpDay));
      case '/callback/google':
        return ipOk(await this.takeIp('google-callback', ip, l.googleCallbackPerIpHour, l.googleCallbackPerIpDay));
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
      default:
        return 'ok';
    }
  }

  /** Davet ve davet yeniden gönderme (IP başına). */
  async invitationPreview(ip: string): Promise<boolean> {
    return this.takeIp('invite-preview', ip, this.limits.invitePreviewPerIpHour, this.limits.invitePreviewPerIpDay);
  }

  async invitation(ip: string): Promise<boolean> {
    return this.takeIp('invite', ip, this.limits.invitePerIpHour, this.limits.invitePerIpDay);
  }
}
