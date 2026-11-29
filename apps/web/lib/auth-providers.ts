// Sunucu tarafı: API'ye hangi giriş yöntemlerinin açık olduğunu sorar (GET /v1/auth/providers, oturumsuz; K86).
// API'ye ulaşılamazsa ve elde iyi bir değer yoksa Google kapalı sayılır: düğme görünmez, yasal metin Google bölümünü
// göstermez. Yanıt web sürecinde kısa süre (60 sn) saklanır; API 429 veya hata verirse son iyi değer kullanılır, böylece
// yük altında düğme kaybolmaz (K98). Başarısız sorgu her çizimde değil, kısa bir bekleme sonra yinelenir.
import type { Providers } from './site/providers.ts';

const apiOrigin = process.env.ACCRORA_API_ORIGIN ?? 'http://127.0.0.1:8061';

export interface ProviderLookupOptions {
  fetchFn?: typeof fetch;
  now?: () => number;
  /** İyi yanıtın geçerlilik süresi. */
  ttlMs?: number;
  /** Başarısız sorgudan sonra yeniden sormadan önce beklenecek süre. */
  retryMs?: number;
  origin?: string;
}

export function createProviderLookup({
  fetchFn = fetch, now = Date.now, ttlMs = 60_000, retryMs = 5_000, origin = apiOrigin,
}: ProviderLookupOptions = {}): () => Promise<Providers> {
  let good: { value: Providers; at: number } | null = null;
  let failedAt = -Infinity;
  let inFlight: Promise<Providers> | null = null;

  async function ask(): Promise<Providers | null> {
    try {
      const r = await fetchFn(`${origin}/v1/auth/providers`, { cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(2000) });
      if (!r.ok) return null;
      const body = (await r.json()) as { google?: unknown };
      return { google: body.google === true };
    } catch {
      return null;
    }
  }

  return async function lookup(): Promise<Providers> {
    const t = now();
    if (good && t - good.at <= ttlMs) return good.value;
    // Hiç iyi yanıt yoksa kapalı: { google: false }.
    const fallback = (): Providers => good?.value ?? { google: false };
    if (t - failedAt < retryMs) return fallback();
    if (!inFlight) {
      inFlight = ask().then((value) => {
        if (value) good = { value, at: now() };
        else failedAt = now();
        return value ?? fallback();
      }).finally(() => { inFlight = null; });
    }
    return inFlight;
  };
}

const lookup = createProviderLookup();

export async function authProviders(): Promise<Providers> {
  return lookup();
}
