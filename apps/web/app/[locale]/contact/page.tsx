import { localeFrom } from '../../../lib/locale.ts';
import { siteContent } from '../../../lib/site/content.ts';
import { marketingMetadata } from '../../../lib/site/metadata.ts';
import { company } from '../../../lib/site/company.ts';

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }) {
  const locale = await localeFrom(params);
  const c = siteContent[locale].contact;
  return marketingMetadata(locale, 'contact', c.title, c.description);
}

// İletişim yalnız mailto: ve tel: bağlantısıyla; e-posta gönderen bir form yoktur (görev tanımı).
export default async function Contact({ params }: { params: Promise<{ locale: string }> }) {
  const locale = await localeFrom(params);
  const c = siteContent[locale].contact;
  return (
    <div className="site">
      <header className="page-head">
        <h1>{c.title}</h1>
        <p className="lead">{c.intro}</p>
      </header>
      <div className="contact-grid">
        <dl className="card contact-list">
          <dt>{c.emailLabel}</dt>
          <dd><a href={`mailto:${company.email}`}>{company.email}</a></dd>
          <dt>{c.phoneLabel}</dt>
          <dd><a href={company.phoneHref}>{company.phone}</a></dd>
          <dt>{c.companyLabel}</dt>
          <dd>{company.name}</dd>
          <dt>{c.addressLabel}</dt>
          <dd><address>{company.address}</address></dd>
        </dl>
        <div className="stack">
          <p><a className="button primary" href={`mailto:${company.email}`}>{c.writeUs}</a></p>
          {c.notes.map((n) => <p key={n} className="muted">{n}</p>)}
        </div>
      </div>
    </div>
  );
}
