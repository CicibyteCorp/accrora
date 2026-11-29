import { localeFrom } from '../../../../lib/locale.ts';
import { siteContent } from '../../../../lib/site/content.ts';
import { marketingMetadata } from '../../../../lib/site/metadata.ts';
import { DocView } from '../../../../components/site/doc.tsx';

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }) {
  const locale = await localeFrom(params);
  const c = siteContent[locale].about;
  return marketingMetadata(locale, 'about', c.title, c.description);
}

export default async function Page({ params }: { params: Promise<{ locale: string }> }) {
  const locale = await localeFrom(params);
  const s = siteContent[locale];
  return <DocView doc={s.about} kicker={s.common.kickers.about} updatedLabel={s.common.updatedLabel} onThisPage={s.common.onThisPage} toc={false} />;
}
