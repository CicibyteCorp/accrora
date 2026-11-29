import Link from 'next/link';
import { localeFrom } from '../../../lib/locale.ts';
import { siteContent } from '../../../lib/site/content.ts';
import { marketingMetadata } from '../../../lib/site/metadata.ts';

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }) {
  const locale = await localeFrom(params);
  const c = siteContent[locale].features;
  return marketingMetadata(locale, 'features', c.title, c.description);
}

// Yalnız kodda doğrulanmış özellikler (lib/site/features.ts, K81); data-feature duman testinde listeyle karşılaştırılır.
export default async function Features({ params }: { params: Promise<{ locale: string }> }) {
  const locale = await localeFrom(params);
  const c = siteContent[locale].features;
  return (
    <div className="site">
      <header className="page-head">
        <h1>{c.title}</h1>
        <p className="lead">{c.intro}</p>
      </header>
      {c.groups.map((g, gi) => (
        <section key={g.title} aria-labelledby={`group-${gi}`} className="band">
          <h2 id={`group-${gi}`}>{g.title}</h2>
          <ul className="cards">
            {g.ids.map((id) => (
              <li key={id} className="card" data-feature={id}>
                <h3>{c.items[id].title}</h3>
                <p>{c.items[id].text}</p>
              </li>
            ))}
          </ul>
        </section>
      ))}
      <section aria-labelledby="limits-title" className="band note">
        <h2 id="limits-title">{c.limitsTitle}</h2>
        <ul>{c.limits.map((l) => <li key={l}>{l}</li>)}</ul>
      </section>
      <section className="band cta" aria-label={c.ctaText}>
        <p>{c.ctaText}</p>
        <Link className="button primary" href={`/${locale}/sign-up`}>{siteContent[locale].home.primaryCta}</Link>
      </section>
    </div>
  );
}
