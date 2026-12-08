// Google ile kayıt / giriş (DECISIONS K86–K93). Better Auth'un yerleşik Google sağlayıcısı yerine kendi sağlayıcımız:
//  - kapsam sabit: yalnız openid, email, profile; istemci kapsam veya ek parametre ekleyemez; offline erişim yok;
//  - PKCE (S256), state (Better Auth, veritabanı + imzalı çerez) ve nonce (id_token'a bağlı) zorunlu;
//  - id_token imzası JWKS ile (yalnız RS256), yayıncı, alıcı (aud/azp), süre, yaş ve nonce denetlenir;
//  - uç noktalar yalnız koddan değiştirilebilir (testlerde sahte sağlayıcı); ortamdan yalnız test/geliştirmede ve
//    yalnız geri döngü adresine (ACCRORA_GOOGLE_TEST_ISSUER).
// Google'ın erişim/yenileme/kimlik belirteçleri saklanmaz (auth.ts veritabanı kancaları ve 0019 CHECK kısıtı; K87).
import { createPublicKey, verify as verifySignature, type KeyObject } from 'node:crypto';
import { createAuthorizationURL, validateAuthorizationCode } from 'better-auth/oauth2';
import { neutralizeUserText } from './mail-content.ts';

export interface GoogleEndpoints {
  /** Kabul edilen `iss` değerleri. */
  issuers: string[];
  authorizationEndpoint: string;
  tokenEndpoint: string;
  jwksUri: string;
}

/** Gerçek Google uç noktaları (https://accounts.google.com/.well-known/openid-configuration). */
export const GOOGLE_ENDPOINTS: Readonly<GoogleEndpoints> = Object.freeze({
  issuers: ['https://accounts.google.com', 'accounts.google.com'],
  authorizationEndpoint: 'https://accounts.google.com/o/oauth2/v2/auth',
  tokenEndpoint: 'https://oauth2.googleapis.com/token',
  jwksUri: 'https://www.googleapis.com/oauth2/v3/certs',
});

export const GOOGLE_SCOPES = Object.freeze(['openid', 'email', 'profile']);

export interface GoogleSignInConfig {
  clientId: string;
  clientSecret: string;
  /**
   * Mobil uygulamanın Android OAuth istemcileri (K157). Android Credential Manager'ın id_token'ında alıcı (aud) web
   * istemcisi, yetkili taraf (azp) bunlardan biridir. Yoksa mobilde Google ile giriş kapalıdır.
   */
  androidClientIds?: string[];
  /** Yalnız testler (sahte OIDC sağlayıcısı); yoksa gerçek Google. */
  endpoints?: GoogleEndpoints;
  /** Belirteç değişimi ve JWKS isteğinin üst süresi (ms; varsayılan 10 sn). Aşılırsa giriş hata ile biter (K90). */
  httpTimeoutMs?: number;
}

/** İşi süreyle sınırlar: süre dolunca hata (Better Auth geri dönüşü `invalid_code` ile kapatır). */
function withTimeout<T>(work: Promise<T>, ms: number, label: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error(`${label} timed out`)), ms); });
  return Promise.race([work, timeout]).finally(() => clearTimeout(timer));
}

type Env = Readonly<Record<string, string | undefined>>;
const VARS = ['GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET'] as const;
/** Sunucunun verdiği tek kullanımlık nonce: 32 rastgele bayt, base64url (K157). */
export const NATIVE_NONCE = /^[A-Za-z0-9_-]{43}$/;
/** Yazdırılabilir ASCII, boşluk ve satır sonu yok. */
const TOKEN_LIKE = /^[\x21-\x7e]{1,512}$/;
const LOOPBACK_ISSUER = /^http:\/\/(127\.0\.0\.1|localhost):\d{1,5}$/;

/**
 * Google ile girişi ortamdan seçer (K86):
 *  - iki değişken de tanımlı → açık;
 *  - yalnız biri → sunucu başlamaz (hata yalnız eksik değişkenin adını yazar, değer yazmaz);
 *  - hiçbiri → kapalı (düğme görünmez, uç noktalar 404).
 * ACCRORA_GOOGLE_TEST_ISSUER (sahte sağlayıcı) yalnız açıkça `test`/`development` NODE_ENV ile ve yalnız
 * 127.0.0.1/localhost http adresiyle kabul edilir; production'da sunucu başlamaz.
 */
export function googleFromEnv(env: Env): GoogleSignInConfig | null {
  const present = VARS.filter((name) => !!env[name]);
  const testIssuer = env.ACCRORA_GOOGLE_TEST_ISSUER;
  if (testIssuer !== undefined && testIssuer !== '') {
    if (env.NODE_ENV !== 'test' && env.NODE_ENV !== 'development') {
      throw new Error('ACCRORA_GOOGLE_TEST_ISSUER is only allowed with NODE_ENV=test or NODE_ENV=development');
    }
    if (!LOOPBACK_ISSUER.test(testIssuer)) throw new Error('ACCRORA_GOOGLE_TEST_ISSUER must be http://127.0.0.1:<port> or http://localhost:<port>');
    if (present.length !== VARS.length) throw new Error('ACCRORA_GOOGLE_TEST_ISSUER needs GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET');
  }
  const android = (env.GOOGLE_ANDROID_CLIENT_IDS ?? '').split(',').map((v) => v.trim()).filter(Boolean);
  if (present.length === 0) {
    if (android.length) throw new Error('GOOGLE_ANDROID_CLIENT_IDS needs GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET');
    return null;
  }
  const missing = VARS.filter((name) => !env[name]);
  if (missing.length) throw new Error(`incomplete Google sign-in settings, missing: ${missing.join(', ')} (set both or neither)`);
  const clientId = env.GOOGLE_CLIENT_ID!;
  const clientSecret = env.GOOGLE_CLIENT_SECRET!;
  if (!TOKEN_LIKE.test(clientId)) throw new Error('GOOGLE_CLIENT_ID is malformed');
  if (!TOKEN_LIKE.test(clientSecret)) throw new Error('GOOGLE_CLIENT_SECRET is malformed');
  if (env.NODE_ENV === 'production' && !clientId.endsWith('.apps.googleusercontent.com')) {
    throw new Error('GOOGLE_CLIENT_ID must be a Google OAuth client ID (*.apps.googleusercontent.com)');
  }
  if (android.length > 5) throw new Error('GOOGLE_ANDROID_CLIENT_IDS lists too many clients');
  for (const id of android) {
    if (!TOKEN_LIKE.test(id)) throw new Error('GOOGLE_ANDROID_CLIENT_IDS is malformed');
    if (id === clientId) throw new Error('GOOGLE_ANDROID_CLIENT_IDS must not contain the web client');
    if (env.NODE_ENV === 'production' && !id.endsWith('.apps.googleusercontent.com')) {
      throw new Error('GOOGLE_ANDROID_CLIENT_IDS must be Google OAuth client IDs (*.apps.googleusercontent.com)');
    }
  }
  const native = android.length ? { androidClientIds: android } : {};
  if (testIssuer) {
    return {
      clientId, clientSecret, ...native,
      endpoints: { issuers: [testIssuer], authorizationEndpoint: `${testIssuer}/authorize`, tokenEndpoint: `${testIssuer}/token`, jwksUri: `${testIssuer}/jwks` },
    };
  }
  return { clientId, clientSecret, ...native };
}

// ---------------------------------------------------------------- id_token doğrulaması

interface Jwk { kty?: string; kid?: string; n?: string; e?: string; alg?: string; use?: string }

/** JWKS önbelleği: 1 saat; bilinmeyen kid gelirse en çok dakikada bir yeniden çekilir. */
class JwksCache {
  readonly #uri: string;
  readonly #timeoutMs: number;
  #keys = new Map<string, KeyObject>();
  #fetchedAt = 0;
  #pending: Promise<void> | null = null;
  constructor(uri: string, timeoutMs: number) {
    this.#uri = uri;
    this.#timeoutMs = timeoutMs;
  }

  async #refresh(): Promise<void> {
    const response = await fetch(this.#uri, { redirect: 'error', signal: AbortSignal.timeout(this.#timeoutMs), headers: { accept: 'application/json' } });
    if (!response.ok) throw new Error(`jwks ${response.status}`);
    const body = (await response.json()) as { keys?: Jwk[] };
    const keys = new Map<string, KeyObject>();
    for (const jwk of body.keys ?? []) {
      if (jwk.kty !== 'RSA' || !jwk.kid || !jwk.n || !jwk.e || (jwk.alg && jwk.alg !== 'RS256') || (jwk.use && jwk.use !== 'sig')) continue;
      keys.set(jwk.kid, createPublicKey({ key: { kty: 'RSA', n: jwk.n, e: jwk.e }, format: 'jwk' }));
    }
    this.#keys = keys;
    this.#fetchedAt = Date.now();
  }

  async key(kid: string): Promise<KeyObject | undefined> {
    const age = Date.now() - this.#fetchedAt;
    if (age > 3600_000 || (!this.#keys.has(kid) && age > 60_000)) {
      this.#pending ??= this.#refresh().finally(() => { this.#pending = null; });
      await this.#pending;
    }
    return this.#keys.get(kid);
  }
}

export interface GoogleClaims {
  sub: string;
  email?: unknown;
  email_verified?: unknown;
  name?: unknown;
  [claim: string]: unknown;
}

function decodePart(part: string): Record<string, unknown> | null {
  try {
    const value = JSON.parse(Buffer.from(part, 'base64url').toString('utf8'));
    return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
  } catch {
    return null;
  }
}

/**
 * id_token'ı doğrular; geçersizse null. RS256 dışı (none dahil) reddedilir; iss listede, aud tam olarak istemci
 * (dizi ise içerir ve azp istemci), azp varsa istemci, exp gelecekte, iat en çok 1 saat önce ve en çok 5 dk
 * ileride, nonce bu akışın nonce'u, sub 1–255 yazdırılabilir ASCII.
 */
export async function verifyIdToken(token: string, options: {
  clientId: string; issuers: readonly string[]; nonce: string; keyFor(kid: string): Promise<KeyObject | undefined>;
  /** Mobil (K157): azp zorunlu ve bu listede; aud yine web istemcisi. Verilmezse web kuralı (azp yok ya da istemci). */
  authorizedParties?: readonly string[];
}): Promise<GoogleClaims | null> {
  if (typeof token !== 'string' || token.length > 8192) return null;
  const parts = token.split('.');
  if (parts.length !== 3 || !parts[2]) return null;
  const header = decodePart(parts[0]!);
  const claims = decodePart(parts[1]!);
  if (!header || !claims || header.alg !== 'RS256' || typeof header.kid !== 'string') return null;
  if (header.crit !== undefined) return null;
  let key: KeyObject | undefined;
  try {
    key = await options.keyFor(header.kid);
  } catch {
    return null;
  }
  if (!key) return null;
  const ok = verifySignature('RSA-SHA256', Buffer.from(`${parts[0]}.${parts[1]}`), key, Buffer.from(parts[2], 'base64url'));
  if (!ok) return null;
  const now = Math.floor(Date.now() / 1000);
  const { iss, aud, azp, exp, iat, nonce, sub } = claims;
  if (typeof iss !== 'string' || !options.issuers.includes(iss)) return null;
  if (options.authorizedParties) {
    if (typeof azp !== 'string' || !options.authorizedParties.includes(azp)) return null;
    if (Array.isArray(aud) ? !aud.includes(options.clientId) : aud !== options.clientId) return null;
  } else {
    if (Array.isArray(aud) ? !(aud.includes(options.clientId) && azp === options.clientId) : aud !== options.clientId) return null;
    if (azp !== undefined && azp !== options.clientId) return null;
  }
  if (typeof exp !== 'number' || exp <= now) return null;
  if (typeof iat !== 'number' || iat > now + 300 || now - iat > 3600) return null;
  if (typeof nonce !== 'string' || nonce.length === 0 || nonce !== options.nonce) return null;
  if (typeof sub !== 'string' || !/^[\x21-\x7e]{1,255}$/.test(sub)) return null;
  return claims as GoogleClaims;
}

/** Görünen ad: e-posta kurallarıyla (K53) temizlenir — tek satır, en çok 200 karakter, bağlantıya dönüşmez. */
export function cleanName(value: unknown, email: string): string {
  let name = typeof value === 'string' ? neutralizeUserText(value, 200) : '';
  const chars = [...name];
  if (chars.length > 201) name = `${chars.slice(0, 200).join('').trimEnd()}…`;
  if (!name) name = neutralizeUserText(email.split('@')[0] ?? '', 64);
  return name;
}

export interface GoogleUserInfoHook {
  /** Doğrulanmış id_token'daki e-posta (denetim kaydı için; istek bağlamına yazılır). */
  (claims: GoogleClaims): void;
}

/** Mobil giriş (K157): sunucunun verdiği nonce'u tüketir; yalnız var, süresi geçmemiş ve ilk kullanımsa true. */
export type ConsumeNonce = (nonce: string) => Promise<boolean>;

/** Doğrulanmış taleplerden Better Auth kullanıcı bilgisi; e-posta yoksa null. */
function userInfoFrom(claims: GoogleClaims, onUserInfo?: GoogleUserInfoHook) {
  if (typeof claims.email !== 'string' || claims.email.length === 0 || claims.email.length > 320) return null;
  onUserInfo?.(claims);
  // Yalnız `true` (boolean) veya Google'ın eski "true" dizesi doğrulanmış sayılır.
  const emailVerified = claims.email_verified === true || claims.email_verified === 'true';
  return {
    user: {
      id: claims.sub,
      name: cleanName(claims.name, claims.email),
      email: claims.email,
      emailVerified,
      // Profil fotoğrafı adresi saklanmaz (K87).
      image: undefined,
    },
    // Hesap anahtarı (sub) ve denetim için en az veri.
    data: { sub: claims.sub, email: claims.email, email_verified: emailVerified },
  };
}

/**
 * Better Auth sosyal sağlayıcısı (kimliği `google`, geri dönüş `/api/auth/callback/google`). Belirteç yenileme yok.
 * id_token ile doğrudan giriş yalnız mobil içindir ve yalnız Android istemcisi yapılandırılmışsa vardır (K157):
 * aud web istemcisi, azp Android istemcisi, nonce sunucunun verdiği tek kullanımlık değer (`consumeNonce`).
 * Hangi isteğin bu yolu kullanabileceğini app.ts belirler (yalnız yerel istemci).
 */
export function googleProvider(config: GoogleSignInConfig, onUserInfo?: GoogleUserInfoHook, consumeNonce?: ConsumeNonce) {
  const endpoints = config.endpoints ?? GOOGLE_ENDPOINTS;
  const timeoutMs = config.httpTimeoutMs ?? 10_000;
  const jwks = new JwksCache(endpoints.jwksUri, timeoutMs);
  const android = config.androidClientIds ?? [];
  /** Az önce doğrulanmış id_token'ların talepleri: getUserInfoFromIdToken yalnız bunları okur (bir kez). */
  const verified = new Map<string, { claims: GoogleClaims; at: number }>();
  const nativeOptions = android.length && consumeNonce ? {
    async verifyIdToken(token: string, nonce?: string) {
      if (typeof token !== 'string' || typeof nonce !== 'string' || !NATIVE_NONCE.test(nonce)) return false;
      const claims = await verifyIdToken(token, {
        clientId: config.clientId, issuers: endpoints.issuers, nonce, authorizedParties: android, keyFor: (kid) => jwks.key(kid),
      });
      // Nonce yalnız imzası ve talepleri doğru belirteçle tüketilir: sahte istek nonce'u yakamaz.
      if (!claims || !(await consumeNonce(nonce))) return false;
      const now = Date.now();
      for (const [k, v] of verified) if (now - v.at > 60_000) verified.delete(k);
      verified.set(token, { claims, at: now });
      return true;
    },
  } : {};
  const options = { clientId: config.clientId, clientSecret: config.clientSecret, ...nativeOptions };
  return {
    id: 'google' as const,
    name: 'Google',
    options,
    requiresIdTokenNonce: true,
    accountSubject: ({ profile }: { profile: Record<string, unknown> }) => profile.sub as string,
    async createAuthorizationURL(data: { state: string; codeVerifier: string; redirectURI: string; idTokenNonce?: string }) {
      if (!data.codeVerifier || !data.idTokenNonce) throw new Error('PKCE and nonce are required');
      // Kapsam ve parametreler sabit: istemcinin gönderdiği scopes/additionalParams/loginHint kullanılmaz.
      return createAuthorizationURL({
        id: 'google',
        options,
        authorizationEndpoint: endpoints.authorizationEndpoint,
        scopes: [...GOOGLE_SCOPES],
        state: data.state,
        codeVerifier: data.codeVerifier,
        redirectURI: data.redirectURI,
        nonce: data.idTokenNonce,
        prompt: 'select_account',
      });
    },
    async validateAuthorizationCode(data: { code: string; codeVerifier?: string; redirectURI: string }) {
      if (!data.codeVerifier) throw new Error('PKCE is required');
      return withTimeout(validateAuthorizationCode({
        code: data.code, codeVerifier: data.codeVerifier, redirectURI: data.redirectURI, options, tokenEndpoint: endpoints.tokenEndpoint,
      }), timeoutMs, 'token exchange');
    },
    async getUserInfo(tokens: { idToken?: string; expectedIdTokenNonce?: string }) {
      if (!tokens.idToken || !tokens.expectedIdTokenNonce) return null;
      const claims = await verifyIdToken(tokens.idToken, {
        clientId: config.clientId, issuers: endpoints.issuers, nonce: tokens.expectedIdTokenNonce, keyFor: (kid) => jwks.key(kid),
      });
      return claims ? userInfoFrom(claims, onUserInfo) : null;
    },
    /** Mobil yol: yalnız aynı istekte `verifyIdToken`'dan geçmiş belirtecin talepleri (yeniden çözülmez). */
    async getUserInfoFromIdToken(token: string) {
      const entry = verified.get(token);
      verified.delete(token);
      return entry ? userInfoFrom(entry.claims, onUserInfo) : null;
    },
  };
}

export type GoogleProvider = ReturnType<typeof googleProvider>;
