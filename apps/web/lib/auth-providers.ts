// Sunucu tarafı: API'ye hangi giriş yöntemlerinin açık olduğunu sorar (GET /v1/auth/providers, oturumsuz; K86).
// API'ye ulaşılamazsa Google kapalı sayılır: düğme görünmez, yasal metin Google bölümünü göstermez.
import type { Providers } from './site/providers.ts';

const apiOrigin = process.env.ACCRORA_API_ORIGIN ?? 'http://127.0.0.1:8061';

export async function authProviders(): Promise<Providers> {
  try {
    const r = await fetch(`${apiOrigin}/v1/auth/providers`, { cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(2000) });
    if (!r.ok) return { google: false };
    const body = (await r.json()) as { google?: unknown };
    return { google: body.google === true };
  } catch {
    return { google: false };
  }
}
