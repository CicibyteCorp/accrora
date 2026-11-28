import Link from 'next/link';
import { t } from '@accrora/i18n';
import { localeFrom } from '../../lib/locale.ts';

export default async function Home({ params }: { params: Promise<{ locale: string }> }) {
  const locale = await localeFrom(params);
  return (
    <section className="hero">
      <h1>{t(locale, 'app.name')}</h1>
      <p>{t(locale, 'app.tagline')}</p>
      <div className="actions">
        <Link className="button primary" href={`/${locale}/sign-up`}>
          {t(locale, 'nav.signUp')}
        </Link>
        <Link className="button" href={`/${locale}/sign-in`}>
          {t(locale, 'nav.signIn')}
        </Link>
      </div>
    </section>
  );
}
