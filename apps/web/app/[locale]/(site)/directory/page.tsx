import { Suspense } from 'react';
import { t } from '@accrora/i18n';
import { localeFrom } from '../../../../lib/locale.ts';
import { directoryMetadata } from '../../../../lib/site/metadata.ts';
import { PageHero } from '../../../../components/site/page-hero.tsx';
import { DirectoryList } from '../../../../components/directory/directory-list.tsx';

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }) {
  const locale = await localeFrom(params);
  return directoryMetadata(locale, t(locale, 'directory.title'), t(locale, 'directory.intro'));
}

/**
 * Muhasebeci ve mali müşavir rehberi (K158–K161): herkese açık, üretimde dizinlenir (K159). Girişler tarayıcıda API'den
 * yüklenir (hız sınırı istemci adresine göre); her girişte "doğrulanmamıştır" işareti ve "Bildir" bağlantısı.
 */
export default async function Directory({ params }: { params: Promise<{ locale: string }> }) {
  const locale = await localeFrom(params);
  return (
    <>
      <PageHero kicker={t(locale, 'directory.kicker')} title={t(locale, 'directory.title')} lead={t(locale, 'directory.intro')} />
      <section aria-label={t(locale, 'directory.list')} className="zm-s zm-s-tight">
        <div className="zm-wrap">
          <Suspense fallback={<p>{t(locale, 'common.loading')}</p>}>
            <DirectoryList locale={locale} />
          </Suspense>
        </div>
      </section>
    </>
  );
}
