// Uygulamanın yan menüsü (K100): organizasyonun içindeyken organizasyon sayfaları (eski üst alt menünün sayfalarının
// hepsi, aynı sırayla ve başta genel bakış), her zaman organizasyonlar ve hesap güvenliği; platform yöneticisine ayrı
// "Platform" bölümü (K106), her zaman "Destek ve geri bildirim" bölümü (K120). Etkin öğe yoldan bulunur:
// sayfanın kendisi `aria-current="page"`, alt sayfası (ör. yeni kayıt, ayrıntı, düzenleme) `aria-current="true"`.
import type { Locale, MessageKey } from '@accrora/i18n';

export type NavIcon = 'home' | 'receipt' | 'invoice' | 'bill' | 'contacts' | 'accounts' | 'journal' | 'reports' | 'aging' | 'settings' | 'orgs' | 'security' | 'team' | 'pulse' | 'support';

export interface NavItem {
  key: string;
  href: string;
  label: MessageKey;
  icon: NavIcon;
  current?: 'page' | 'true';
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** `/<dil>/organizations/<kimlik>/…` yolundaki organizasyon kimliği; yoksa null. */
export function orgIdFromPath(pathname: string): string | null {
  const id = /^\/[a-z]{2}\/organizations\/([^/?#]+)/.exec(pathname)?.[1];
  return id && UUID.test(id) ? id : null;
}

const ORG_PAGES: [key: string, path: string, label: MessageKey, icon: NavIcon][] = [
  ['overview', '', 'app.nav.overview', 'home'],
  ['documents', '/documents', 'ledger.nav.documents', 'receipt'],
  ['invoices', '/invoices', 'ledger.nav.invoices', 'invoice'],
  ['bills', '/bills', 'ledger.nav.bills', 'bill'],
  ['contacts', '/contacts', 'ledger.nav.contacts', 'contacts'],
  ['accounts', '/accounts', 'ledger.nav.accounts', 'accounts'],
  ['journal', '/journal', 'ledger.nav.journal', 'journal'],
  ['reports', '/reports', 'ledger.nav.reports', 'reports'],
  ['aging', '/aging', 'ledger.nav.aging', 'aging'],
  ['settings', '/ledger-settings', 'ledger.nav.settings', 'settings'],
];

function mark(path: string, href: string, exactOnly: boolean): NavItem['current'] {
  if (path === href) return 'page';
  if (!exactOnly && path.startsWith(`${href}/`)) return 'true';
  return undefined;
}

/** Platform paneli sayfaları (K106): yalnız API erişim yoklaması 200 dönen ziyaretçinin menüsünde. */
const PLATFORM_PAGES: [key: string, path: string, label: MessageKey, icon: NavIcon][] = [
  ['organizations', '/organizations', 'platform.nav.organizations', 'orgs'],
  ['users', '/users', 'platform.nav.users', 'team'],
  ['health', '/health', 'platform.nav.health', 'pulse'],
  ['support', '/support', 'platform.nav.support', 'support'],
];

export function appNav(
  locale: Locale, pathname: string, options: { platform?: boolean } = {},
): { org: NavItem[] | null; general: NavItem[]; platform: NavItem[] | null; support: NavItem[] } {
  const path = pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname;
  const id = orgIdFromPath(path);
  const base = id ? `/${locale}/organizations/${id}` : null;
  const org = base
    ? ORG_PAGES.map(([key, sub, label, icon]): NavItem => {
      const href = `${base}${sub}`;
      // Genel bakış yalnız kendi sayfasında etkin; öteki her sayfa onun alt yoludur.
      const current = mark(path, href, key === 'overview');
      return { key, href, label, icon, ...(current ? { current } : {}) };
    })
    : null;
  const general = ([
    ['organizations', `/${locale}/organizations`, 'nav.organizations', 'orgs'],
    ['security', `/${locale}/account/security`, 'nav.security', 'security'],
  ] as const).map(([key, href, label, icon]): NavItem => {
    const current = mark(path, href, true);
    return { key, href, label, icon, ...(current ? { current } : {}) };
  });
  const platform = options.platform
    ? PLATFORM_PAGES.map(([key, sub, label, icon]): NavItem => {
      const href = `/${locale}/platform${sub}`;
      // Destek kuyruğunun talep sayfası (/platform/support/<kimlik>) kuyruğu işaretler.
      const current = mark(path, href, key !== 'support');
      return { key, href, label, icon, ...(current ? { current } : {}) };
    })
    : null;
  // Destek ve geri bildirim (K120): her oturumlu sayfada ayrı bölüm; talep sayfaları ve yeni talep alt yoldur.
  const supportHref = `/${locale}/support`;
  const supportCurrent = mark(path, supportHref, false);
  const support: NavItem[] = [{ key: 'support', href: supportHref, label: 'support.nav', icon: 'support', ...(supportCurrent ? { current: supportCurrent } : {}) }];
  return { org, general, platform, support };
}
