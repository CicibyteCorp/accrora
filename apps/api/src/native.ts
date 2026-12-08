// Yerel (mobil) istemci kimlik yolu (K153). Web yolu (çerez + Origin denetimi) değişmez.
//
// Bir istek yalnız `x-accrora-client` başlığını taşır VE tarayıcı izi (Origin, Sec-Fetch-*) taşımazsa yereldir.
// Tarayıcı bu koşulu sağlayamaz: özel başlık kökenler arası istekte ön denetim ister (API CORS açmaz), aynı kökende
// de tarayıcı Sec-Fetch-* (ve GET dışında Origin) ekler. Yerel istekte çerez yok sayılır; kimlik yalnız imzalı
// belirteçledir (`Authorization: Bearer`). Yerel olmayan istekte Authorization hiç okunmaz.
import type { FastifyInstance } from 'fastify';
import { HttpError } from './http.ts';

export const NATIVE_CLIENT_HEADER = 'x-accrora-client';
/** Girişin ikinci adım durumu: web'de `two_factor` çerezi, yerel istemcide bu başlık (iki yönde). */
export const TWO_FACTOR_HEADER = 'x-accrora-2fa';

const NATIVE_CLIENTS = new Set(['android', 'ios']);

/** Yerel istemciye açık kimlik uç noktaları; listede olmayan her şey 404. */
export const NATIVE_AUTH_ENDPOINTS: ReadonlySet<string> = new Set([
  'POST /sign-in/email',
  'POST /sign-up/email',
  'POST /sign-out',
  'POST /send-verification-email',
  'POST /request-password-reset',
  'POST /change-password',
  'POST /two-factor/verify-totp',
  'POST /two-factor/verify-backup-code',
  'GET /get-session',
  // Google ile giriş (K209): app.ts yalnız id_token biçimini ve Android istemcisi yapılandırılmışsa geçirir.
  'POST /google/nonce',
  'POST /sign-in/social',
]);

/** İkinci adım çerez değerinde izin verilen karakterler (Cookie başlığına başka çerez eklenemez). */
const CHALLENGE = /^[A-Za-z0-9._%+/=-]{1,512}$/;

export function challengeFrom(value: unknown): string | null {
  return typeof value === 'string' && CHALLENGE.test(value) ? value : null;
}

/** Set-Cookie listesinden süresi geçmemiş, boş olmayan çerez değeri. */
export function cookieValue(setCookies: string[], name: string): string | null {
  for (const cookie of setCookies) {
    const [pair = '', ...attributes] = cookie.split(';');
    const eq = pair.indexOf('=');
    if (eq < 0 || pair.slice(0, eq).trim() !== name) continue;
    if (attributes.some((a) => /^\s*max-age\s*=\s*0\s*$/i.test(a))) return null;
    return pair.slice(eq + 1).trim() || null;
  }
  return null;
}

declare module 'fastify' {
  interface FastifyRequest {
    /** Doğrulanmış yerel istemci isteği (registerNativeClient). */
    native: boolean;
  }
}

/** Diğer tüm kancalardan ve rotalardan önce kaydedilir. */
export function registerNativeClient(app: FastifyInstance): void {
  app.decorateRequest('native', false);
  app.addHook('onRequest', async (request) => {
    const client = request.headers[NATIVE_CLIENT_HEADER];
    if (client === undefined) {
      delete request.headers.authorization;
      delete request.headers[TWO_FACTOR_HEADER];
      return;
    }
    if (typeof client !== 'string' || !NATIVE_CLIENTS.has(client)) {
      throw new HttpError(400, 'invalid_request', 'unknown client');
    }
    if (request.headers.origin !== undefined || Object.keys(request.headers).some((h) => h.startsWith('sec-fetch-'))) {
      throw new HttpError(403, 'origin_forbidden', 'browsers cannot use the native client path');
    }
    // Yönetim paneli yalnız web'dedir: eksik rotayla aynı 404.
    if (request.routeOptions.url?.startsWith('/v1/platform/')) throw new HttpError(404, 'not_found', 'not found');
    delete request.headers.cookie;
    request.native = true;
  });
}
