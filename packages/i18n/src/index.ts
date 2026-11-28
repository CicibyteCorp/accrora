import { en } from './messages/en.ts';
import { tr } from './messages/tr.ts';
import type { MessageKey, Messages } from './types.ts';

export type { MessageKey, Messages } from './types.ts';

export const locales = ['tr', 'en'] as const;
export type Locale = (typeof locales)[number];
export const defaultLocale: Locale = 'tr';

export const catalogs: Readonly<Record<Locale, Messages>> = { tr, en };

export function isLocale(value: unknown): value is Locale {
  return typeof value === 'string' && (locales as readonly string[]).includes(value);
}

/** Bir metni çevirir; {ad} yer tutucularını doldurur. Eksik değişken hata verir. */
export function t(locale: Locale, key: MessageKey, vars?: Readonly<Record<string, string | number>>): string {
  const template = catalogs[locale][key];
  return template.replace(/\{(\w+)\}/g, (_, name: string) => {
    const value = vars?.[name];
    if (value === undefined) throw new Error(`missing variable "${name}" for message "${key}"`);
    return String(value);
  });
}

/** Accept-Language başlığından desteklenen en iyi dili seçer. */
export function negotiateLocale(header: string | null | undefined): Locale {
  if (!header) return defaultLocale;
  const ranked = header
    .split(',')
    .map((part, index) => {
      const [tag = '', ...params] = part.trim().split(';');
      const q = params.map((p) => p.trim()).find((p) => p.startsWith('q='));
      const quality = q === undefined ? 1 : Number(q.slice(2));
      return { lang: tag.toLowerCase().split('-')[0] ?? '', quality: Number.isFinite(quality) ? quality : 0, index };
    })
    .filter((entry) => entry.quality > 0)
    .sort((a, b) => b.quality - a.quality || a.index - b.index);
  for (const entry of ranked) {
    if (isLocale(entry.lang)) return entry.lang;
  }
  return defaultLocale;
}
