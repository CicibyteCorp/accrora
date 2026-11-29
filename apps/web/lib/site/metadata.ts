import type { Metadata } from 'next';
import type { Locale } from '@accrora/i18n';
import { pageAlternates, type MarketingSlug } from './seo.ts';

/** Tanıtım sayfası üst verisi: başlık, açıklama, canonical ve hreflang TR/EN/x-default (K80). */
export function marketingMetadata(locale: Locale, slug: MarketingSlug, title: string, description: string): Metadata {
  const alternates = pageAlternates(process.env.PUBLIC_WEB_URL, locale, slug);
  return {
    title: slug ? title : { absolute: `Accrora · ${title}` },
    description,
    alternates: { canonical: alternates.canonical, languages: alternates.languages },
    openGraph: { title, description, url: alternates.canonical, siteName: 'Accrora', locale: locale === 'tr' ? 'tr_TR' : 'en_US', type: 'website' },
  };
}
