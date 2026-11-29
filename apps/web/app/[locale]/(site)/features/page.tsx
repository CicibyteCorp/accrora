import Link from 'next/link';
import { localeFrom } from '../../../../lib/locale.ts';
import { siteContent } from '../../../../lib/site/content.ts';
import { marketingMetadata } from '../../../../lib/site/metadata.ts';
import { Icon, Mark, type IconName } from '../../../../components/site/icons.tsx';
import { PageHero } from '../../../../components/site/page-hero.tsx';

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }) {
  const locale = await localeFrom(params);
  const c = siteContent[locale].features;
  return marketingMetadata(locale, 'features', c.title, c.description);
}

// Grup başına renk ve simge (sıra content-*.ts'teki gruplarla aynı).
const groupStyle: { tone: string; icon: IconName }[] = [
  { tone: 'zm-c-g', icon: 'scale' },
  { tone: 'zm-c-s', icon: 'clip' },
  { tone: 'zm-c-v', icon: 'doc' },
  { tone: 'zm-c-a', icon: 'chart' },
  { tone: 'zm-c-r', icon: 'team' },
];

// Yalnız kodda doğrulanmış özellikler (lib/site/features.ts, K81); data-feature duman testinde listeyle karşılaştırılır.
export default async function Features({ params }: { params: Promise<{ locale: string }> }) {
  const locale = await localeFrom(params);
  const s = siteContent[locale];
  const c = s.features;
  return (
    <>
      <PageHero kicker={s.common.kickers.features} title={c.title} lead={c.intro} />
      {c.groups.map((g, gi) => {
        const style = groupStyle[gi % groupStyle.length]!;
        return (
          <section key={g.title} aria-labelledby={`group-${gi}`} className={gi % 2 ? 'zm-s zm-s-tight zm-wash' : 'zm-s zm-s-tight'}>
            <div className="zm-wrap">
              <div className="zm-group-head">
                <span className={`zm-ic zm-ic-solo ${style.tone}`}><Icon name={style.icon} /></span>
                <h2 id={`group-${gi}`}>{g.title}</h2>
              </div>
              <ul className="zm-feature-grid">
                {g.ids.map((id) => (
                  <li key={id} className={`zm-tile zm-feature ${style.tone}`} data-feature={id}>
                    <h3><Icon name="ok" />{c.items[id].title}</h3>
                    <p>{c.items[id].text}</p>
                  </li>
                ))}
              </ul>
            </div>
          </section>
        );
      })}
      <section aria-labelledby="limits-title" className="zm-s">
        <div className="zm-wrap">
          <div className="zm-head-block">
            <span className="zm-kicker">{s.home.honestKicker}</span>
            <h2 id="limits-title">{c.limitsTitle}</h2>
          </div>
          <ul className="zm-honest">{c.limits.map((l) => <li key={l}><Icon name="info" />{l}</li>)}</ul>
        </div>
      </section>
      <section className="zm-s zm-s-cta" aria-labelledby="features-cta">
        <div className="zm-wrap">
          <div className="zm-cta">
            <Mark className="zm-mark-lg" />
            <h2 id="features-cta">{s.home.ctaTitle}</h2>
            <p>{c.ctaText}</p>
            <Link className="zm-btn zm-btn-light" href={`/${locale}/sign-up`}>{s.home.primaryCta}</Link>
          </div>
        </div>
      </section>
    </>
  );
}
