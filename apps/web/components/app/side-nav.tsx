'use client';
// Uygulamanın yan menüsü (K100): koyu zümrüt, simgeli, etkin sayfa `aria-current` ile. Dar ekranda (≤ 900 px) menü
// daraltılır; "Menü" düğmesi `aria-expanded`/`aria-controls` taşır, Enter/Boşluk ile açılır, Escape kapatır ve odağı
// düğmeye döndürür, bağlantıya gidilince kendiliğinden kapanır. Geniş ekranda düğme gizli, menü her zaman açık.
// Satır içi stil yok; açık/kapalı yalnız `za-open` sınıfıyla (app/app.css).
import { createContext, useContext, useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { t, type Locale } from '@accrora/i18n';
import { appNav, platformNav, type NavItem, type NavSectionHint } from '../../lib/app/nav.ts';
import { AppIcon } from './icons.tsx';

function Items({ locale, items, labelId, label, unread }: { locale: Locale; items: NavItem[]; labelId: string; label: string; unread?: number | null }) {
  return (
    <>
      <p className="za-side-label" id={labelId}>{label}</p>
      <ul aria-labelledby={labelId}>
        {items.map((item) => (
          <li key={item.key}>
            <Link href={item.href} className="za-side-link" aria-current={item.current}>
              <AppIcon name={item.icon} />
              <span>{t(locale, item.label)}</span>
              {item.key === 'support' && unread ? <><span className="za-count" aria-hidden="true">{unread}</span><span className="za-vh">{t(locale, 'support.link.unread', { count: unread })}</span></> : null}
            </Link>
          </li>
        ))}
      </ul>
    </>
  );
}

// Ekranın bildirdiği bölüm (K109): yolun ayırt edemediği tedarikçi faturası ekranları menüde kendi öğesini işaretler.
const NavSection = createContext<{ section: NavSectionHint; setSection: (s: NavSectionHint) => void }>({ section: null, setSection: () => {} });

export function NavSectionProvider({ children }: { children: ReactNode }) {
  const [section, setSection] = useState<NavSectionHint>(null);
  return <NavSection.Provider value={{ section, setSection }}>{children}</NavSection.Provider>;
}

/** Ekran açıkken bölümünü bildirir; ekrandan çıkınca bildirim kalkar. */
export function useNavSection(section: NavSectionHint) {
  const { setSection } = useContext(NavSection);
  useEffect(() => {
    setSection(section);
    return () => setSection(null);
  }, [section, setSection]);
}

export function AppSideNav({ locale, platform = false, unread = null }: { locale: Locale; platform?: boolean; unread?: number | null }) {
  const pathname = usePathname() ?? `/${locale}`;
  const { section } = useContext(NavSection);
  // Platform bölümü (K110) yalnız sunucu tarafındaki API yoklaması izin verdiyse (yerleşim karar verir).
  const { org, general, support, help } = appNav(locale, pathname, section);
  const platformItems = platformNav(locale, pathname, platform);
  const [open, setOpen] = useState(false);
  const toggle = useRef<HTMLButtonElement>(null);
  const current = [...(org ?? []), ...general, ...support, ...(platformItems ?? [])].find((i) => i.current);

  // Başka bir sayfaya geçilince dar ekrandaki menü kapanır.
  useEffect(() => { setOpen(false); }, [pathname]);

  function onKeyDown(event: KeyboardEvent<HTMLElement>) {
    if (event.key === 'Escape' && open) {
      event.preventDefault();
      setOpen(false);
      toggle.current?.focus();
    }
  }

  return (
    <aside className="za-side" onKeyDown={onKeyDown}>
      <button ref={toggle} type="button" className="za-menu-toggle" aria-expanded={open} aria-controls="za-side-menu" onClick={() => setOpen((o) => !o)}>
        <AppIcon name="menu" />
        <span>{t(locale, 'app.nav.menu')}</span>
        {current ? <span className="za-menu-current" aria-hidden="true">{t(locale, current.label)}</span> : null}
        <AppIcon name="chevron" className="za-menu-chevron" />
      </button>
      <nav id="za-side-menu" aria-label={t(locale, 'app.nav.label')} className={open ? 'za-side-nav za-open' : 'za-side-nav'}>
        {org ? <Items locale={locale} items={org} labelId="za-side-org" label={t(locale, 'app.nav.organization')} /> : null}
        <Items locale={locale} items={general} labelId="za-side-general" label={t(locale, 'app.nav.general')} />
        {/* Destek ve geri bildirim (K116): her oturumlu sayfada; okunmamış destek hareketi sayısıyla. */}
        {/* Yardım (K144): destek talepleri, rehberler, yeni destek talebi, web sitesi; tek "Yardım" listesi. */}
        <Items locale={locale} items={[...support, ...help]} labelId="za-side-support" label={t(locale, 'support.section')} unread={unread} />
        {platformItems ? <Items locale={locale} items={platformItems} labelId="za-side-platform" label={t(locale, 'app.nav.platform')} /> : null}
      </nav>
    </aside>
  );
}
