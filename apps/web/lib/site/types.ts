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

/** Örnek ekranlardaki fatura/tahsilat durumu (yalnız görsel etiket). */
export type Status = 'open' | 'partial' | 'paid' | 'draft' | 'recorded';

export interface Card {
  title: string;
  text: string;
}

export interface SiteContent {
  common: {
    updatedLabel: string;
    version: string;
    onThisPage: string;
    /** Örnek ekranların etiketi ("Örnek veri" / "Sample data"). */
    sample: string;
    footerText: string;
    kickers: { features: string; about: string; contact: string; legal: string };
  };
  /** Giriş, kayıt ve parola sayfalarının sol paneli. */
  auth: {
    signUp: { title: string; ticks: readonly string[] };
    signIn: { title: string; ticks: readonly string[] };
    password: { title: string; ticks: readonly string[] };
    verify: { title: string; ticks: readonly string[] };
  };
  home: {
    title: string;
    description: string;
    /** Kahramandaki küçük etiket. */
    eyebrow: string;
    /** Başlık üç parça: önce, vurgulu kelime, sonra. */
    headline: readonly [string, string, string];
    lead: string;
    primaryCta: string;
    secondaryCta: string;
    ticks: readonly string[];
    /** Ürün penceresi (örnek veri). */
    mock: {
      label: string;
      address: string;
      nav: readonly string[];
      active: number;
      title: string;
      kpis: readonly (readonly [string, string])[];
      head: readonly [string, string, string, string];
      rows: readonly (readonly [string, string, Status, string])[];
      balanced: Card;
      approval: Card;
    };
    status: Record<Status, string>;
    featuresKicker: string;
    featuresTitle: string;
    featuresText: string;
    tiles: {
      ledger: Card & { debit: string; credit: string; amount: string; balanced: string };
      invoices: Card & { rows: readonly (readonly [string, Status, string])[]; remaining: string; remainingAmount: string };
      aging: Card & { buckets: readonly (readonly [string, string])[] };
      receipts: Card & { files: readonly string[]; clean: string };
      team: Card & { members: readonly (readonly [string, string, string])[] };
    };
    allFeatures: string;
    flowKicker: string;
    flowTitle: string;
    flow: readonly Card[];
    approval: {
      kicker: string; title: string; text: string; bullets: readonly string[];
      sheetTitle: string; sheetStatus: string; steps: readonly (readonly [string, string])[];
    };
    reports: {
      kicker: string; title: string; text: string; bullets: readonly string[];
      sheetTitle: string; head: readonly [string, string, string]; rows: readonly (readonly [string, string, string])[];
      total: string; totals: readonly [string, string];
    };
    security: { kicker: string; title: string; text: string; items: readonly Card[] };
    honestKicker: string;
    honestTitle: string;
    honest: readonly string[];
    faqKicker: string;
    faqTitle: string;
    faq: readonly { q: string; a: string }[];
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
  accountDeletion: DocPage;
  terms: DocPage;
  cookies: DocPage & { cookieTable: readonly CookieRow[]; tableHead: readonly [string, string, string] };
}
