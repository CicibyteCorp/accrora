// Tanıtım sitesinin dizinleme kuralları (DECISIONS K82). Yalnız üretim kökü (PUBLIC_WEB_URL tam olarak
// https://accrora.cicibyte.com) dizinlenir; hazırlık, geliştirme ve test her zaman noindex kalır ve robots.txt her
// şeyi yasaklar. Üretimde de yalnız tanıtım sayfaları dizinlenir; uygulama ekranları `noindex` alır.
import { locales, type Locale } from '@accrora/i18n';
import { guideIds, isGuideId, type GuideId } from '../guides/ids.ts';

export const PRODUCTION_ORIGIN = 'https://accrora.cicibyte.com';
export const DEFAULT_ORIGIN = 'http://127.0.0.1:8060';

/** Tanıtım sayfaları ('' = ana sayfa). Sıra: menü, site haritası. */
export const marketingSlugs = ['', 'features', 'about', 'contact', 'privacy', 'terms', 'cookies', 'account-deletion'] as const;
export type MarketingSlug = (typeof marketingSlugs)[number];
/** Alt bilgideki yasal bağlantılar. */
export const legalLinks = ['privacy', 'terms', 'cookies'] as const;

function normalize(url: string | undefined): string {
  return (url ?? '').trim().replace(/\/+$/, '');
}

/** Sayfa bağlantılarında kullanılan kök (PUBLIC_WEB_URL, yoksa yerel). */
export function siteOrigin(publicWebUrl: string | undefined): string {
  return normalize(publicWebUrl) || DEFAULT_ORIGIN;
}

export function isIndexable(publicWebUrl: string | undefined): boolean {
  return normalize(publicWebUrl) === PRODUCTION_ORIGIN;
}

export function marketingPath(locale: Locale, slug: MarketingSlug): string {
  return slug ? `/${locale}/${slug}` : `/${locale}`;
}

/** Rehber dizini (id null) veya bir rehber (K143). */
export function guidePath(locale: Locale, id: GuideId | null): string {
  return id ? `/${locale}/guides/${id}` : `/${locale}/guides`;
}

/** Muhasebeci ve mali müşavir rehberi (K159): herkese açık site sayfası; alt yolu yok. */
export function directoryPath(locale: Locale): string {
  return `/${locale}/directory`;
}

function isGuidePath(p: string): boolean {
  const m = /^\/([a-z]{2})\/guides(?:\/([^/]+))?$/.exec(p);
  return Boolean(m && (locales as readonly string[]).includes(m[1]!) && (m[2] === undefined || isGuideId(m[2])));
}

/** Dizinlenebilir herkese açık sayfa: tanıtım sayfaları ve var olan rehberler (bilinmeyen rehber yolu değil). */
export function isMarketingPath(pathname: string): boolean {
  const p = pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname;
  return locales.some((l) => marketingSlugs.some((s) => marketingPath(l, s) === p)) || isGuidePath(p)
    || locales.some((l) => directoryPath(l) === p);
}

/** X-Robots-Tag değeri; null = başlık yok (dizinlenebilir). */
export function robotsTag(pathname: string, indexable: boolean): string | null {
  if (!indexable) return 'noindex, nofollow';
  return isMarketingPath(pathname) ? null : 'noindex';
}

export interface RobotsRules {
  rules: { userAgent: string; allow?: string[]; disallow: string[] };
  sitemap?: string;
}

export function robotsRules(publicWebUrl: string | undefined): RobotsRules {
  if (!isIndexable(publicWebUrl)) return { rules: { userAgent: '*', allow: [], disallow: ['/'] } };
  const allow = ['/_next/static/'];
  for (const l of locales) for (const s of marketingSlugs) allow.push(s ? marketingPath(l, s) : `/${l}$`);
  // Rehberler (K143): dizin ve her rehber açıkça listelenir; bilinmeyen rehber yolu 404 ve noindex döner.
  for (const l of locales) for (const id of [null, ...guideIds]) allow.push(guidePath(l, id));
  // Rehber (dizin) sayfası (K159); girişler tarayıcıda yüklenir, sayfa kabuğu dizinlenir.
  for (const l of locales) allow.push(directoryPath(l));
  return { rules: { userAgent: '*', allow, disallow: ['/'] }, sitemap: `${PRODUCTION_ORIGIN}/sitemap.xml` };
}

export interface Alternates {
  canonical: string;
  languages: Record<Locale | 'x-default', string>;
}

export function pageAlternates(publicWebUrl: string | undefined, locale: Locale, slug: MarketingSlug): Alternates {
  const origin = siteOrigin(publicWebUrl);
  return {
    canonical: origin + marketingPath(locale, slug),
    languages: {
      tr: origin + marketingPath('tr', slug),
      en: origin + marketingPath('en', slug),
      'x-default': origin + marketingPath('tr', slug),
    },
  };
}

export function guideAlternates(publicWebUrl: string | undefined, locale: Locale, id: GuideId | null): Alternates {
  const origin = siteOrigin(publicWebUrl);
  return {
    canonical: origin + guidePath(locale, id),
    languages: { tr: origin + guidePath('tr', id), en: origin + guidePath('en', id), 'x-default': origin + guidePath('tr', id) },
  };
}

export function sitemapEntries(publicWebUrl: string | undefined): { url: string; alternates: { languages: Alternates['languages'] } }[] {
  const out = [];
  for (const l of locales) {
    for (const s of marketingSlugs) {
      const a = pageAlternates(publicWebUrl, l, s);
      out.push({ url: a.canonical, alternates: { languages: a.languages } });
    }
    for (const id of [null, ...guideIds]) {
      const a = guideAlternates(publicWebUrl, l, id);
      out.push({ url: a.canonical, alternates: { languages: a.languages } });
    }
    const origin = siteOrigin(publicWebUrl);
    out.push({ url: origin + directoryPath(l), alternates: { languages: { tr: origin + directoryPath('tr'), en: origin + directoryPath('en'), 'x-default': origin + directoryPath('tr') } } });
  }
  return out;
}
