import Link from 'next/link';
import { localeFrom } from '../../lib/locale.ts';
import { siteContent } from '../../lib/site/content.ts';
import { marketingMetadata } from '../../lib/site/metadata.ts';

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }) {
  const locale = await localeFrom(params);
  const c = siteContent[locale].home;
  return marketingMetadata(locale, '', c.title, c.description);
}

export default async function Home({ params }: { params: Promise<{ locale: string }> }) {
  const locale = await localeFrom(params);
  const c = siteContent[locale].home;
  const ex = c.example;
  return (
    <div className="site">
      <section className="hero" aria-labelledby="hero-title">
        <div className="hero-text">
          <p className="eyebrow">{c.eyebrow}</p>
          <h1 id="hero-title">{c.headline}</h1>
          <p className="lead">{c.lead}</p>
          <div className="actions">
            <Link className="button primary" href={`/${locale}/sign-up`}>{c.primaryCta}</Link>
            <Link className="button" href={`/${locale}/features`}>{c.secondaryCta}</Link>
          </div>
        </div>
        <figure className="entry-card">
          <figcaption>{ex.caption}</figcaption>
          <table>
            <thead><tr><th scope="col">{ex.account}</th><th scope="col" className="num">{ex.debit}</th><th scope="col" className="num">{ex.credit}</th></tr></thead>
            <tbody>
              {ex.rows.map(([a, d, k]) => (
                <tr key={a}><th scope="row">{a}</th><td><span className="num">{d}</span></td><td><span className="num">{k}</span></td></tr>
              ))}
            </tbody>
            <tfoot>
              <tr><th scope="row">{ex.total}</th><td><span className="num">{ex.rows[0]?.[1]}</span></td><td><span className="num">{ex.rows[1]?.[2]}</span></td></tr>
            </tfoot>
          </table>
          <p className="balanced"><span aria-hidden="true">✓</span> {ex.balanced}</p>
        </figure>
      </section>

      <section aria-labelledby="highlights-title" className="band">
        <h2 id="highlights-title">{c.highlightsTitle}</h2>
        <ul className="cards">
          {c.highlights.map((h) => (
            <li key={h.title} className="card"><h3>{h.title}</h3><p>{h.text}</p></li>
          ))}
        </ul>
        <p><Link href={`/${locale}/features`}>{c.allFeatures}</Link></p>
      </section>

      <section aria-labelledby="principles-title" className="band">
        <h2 id="principles-title">{c.principlesTitle}</h2>
        <ol className="cards principles">
          {c.principles.map((p) => (
            <li key={p.title} className="card"><h3>{p.title}</h3><p>{p.text}</p></li>
          ))}
        </ol>
      </section>

      <section aria-labelledby="honest-title" className="band note">
        <h2 id="honest-title">{c.honestTitle}</h2>
        <ul>{c.honest.map((h) => <li key={h}>{h}</li>)}</ul>
      </section>

      <section aria-labelledby="cta-title" className="band cta">
        <h2 id="cta-title">{c.ctaTitle}</h2>
        <p>{c.ctaText}</p>
        <Link className="button primary" href={`/${locale}/sign-up`}>{c.primaryCta}</Link>
      </section>
    </div>
  );
}
