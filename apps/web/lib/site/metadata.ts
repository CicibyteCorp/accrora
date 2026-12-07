import type { Metadata } from 'next';
import type { Locale } from '@accrora/i18n';
import { directoryPath, guideAlternates, pageAlternates, siteOrigin, type MarketingSlug } from './seo.ts';
import type { GuideId } from '../guides/ids.ts';

/** Tanıtım sayfası üst verisi: başlık, açıklama, canonical ve hreflang TR/EN/x-default (K82). */
export function marketingMetadata(locale: Locale, slug: MarketingSlug, title: string, description: string): Metadata {
  const alternates = pageAlternates(process.env.PUBLIC_WEB_URL, locale, slug);
  return {
    title: slug ? title : { absolute: `Accrora · ${title}` },
    description,
    alternates: { canonical: alternates.canonical, languages: alternates.languages },
    openGraph: { title, description, url: alternates.canonical, siteName: 'Accrora', locale: locale === 'tr' ? 'tr_TR' : 'en_US', type: 'website' },
  };
}

/** Rehber dizini ve rehber sayfası üst verisi (K143): canonical ve hreflang TR/EN/x-default. */
export function guideMetadata(locale: Locale, id: GuideId | null, title: string, description: string): Metadata {
  const alternates = guideAlternates(process.env.PUBLIC_WEB_URL, locale, id);
  return {
    title,
    description,
    alternates: { canonical: alternates.canonical, languages: alternates.languages },
    openGraph: { title, description, url: alternates.canonical, siteName: 'Accrora', locale: locale === 'tr' ? 'tr_TR' : 'en_US', type: 'article' },
  };
}

/** Muhasebeci ve mali müşavir rehberi (K159): herkese açık site sayfası, iki dil ve hreflang. */
export function directoryMetadata(locale: Locale, title: string, description: string): Metadata {
  const origin = siteOrigin(process.env.PUBLIC_WEB_URL);
  const canonical = origin + directoryPath(locale);
  return {
    title,
    description,
    alternates: { canonical, languages: { tr: origin + directoryPath('tr'), en: origin + directoryPath('en'), 'x-default': origin + directoryPath('tr') } },
    openGraph: { title, description, url: canonical, siteName: 'Accrora', locale: locale === 'tr' ? 'tr_TR' : 'en_US', type: 'website' },
  };
}
