import { localeFrom } from '../../../../lib/locale.ts';
import { siteContent } from '../../../../lib/site/content.ts';
import { marketingMetadata } from '../../../../lib/site/metadata.ts';
import { DocView } from '../../../../components/site/doc.tsx';
import { authProviders } from '../../../../lib/auth-providers.ts';
import { docFor } from '../../../../lib/site/providers.ts';

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }) {
  const locale = await localeFrom(params);
  const c = siteContent[locale].privacy;
  return marketingMetadata(locale, 'privacy', c.title, c.description);
}

export default async function Page({ params }: { params: Promise<{ locale: string }> }) {
  const locale = await localeFrom(params);
  const s = siteContent[locale];
  // Google bölümü yalnız Google ile giriş açıkken (K93).
  const doc = docFor(s.privacy, await authProviders());
  return <DocView doc={doc} kicker={s.common.kickers.legal} updatedLabel={s.common.updatedLabel} version={s.common.version} onThisPage={s.common.onThisPage} />;
}
