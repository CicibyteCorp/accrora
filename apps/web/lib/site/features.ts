// Tanıtım sitesinde anlatılan özellikler (DECISIONS K81). Yalnız bugün kodda gerçekten var olanlar; her biri için
// en az bir API/veritabanı ve bir ekran kanıtı (dosya + içinde geçmesi gereken ifade). apps/web/test/site.test.ts
// her kanıtı dosyadan okur: kod kaldırılırsa veya taşınırsa test düşer ve sayfa metni yeniden gözden geçirilir.
export interface Evidence {
  /** Depo köküne göre dosya. */
  file: string;
  includes: string;
}

export const verifiedFeatures = [
  {
    id: 'ledger',
    evidence: [
      { file: 'packages/core/src/journal.ts', includes: "'UNBALANCED'" },
      { file: 'apps/api/drizzle/0007_review_fixes.sql', includes: 'posted_entry_immutable' },
      { file: 'apps/web/components/ledger/journal-detail.tsx', includes: 'entryAction' },
    ],
  },
  {
    id: 'chart-of-accounts',
    evidence: [
      { file: 'apps/api/src/routes/ledger.ts', includes: '/accounts/apply-template' },
      { file: 'apps/web/components/ledger/accounts.tsx', includes: 'applyTemplate' },
    ],
  },
  {
    id: 'journal-approval',
    evidence: [
      { file: 'apps/api/src/routes/ledger.ts', includes: "transition('approve', 'ledger.approve'" },
      { file: 'apps/api/drizzle/0007_review_fixes.sql', includes: 'approver_must_differ' },
      { file: 'apps/web/components/ledger/ledger-settings.tsx', includes: 'setRequireApproval' },
    ],
  },
  {
    id: 'period-lock',
    evidence: [
      { file: 'apps/api/src/routes/ledger.ts', includes: '/ledger/lock-date' },
      { file: 'apps/api/drizzle/0007_review_fixes.sql', includes: 'period_locked' },
      { file: 'apps/web/components/ledger/ledger-settings.tsx', includes: 'api.setLockDate' },
    ],
  },
  {
    id: 'contacts',
    evidence: [
      { file: 'apps/api/src/routes/bookkeeping.ts', includes: '/contacts' },
      { file: 'apps/web/components/ledger/contacts.tsx', includes: 'createContact' },
    ],
  },
  {
    id: 'income-expense-receipts',
    evidence: [
      { file: 'apps/api/src/routes/bookkeeping.ts', includes: '/documents/:documentId/attachments' },
      { file: 'apps/web/components/ledger/document-detail.tsx', includes: 'uploadAttachment' },
    ],
  },
  {
    id: 'sales-invoices',
    evidence: [
      { file: 'apps/api/src/routes/invoicing.ts', includes: "kind: z.enum(['sales', 'credit_note', 'bill'])" },
      { file: 'apps/web/components/ledger/invoicing.tsx', includes: 'createInvoice' },
    ],
  },
  {
    id: 'credit-notes',
    evidence: [
      { file: 'apps/api/src/routes/invoicing.ts', includes: '/invoices/:invoiceId/credit-notes' },
      { file: 'apps/web/components/ledger/invoicing.tsx', includes: 'createCreditNote' },
    ],
  },
  {
    id: 'supplier-bills',
    evidence: [
      { file: 'apps/api/src/routes/invoicing.ts', includes: "kind === 'credit_note' ? 'credit_note' : 'bill'" },
      { file: 'apps/web/components/ledger/invoicing.tsx', includes: "kind: 'bill'" },
    ],
  },
  {
    id: 'payments',
    evidence: [
      { file: 'apps/api/src/routes/invoicing.ts', includes: '/invoices/:invoiceId/payments' },
      { file: 'apps/web/components/ledger/invoicing.tsx', includes: 'recordPayment' },
    ],
  },
  {
    id: 'pdf-invoices',
    evidence: [
      { file: 'apps/api/src/routes/invoicing.ts', includes: '/invoices/:invoiceId/pdf' },
      { file: 'apps/api/src/invoice-pdf.ts', includes: 'pdfkit' },
      { file: 'apps/web/components/ledger/invoicing.tsx', includes: 'invoicePdfUrl' },
    ],
  },
  {
    id: 'aging',
    evidence: [
      { file: 'apps/api/src/routes/invoicing.ts', includes: 'AgingQuery' },
      { file: 'apps/web/components/ledger/invoicing.tsx', includes: '.aging(' },
    ],
  },
  {
    id: 'reports',
    evidence: [
      { file: 'apps/api/src/routes/reports.ts', includes: '/trial-balance' },
      { file: 'apps/api/src/routes/reports.ts', includes: '/general-ledger' },
      { file: 'apps/api/src/routes/reports.ts', includes: '/income-statement' },
      { file: 'apps/api/src/routes/reports.ts', includes: '/balance-sheet' },
      { file: 'apps/web/components/ledger/reports.tsx', includes: "'report.trialBalance'" },
    ],
  },
  {
    id: 'csv-export',
    evidence: [
      { file: 'apps/api/src/routes/reports.ts', includes: 'text/csv' },
      { file: 'apps/api/src/csv.ts', includes: 'csvDocument' },
      { file: 'apps/web/components/ledger/reports.tsx', includes: 'reportCsvUrl' },
    ],
  },
  {
    id: 'teams',
    evidence: [
      { file: 'apps/api/src/permissions.ts', includes: "'owner', 'admin', 'accountant', 'member', 'viewer'" },
      { file: 'apps/api/src/routes/v1.ts', includes: '/v1/organizations/:id/invitations' },
      { file: 'apps/web/components/organization-detail.tsx', includes: 'createInvitation' },
    ],
  },
  {
    id: 'two-factor',
    evidence: [
      { file: 'apps/api/src/auth.ts', includes: "twoFactor({ issuer: 'Accrora' })" },
      { file: 'apps/web/components/account-security.tsx', includes: 'two-factor/enable' },
    ],
  },
  {
    id: 'languages',
    evidence: [
      { file: 'packages/i18n/src/index.ts', includes: "locales = ['tr', 'en']" },
      { file: 'apps/web/app/[locale]/layout.tsx', includes: '<html lang={locale}>' },
    ],
  },
] as const satisfies readonly { id: string; evidence: readonly Evidence[] }[];

export type FeatureId = (typeof verifiedFeatures)[number]['id'];
