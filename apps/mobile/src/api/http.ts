// Yerel istemcinin ağ katmanı (K153). React Native'e bağlı değildir: API testleri de bu kodu kullanır (bu yüzden
// api-client göreli yoldan alınır: API test koşusu mobil bağımlılıklarını kurmaz).
import { ApiError, createClient } from '../../../../packages/api-client/src/index.ts';

export const NATIVE_CLIENT = 'android';
export const REQUEST_TIMEOUT_MS = 30_000;

export interface TokenStore {
  get(): string | null;
  set(token: string): void;
}

export interface HttpOptions {
  baseUrl: string;
  tokens: TokenStore;
  /** Sunucu oturumu tanımadığında (401) bir kez çağrılır. */
  onUnauthorized: () => void;
  fetch?: typeof fetch;
  userAgent?: string;
  timeoutMs?: number;
}

/** Her isteğe istemci başlığını ve belirteci ekler; çerez kullanmaz, süre sınırı koyar. */
export function createNativeFetch(options: HttpOptions): typeof fetch {
  const base = options.fetch ?? fetch;
  return async (input, init = {}) => {
    const headers: Record<string, string> = { ...(init.headers as Record<string, string> | undefined) };
    headers['x-accrora-client'] = NATIVE_CLIENT;
    if (options.userAgent) headers['user-agent'] = options.userAgent;
    const token = options.tokens.get();
    if (token) headers.authorization = `Bearer ${token}`;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? REQUEST_TIMEOUT_MS);
    init.signal?.addEventListener('abort', () => controller.abort());
    let response: Response;
    try {
      response = await base(input, { ...init, headers, credentials: 'omit', signal: controller.signal });
    } catch {
      throw new ApiError(0, 'network', 'the server cannot be reached');
    } finally {
      clearTimeout(timer);
    }
    const renewed = response.headers.get('set-auth-token');
    // Yanıt, istek yolda iken kapanan/değişen bir oturuma aitse belirteç yazılmaz.
    if (renewed && options.tokens.get() === token) options.tokens.set(renewed);
    if (response.status === 401 && token && options.tokens.get() === token) options.onUnauthorized();
    return response;
  };
}

export type SignInResult = { kind: 'signed-in' } | { kind: 'two-factor'; challenge: string };

/** Better Auth uç noktaları (yalnız yerel istemciye açık olanlar). */
export function createAuthApi(options: HttpOptions) {
  const doFetch = createNativeFetch(options);

  async function post(path: string, body: unknown, extra: Record<string, string> = {}, locale?: string) {
    const headers: Record<string, string> = { accept: 'application/json', 'content-type': 'application/json', ...extra };
    if (locale) headers['accept-language'] = locale;
    const response = await doFetch(`${options.baseUrl}/auth${path}`, { method: 'POST', headers, body: JSON.stringify(body) });
    const text = await response.text();
    let json: Record<string, unknown> = {};
    try {
      json = text ? JSON.parse(text) as Record<string, unknown> : {};
    } catch {
      throw new ApiError(response.status, 'invalid_response', 'response is not JSON');
    }
    if (!response.ok) {
      const error = (json.error ?? json) as { code?: string; message?: string };
      throw new ApiError(response.status, String(error.code ?? 'http_error'), String(error.message ?? `HTTP ${response.status}`));
    }
    return { response, json };
  }

  function requireToken(response: Response) {
    const token = response.headers.get('set-auth-token');
    if (!token) throw new ApiError(response.status, 'invalid_response', 'no session token');
    options.tokens.set(token);
  }

  /** Giriş yanıtı: ya ikinci adım durumu ya da oturum belirteci. */
  function signInResult(response: Response, json: Record<string, unknown>): SignInResult {
    if (json.twoFactorRedirect === true) {
      const challenge = response.headers.get('x-accrora-2fa');
      if (!challenge) throw new ApiError(response.status, 'invalid_response', 'no two-factor challenge');
      return { kind: 'two-factor', challenge };
    }
    requireToken(response);
    return { kind: 'signed-in' };
  }

  return {
    async signIn(email: string, password: string): Promise<SignInResult> {
      const { response, json } = await post('/sign-in/email', { email, password });
      return signInResult(response, json);
    },
    /** Sunucu mobilde Google ile girişe açık mı (K209)? Ulaşılamazsa false: düğme gösterilmez. */
    async googleAvailable(): Promise<boolean> {
      try {
        const response = await doFetch(`${options.baseUrl}/v1/auth/providers`, { headers: { accept: 'application/json' } });
        if (!response.ok) return false;
        return ((await response.json()) as { googleNative?: unknown }).googleNative === true;
      } catch {
        return false;
      }
    },
    /** Tek kullanımlık nonce ve Credential Manager'a verilecek sunucu (web) istemci kimliği. */
    async googleNonce(): Promise<{ nonce: string; clientId: string }> {
      const { response, json } = await post('/google/nonce', {});
      if (typeof json.nonce !== 'string' || typeof json.clientId !== 'string') throw new ApiError(response.status, 'invalid_response', 'no nonce');
      return { nonce: json.nonce, clientId: json.clientId };
    },
    async signInWithGoogle(idToken: string, nonce: string): Promise<SignInResult> {
      const { response, json } = await post('/sign-in/social', { provider: 'google', idToken: { token: idToken, nonce } });
      return signInResult(response, json);
    },
    async verifySecondFactor(challenge: string, code: string, backup: boolean): Promise<void> {
      const { response } = await post(backup ? '/two-factor/verify-backup-code' : '/two-factor/verify-totp', { code }, { 'x-accrora-2fa': challenge });
      requireToken(response);
    },
    async signUp(name: string, email: string, password: string, locale: string): Promise<void> {
      await post('/sign-up/email', { name, email, password }, {}, locale);
    },
    async resendVerification(email: string, locale: string): Promise<void> {
      await post('/send-verification-email', { email }, {}, locale);
    },
    async requestPasswordReset(email: string, locale: string): Promise<void> {
      await post('/request-password-reset', { email }, {}, locale);
    },
    async changePassword(currentPassword: string, newPassword: string): Promise<void> {
      const { response } = await post('/change-password', { currentPassword, newPassword, revokeOtherSessions: true });
      const token = response.headers.get('set-auth-token');
      if (token) options.tokens.set(token);
    },
    async signOut(): Promise<void> {
      await post('/sign-out', {});
    },
  };
}

export function createApi(options: HttpOptions) {
  return {
    client: createClient({ baseUrl: options.baseUrl, fetch: createNativeFetch(options) }),
    auth: createAuthApi(options),
    fetch: createNativeFetch(options),
  };
}

export type Api = ReturnType<typeof createApi>;
export { ApiError };
