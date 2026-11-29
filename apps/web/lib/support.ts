// Destek ve geri bildirim web yardımcıları (DECISIONS K120–K124).
// - Okunmamış yoklaması (sunucu tarafı, yerleşim): yalnız oturum çerezi ve tarayıcı adı iletilir, önbellek yok; hata,
//   401 veya anlamsız yanıt → rozet yok (null).
// - Yeni talep ön doldurma: tür ve kural referansı yalnız sıkı listelerden/desenden; geldiği sayfa yalnız güvenli
//   uygulama yoluysa. Kural referansı türü "düzeltme" yapar.
// - Talep gövdesi: yalnız tür, başlık, açıklama, sayfa yolu, dil, (yol bir organizasyondaysa) organizasyon kimliği ve
//   kural referansı. Defter verisi, tutar veya belge içeriği hiçbir zaman eklenmez.
import { isSupportContextPath, isSupportRef, isSupportType, type SupportType } from '@accrora/core';
import type { Locale } from '@accrora/i18n';
import { orgIdFromPath } from './app/nav.ts';

const apiOrigin = process.env.ACCRORA_API_ORIGIN ?? 'http://127.0.0.1:8061';

export interface SupportClientOptions {
  origin?: string;
  fetchFn?: typeof fetch;
}

export function createSupportClient({ origin = apiOrigin, fetchFn = fetch }: SupportClientOptions = {}) {
  return {
    /** Okunmamış talep sayısı; oturum yoksa, hata veya geçersiz yanıtta null (rozet gösterilmez). */
    async unread(headers: Headers): Promise<number | null> {
      const cookie = headers.get('cookie');
      if (!cookie) return null;
      const h = new Headers({ cookie });
      const ua = headers.get('user-agent');
      if (ua) h.set('user-agent', ua.slice(0, 500));
      try {
        const r = await fetchFn(`${origin}/v1/support/unread`, { headers: h, cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(3000) });
        if (!r.ok) return null;
        const body = (await r.json()) as { count?: unknown };
        return typeof body.count === 'number' && Number.isInteger(body.count) && body.count >= 0 && body.count < 1_000_000 ? body.count : null;
      } catch {
        return null;
      }
    },
  };
}

export const support = createSupportClient();

export interface NewTicketPrefill {
  type: SupportType;
  ref: string | null;
  from: string | null;
}

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

/** /support/new?type=…&ref=rule:…&from=/<dil>/… sorgusu. Geçersiz değerler yok sayılır. */
export function newTicketPrefill(params: Record<string, string | string[] | undefined>): NewTicketPrefill {
  const type = one(params.type);
  const ref = one(params.ref);
  const from = one(params.from);
  const validRef = isSupportRef(ref) ? ref : null;
  return {
    type: validRef ? 'correction' : isSupportType(type) ? type : 'bug',
    ref: validRef,
    from: isSupportContextPath(from) ? from : null,
  };
}

export interface SupportTicketInput {
  type: SupportType;
  title: string;
  description: string;
  from: string | null;
  locale: Locale;
  ref: string | null;
}

/** API'ye giden talep gövdesi (POST /v1/support/tickets); bağlam yalnız yol ve dil (sürüm ve tarayıcı sunucuda). */
export function supportTicketBody(input: SupportTicketInput): {
  type: SupportType; title: string; description: string; locale: Locale; path?: string; organizationId?: string; ref?: string;
} {
  const path = input.from && isSupportContextPath(input.from) ? input.from : null;
  const org = path ? orgIdFromPath(path) : null;
  return {
    type: input.type,
    title: input.title.trim(),
    description: input.description.trim(),
    locale: input.locale,
    ...(path ? { path } : {}),
    ...(org ? { organizationId: org } : {}),
    ...(input.ref && isSupportRef(input.ref) ? { ref: input.ref } : {}),
  };
}
