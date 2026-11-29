// Tanıtım sitesi içeriği, dile göre (DECISIONS K78). Kısa arayüz metinleri (menü, alt bilgi) @accrora/i18n'dedir;
// uzun sayfa metinleri burada, iki dilin aynı türü (SiteContent) sağlaması derlemede denetlenir.
import type { Locale } from '@accrora/i18n';
import { en } from './content-en.ts';
import { tr } from './content-tr.ts';
import type { SiteContent } from './types.ts';

export type { Block, DocPage, Section, SiteContent } from './types.ts';

export const siteContent: Readonly<Record<Locale, SiteContent>> = { tr, en };
