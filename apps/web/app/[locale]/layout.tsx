import type { ReactNode } from 'react';
import type { Metadata } from 'next';
import { t } from '@accrora/i18n';
import { localeFrom } from '../../lib/locale.ts';
import { isIndexable, siteOrigin } from '../../lib/site/seo.ts';
import '../globals.css';

// Her sayfa istek anında çizilir: CSP nonce'u (proxy.ts) her yanıtta farklıdır ve Next.js onu yalnız dinamik
// çizimde betiklere ekler (K73). Statik ön çizim nonce'suz betik üretirdi ve sıkı CSP onları engellerdi.
export const dynamic = 'force-dynamic';

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
  const locale = await localeFrom(params);
  const publicWebUrl = process.env.PUBLIC_WEB_URL;
  return {
    metadataBase: new URL(siteOrigin(publicWebUrl)),
    title: { default: t(locale, 'app.name'), template: `%s · ${t(locale, 'app.name')}` },
    description: t(locale, 'app.tagline'),
    // Üretim dışı hiçbir ortam dizinlenmez; üretimde uygulama ekranlarını proxy.ts X-Robots-Tag ile kapatır (K82).
    robots: isIndexable(publicWebUrl) ? undefined : { index: false, follow: false },
    applicationName: t(locale, 'app.name'),
  };
}

/**
 * Kök yerleşim: yalnız <html>, <body> ve "içeriğe geç" bağlantısı. Üst çubuk ve alt bilgi rota gruplarında (K94):
 * (site) tanıtım, yasal ve giriş/kayıt sayfaları Zümrüt tasarımıyla, (app) uygulama ekranları eski yerleşimle.
 * Gruplar arası istemci tarafı gezinmede Next.js grubun yerleşimini yeniden çizer.
 */
export default async function LocaleLayout({
  children,
  params,
}: {
  children: ReactNode;
  params: Promise<{ locale: string }>;
}) {
  const locale = await localeFrom(params);
  return (
    <html lang={locale}>
      <body>
        <a className="skip-link" href="#main">{t(locale, 'nav.skip')}</a>
        {children}
      </body>
    </html>
  );
}
