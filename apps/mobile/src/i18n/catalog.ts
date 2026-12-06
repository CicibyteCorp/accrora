// Mobil metinleri alan başına dosyalarda; ortak anahtarlar (hesap türleri, durumlar, hata kodları) packages/i18n'den.
import { t as shared } from '../../../../packages/i18n/src/index.ts';
import * as account from './account.ts';
import * as auth from './auth.ts';
import * as commerce from './commerce.ts';
import * as common from './common.ts';
import * as ledger from './ledger.ts';
import * as reports from './reports.ts';
import type { Lang } from '../lib/format.ts';

export const areas = { common, auth, ledger, commerce, reports, account };

const merged: Record<Lang, Record<string, string>> = { tr: {}, en: {} };
for (const area of Object.values(areas)) {
  Object.assign(merged.tr, area.tr);
  Object.assign(merged.en, area.en);
}

export type Vars = Record<string, string | number>;

/** Mobil anahtar yoksa ortak katalog; o da yoksa null. */
export function lookup(lang: Lang, key: string, vars?: Vars): string | null {
  const own = merged[lang][key];
  if (own !== undefined) return own.replace(/\{(\w+)\}/g, (m, name: string) => String(vars?.[name] ?? m));
  try {
    const value = shared(lang, key as never, vars as never) as string | undefined;
    return typeof value === 'string' && value !== key ? value : null;
  } catch {
    return null;
  }
}

export function translate(lang: Lang, key: string, vars?: Vars): string {
  return lookup(lang, key, vars) ?? key;
}
