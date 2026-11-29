import Link from 'next/link';
import { t, type Locale } from '@accrora/i18n';
import { company, copyrightLine } from '../../lib/site/company.ts';
import { siteContent } from '../../lib/site/content.ts';
import { legalLinks } from '../../lib/site/seo.ts';
import { Mark } from './icons.tsx';

const legalKey = { privacy: 'footer.privacy', terms: 'footer.terms', cookies: 'footer.cookies' } as const;

/** Sitenin koyu alt bilgisi: tanıtım, ürün ve yasal bağlantılar, şirket bilgileri (K80; tek kaynak company.ts). */
export function ZmFooter({ locale }: { locale: Locale }) {
  return (
    <footer className="zm-foot">
      <div className="zm-wrap">
        <div className="zm-foot-cols">
          <div>
            <Link href={`/${locale}`} className="zm-logo"><Mark />{t(locale, 'app.name')}</Link>
            <p className="zm-foot-text">{siteContent[locale].common.footerText}</p>
          </div>
          <nav aria-labelledby="footer-product">
            <h2 id="footer-product">{t(locale, 'footer.product')}</h2>
            <ul>
              <li><Link href={`/${locale}/features`}>{t(locale, 'nav.features')}</Link></li>
              <li><Link href={`/${locale}/about`}>{t(locale, 'nav.about')}</Link></li>
              <li><Link href={`/${locale}/contact`}>{t(locale, 'nav.contact')}</Link></li>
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
        <p className="zm-copy footer-copy">{copyrightLine(locale, new Date().getFullYear())}</p>
      </div>
    </footer>
  );
}
