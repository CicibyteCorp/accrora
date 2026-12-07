import Link from 'next/link';
import { t, type Locale } from '@accrora/i18n';
import { company, copyrightLine } from '../lib/site/company.ts';
import { legalLinks } from '../lib/site/seo.ts';

const legalKey = { privacy: 'footer.privacy', terms: 'footer.terms', cookies: 'footer.cookies' } as const;

/** Her sayfanın alt bilgisi: ürün bağlantıları, yasal bağlantılar ve şirket bilgileri (K80). */
export function SiteFooter({ locale }: { locale: Locale }) {
  return (
    <footer className="site-footer">
      <div className="footer-grid">
        <nav aria-labelledby="footer-product">
          <h2 id="footer-product">{t(locale, 'footer.product')}</h2>
          <ul>
            <li><Link href={`/${locale}/features`}>{t(locale, 'nav.features')}</Link></li>
            <li><Link href={`/${locale}/about`}>{t(locale, 'nav.about')}</Link></li>
            <li><Link href={`/${locale}/contact`}>{t(locale, 'nav.contact')}</Link></li>
            <li><Link href={`/${locale}/directory`}>{t(locale, 'nav.directory')}</Link></li>
            <li><Link href={`/${locale}/sign-up`}>{t(locale, 'nav.signUp')}</Link></li>
          </ul>
        </nav>
        <nav aria-labelledby="footer-legal">
          <h2 id="footer-legal">{t(locale, 'footer.legal')}</h2>
          <ul>
            {legalLinks.map((slug) => (
              <li key={slug}><Link href={`/${locale}/${slug}`}>{t(locale, legalKey[slug])}</Link></li>
            ))}
          </ul>
        </nav>
        <section aria-labelledby="footer-company">
          <h2 id="footer-company">{t(locale, 'footer.company')}</h2>
          <address>
            {company.name}<br />
            {company.addressLines.map((line) => (<span key={line}>{line}<br /></span>))}
            <a href={`mailto:${company.email}`}>{company.email}</a><br />
            <a href={company.phoneHref}>{company.phone}</a>
          </address>
        </section>
      </div>
      <p className="muted footer-copy">{copyrightLine(locale, new Date().getFullYear())}</p>
    </footer>
  );
}
