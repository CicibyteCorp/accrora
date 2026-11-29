// Giriş yöntemine bağlı içerik (DECISIONS K93): Google ile giriş kapalıyken gizlilik politikasındaki Google bölümü ve
// çerez bildirimindeki durum (state) çerezi gösterilmez. Hangi yöntemin açık olduğunu API söyler (lib/auth-providers.ts).
import type { CookieRow, DocPage, Section } from './types.ts';

export interface Providers {
  google: boolean;
}

const shown = (item: { requires?: Section['requires'] }, p: Providers) => item.requires === undefined || (item.requires === 'google' && p.google);

export function docFor<T extends DocPage>(doc: T, p: Providers): T {
  return { ...doc, sections: doc.sections.filter((s) => shown(s, p)) };
}

export function cookieRows(rows: readonly CookieRow[], p: Providers): CookieRow[] {
  return rows.filter((r) => shown(r, p));
}
