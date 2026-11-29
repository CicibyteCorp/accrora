// Tanıtım sitesi içerik şekli (DECISIONS K80). İki dilin içeriği aynı türü sağlar; eksik bölüm derlemede yakalanır.
import type { FeatureId } from './features.ts';

/** Paragraf, madde listesi veya tablo. */
export type Block = string | { list: readonly string[] } | { table: { head: readonly string[]; rows: readonly (readonly string[])[] } };

/** Yalnız bir giriş yöntemi açıkken gösterilen içerik (ör. Google ile giriş; lib/site/providers.ts süzer). */
export type Requirement = 'google';

export interface Section {
  id: string;
  heading: string;
  body: readonly Block[];
  requires?: Requirement;
}

export interface DocPage {
  title: string;
  description: string;
  /** Yürürlük / son güncelleme tarihi (ISO). */
  updated: string;
  intro: readonly string[];
  sections: readonly Section[];
}

export interface CookieRow {
  name: string;
  purpose: string;
  duration: string;
  requires?: Requirement;
}

export interface Card {
  title: string;
  text: string;
}

export interface SiteContent {
  common: { updatedLabel: string; version: string; onThisPage: string };
  home: {
    title: string;
    description: string;
    eyebrow: string;
    headline: string;
    lead: string;
    primaryCta: string;
    secondaryCta: string;
    highlightsTitle: string;
    highlights: readonly Card[];
    allFeatures: string;
    principlesTitle: string;
    principles: readonly Card[];
    example: { caption: string; account: string; debit: string; credit: string; rows: readonly (readonly [string, string, string])[]; total: string; balanced: string };
    honestTitle: string;
    honest: readonly string[];
    ctaTitle: string;
    ctaText: string;
  };
  features: {
    title: string;
    description: string;
    intro: string;
    groups: readonly { title: string; ids: readonly FeatureId[] }[];
    items: Record<FeatureId, Card>;
    limitsTitle: string;
    limits: readonly string[];
    ctaText: string;
  };
  about: DocPage;
  contact: {
    title: string;
    description: string;
    intro: string;
    emailLabel: string;
    phoneLabel: string;
    addressLabel: string;
    companyLabel: string;
    writeUs: string;
    notes: readonly string[];
  };
  privacy: DocPage;
  terms: DocPage;
  cookies: DocPage & { cookieTable: readonly CookieRow[]; tableHead: readonly [string, string, string] };
}
