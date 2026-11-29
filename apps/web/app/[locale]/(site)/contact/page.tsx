import { localeFrom } from '../../../../lib/locale.ts';
import { siteContent } from '../../../../lib/site/content.ts';
import { marketingMetadata } from '../../../../lib/site/metadata.ts';
import { company } from '../../../../lib/site/company.ts';
import { Icon } from '../../../../components/site/icons.tsx';
import { PageHero } from '../../../../components/site/page-hero.tsx';

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }) {
  const locale = await localeFrom(params);
  const c = siteContent[locale].contact;
  return marketingMetadata(locale, 'contact', c.title, c.description);
}

// İletişim yalnız mailto: ve tel: bağlantısıyla; e-posta gönderen bir form yoktur (görev tanımı).
export default async function Contact({ params }: { params: Promise<{ locale: string }> }) {
  const locale = await localeFrom(params);
  const s = siteContent[locale];
  const c = s.contact;
  return (
    <>
      <PageHero kicker={s.common.kickers.contact} title={c.title} lead={c.intro}>
        <div className="zm-acts">
          <a className="zm-btn zm-btn-main" href={`mailto:${company.email}`}><Icon name="mail" />{c.writeUs}</a>
        </div>
      </PageHero>
      <section className="zm-s zm-s-tight" aria-label={c.title}>
        <div className="zm-wrap zm-contact">
          <dl className="zm-contact-cards">
            <div className="zm-tile zm-c-g">
              <dt><span className="zm-ic"><Icon name="mail" /></span>{c.emailLabel}</dt>
              <dd><a href={`mailto:${company.email}`}>{company.email}</a></dd>
            </div>
            <div className="zm-tile zm-c-s">
              <dt><span className="zm-ic"><Icon name="phone" /></span>{c.phoneLabel}</dt>
              <dd><a href={company.phoneHref}>{company.phone}</a></dd>
            </div>
            <div className="zm-tile zm-c-v">
              <dt><span className="zm-ic"><Icon name="building" /></span>{c.companyLabel}</dt>
              <dd>{company.name}</dd>
            </div>
            <div className="zm-tile zm-c-a">
              <dt><span className="zm-ic"><Icon name="pin" /></span>{c.addressLabel}</dt>
              <dd><address>{company.address}</address></dd>
            </div>
          </dl>
          <ul className="zm-honest zm-notes">{c.notes.map((n) => <li key={n}><Icon name="info" />{n}</li>)}</ul>
        </div>
      </section>
    </>
  );
}
