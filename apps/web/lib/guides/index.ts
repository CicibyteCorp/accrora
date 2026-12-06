// Rehberler (DECISIONS K141–K146): manager.io tarzı yardım alanı. Her rehber yalnız bugün çalışan bir modülü anlatır.
// Doğrulama (features.ts yaklaşımı, K81): her rehber andığı ekranları (app/[locale]/… rota), tanıtım sitesindeki doğrulanmış
// özellikleri (features.ts kimliği) ve gerekirse ek kod kanıtını (dosya + içinde geçmesi gereken ifade) listeler;
// apps/web/test/guides.test.ts hepsini dosyalardan denetler. Adımlardaki {{anahtar}} etiketleri de katalogda ve bir ekranda
// bulunmak zorundadır.
import { supportNewTicketHref } from '@accrora/core';
import { catalogs, type Locale, type MessageKey } from '@accrora/i18n';
import type { Evidence } from '../site/features.ts';
import { guidesEn } from './content-en.ts';
import { guidesTr } from './content-tr.ts';
import { guideIds, isGuideId, type GuideId } from './ids.ts';
import type { GuideContent } from './types.ts';

export { guideIds, isGuideId, type GuideId };
export type { GuideContent, GuideSection, GuideText } from './types.ts';

export interface GuideMeta {
  id: GuideId;
  /** app/[locale]/(app|site)/ altındaki rota (ör. `organizations/[id]/journal`), page.tsx bulunmalı. */
  routes: string[];
  /** lib/site/features.ts kimlikleri. */
  features: string[];
  /** Tanıtım sitesinde ayrı özellik olarak geçmeyen modüller için ek kanıt. */
  evidence: Evidence[];
}

const ORG = 'organizations/[id]';

export const guideMeta: GuideMeta[] = [
  {
    id: 'getting-started',
    routes: ['sign-up', 'verify-email', 'sign-in', 'organizations', `${ORG}/ledger-settings`],
    features: ['languages'],
    evidence: [
      { file: 'packages/core/src/region.ts', includes: 'export function regionSuggestion' },
      { file: 'apps/web/components/region-fields.tsx', includes: "'org.region.suggested'" },
      { file: 'apps/web/components/sign-up-form.tsx', includes: 'minLength={12}' },
    ],
  },
  { id: 'chart-of-accounts', routes: [`${ORG}/accounts`, `${ORG}/accounts/[accountId]`], features: ['chart-of-accounts'], evidence: [] },
  {
    id: 'journal-approval',
    routes: [`${ORG}/journal`, `${ORG}/journal/new`, `${ORG}/journal/[entryId]`, `${ORG}/ledger-settings`],
    features: ['ledger', 'journal-approval'],
    evidence: [],
  },
  {
    id: 'period-lock',
    routes: [`${ORG}/ledger-settings`],
    features: ['period-lock'],
    evidence: [{ file: 'apps/web/components/ledger/ledger-settings.tsx', includes: "'ledger.settings.reopenReason'" }],
  },
  { id: 'contacts', routes: [`${ORG}/contacts`], features: ['contacts'], evidence: [] },
  {
    id: 'income-expenses',
    routes: [`${ORG}/documents`, `${ORG}/documents/new`, `${ORG}/documents/[documentId]`],
    features: ['income-expense-receipts'],
    evidence: [{ file: 'apps/web/components/ledger/document-detail.tsx', includes: 'api.voidDocument' }],
  },
  {
    id: 'invoices-payments',
    routes: [`${ORG}/invoices`, `${ORG}/invoices/new`, `${ORG}/invoices/[invoiceId]`, `${ORG}/bills`, `${ORG}/aging`],
    features: ['sales-invoices', 'credit-notes', 'supplier-bills', 'payments', 'pdf-invoices'],
    evidence: [],
  },
  { id: 'reports-csv', routes: [`${ORG}/reports`, `${ORG}/aging`], features: ['reports', 'aging', 'csv-export'], evidence: [] },
  {
    id: 'data-export',
    routes: [`${ORG}/ledger-settings`],
    features: [],
    evidence: [
      { file: 'apps/api/src/export.ts', includes: "if (ctx.role !== 'owner') throw new HttpError(403" },
      { file: 'apps/web/components/ledger/ledger-settings.tsx', includes: '<ExportDataPanel' },
    ],
  },
  {
    id: 'import',
    routes: [`${ORG}/ledger-settings`, `${ORG}/import`],
    features: [],
    evidence: [
      { file: 'apps/api/src/import.ts', includes: "const base = '/v1/organizations/:id/imports'" },
      { file: 'apps/api/src/permissions.ts', includes: "'import.manage': managers" },
      { file: 'apps/web/components/ledger/import-wizard.tsx', includes: 'onUndo' },
    ],
  },
  {
    id: 'team-roles',
    routes: [ORG, `${ORG}/team`, 'invitations/accept'],
    features: ['teams'],
    evidence: [
      { file: 'apps/api/src/permissions.ts', includes: "'ledger.write': bookkeepers" },
      { file: 'apps/web/components/organization-team.tsx', includes: "const invitable = ['admin', 'accountant', 'member', 'viewer']" },
    ],
  },
  { id: 'security-2fa', routes: ['account/security', 'sign-in', 'forgot-password'], features: ['two-factor'], evidence: [] },
  {
    id: 'support-tickets',
    routes: ['support', 'support/new', 'support/[ticketId]'],
    features: [],
    evidence: [
      { file: 'apps/api/src/support.ts', includes: "app.post('/v1/support/tickets'" },
      { file: 'apps/web/components/app/support-link.tsx', includes: 'support.link.unread' },
    ],
  },
];

export const guideContent: Readonly<Record<Locale, GuideContent>> = { tr: guidesTr, en: guidesEn };

const TOKEN = /\{\{([a-zA-Z0-9_.]+)\}\}/g;

/** Metindeki arayüz etiketi anahtarları ({{anahtar}}). */
export function labelKeys(text: string): string[] {
  return [...text.matchAll(TOKEN)].map((m) => m[1]!);
}

export type GuideSegment = { text: string } | { label: string };

/** Metni düz yazı ve (kalın gösterilecek) arayüz etiketi parçalarına ayırır. */
export function guideSegments(locale: Locale, text: string): GuideSegment[] {
  const out: GuideSegment[] = [];
  let last = 0;
  for (const m of text.matchAll(TOKEN)) {
    if (m.index > last) out.push({ text: text.slice(last, m.index) });
    // Sayı gibi değişken içeren etiket (ör. "{count} kaydı içe aktar") genel biçimde: N.
    out.push({ label: catalogs[locale][m[1] as MessageKey].replace(/\{\w+\}/g, 'N') });
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push({ text: text.slice(last) });
  return out;
}

/** Etiketleri doldurulmuş düz metin (meta açıklaması, yasaklı ifade denetimi). */
export function guideText(locale: Locale, text: string): string {
  return guideSegments(locale, text).map((s) => ('label' in s ? s.label : s.text)).join('');
}

/** "Bu rehber yanlış/eksik mi? Bildir": düzeltme türünde, guide:<kimlik> referanslı yeni destek talebi (K141, K116 deseni). */
export function guideReportHref(locale: Locale, id: GuideId): string {
  return supportNewTicketHref(locale, { type: 'correction', ref: `guide:${id}` });
}
