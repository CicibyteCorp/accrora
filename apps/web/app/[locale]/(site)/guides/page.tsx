import Link from 'next/link';
import { t } from '@accrora/i18n';
import { localeFrom } from '../../../../lib/locale.ts';
import { guideContent, guideIds, guideText, type GuideId } from '../../../../lib/guides/index.ts';
import { guideMetadata } from '../../../../lib/site/metadata.ts';
import { Icon, type IconName } from '../../../../components/site/icons.tsx';
import { PageHero } from '../../../../components/site/page-hero.tsx';

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }) {
  const locale = await localeFrom(params);
  return guideMetadata(locale, null, t(locale, 'guides.title'), t(locale, 'guides.description'));
}

// Rehber başına renk ve simge (yalnız süs; anlamı başlık taşır).
const STYLE: Record<GuideId, { tone: string; icon: IconName }> = {
  'getting-started': { tone: 'zm-c-g', icon: 'home' },
  'chart-of-accounts': { tone: 'zm-c-s', icon: 'scale' },
  'journal-approval': { tone: 'zm-c-v', icon: 'book' },
  'period-lock': { tone: 'zm-c-a', icon: 'lock' },
  contacts: { tone: 'zm-c-r', icon: 'team' },
  'income-expenses': { tone: 'zm-c-g', icon: 'clip' },
  'invoices-payments': { tone: 'zm-c-s', icon: 'doc' },
  'reports-csv': { tone: 'zm-c-v', icon: 'chart' },
  'data-export': { tone: 'zm-c-a', icon: 'arrow' },
  import: { tone: 'zm-c-r', icon: 'arrow' },
  'team-roles': { tone: 'zm-c-g', icon: 'team' },
  'security-2fa': { tone: 'zm-c-s', icon: 'shield' },
  'support-tickets': { tone: 'zm-c-v', icon: 'mail' },
};

/** Rehber dizini (K141–K146): herkese açık, üretimde dizinlenir (K143); data-guide sırası lib/guides/ids.ts ile aynı. */
export default async function Guides({ params }: { params: Promise<{ locale: string }> }) {
  const locale = await localeFrom(params);
  return (
    <>
      <PageHero kicker={t(locale, 'guides.kicker')} title={t(locale, 'guides.title')} lead={t(locale, 'guides.intro')} />
      <section aria-label={t(locale, 'guides.list')} className="zm-s zm-s-tight">
        <div className="zm-wrap">
          <ul className="zm-feature-grid">
            {guideIds.map((id) => {
              const g = guideContent[locale][id];
              const s = STYLE[id];
              return (
                <li key={id} className={`zm-tile zm-feature ${s.tone}`} data-guide={id}>
                  <h2 className="zm-guide-title"><Icon name={s.icon} /><Link href={`/${locale}/guides/${id}`}>{g.title}</Link></h2>
                  <p>{guideText(locale, g.summary)}</p>
                </li>
              );
            })}
          </ul>
        </div>
      </section>
    </>
  );
}
