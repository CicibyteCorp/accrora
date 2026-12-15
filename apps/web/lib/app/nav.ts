// Uygulamanın yan menüsü (K100): organizasyonun içindeyken organizasyon sayfaları (eski üst alt menünün sayfalarının
// hepsi, aynı sırayla ve başta genel bakış), her zaman organizasyonlar ve hesap güvenliği; platform yöneticisine ayrı
// "Platform" bölümü (K110), her zaman "Destek ve geri bildirim" bölümü (K116) ve aynı "Yardım" başlığı altında rehberler,
// destek talebi ve web sitesi (K144). Etkin öğe yoldan bulunur:
// sayfanın kendisi `aria-current="page"`, alt sayfası (ör. yeni kayıt, ayrıntı, düzenleme) `aria-current="true"`.
import type { Locale, MessageKey } from '@accrora/i18n';

export type NavIcon = 'home' | 'receipt' | 'invoice' | 'bill' | 'contacts' | 'accounts' | 'journal' | 'reports' | 'aging' | 'settings' | 'orgs' | 'security' | 'team' | 'pulse' | 'support' | 'book' | 'globe' | 'calendar';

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
  ['team', '/team', 'app.nav.team', 'team'],
  // S1 (K211): şirket profili ve uyum takvimi.
  ['company', '/company', 'app.nav.company', 'calendar'],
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

/** Platform paneli sayfaları (K110): yalnız API erişim yoklaması 200 dönen ziyaretçinin menüsünde. */
const PLATFORM_PAGES: [key: string, path: string, label: MessageKey, icon: NavIcon][] = [
  ['organizations', '/organizations', 'platform.nav.organizations', 'orgs'],
  ['users', '/users', 'platform.nav.users', 'team'],
  ['health', '/health', 'platform.nav.health', 'pulse'],
  ['support', '/support', 'platform.nav.support', 'support'],
];

/**
 * Yolun söyleyemediği bölüm (K109): tedarikçi faturasının ayrıntısı ve yeni tedarikçi faturası `/invoices/…` yolundadır;
 * ekran `bills` bildirirse menüde "Tedarikçi faturaları" işaretlenir. Rota değişmez; yalnız `/invoices/` altında geçerli.
 */
export type NavSectionHint = 'bills' | null;

export function appNav(locale: Locale, pathname: string, section: NavSectionHint = null): {
  org: NavItem[] | null; general: NavItem[]; support: NavItem[]; help: NavItem[];
} {
  const path = pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname;
  const id = orgIdFromPath(path);
  const base = id ? `/${locale}/organizations/${id}` : null;
  const org = base
    ? ORG_PAGES.map(([key, sub, label, icon]): NavItem => {
      const href = `${base}${sub}`;
      // Genel bakış yalnız kendi sayfasında etkin; öteki her sayfa onun alt yoludur.
      let current = mark(path, href, key === 'overview');
      const billUnderInvoices = section === 'bills' && path.startsWith(`${base}/invoices/`);
      if (billUnderInvoices && key === 'invoices') current = undefined;
      if (billUnderInvoices && key === 'bills') current = 'true';
      return { key, href, label, icon, ...(current ? { current } : {}) };
    })
    : null;
  const general = ([
    ['organizations', `/${locale}/organizations`, 'nav.organizations', 'orgs'],
    // Müşteri paneli ve hesap türü/rehber profili (K157, K156): herkese görünür; tür yetki vermez, panel yalnız üyelikleri gösterir.
    ['clients', `/${locale}/clients`, 'nav.clients', 'team'],
    ['profile', `/${locale}/account/profile`, 'nav.profile', 'contacts'],
    ['security', `/${locale}/account/security`, 'nav.security', 'security'],
  ] as const).map(([key, href, label, icon]): NavItem => {
    const current = mark(path, href, true);
    return { key, href, label, icon, ...(current ? { current } : {}) };
  });
  // Destek ve geri bildirim (K116): her oturumlu sayfada ayrı bölüm; talep sayfaları ve yeni talep alt yoldur.
  const supportHref = `/${locale}/support`;
  const supportCurrent = mark(path, supportHref, false);
  const support: NavItem[] = [{ key: 'support', href: supportHref, label: 'support.nav', icon: 'support', ...(supportCurrent ? { current: supportCurrent } : {}) }];
  // Yardım (K144): rehberler (herkese açık site sayfası), yeni destek talebi, web sitesi; "Yardım" bölümünde destekle birlikte.
  const help = ([
    ['guides', `/${locale}/guides`, 'help.guides', 'book'],
    ['newRequest', `/${locale}/support/new`, 'help.supportRequest', 'support'],
    ['website', `/${locale}`, 'help.website', 'globe'],
  ] as const).map(([key, href, label, icon]): NavItem => {
    const current = mark(path, href, true);
    return { key, href, label, icon, ...(current ? { current } : {}) };
  });
  return { org, general, support, help };
}

/** Platform bölümü (K110): yalnız API izin verdiyse (`allowed`), aksi null. */
export function platformNav(locale: Locale, pathname: string, allowed: boolean): NavItem[] | null {
  if (!allowed) return null;
  const path = pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname;
  return PLATFORM_PAGES.map(([key, sub, label, icon]): NavItem => {
    const href = `/${locale}/platform${sub}`;
    // Destek kuyruğunun talep sayfası (/platform/support/<kimlik>) kuyruğu işaretler.
    const current = mark(path, href, key !== 'support');
    return { key, href, label, icon, ...(current ? { current } : {}) };
  });
}
