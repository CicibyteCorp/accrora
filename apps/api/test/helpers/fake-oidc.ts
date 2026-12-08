// Sahte OpenID Connect sağlayıcısı (Google yerine): yalnız 127.0.0.1'de dinler, gerçek Google'a hiçbir istek
// gitmez. Keşif (/.well-known/openid-configuration), JWKS, yetkilendirme, belirteç ve userinfo uçları vardır.
// id_token RS256 ile bu sürecin ürettiği test anahtarıyla imzalanır. Yetkilendirme isteği gerçek Google gibi
// istemci kimliği, yönlendirme adresi ve PKCE (S256) ister; kod tek kullanımlıktır ve code_verifier denetlenir.
// API testleri (test/google-signin.test.ts) ve uçtan uca koşu (scripts/e2e/fake-oidc.mjs) bunu kullanır.
import { createHash, createSign, generateKeyPairSync, randomBytes, type KeyObject } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

export const FAKE_CLIENT_ID = 'accrora-test-client.apps.googleusercontent.com';
export const FAKE_CLIENT_SECRET = 'fake-client-secret-for-tests-only';

export interface FakeIdentity {
  sub: string;
  email: string;
  email_verified?: boolean | string;
  name?: string;
  picture?: string;
  /** Kullanıcı onay ekranında "iptal" der: yönlendirme `error=access_denied` taşır. */
  cancel?: boolean;
  /** id_token'ı bozmak için (sahte imza, yanlış alıcı/yayıncı, süresi geçmiş, yanlış nonce). */
  tamper?: 'signature' | 'audience' | 'issuer' | 'expired' | 'nonce' | 'alg-none';
  /** Belirteç ucu bu kadar bekleyip yanıt verir (askıda kalan sağlayıcı benzetimi). */
  tokenDelayMs?: number;
  /** id_token'a eklenecek ek talepler. */
  extra?: Record<string, unknown>;
}

export interface AuthorizeRecord {
  params: Record<string, string>;
  keys: string[];
}

export interface TokenRecord {
  params: Record<string, string>;
  basicAuth: boolean;
}

interface IssuedCode {
  identity: FakeIdentity;
  challenge: string;
  redirectUri: string;
  nonce: string | undefined;
  offline: boolean;
  used: boolean;
}

export interface FakeOidc {
  issuer: string;
  port: number;
  /** Sonraki yetkilendirmede kullanılacak kimlik (sıra boşsa varsayılan kimlik). */
  next(identity: FakeIdentity): void;
  authorizeRequests: AuthorizeRecord[];
  tokenRequests: TokenRecord[];
  /** Belirteç ucuna gelen istek sayısı (çift kod kullanımı denetimi için). */
  tokenCalls(): number;
  /**
   * Android Credential Manager'ın verdiği türde id_token (K157): alıcı (aud) sunucu (web) istemcisi, yetkili taraf
   * (azp) Android istemcisi. Talepler `claims` ile değiştirilir; `wrongKey` başka bir anahtarla imzalar.
   */
  mintIdToken(claims: Record<string, unknown>, options?: { wrongKey?: boolean; alg?: string }): string;
  close(): Promise<void>;
}

/** Testlerdeki Android OAuth istemcisi (yetkili taraf). */
export const FAKE_ANDROID_CLIENT_ID = 'accrora-test-android.apps.googleusercontent.com';

const b64url = (b: Buffer | string) => Buffer.from(b).toString('base64url');

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function json(res: ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
  res.end(JSON.stringify(body));
}

function sign(payload: Record<string, unknown>, key: KeyObject, kid: string, alg = 'RS256'): string {
  const header = b64url(JSON.stringify({ alg, kid, typ: 'JWT' }));
  const body = b64url(JSON.stringify(payload));
  if (alg === 'none') return `${header}.${body}.`;
  const signer = createSign('RSA-SHA256');
  signer.update(`${header}.${body}`);
  return `${header}.${body}.${b64url(signer.sign(key))}`;
}

export async function startFakeOidc(options: { port?: number; clientId?: string; clientSecret?: string } = {}): Promise<FakeOidc> {
  const clientId = options.clientId ?? FAKE_CLIENT_ID;
  const clientSecret = options.clientSecret ?? FAKE_CLIENT_SECRET;
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const other = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const kid = `test-${randomBytes(4).toString('hex')}`;
  const jwk = { ...(publicKey.export({ format: 'jwk' }) as Record<string, unknown>), kid, alg: 'RS256', use: 'sig' };
  const queue: FakeIdentity[] = [];
  const codes = new Map<string, IssuedCode>();
  const accessTokens = new Map<string, FakeIdentity>();
  const authorizeRequests: AuthorizeRecord[] = [];
  const tokenRequests: TokenRecord[] = [];
  let tokenCalls = 0;
  let issuer = '';

  const server: Server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? '/', issuer || 'http://127.0.0.1');
      if (req.method === 'GET' && url.pathname === '/.well-known/openid-configuration') {
        return json(res, 200, {
          issuer,
          authorization_endpoint: `${issuer}/authorize`,
          token_endpoint: `${issuer}/token`,
          userinfo_endpoint: `${issuer}/userinfo`,
          jwks_uri: `${issuer}/jwks`,
          response_types_supported: ['code'],
          subject_types_supported: ['public'],
          id_token_signing_alg_values_supported: ['RS256'],
          scopes_supported: ['openid', 'email', 'profile'],
          code_challenge_methods_supported: ['S256'],
        });
      }
      if (req.method === 'GET' && url.pathname === '/jwks') return json(res, 200, { keys: [jwk] });
      // Uçtan uca testin denetim ucu: sonraki kimliği kuyruğa ekler.
      if (req.method === 'POST' && url.pathname === '/__next') {
        queue.push(JSON.parse(await readBody(req)) as FakeIdentity);
        return json(res, 200, { ok: true });
      }
      if (req.method === 'GET' && url.pathname === '/authorize') {
        const params = Object.fromEntries(url.searchParams);
        authorizeRequests.push({ params, keys: [...url.searchParams.keys()] });
        const redirectUri = params.redirect_uri ?? '';
        if (params.client_id !== clientId || params.response_type !== 'code' || !redirectUri) {
          return json(res, 400, { error: 'invalid_request' });
        }
        if (params.code_challenge_method !== 'S256' || !params.code_challenge) return json(res, 400, { error: 'invalid_request', error_description: 'pkce required' });
        const identity = queue.shift() ?? { sub: '100000000000000000001', email: 'default@gmail.test', email_verified: true, name: 'Default User' };
        const back = new URL(redirectUri);
        if (identity.cancel) {
          back.searchParams.set('error', 'access_denied');
        } else {
          const code = `4/${randomBytes(24).toString('base64url')}`;
          codes.set(code, {
            identity, challenge: params.code_challenge, redirectUri, nonce: params.nonce,
            offline: params.access_type === 'offline', used: false,
          });
          back.searchParams.set('code', code);
          back.searchParams.set('scope', params.scope ?? '');
          back.searchParams.set('authuser', '0');
          back.searchParams.set('prompt', 'none');
        }
        if (params.state !== undefined) back.searchParams.set('state', params.state);
        res.writeHead(302, { location: back.toString(), 'cache-control': 'no-store' });
        return res.end();
      }
      if (req.method === 'POST' && url.pathname === '/token') {
        tokenCalls++;
        const params = Object.fromEntries(new URLSearchParams(await readBody(req)));
        const auth = req.headers.authorization;
        let id = params.client_id;
        let secret = params.client_secret;
        if (auth?.startsWith('Basic ')) {
          const [u, p] = Buffer.from(auth.slice(6), 'base64').toString('utf8').split(':');
          id = decodeURIComponent(u ?? '');
          secret = decodeURIComponent(p ?? '');
        }
        tokenRequests.push({ params, basicAuth: !!auth?.startsWith('Basic ') });
        if (id !== clientId || secret !== clientSecret) return json(res, 401, { error: 'invalid_client' });
        if (params.grant_type !== 'authorization_code') return json(res, 400, { error: 'unsupported_grant_type' });
        const issued = codes.get(params.code ?? '');
        // Kod tek kullanımlık (Google gibi); ikinci kullanım invalid_grant.
        if (!issued || issued.used) return json(res, 400, { error: 'invalid_grant' });
        issued.used = true;
        if (issued.redirectUri !== params.redirect_uri) return json(res, 400, { error: 'invalid_grant', error_description: 'redirect_uri' });
        const verifier = params.code_verifier ?? '';
        if (createHash('sha256').update(verifier).digest('base64url') !== issued.challenge) {
          return json(res, 400, { error: 'invalid_grant', error_description: 'code_verifier' });
        }
        const idn = issued.identity;
        if (idn.tokenDelayMs) await new Promise((r) => setTimeout(r, idn.tokenDelayMs));
        const now = Math.floor(Date.now() / 1000);
        const claims: Record<string, unknown> = {
          iss: idn.tamper === 'issuer' ? 'https://evil.example' : issuer,
          aud: idn.tamper === 'audience' ? 'someone-else.apps.googleusercontent.com' : clientId,
          azp: clientId,
          sub: idn.sub,
          email: idn.email,
          email_verified: idn.email_verified ?? true,
          iat: idn.tamper === 'expired' ? now - 7200 : now,
          exp: idn.tamper === 'expired' ? now - 3600 : now + 3600,
          ...(idn.name !== undefined ? { name: idn.name } : {}),
          ...(idn.picture !== undefined ? { picture: idn.picture } : {}),
          ...(issued.nonce !== undefined ? { nonce: idn.tamper === 'nonce' ? 'not-the-nonce' : issued.nonce } : {}),
          ...idn.extra,
        };
        const key = idn.tamper === 'signature' ? other.privateKey : privateKey;
        const idToken = sign(claims, key, kid, idn.tamper === 'alg-none' ? 'none' : 'RS256');
        const accessToken = `ya29.${randomBytes(24).toString('base64url')}`;
        accessTokens.set(accessToken, idn);
        return json(res, 200, {
          access_token: accessToken,
          expires_in: 3599,
          token_type: 'Bearer',
          scope: 'openid https://www.googleapis.com/auth/userinfo.email https://www.googleapis.com/auth/userinfo.profile',
          id_token: idToken,
          ...(issued.offline ? { refresh_token: `1//${randomBytes(24).toString('base64url')}` } : {}),
        });
      }
      if (req.method === 'GET' && url.pathname === '/userinfo') {
        const token = (req.headers.authorization ?? '').replace(/^Bearer /, '');
        const idn = accessTokens.get(token);
        if (!idn) return json(res, 401, { error: 'invalid_token' });
        return json(res, 200, { sub: idn.sub, email: idn.email, email_verified: idn.email_verified ?? true, name: idn.name });
      }
      json(res, 404, { error: 'not_found' });
    } catch {
      json(res, 500, { error: 'server_error' });
    }
  });
  await new Promise<void>((resolve) => server.listen(options.port ?? 0, '127.0.0.1', resolve));
  const port = (server.address() as AddressInfo).port;
  issuer = `http://127.0.0.1:${port}`;
  return {
    issuer,
    port,
    next: (identity) => { queue.push(identity); },
    authorizeRequests,
    tokenRequests,
    tokenCalls: () => tokenCalls,
    mintIdToken(claims, opts = {}) {
      const now = Math.floor(Date.now() / 1000);
      const payload = { iss: issuer, aud: clientId, azp: FAKE_ANDROID_CLIENT_ID, iat: now, exp: now + 3600, email_verified: true, ...claims };
      return sign(payload, opts.wrongKey ? other.privateKey : privateKey, kid, opts.alg ?? 'RS256');
    },
    close: () => new Promise<void>((resolve) => { server.closeAllConnections(); server.close(() => resolve()); }),
  };
}

/** Sahte sağlayıcının uç noktaları (uygulamanın `google.endpoints` seçeneği için). */
export function fakeEndpoints(fake: FakeOidc) {
  return {
    issuers: [fake.issuer],
    authorizationEndpoint: `${fake.issuer}/authorize`,
    tokenEndpoint: `${fake.issuer}/token`,
    jwksUri: `${fake.issuer}/jwks`,
  };
}
