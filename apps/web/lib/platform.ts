// Platform paneli için sunucu tarafı API istemcisi (DECISIONS K110–K112). Yalnız sunucu bileşenlerinden çağrılır:
// tarayıcının oturum çerezi ve tarayıcı adı (denetim kaydı için) API'ye iletilir, başka başlık iletilmez; yanıt
// önbelleğe alınmaz. API 404 veya hata verirse panel yok sayılır (sayfa 404, menüde bölüm yok). Yetki her zaman API'de
// denetlenir; burada yalnız görünüm kararı verilir.

const apiOrigin = process.env.ACCRORA_API_ORIGIN ?? 'http://127.0.0.1:8061';

/** "Uygun değil" nedenleri (API src/platform.ts PLATFORM_REASONS ile aynı sıra). */
export const PLATFORM_REASONS = ['email_not_verified', 'password_required', 'two_factor_disabled', 'session_not_two_factor'] as const;
export type PlatformReason = (typeof PLATFORM_REASONS)[number];

export interface PlatformAccess {
  eligible: boolean;
  reasons: PlatformReason[];
}

export interface PlatformOrganization {
  id: string;
  name: string;
  createdAt: string;
  memberCount: number;
  status: string;
}

export interface PlatformUser {
  id: string;
  name: string;
  email: string;
  emailVerified: boolean;
  twoFactorEnabled: boolean;
  signInMethods: ('password' | 'google')[];
  createdAt: string;
}

export interface PlatformPage<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
}

export interface PlatformHealth {
  api: 'ok';
  database: 'ok';
  migrations: { applied: number; expected: number; latest: string | null; upToDate: boolean };
  clamav: 'ok' | 'unreachable' | 'not_configured';
  mail: { configured: boolean };
  release: { version: string; commit: string | null };
}

/** Destek kuyruğu (K119): yalnız kullanıcının yazdıkları ve talep üst verisi; defter verisi yok. */
export interface PlatformSupportItem {
  id: string;
  number: number;
  type: string;
  title: string;
  status: string;
  ref: string | null;
  createdAt: string;
  updatedAt: string;
  userName: string;
  userEmail: string;
  organizationName: string | null;
  awaitingSupport: boolean;
}

export interface PlatformSupportTicket {
  id: string;
  number: number;
  type: string;
  title: string;
  status: string;
  ref: string | null;
  createdAt: string;
  updatedAt: string;
  context: { path?: string; locale?: string; appVersion?: string; userAgent?: string };
  user: { id: string; name: string; email: string };
  organization: { id: string; name: string } | null;
  transitions: string[];
  messages: { id: string; author: 'user' | 'support'; internal: boolean; body: string; authorName: string; createdAt: string }[];
  attachments: { id: string; name: string; contentType: string; size: number; createdAt: string }[];
  events: { kind: string; from: string | null; to: string | null; by: 'user' | 'support'; signature: string | null; createdAt: string }[];
}

/** Rehber profili ve kilit durumu (K164–K166). */
export interface PlatformDirectoryProfile {
  /** deleted: sahibi profili sildi (K168); profil alanları null, kilit ve hesap kalır. */
  id: string; deleted: boolean; kind: string | null; displayName: string | null; country: string | null; city: string | null; languages: string[];
  title: string | null; email: string | null; phone: string | null; website: string | null; published: boolean; publishedAt: string | null;
  updatedAt: string | null;
  locked: { at: string; reason: string; byName: string | null } | null;
  owner: { id: string; name: string; email: string };
}

export interface PlatformClientOptions {
  origin?: string;
  fetchFn?: typeof fetch;
}

/** Yalnız bu iki başlık iletilir: oturum çerezi (kimlik) ve tarayıcı adı (denetim kaydı). */
function forwarded(headers: Headers): Headers | null {
  const cookie = headers.get('cookie');
  if (!cookie) return null;
  const out = new Headers({ cookie });
  const ua = headers.get('user-agent');
  if (ua) out.set('user-agent', ua.slice(0, 500));
  return out;
}

export function createPlatformClient({ origin = apiOrigin, fetchFn = fetch }: PlatformClientOptions = {}) {
  async function get<T>(path: string, headers: Headers, query?: URLSearchParams): Promise<{ status: number; body: T | null }> {
    const h = forwarded(headers);
    if (!h) return { status: 404, body: null };
    try {
      const url = `${origin}${path}${query && [...query.keys()].length ? `?${query}` : ''}`;
      const r = await fetchFn(url, { headers: h, cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(5000) });
      if (!r.ok) return { status: r.status, body: null };
      return { status: r.status, body: (await r.json()) as T };
    } catch {
      return { status: 503, body: null };
    }
  }

  return {
    /** null: panel yok (kapalı, yönetici değil, oturum yok veya API'ye ulaşılamadı). */
    async access(headers: Headers): Promise<PlatformAccess | null> {
      const r = await get<{ eligible?: unknown; reasons?: unknown }>('/v1/platform/access', headers);
      if (r.status !== 200 || !r.body) return null;
      const reasons = Array.isArray(r.body.reasons)
        ? PLATFORM_REASONS.filter((x) => (r.body!.reasons as unknown[]).includes(x))
        : [];
      return { eligible: r.body.eligible === true && reasons.length === 0, reasons };
    },
    organizations: (headers: Headers, query: URLSearchParams) => get<PlatformPage<PlatformOrganization>>('/v1/platform/organizations', headers, query),
    users: (headers: Headers, query: URLSearchParams) => get<PlatformPage<PlatformUser>>('/v1/platform/users', headers, query),
    health: (headers: Headers) => get<PlatformHealth>('/v1/platform/health', headers),
    supportQueue: (headers: Headers, query: URLSearchParams) => get<PlatformPage<PlatformSupportItem>>('/v1/platform/support', headers, query),
    supportTicket: (headers: Headers, id: string) => get<PlatformSupportTicket>(`/v1/platform/support/${encodeURIComponent(id)}`, headers),
    directoryProfile: (headers: Headers, id: string) => get<PlatformDirectoryProfile>(`/v1/platform/directory/${encodeURIComponent(id)}`, headers),
  };
}

export const platform = createPlatformClient();

/** Arama ve sayfa sorgusu: yalnız bilinen, sınırlı değerler API'ye gider (geçersizse varsayılan). */
export function listQuery(params: Record<string, string | string[] | undefined>): { query: URLSearchParams; q: string; page: number } {
  const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? '';
  const q = one(params.q).trim().slice(0, 100);
  const pageText = one(params.page);
  const page = /^\d{1,4}$/.test(pageText) && Number(pageText) >= 1 && Number(pageText) <= 1000 ? Number(pageText) : 1;
  const query = new URLSearchParams();
  if (q) query.set('q', q);
  if (page > 1) query.set('page', String(page));
  return { query, q, page };
}

/** Kuyruk süzgeci: tür ve durum yalnız bilinen değerlerden, sayfa 1–1000 (geçersizse yok sayılır). */
export function supportQueueQuery(params: Record<string, string | string[] | undefined>, types: readonly string[], statuses: readonly string[]):
  { query: URLSearchParams; type: string; status: string; page: number } {
  const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? '';
  const type = types.includes(one(params.type)) ? one(params.type) : '';
  const status = statuses.includes(one(params.status)) ? one(params.status) : '';
  const pageText = one(params.page);
  const page = /^\d{1,4}$/.test(pageText) && Number(pageText) >= 1 && Number(pageText) <= 1000 ? Number(pageText) : 1;
  const query = new URLSearchParams();
  if (type) query.set('type', type);
  if (status) query.set('status', status);
  if (page > 1) query.set('page', String(page));
  return { query, type, status, page };
}
