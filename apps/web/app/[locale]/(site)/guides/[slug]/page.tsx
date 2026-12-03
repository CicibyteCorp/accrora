import Link from 'next/link';
import { notFound } from 'next/navigation';
import { t, type Locale } from '@accrora/i18n';
import { localeFrom } from '../../../../../lib/locale.ts';
import { guideContent, guideReportHref, guideSegments, guideText, isGuideId } from '../../../../../lib/guides/index.ts';
import { guideMetadata } from '../../../../../lib/site/metadata.ts';
import { Icon } from '../../../../../components/site/icons.tsx';
import { PageHero } from '../../../../../components/site/page-hero.tsx';

type Params = Promise<{ locale: string; slug: string }>;

export async function generateMetadata({ params }: { params: Params }) {
  const locale = await localeFrom(params);
  const { slug } = await params;
  if (!isGuideId(slug)) return {};
  const g = guideContent[locale][slug];
  return guideMetadata(locale, slug, g.title, guideText(locale, g.summary));
}

/** Arayüz etiketleri kalın; geri kalan düz metin (HTML yok, yalnız metin düğümleri). */
function Rich({ locale, text }: { locale: Locale; text: string }) {
  return <>{guideSegments(locale, text).map((s, i) => ('label' in s ? <b key={i}>{s.label}</b> : <span key={i}>{s.text}</span>))}</>;
}

/** Tek rehber (K141–K146): bölümler, numaralı adımlar, not; altta "Bu rehber yanlış/eksik mi? Bildir" (guide:<kimlik>). */
export default async function Guide({ params }: { params: Params }) {
  const locale = await localeFrom(params);
  const { slug } = await params;
  if (!isGuideId(slug)) notFound();
  const g = guideContent[locale][slug];
  return (
    <>
      <PageHero kicker={t(locale, 'guides.kicker')} title={g.title} lead={guideText(locale, g.summary)} />
      <div className={g.sections.length > 1 ? 'zm-wrap zm-doc-layout' : 'zm-wrap zm-doc-layout zm-doc-single'}>
        {g.sections.length > 1 && (
          <nav aria-labelledby="toc-title" className="zm-toc">
            <h2 id="toc-title">{t(locale, 'guides.onThisPage')}</h2>
            <ol>{g.sections.map((s, i) => <li key={s.heading}><a href={`#s${i + 1}`}>{s.heading}</a></li>)}</ol>
          </nav>
        )}
        <article className="zm-doc zm-guide">
          <p><Link className="zm-guide-back" href={`/${locale}/guides`}>{t(locale, 'guides.back')}</Link></p>
          {g.sections.map((s, i) => (
            <section key={s.heading} id={`s${i + 1}`} aria-labelledby={`s${i + 1}-h`}>
              <h2 id={`s${i + 1}-h`}>{s.heading}</h2>
              <ol className="zm-steps">{s.steps.map((step) => <li key={step}><Rich locale={locale} text={step} /></li>)}</ol>
              {s.note && <p className="zm-guide-note"><Icon name="info" /><span><Rich locale={locale} text={s.note} /></span></p>}
            </section>
          ))}
          <div className="zm-guide-report">
            <p>{t(locale, 'guides.reportHelp')}</p>
            <Link className="zm-btn zm-btn-main" href={guideReportHref(locale, slug)} data-guide-report="">{t(locale, 'guides.report')}</Link>
          </div>
        </article>
      </div>
    </>
  );
}
