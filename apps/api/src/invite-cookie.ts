// Bekleyen davet çerezi (DECISIONS K151): davet belirteci tarayıcıya bir kez verilir (POST /v1/invitations/hold) ve
// sunucu onu AES-256-GCM ile şifreleyip HttpOnly, SameSite=Lax, /api/v1/invitations yoluna kapsamlı, 1 saatlik bir
// çereze koyar. Böylece tam sayfa yenileme, yeni sekmede açılan e-posta doğrulaması ve Google dönüşü belirteci adres
// çubuğunda, bağlantıda veya HTML'de taşımadan davete döner. JavaScript çerezi okuyamaz; şifreli içerik belirteci açık
// etmez, değiştirilmiş çerez reddedilir. Anahtar kimlik sırrından türetilir (ayrı bir sır gerekmez).
import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';

export const INVITE_COOKIE = 'accrora_invite';
export const INVITE_COOKIE_PATH = '/api/v1/invitations';
export const INVITE_COOKIE_MAX_AGE = 3600;

export class InviteCookie {
  readonly #key: Buffer;
  readonly #secure: boolean;

  constructor(secret: string, secure: boolean) {
    this.#key = Buffer.from(hkdfSync('sha256', secret, 'accrora', 'invite-cookie-v1', 32));
    this.#secure = secure;
  }

  #attributes(maxAge: number): string {
    return `Path=${INVITE_COOKIE_PATH}; Max-Age=${maxAge}; HttpOnly; SameSite=Lax${this.#secure ? '; Secure' : ''}`;
  }

  /** Set-Cookie değeri: base64url(iv | şifreli {t, e} | etiket). */
  set(token: string, now = Date.now()): string {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.#key, iv);
    const plain = Buffer.from(JSON.stringify({ t: token, e: now + INVITE_COOKIE_MAX_AGE * 1000 }));
    const value = Buffer.concat([iv, cipher.update(plain), cipher.final(), cipher.getAuthTag()]).toString('base64url');
    return `${INVITE_COOKIE}=${value}; ${this.#attributes(INVITE_COOKIE_MAX_AGE)}`;
  }

  clear(): string {
    return `${INVITE_COOKIE}=; ${this.#attributes(0)}`;
  }

  /** İstekteki çerez: yok → undefined; bozuk, değiştirilmiş veya süresi dolmuş → null; geçerli → belirteç. */
  read(cookieHeader: string | undefined, now = Date.now()): string | null | undefined {
    const raw = (cookieHeader ?? '').split(';').map((c) => c.trim()).find((c) => c.startsWith(`${INVITE_COOKIE}=`));
    if (raw === undefined) return undefined;
    const value = raw.slice(INVITE_COOKIE.length + 1);
    if (!/^[A-Za-z0-9_-]{40,600}$/.test(value)) return null;
    try {
      const data = Buffer.from(value, 'base64url');
      const decipher = createDecipheriv('aes-256-gcm', this.#key, data.subarray(0, 12));
      decipher.setAuthTag(data.subarray(data.length - 16));
      const plain = Buffer.concat([decipher.update(data.subarray(12, data.length - 16)), decipher.final()]);
      const parsed = JSON.parse(plain.toString('utf8')) as { t?: unknown; e?: unknown };
      if (typeof parsed.t !== 'string' || typeof parsed.e !== 'number' || parsed.e <= now) return null;
      return parsed.t;
    } catch {
      return null;
    }
  }
}
