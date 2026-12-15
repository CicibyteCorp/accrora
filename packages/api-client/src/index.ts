import { z } from 'zod';
import {
  CompanyProfile,
  ComplianceCalendar,
  CustomComplianceItem,
  type CreateCustomComplianceBody,
  type SetComplianceStatusBody,
  type UpdateCompanyProfileBody,
  type UpdateCustomComplianceBody,
  InvitationPreview,
  OrganizationLogo,
  OrganizationOverview,
  SupportReplyResult,
  SupportTicket,
  SupportTicketSummary,
  type SupportType,
  AgingReport,
  TaxRate,
  TaxSummary,
  type CreateTaxRateBody,
  type AddTaxRateVersionBody,
  Invoice,
  InvoiceProfile,
  InvoiceSummary,
  PaymentView,
  type CreateCreditNoteBody,
  type CreateInvoiceBody,
  type RecordPaymentBody,
  type UpdateInvoiceBody,
  type UpdateInvoiceProfileBody,
  AttachmentInfo,
  BalanceSheet,
  Contact,
  DocumentSummary,
  GeneralLedger,
  IncomeStatement,
  LedgerDocument,
  TrialBalance,
  type CreateContactBody,
  type CreateDocumentBody,
  type UpdateContactBody,
  type UpdateDocumentBody,
  Account,
  AccountLedger,
  ChartTemplate,
  JournalEntry,
  JournalEntrySummary,
  LedgerSettings,
  UnrealizedFx,
  CountryPackState,
  CountryPackAdoptResult,
  type AcceptCountryPackBody,
  type AdoptCountryPackBody,
  ExportStatus,
  ImportApplied,
  ImportBatch,
  ImportPreview,
  BankAccountSummary,
  BankImportPreview,
  BankLedgerLine,
  BankLine,
  BankLineDocument,
  BankMatch,
  BankReconciliation,
  BankReconciliationView,
  BankSuggestion,
  type BankImportOptions,
  type BankLineDocumentBody,
  ImportSummary,
  ImportUndone,
  type ImportKind,
  type ImportMapping,
  ExportTicket,
  ExportGrant,
  type CreateAccountBody,
  type TransferOwnershipBody,
  type CreateJournalEntryBody,
  type UpdateAccountBody,
  type UpdateJournalEntryBody,
  AcceptInvitationResponse,
  AuditEntry,
  ErrorBody,
  HealthResponse,
  CreatedInvitation,
  Invitation,
  Me,
  ClientList,
  DirectoryList,
  MyDirectoryProfile,
  PlatformDirectoryLock,
  type UserType,
  type SaveDirectoryProfileBody,
  SessionList,
  Member,
  Organization,
  type CreateInvitationBody,
  type CreateOrganizationBody,
  type UpdateOrganizationBody,
  OrganizationSettings,
  type UpdateOrganizationSettingsBody,
  type Role,
} from './contract.ts';

export * from './contract.ts';

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}

export interface ClientOptions {
  /** API kökü, ör. "/api" veya "http://127.0.0.1:8061". Sonunda "/" olmamalı. */
  baseUrl: string;
  fetch?: typeof fetch;
  /** Sunucu tarafı çağrılarda oturum çerezini iletmek için. */
  headers?: Record<string, string>;
}

export function createClient(options: ClientOptions) {
  const doFetch = options.fetch ?? fetch;

  async function call<T>(schema: z.ZodType<T>, method: string, path: string, body?: unknown): Promise<T> {
    const headers: Record<string, string> = { accept: 'application/json', ...options.headers };
    if (body !== undefined) headers['content-type'] = 'application/json';
    const init: RequestInit = { method, headers, credentials: 'include' };
    if (body !== undefined) init.body = JSON.stringify(body);
    const response = await doFetch(`${options.baseUrl}${path}`, init);
    const text = await response.text();
    let json: unknown = null;
    if (text) {
      try {
        json = JSON.parse(text);
      } catch {
        throw new ApiError(response.status, 'invalid_response', 'response is not JSON');
      }
    }
    if (!response.ok) {
      const parsed = ErrorBody.safeParse(json);
      if (parsed.success) throw new ApiError(response.status, parsed.data.error.code, parsed.data.error.message);
      throw new ApiError(response.status, 'http_error', `HTTP ${response.status}`);
    }
    const parsed = schema.safeParse(json);
    if (!parsed.success) throw new ApiError(response.status, 'invalid_response', parsed.error.message);
    return parsed.data;
  }

  const org = (id: string) => `/v1/organizations/${encodeURIComponent(id)}`;
  const ok = z.object({ ok: z.literal(true) });

  return {
    health: () => call(HealthResponse, 'GET', '/v1/health'),
    me: () => call(Me, 'GET', '/v1/me'),
    listSessions: () => call(SessionList, 'GET', '/v1/me/sessions'),
    revokeSession: (sessionId: string) => call(z.object({ ok: z.literal(true), current: z.boolean() }), 'DELETE', `/v1/me/sessions/${encodeURIComponent(sessionId)}`),
    revokeOtherSessions: () => call(z.object({ ok: z.literal(true), revoked: z.number() }), 'POST', '/v1/me/sessions/revoke-others', {}),
    listOrganizations: () => call(z.array(Organization), 'GET', '/v1/organizations'),
    /** K156: kullanıcı türü; yetki vermez. */
    setAccountType: (accountType: UserType) => call(z.object({ accountType: z.string() }), 'PUT', '/v1/me/account-type', { accountType }),
    /** K157: müşteri paneli. */
    listClients: () => call(ClientList, 'GET', '/v1/me/clients'),
    /** K158–K161: rehber. */
    listDirectory: (query: Record<string, string>) => call(DirectoryList, 'GET', `/v1/directory${Object.keys(query).length ? `?${new URLSearchParams(query)}` : ''}`),
    myDirectoryProfile: () => call(z.object({ profile: MyDirectoryProfile.nullable(), locked: z.boolean().default(false) }), 'GET', '/v1/directory/me'),
    /** K168: sahip kendi profilini siler (kilit ve denetim kaydı kalır). */
    deleteDirectoryProfile: () => call(z.object({ ok: z.literal(true) }), 'DELETE', '/v1/directory/me'),
    saveDirectoryProfile: (body: SaveDirectoryProfileBody) => call(MyDirectoryProfile, 'PUT', '/v1/directory/me', body),
    publishDirectoryProfile: () => call(MyDirectoryProfile, 'POST', '/v1/directory/me/publish', {}),
    unpublishDirectoryProfile: () => call(MyDirectoryProfile, 'POST', '/v1/directory/me/unpublish', {}),
    createOrganization: (body: CreateOrganizationBody) => call(Organization, 'POST', '/v1/organizations', body),
    getOrganization: (id: string) => call(Organization, 'GET', org(id)),
    updateOrganization: (id: string, body: UpdateOrganizationBody) => call(Organization, 'PATCH', org(id), body),
    organizationSettings: (id: string) => call(OrganizationSettings, 'GET', `${org(id)}/settings`),
    updateOrganizationSettings: (id: string, body: UpdateOrganizationSettingsBody) =>
      call(OrganizationSettings, 'PATCH', `${org(id)}/settings`, body),
    listMembers: (id: string) => call(z.array(Member), 'GET', `${org(id)}/members`),
    changeMemberRole: (id: string, userId: string, role: Role) =>
      call(ok, 'PATCH', `${org(id)}/members/${encodeURIComponent(userId)}`, { role }),
    transferOwnership: (id: string, body: TransferOwnershipBody) => call(ok, 'POST', `${org(id)}/ownership-transfer`, body),
    removeMember: (id: string, userId: string) =>
      call(ok, 'DELETE', `${org(id)}/members/${encodeURIComponent(userId)}`),
    listInvitations: (id: string) => call(z.array(Invitation), 'GET', `${org(id)}/invitations`),
    createInvitation: (id: string, body: CreateInvitationBody) =>
      call(CreatedInvitation, 'POST', `${org(id)}/invitations`, body),
    resendInvitation: (id: string, invitationId: string) =>
      call(CreatedInvitation, 'POST', `${org(id)}/invitations/${encodeURIComponent(invitationId)}/resend`),
    revokeInvitation: (id: string, invitationId: string) =>
      call(ok, 'DELETE', `${org(id)}/invitations/${encodeURIComponent(invitationId)}`),
    /** Belirteçsiz: bekleyen davet çerezinden (K151); belirteçle yalnız eski çağrılar. */
    previewInvitation: (token?: string) => call(InvitationPreview, 'POST', '/v1/invitations/preview', token === undefined ? {} : { token }),
    /** İlk ve tek belirteç değişimi: önizleme döner, sunucu HttpOnly bekleyen davet çerezini koyar (K151). */
    holdInvitation: (token: string) => call(InvitationPreview, 'POST', '/v1/invitations/hold', { token }),
    /** Bekleyen davetin şirket logosu (yalnız geçerli belirteçle); görüntü verisi, sayfada nesne adresine çevrilir. */
    invitationLogo: async (token?: string): Promise<Blob | null> => {
      const response = await doFetch(`${options.baseUrl}/v1/invitations/preview/logo`, {
        method: 'POST', credentials: 'include', body: JSON.stringify(token === undefined ? {} : { token }),
        headers: { ...options.headers, 'content-type': 'application/json', accept: 'image/*' },
      });
      return response.ok ? response.blob() : null;
    },
    acceptInvitation: (token?: string) => call(AcceptInvitationResponse, 'POST', '/v1/invitations/accept', token === undefined ? {} : { token }),
    listAudit: (id: string) => call(z.array(AuditEntry), 'GET', `${org(id)}/audit`),
    overview: (id: string) => call(OrganizationOverview, 'GET', `${org(id)}/overview`),
    /** Şirket logosu (K150): PNG, JPEG veya WebP, en çok 1 MiB; tür sunucuda içerikten. */
    uploadOrganizationLogo: async (id: string, file: Blob) => {
      const response = await doFetch(`${options.baseUrl}${org(id)}/logo`, {
        method: 'POST', credentials: 'include', body: file,
        headers: { ...options.headers, 'content-type': 'application/octet-stream' },
      });
      const json: unknown = await response.json().catch(() => null);
      if (!response.ok) {
        const parsed = ErrorBody.safeParse(json);
        throw new ApiError(response.status, parsed.success ? parsed.data.error.code : 'http_error', parsed.success ? parsed.data.error.message : `HTTP ${response.status}`);
      }
      return OrganizationLogo.parse(json);
    },
    removeOrganizationLogo: (id: string) => call(ok, 'DELETE', `${org(id)}/logo`),

    // Defter (M2). Tutarlar her yönde metindir.
    listChartTemplates: () => call(z.array(ChartTemplate), 'GET', '/v1/chart-templates'),
    applyTemplate: (id: string, templateKey: string) =>
      call(z.array(Account), 'POST', `${org(id)}/accounts/apply-template`, { templateKey, confirm: true }),
    listAccounts: (id: string) => call(z.array(Account), 'GET', `${org(id)}/accounts`),
    createAccount: (id: string, body: CreateAccountBody) => call(Account, 'POST', `${org(id)}/accounts`, body),
    updateAccount: (id: string, accountId: string, body: UpdateAccountBody) =>
      call(Account, 'PATCH', `${org(id)}/accounts/${encodeURIComponent(accountId)}`, body),
    archiveAccount: (id: string, accountId: string, archived: boolean) =>
      call(Account, 'POST', `${org(id)}/accounts/${encodeURIComponent(accountId)}/${archived ? 'archive' : 'unarchive'}`, {}),
    deleteAccount: (id: string, accountId: string) => call(ok, 'DELETE', `${org(id)}/accounts/${encodeURIComponent(accountId)}`),
    accountLedger: (id: string, accountId: string) =>
      call(AccountLedger, 'GET', `${org(id)}/accounts/${encodeURIComponent(accountId)}/ledger`),
    exportStatus: (id: string) => call(ExportStatus, 'GET', `${org(id)}/export`),
    listImports: (id: string) => call(z.array(ImportSummary), 'GET', `${org(id)}/imports`),
    getImport: (id: string, batchId: string) => call(ImportBatch, 'GET', `${org(id)}/imports/${encodeURIComponent(batchId)}`),
    /** CSV yükler: gövde ham dosya (K134); dosya sunucuda saklanmaz. Banka ekstresinde hedef hesap zorunludur (K201). */
    uploadImport: async (id: string, kind: ImportKind, file: Blob, name: string, accountId?: string) => {
      const target = accountId ? `&accountId=${encodeURIComponent(accountId)}` : '';
      const response = await doFetch(`${options.baseUrl}${org(id)}/imports?kind=${kind}${target}`, {
        method: 'POST', credentials: 'include', body: file,
        headers: { ...options.headers, 'content-type': 'application/octet-stream', 'x-file-name': encodeURIComponent(name) },
      });
      const json: unknown = await response.json().catch(() => null);
      if (!response.ok) {
        const parsed = ErrorBody.safeParse(json);
        throw new ApiError(response.status, parsed.success ? parsed.data.error.code : 'http_error', parsed.success ? parsed.data.error.message : `HTTP ${response.status}`);
      }
      return ImportBatch.parse(json);
    },
    previewImport: (id: string, batchId: string, mapping: ImportMapping) =>
      call(ImportPreview, 'POST', `${org(id)}/imports/${encodeURIComponent(batchId)}/preview`, { mapping }),
    applyImport: (id: string, batchId: string, mapping: ImportMapping) =>
      call(ImportApplied, 'POST', `${org(id)}/imports/${encodeURIComponent(batchId)}/apply`, { mapping, confirm: true }),
    // M5 banka ekstresi ve mutabakat (K201–K208)
    previewBankImport: (id: string, batchId: string, mapping: ImportMapping, bankOptions: BankImportOptions) =>
      call(BankImportPreview, 'POST', `${org(id)}/imports/${encodeURIComponent(batchId)}/preview`, { mapping, options: bankOptions }),
    applyBankImport: (id: string, batchId: string, mapping: ImportMapping, bankOptions: BankImportOptions, duplicates: Record<string, 'import' | 'skip'>) =>
      call(ImportApplied, 'POST', `${org(id)}/imports/${encodeURIComponent(batchId)}/apply`, { mapping, options: bankOptions, duplicates, confirm: true }),
    bankAccounts: (id: string) => call(z.array(BankAccountSummary), 'GET', `${org(id)}/bank/accounts`),
    bankLines: (id: string, accountId: string, filter: 'all' | 'matched' | 'unmatched' = 'all') =>
      call(z.array(BankLine), 'GET', `${org(id)}/bank/accounts/${encodeURIComponent(accountId)}/lines?filter=${filter}`),
    bankLedgerLines: (id: string, accountId: string) =>
      call(z.array(BankLedgerLine), 'GET', `${org(id)}/bank/accounts/${encodeURIComponent(accountId)}/ledger-lines?filter=unmatched`),
    bankSuggestions: (id: string, accountId: string, days?: number) =>
      call(z.array(BankSuggestion), 'GET', `${org(id)}/bank/accounts/${encodeURIComponent(accountId)}/suggestions${days === undefined ? '' : `?days=${days}`}`),
    bankMatch: (id: string, accountId: string, statementLineIds: string[], journalLineIds: string[]) =>
      call(BankMatch, 'POST', `${org(id)}/bank/accounts/${encodeURIComponent(accountId)}/matches`, { statementLineIds, journalLineIds, confirm: true }),
    bankRemoveMatch: (id: string, matchId: string) =>
      call(z.object({ id: z.string(), status: z.literal('removed') }), 'POST', `${org(id)}/bank/matches/${encodeURIComponent(matchId)}/remove`, {}),
    bankLineDocument: (id: string, lineId: string, body: Omit<BankLineDocumentBody, 'confirm'>) =>
      call(BankLineDocument, 'POST', `${org(id)}/bank/lines/${encodeURIComponent(lineId)}/document`, { ...body, confirm: true }),
    bankReconciliation: (id: string, accountId: string, q: { date: string; statementBalance: string; openingBalance?: string }) => {
      const params = new URLSearchParams({ date: q.date, statementBalance: q.statementBalance, ...(q.openingBalance ? { openingBalance: q.openingBalance } : {}) });
      return call(BankReconciliationView, 'GET', `${org(id)}/bank/accounts/${encodeURIComponent(accountId)}/reconciliation?${params.toString()}`);
    },
    bankReconciliations: (id: string, accountId: string) =>
      call(z.array(BankReconciliation), 'GET', `${org(id)}/bank/accounts/${encodeURIComponent(accountId)}/reconciliations`),
    bankLock: (id: string, accountId: string, body: { statementDate: string; statementBalance: string; openingBalance?: string }) =>
      call(BankReconciliation, 'POST', `${org(id)}/bank/accounts/${encodeURIComponent(accountId)}/reconciliations`, { ...body, confirm: true }),
    bankUnlock: (id: string, reconciliationId: string, reason: string) =>
      call(BankReconciliation, 'POST', `${org(id)}/bank/reconciliations/${encodeURIComponent(reconciliationId)}/unlock`, { reason }),
    undoImport: (id: string, batchId: string) =>
      call(ImportUndone, 'POST', `${org(id)}/imports/${encodeURIComponent(batchId)}/undo`, {}),
    requestExport: (id: string) => call(ExportTicket, 'POST', `${org(id)}/export`, {}),
    setExportPermission: (id: string, userId: string, allowed: boolean) =>
      call(ExportGrant, 'PUT', `${org(id)}/export/permissions/${encodeURIComponent(userId)}`, { allowed }),
    ledgerSettings: (id: string) => call(LedgerSettings, 'GET', `${org(id)}/ledger/settings`),
    setRequireApproval: (id: string, requireApproval: boolean) =>
      call(LedgerSettings, 'PATCH', `${org(id)}/ledger/settings`, { requireApproval }),
    /** G4 (K183): gerçekleşen kur farkı hesabı. */
    setFxAccount: (id: string, fxAccountId: string | null) =>
      call(LedgerSettings, 'PATCH', `${org(id)}/ledger/settings`, { fxAccountId }),
    setLockDate: (id: string, lockedThrough: string | null, reason?: string) =>
      call(LedgerSettings, 'PUT', `${org(id)}/ledger/lock-date`, { lockedThrough, ...(reason ? { reason } : {}) }),
    listJournalEntries: (id: string) => call(z.array(JournalEntrySummary), 'GET', `${org(id)}/journal-entries`),
    getJournalEntry: (id: string, entryId: string) =>
      call(JournalEntry, 'GET', `${org(id)}/journal-entries/${encodeURIComponent(entryId)}`),
    createJournalEntry: (id: string, body: CreateJournalEntryBody) => call(JournalEntry, 'POST', `${org(id)}/journal-entries`, body),
    updateJournalEntry: (id: string, entryId: string, body: UpdateJournalEntryBody) =>
      call(JournalEntry, 'PATCH', `${org(id)}/journal-entries/${encodeURIComponent(entryId)}`, body),
    deleteJournalEntry: (id: string, entryId: string) =>
      call(ok, 'DELETE', `${org(id)}/journal-entries/${encodeURIComponent(entryId)}`),
    entryAction: (id: string, entryId: string, action: 'submit' | 'approve' | 'reject' | 'post') =>
      call(JournalEntry, 'POST', `${org(id)}/journal-entries/${encodeURIComponent(entryId)}/${action}`),
    reverseJournalEntry: (id: string, entryId: string, date: string) =>
      call(JournalEntry, 'POST', `${org(id)}/journal-entries/${encodeURIComponent(entryId)}/reverse`, { date }),
    setFiscalYearStartMonth: (id: string, fiscalYearStartMonth: number) =>
      call(LedgerSettings, 'PATCH', `${org(id)}/ledger/settings`, { fiscalYearStartMonth }),

    // Günlük defter tutma (M3)
    listContacts: (id: string) => call(z.array(Contact), 'GET', `${org(id)}/contacts`),
    createContact: (id: string, body: CreateContactBody) => call(Contact, 'POST', `${org(id)}/contacts`, body),
    updateContact: (id: string, contactId: string, body: UpdateContactBody) =>
      call(Contact, 'PATCH', `${org(id)}/contacts/${encodeURIComponent(contactId)}`, body),
    archiveContact: (id: string, contactId: string, archived: boolean) =>
      call(Contact, 'POST', `${org(id)}/contacts/${encodeURIComponent(contactId)}/${archived ? 'archive' : 'unarchive'}`, {}),
    listDocuments: (id: string) => call(z.array(DocumentSummary), 'GET', `${org(id)}/documents`),
    getDocument: (id: string, documentId: string) => call(LedgerDocument, 'GET', `${org(id)}/documents/${encodeURIComponent(documentId)}`),
    createDocument: (id: string, body: CreateDocumentBody) => call(LedgerDocument, 'POST', `${org(id)}/documents`, body),
    updateDocument: (id: string, documentId: string, body: UpdateDocumentBody) =>
      call(LedgerDocument, 'PATCH', `${org(id)}/documents/${encodeURIComponent(documentId)}`, body),
    documentAction: (id: string, documentId: string, action: 'submit' | 'approve' | 'reject' | 'post') =>
      call(LedgerDocument, 'POST', `${org(id)}/documents/${encodeURIComponent(documentId)}/${action}`),
    voidDocument: (id: string, documentId: string, date: string) =>
      call(LedgerDocument, 'POST', `${org(id)}/documents/${encodeURIComponent(documentId)}/void`, { date }),
    /** Fiş yükler: gövde ham dosya; tür sunucuda içerikten belirlenir. */
    uploadAttachment: async (id: string, documentId: string, file: Blob, name: string) => {
      const response = await doFetch(`${options.baseUrl}${org(id)}/documents/${encodeURIComponent(documentId)}/attachments`, {
        method: 'POST', credentials: 'include', body: file,
        headers: { ...options.headers, 'content-type': 'application/octet-stream', 'x-file-name': encodeURIComponent(name) },
      });
      const json: unknown = await response.json().catch(() => null);
      if (!response.ok) {
        const parsed = ErrorBody.safeParse(json);
        throw new ApiError(response.status, parsed.success ? parsed.data.error.code : 'http_error', parsed.success ? parsed.data.error.message : `HTTP ${response.status}`);
      }
      return AttachmentInfo.parse(json);
    },
    attachmentUrl: (id: string, attachmentId: string) => `${options.baseUrl}${org(id)}/attachments/${encodeURIComponent(attachmentId)}`,
    trialBalance: (id: string, asOf: string) => call(TrialBalance, 'GET', `${org(id)}/reports/trial-balance?asOf=${asOf}`),
    incomeStatement: (id: string, from: string, to: string) =>
      call(IncomeStatement, 'GET', `${org(id)}/reports/income-statement?from=${from}&to=${to}`),
    balanceSheet: (id: string, asOf: string) => call(BalanceSheet, 'GET', `${org(id)}/reports/balance-sheet?asOf=${asOf}`),
    generalLedger: (id: string, from: string, to: string) =>
      call(GeneralLedger, 'GET', `${org(id)}/reports/general-ledger?from=${from}&to=${to}`),
    reportCsvUrl: (id: string, report: string, query: string) => `${options.baseUrl}${org(id)}/reports/${report}?${query}&format=csv`,

    // Fatura ve borçlar (M4)
    listInvoices: (id: string, kind?: 'sales' | 'credit_note' | 'bill') =>
      call(z.array(InvoiceSummary), 'GET', `${org(id)}/invoices${kind ? `?kind=${kind}` : ''}`),
    getInvoice: (id: string, invoiceId: string) => call(Invoice, 'GET', `${org(id)}/invoices/${encodeURIComponent(invoiceId)}`),
    createInvoice: (id: string, body: CreateInvoiceBody) => call(Invoice, 'POST', `${org(id)}/invoices`, body),
    updateInvoice: (id: string, invoiceId: string, body: UpdateInvoiceBody) =>
      call(Invoice, 'PATCH', `${org(id)}/invoices/${encodeURIComponent(invoiceId)}`, body),
    invoiceAction: (id: string, invoiceId: string, action: 'submit' | 'approve' | 'reject' | 'post') =>
      call(Invoice, 'POST', `${org(id)}/invoices/${encodeURIComponent(invoiceId)}/${action}`),
    voidInvoice: (id: string, invoiceId: string, date: string, reason?: string) =>
      call(Invoice, 'POST', `${org(id)}/invoices/${encodeURIComponent(invoiceId)}/void`, { date, ...(reason ? { reason } : {}) }),
    createCreditNote: (id: string, invoiceId: string, body: CreateCreditNoteBody) =>
      call(Invoice, 'POST', `${org(id)}/invoices/${encodeURIComponent(invoiceId)}/credit-notes`, body),
    recordPayment: (id: string, invoiceId: string, body: RecordPaymentBody) =>
      call(PaymentView, 'POST', `${org(id)}/invoices/${encodeURIComponent(invoiceId)}/payments`, body),
    paymentAction: (id: string, paymentId: string, action: 'submit' | 'approve' | 'reject' | 'post') =>
      call(PaymentView, 'POST', `${org(id)}/payments/${encodeURIComponent(paymentId)}/${action}`),
    voidPayment: (id: string, paymentId: string, date: string, reason?: string) =>
      call(PaymentView, 'POST', `${org(id)}/payments/${encodeURIComponent(paymentId)}/void`, { date, ...(reason ? { reason } : {}) }),
    invoicePdfUrl: (id: string, invoiceId: string) => `${options.baseUrl}${org(id)}/invoices/${encodeURIComponent(invoiceId)}/pdf`,
    uploadInvoiceAttachment: async (id: string, invoiceId: string, file: Blob, name: string) => {
      const response = await doFetch(`${options.baseUrl}${org(id)}/invoices/${encodeURIComponent(invoiceId)}/attachments`, {
        method: 'POST', credentials: 'include', body: file,
        headers: { ...options.headers, 'content-type': 'application/octet-stream', 'x-file-name': encodeURIComponent(name) },
      });
      const json: unknown = await response.json().catch(() => null);
      if (!response.ok) {
        const parsed = ErrorBody.safeParse(json);
        throw new ApiError(response.status, parsed.success ? parsed.data.error.code : 'http_error', parsed.success ? parsed.data.error.message : `HTTP ${response.status}`);
      }
      return AttachmentInfo.parse(json);
    },
    invoiceProfile: (id: string) => call(InvoiceProfile, 'GET', `${org(id)}/invoice-profile`),
    // Şirket profili ve uyum takvimi (K211)
    companyProfile: (id: string) => call(CompanyProfile, 'GET', `${org(id)}/company-profile`),
    updateCompanyProfile: (id: string, body: UpdateCompanyProfileBody) => call(CompanyProfile, 'PUT', `${org(id)}/company-profile`, body),
    complianceCalendar: (id: string, window: { from?: string; to?: string } = {}) => {
      const q = new URLSearchParams(Object.entries(window).filter(([, v]) => v) as [string, string][]).toString();
      return call(ComplianceCalendar, 'GET', `${org(id)}/compliance${q ? `?${q}` : ''}`);
    },
    setComplianceStatus: (id: string, body: SetComplianceStatusBody) => call(ok, 'PUT', `${org(id)}/compliance/status`, body),
    createCustomCompliance: (id: string, body: CreateCustomComplianceBody) => call(CustomComplianceItem, 'POST', `${org(id)}/compliance/custom`, body),
    updateCustomCompliance: (id: string, itemId: string, body: UpdateCustomComplianceBody) =>
      call(CustomComplianceItem, 'PATCH', `${org(id)}/compliance/custom/${encodeURIComponent(itemId)}`, body),
    archiveCustomCompliance: (id: string, itemId: string) => call(ok, 'DELETE', `${org(id)}/compliance/custom/${encodeURIComponent(itemId)}`),
    updateInvoiceProfile: (id: string, body: UpdateInvoiceProfileBody) => call(InvoiceProfile, 'PUT', `${org(id)}/invoice-profile`, body),
    // Destek ve geri bildirim (K116–K120)
    listSupportTickets: () => call(z.object({ items: z.array(SupportTicketSummary) }), 'GET', '/v1/support/tickets'),
    createSupportTicket: (body: { type: SupportType; title: string; description: string; locale?: 'tr' | 'en'; path?: string; organizationId?: string; ref?: string }) =>
      call(SupportTicketSummary, 'POST', '/v1/support/tickets', body),
    getSupportTicket: (ticketId: string) => call(SupportTicket, 'GET', `/v1/support/tickets/${encodeURIComponent(ticketId)}`),
    replySupportTicket: (ticketId: string, body: string) => call(SupportReplyResult, 'POST', `/v1/support/tickets/${encodeURIComponent(ticketId)}/messages`, { body }),
    markSupportRead: (ticketId: string) => call(ok, 'POST', `/v1/support/tickets/${encodeURIComponent(ticketId)}/read`),
    uploadSupportAttachment: async (ticketId: string, file: Blob, name: string) => {
      const response = await doFetch(`${options.baseUrl}/v1/support/tickets/${encodeURIComponent(ticketId)}/attachments`, {
        method: 'POST', credentials: 'include', body: file,
        headers: { ...options.headers, 'content-type': 'application/octet-stream', 'x-file-name': encodeURIComponent(name) },
      });
      const json: unknown = await response.json().catch(() => null);
      if (!response.ok) {
        const parsed = ErrorBody.safeParse(json);
        throw new ApiError(response.status, parsed.success ? parsed.data.error.code : 'http_error', parsed.success ? parsed.data.error.message : `HTTP ${response.status}`);
      }
      return AttachmentInfo.parse(json);
    },
    supportAttachmentUrl: (ticketId: string, attachmentId: string) =>
      `${options.baseUrl}/v1/support/tickets/${encodeURIComponent(ticketId)}/attachments/${encodeURIComponent(attachmentId)}`,
    // Destek kuyruğu (platform paneli; yalnız yetkili yönetici, başkasına 404)
    platformSupportReply: (ticketId: string, body: { body: string; internal: boolean; status?: string }) =>
      call(SupportReplyResult, 'POST', `/v1/platform/support/${encodeURIComponent(ticketId)}/messages`, body),
    platformSupportStatus: (ticketId: string, status: string) =>
      call(z.object({ id: z.uuid(), status: z.string() }), 'POST', `/v1/platform/support/${encodeURIComponent(ticketId)}/status`, { status }),
    /** K164–K166: rehber profilini gerekçeyle kilitle / kilidi aç (platform paneli; başkasına 404). */
    platformDirectoryLock: (profileId: string, lock: boolean, reason: string) =>
      call(PlatformDirectoryLock, 'POST', `/v1/platform/directory/${encodeURIComponent(profileId)}/${lock ? 'lock' : 'unlock'}`, { reason }),
    aging: (id: string, kind: 'receivable' | 'payable', asOf: string) =>
      call(AgingReport, 'GET', `${org(id)}/reports/${kind === 'receivable' ? 'ar' : 'ap'}-aging?asOf=${asOf}`),
    // G3 vergi oranları (K172–K178)
    listTaxRates: (id: string) => call(TaxRate.array(), 'GET', `${org(id)}/tax-rates`),
    createTaxRate: (id: string, body: CreateTaxRateBody) => call(TaxRate, 'POST', `${org(id)}/tax-rates`, body),
    addTaxRateVersion: (id: string, rateId: string, body: AddTaxRateVersionBody) =>
      call(TaxRate, 'POST', `${org(id)}/tax-rates/${encodeURIComponent(rateId)}/versions`, body),
    setTaxRateArchived: (id: string, rateId: string, archived: boolean) =>
      call(TaxRate, 'POST', `${org(id)}/tax-rates/${encodeURIComponent(rateId)}/${archived ? 'archive' : 'unarchive'}`, {}),
    // Ülke paketi (K187–K193): önizleme/kabul edilmiş sürüm, açık kabul, öğeleri benimseme
    getCountryPack: (id: string) => call(CountryPackState, 'GET', `${org(id)}/country-pack`),
    acceptCountryPack: (id: string, body: AcceptCountryPackBody) => call(CountryPackState, 'POST', `${org(id)}/country-pack`, body),
    adoptCountryPackItems: (id: string, body: AdoptCountryPackBody) => call(CountryPackAdoptResult, 'POST', `${org(id)}/country-pack/adopt`, body),
    taxSummary: (id: string, from: string, to: string) => call(TaxSummary, 'GET', `${org(id)}/reports/tax-summary?from=${from}&to=${to}`),
    /** G4 (K186): gerçekleşmemiş kur farkı; kurlar elle girilir (`{ USD: '35' }`), kayda alınmaz. */
    unrealizedFx: (id: string, asOf: string, rates: Record<string, string>) => {
      const r = Object.entries(rates).filter(([, v]) => v.trim()).map(([k, v]) => `${k}:${v.trim()}`).join(',');
      return call(UnrealizedFx, 'GET', `${org(id)}/reports/unrealized-fx?asOf=${asOf}${r ? `&rates=${encodeURIComponent(r)}` : ''}`);
    },
  };
}

export type AccroraClient = ReturnType<typeof createClient>;
