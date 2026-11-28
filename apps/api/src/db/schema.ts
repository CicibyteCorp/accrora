// Veritabanı şeması (Drizzle). Migrasyonlar `drizzle/` altındaki SQL dosyalarıdır;
// RLS politikaları, roller ve güvenlik fonksiyonları elle yazılmış migrasyondadır (0001_rls.sql).
import { sql } from 'drizzle-orm';
import { accountSubtypes, accountTypes, supportedCurrencies } from '@accrora/core';
import {
  bigint,
  boolean,
  check,
  date,
  foreignKey,
  index,
  inet,
  integer,
  jsonb,
  pgTable,
  smallint,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

const createdAt = () => timestamp('created_at', { withTimezone: true }).notNull().defaultNow();
const updatedAt = () => timestamp('updated_at', { withTimezone: true }).notNull().defaultNow();

// ---------------- Kimlik (Better Auth). Kiracı verisi değildir; RLS yok. ----------------

export const authUser = pgTable('auth_user', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  email: text('email').notNull().unique(),
  emailVerified: boolean('email_verified').notNull().default(false),
  image: text('image'),
  twoFactorEnabled: boolean('two_factor_enabled').default(false),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const authSession = pgTable(
  'auth_session',
  {
    id: text('id').primaryKey(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    token: text('token').notNull().unique(),
    ipAddress: text('ip_address'),
    userAgent: text('user_agent'),
    userId: text('user_id').notNull().references(() => authUser.id, { onDelete: 'cascade' }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index('auth_session_user_id_idx').on(t.userId)],
);

export const authAccount = pgTable(
  'auth_account',
  {
    id: text('id').primaryKey(),
    accountId: text('account_id').notNull(),
    providerId: text('provider_id').notNull(),
    userId: text('user_id').notNull().references(() => authUser.id, { onDelete: 'cascade' }),
    accessToken: text('access_token'),
    refreshToken: text('refresh_token'),
    idToken: text('id_token'),
    accessTokenExpiresAt: timestamp('access_token_expires_at', { withTimezone: true }),
    refreshTokenExpiresAt: timestamp('refresh_token_expires_at', { withTimezone: true }),
    scope: text('scope'),
    password: text('password'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index('auth_account_user_id_idx').on(t.userId)],
);

export const authVerification = pgTable(
  'auth_verification',
  {
    id: text('id').primaryKey(),
    identifier: text('identifier').notNull(),
    value: text('value').notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index('auth_verification_identifier_idx').on(t.identifier)],
);

export const authTwoFactor = pgTable(
  'auth_two_factor',
  {
    id: text('id').primaryKey(),
    secret: text('secret').notNull(),
    backupCodes: text('backup_codes').notNull(),
    userId: text('user_id').notNull().references(() => authUser.id, { onDelete: 'cascade' }),
    verified: boolean('verified').default(true),
    failedVerificationCount: integer('failed_verification_count').default(0),
    lockedUntil: timestamp('locked_until', { withTimezone: true }),
  },
  (t) => [index('auth_two_factor_user_id_idx').on(t.userId), index('auth_two_factor_secret_idx').on(t.secret)],
);

export const authRateLimit = pgTable('auth_rate_limit', {
  id: text('id').primaryKey(),
  key: text('key').notNull().unique(),
  count: integer('count').notNull(),
  lastRequest: bigint('last_request', { mode: 'number' }).notNull(),
});

// ---------------- Kiracı modeli: faturalama hesabı → organizasyon → üyelik → rol ----------------

export const roleValues = ['owner', 'admin', 'accountant', 'member', 'viewer'] as const;
export const organizationStatusValues = [
  'trial', 'active', 'grace', 'suspended', 'cancelled', 'deletion_requested',
] as const;

export const billingAccount = pgTable(
  'billing_account',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    name: text('name').notNull(),
    ownerUserId: text('owner_user_id').notNull().references(() => authUser.id, { onDelete: 'restrict' }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index('billing_account_owner_idx').on(t.ownerUserId)],
);

/** Organizasyon kiracıdır: `organization.id` diğer tablolardaki `tenant_id` değeridir. */
export const organization = pgTable(
  'organization',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    billingAccountId: uuid('billing_account_id').notNull().references(() => billingAccount.id, { onDelete: 'restrict' }),
    displayName: text('display_name').notNull(),
    legalName: text('legal_name'),
    baseCurrency: text('base_currency').notNull(),
    locale: text('locale').notNull(),
    timezone: text('timezone').notNull(),
    status: text('status').notNull().default('active'),
    createdBy: text('created_by').notNull().references(() => authUser.id, { onDelete: 'restrict' }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index('organization_billing_account_idx').on(t.billingAccountId),
    // Yevmiye kayıtları (kiracı, para birimi) çiftiyle organizasyonun ana para birimine bağlanır (K6).
    unique('organization_id_currency_uq').on(t.id, t.baseCurrency),
    check('organization_base_currency_check', sql`${t.baseCurrency} ~ '^[A-Z]{3}$'`),
    // Liste packages/core'dan gelir; çekirdeğe para birimi eklemek yeni bir migrasyon gerektirir (kayma testi).
    check(
      'organization_base_currency_supported_check',
      sql.raw(`base_currency in (${supportedCurrencies.map((c) => `'${c}'`).join(', ')})`),
    ),
    check('organization_locale_check', sql`${t.locale} in ('tr', 'en')`),
    check('organization_display_name_check', sql`length(btrim(${t.displayName})) between 1 and 200`),
    check(
      'organization_status_check',
      sql`${t.status} in ('trial', 'active', 'grace', 'suspended', 'cancelled', 'deletion_requested')`,
    ),
  ],
);

export const membership = pgTable(
  'membership',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id').notNull().references(() => organization.id, { onDelete: 'restrict' }),
    userId: text('user_id').notNull().references(() => authUser.id, { onDelete: 'restrict' }),
    role: text('role').notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('membership_tenant_user_uq').on(t.tenantId, t.userId),
    index('membership_user_idx').on(t.userId),
    check('membership_role_check', sql`${t.role} in ('owner', 'admin', 'accountant', 'member', 'viewer')`),
  ],
);

export const invitation = pgTable(
  'invitation',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id').notNull().references(() => organization.id, { onDelete: 'restrict' }),
    email: text('email').notNull(),
    role: text('role').notNull(),
    /** Ham belirteç yalnız e-postada gider; veritabanında SHA-256 özeti durur. */
    tokenHash: text('token_hash').notNull().unique(),
    invitedBy: text('invited_by').notNull().references(() => authUser.id, { onDelete: 'restrict' }),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    acceptedAt: timestamp('accepted_at', { withTimezone: true }),
    acceptedBy: text('accepted_by').references(() => authUser.id, { onDelete: 'restrict' }),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    index('invitation_tenant_idx').on(t.tenantId, t.createdAt),
    uniqueIndex('invitation_pending_email_uq')
      .on(t.tenantId, sql`lower(${t.email})`)
      .where(sql`${t.acceptedAt} is null and ${t.revokedAt} is null`),
    check('invitation_role_check', sql`${t.role} in ('admin', 'accountant', 'member', 'viewer')`),
    check('invitation_email_check', sql`${t.email} = lower(${t.email}) and position('@' in ${t.email}) > 1`),
  ],
);

/** Yalnız eklenen denetim kaydı: güncelleme ve silme tetikleyiciyle engellenir. */
export const auditLog = pgTable(
  'audit_log',
  {
    id: bigint('id', { mode: 'bigint' }).primaryKey().generatedAlwaysAsIdentity(),
    tenantId: uuid('tenant_id').references(() => organization.id, { onDelete: 'restrict' }),
    actorUserId: text('actor_user_id'),
    action: text('action').notNull(),
    targetType: text('target_type'),
    targetId: text('target_id'),
    metadata: jsonb('metadata').$type<Record<string, unknown>>().notNull().default({}),
    ipAddress: inet('ip_address'),
    userAgent: text('user_agent'),
    createdAt: createdAt(),
  },
  (t) => [
    index('audit_log_tenant_created_idx').on(t.tenantId, t.createdAt),
    index('audit_log_actor_idx').on(t.actorUserId),
  ],
);

// ---------------- E-posta gönderim kaydı (sınırlar için) ----------------

export const mailKindValues = ['verification', 'password_reset', 'invitation'] as const;
export const mailStatusValues = ['pending', 'sent', 'failed'] as const;

/**
 * Her e-posta gönderimi için bir satır: alıcı adresi değil yalnız SHA-256 özeti, içerik yok.
 * Gönderim sınırları (alıcı, gönderen, organizasyon, genel) bu tablodan sayılır. Uygulama rolü tabloya
 * doğrudan erişemez (RLS açık, politika yok, yetki yok); yalnız app.reserve_mail / app.finish_mail (0012).
 */
export const mailDelivery = pgTable(
  'mail_delivery',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    kind: text('kind').notNull(),
    recipientHash: text('recipient_hash').notNull(),
    senderUserId: text('sender_user_id'),
    tenantId: uuid('tenant_id').references(() => organization.id, { onDelete: 'restrict' }),
    status: text('status').notNull().default('pending'),
    errorCode: text('error_code'),
    createdAt: createdAt(),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
  },
  (t) => [
    index('mail_delivery_created_idx').on(t.createdAt),
    index('mail_delivery_recipient_idx').on(t.recipientHash, t.createdAt),
    index('mail_delivery_sender_idx').on(t.senderUserId, t.createdAt),
    index('mail_delivery_tenant_idx').on(t.tenantId, t.createdAt),
    check('mail_delivery_kind_check', sql.raw(`kind in (${mailKindValues.map((v) => `'${v}'`).join(', ')})`)),
    check('mail_delivery_status_check', sql.raw(`status in (${mailStatusValues.map((v) => `'${v}'`).join(', ')})`)),
    check('mail_delivery_recipient_hash_check', sql`${t.recipientHash} ~ '^[0-9a-f]{64}$'`),
    check('mail_delivery_error_code_check', sql`${t.errorCode} is null or ${t.errorCode} ~ '^[A-Za-z0-9_]{1,40}$'`),
  ],
);

// ---------------- Defter (M2) ----------------

const quote = (values: readonly string[]) => values.map((v) => `'${v}'`).join(', ');
const subtypeCheck = accountTypes
  .map((type) => `(type = '${type}' and subtype in (${quote(accountSubtypes[type])}))`)
  .join(' or ');

/** Para birimleri ve ondalık basamakları (A2); içerik packages/core ile aynıdır (test denetler). */
export const currency = pgTable(
  'currency',
  {
    code: text('code').primaryKey(),
    minorUnits: smallint('minor_units').notNull(),
  },
  (t) => [check('currency_minor_units_check', sql`${t.minorUnits} between 0 and 4`)],
);

/** Kiracı başına defter ayarları: onay zorunluluğu, kilit tarihi, kayıt numarası sayacı. */
export const ledgerSettings = pgTable(
  'ledger_settings',
  {
  tenantId: uuid('tenant_id').primaryKey().references(() => organization.id, { onDelete: 'restrict' }),
  requireApproval: boolean('require_approval').notNull().default(false),
  lockedThrough: date('locked_through', { mode: 'string' }),
  /** Kilidi geri almak (yeniden açmak) için tek kullanımlık gerekçe; tetikleyici denetim kaydına yazar ve temizler. */
  lockChangeReason: text('lock_change_reason'),
  nextEntryNumber: bigint('next_entry_number', { mode: 'bigint' }).notNull().default(sql`1`),
  /** Mali yılın başladığı ay (1–12); raporlarda dönem kârı / geçmiş yıllar ayrımı buna göre yapılır (A14). */
  fiscalYearStartMonth: smallint('fiscal_year_start_month').notNull().default(1),
  updatedAt: updatedAt(),
  },
  (t) => [
    check('ledger_settings_fiscal_month_check', sql`${t.fiscalYearStartMonth} between 1 and 12`),
    check('ledger_settings_lock_range_check', sql`${t.lockedThrough} is null or ${t.lockedThrough} between '1900-01-01' and '2200-12-31'`),
  ],
);

export const account = pgTable(
  'account',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id').notNull().references(() => organization.id, { onDelete: 'restrict' }),
    code: text('code').notNull(),
    name: text('name').notNull(),
    type: text('type').notNull(),
    subtype: text('subtype').notNull(),
    isContra: boolean('is_contra').notNull().default(false),
    normalBalance: text('normal_balance').notNull().generatedAlwaysAs(
      sql`case when (type in ('asset', 'expense')) <> is_contra then 'debit' else 'credit' end`,
    ),
    status: text('status').notNull().default('active'),
    description: text('description'),
    templateKey: text('template_key'),
    createdBy: text('created_by').references(() => authUser.id, { onDelete: 'restrict' }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    archivedAt: timestamp('archived_at', { withTimezone: true }),
  },
  (t) => [
    unique('account_tenant_id_uq').on(t.tenantId, t.id),
    uniqueIndex('account_tenant_code_uq').on(t.tenantId, sql`lower(${t.code})`),
    check('account_type_check', sql.raw(`type in (${quote(accountTypes)})`)),
    check('account_subtype_check', sql.raw(subtypeCheck)),
    check('account_status_check', sql`${t.status} in ('active', 'archived')`),
    check('account_code_check', sql`${t.code} ~ '^[0-9A-Za-z.-]{1,20}$'`),
    check('account_name_check', sql`length(btrim(${t.name})) between 1 and 200`),
  ],
);

export const journalEntry = pgTable(
  'journal_entry',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id').notNull().references(() => organization.id, { onDelete: 'restrict' }),
    entryNumber: bigint('entry_number', { mode: 'bigint' }),
    entryType: text('entry_type').notNull().default('standard'),
    entryDate: date('entry_date', { mode: 'string' }).notNull(),
    currency: text('currency').notNull().references(() => currency.code, { onDelete: 'restrict' }),
    description: text('description').notNull().default(''),
    status: text('status').notNull().default('draft'),
    sourceType: text('source_type'),
    sourceId: text('source_id'),
    reversalOf: uuid('reversal_of'),
    idempotencyKey: text('idempotency_key'),
    /** İsteğin özeti: aynı anahtarla farklı içerik gelirse çakışma olarak reddedilir. */
    requestHash: text('request_hash'),
    /** Kaydı oluşturan ve içeriğini (başlık veya satır) değiştiren herkes; tetikleyiciler doldurur. Onaylayamazlar. */
    contributors: text('contributors').array().notNull().default(sql`'{}'::text[]`),
    createdBy: text('created_by').references(() => authUser.id, { onDelete: 'restrict' }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    submittedBy: text('submitted_by').references(() => authUser.id, { onDelete: 'restrict' }),
    submittedAt: timestamp('submitted_at', { withTimezone: true }),
    approvedBy: text('approved_by').references(() => authUser.id, { onDelete: 'restrict' }),
    approvedAt: timestamp('approved_at', { withTimezone: true }),
    postedBy: text('posted_by').references(() => authUser.id, { onDelete: 'restrict' }),
    postedAt: timestamp('posted_at', { withTimezone: true }),
  },
  (t) => [
    unique('journal_entry_tenant_id_uq').on(t.tenantId, t.id),
    unique('journal_entry_tenant_id_currency_uq').on(t.tenantId, t.id, t.currency),
    uniqueIndex('journal_entry_idempotency_uq').on(t.tenantId, t.idempotencyKey).where(sql`${t.idempotencyKey} is not null`),
    uniqueIndex('journal_entry_reversal_uq').on(t.tenantId, t.reversalOf).where(sql`${t.reversalOf} is not null`),
    uniqueIndex('journal_entry_number_uq').on(t.tenantId, t.entryNumber).where(sql`${t.entryNumber} is not null`),
    index('journal_entry_tenant_date_idx').on(t.tenantId, t.entryDate),
    index('journal_entry_tenant_status_idx').on(t.tenantId, t.status),
    foreignKey({ name: 'journal_entry_org_currency_fk', columns: [t.tenantId, t.currency], foreignColumns: [organization.id, organization.baseCurrency] }),
    foreignKey({ name: 'journal_entry_reversal_fk', columns: [t.tenantId, t.reversalOf], foreignColumns: [t.tenantId, t.id] }),
    check('journal_entry_type_check', sql`${t.entryType} in ('standard', 'opening', 'reversal')`),
    check('journal_entry_status_check', sql`${t.status} in ('draft', 'pending_approval', 'approved', 'posted')`),
    check('journal_entry_reversal_check', sql`(${t.entryType} = 'reversal') = (${t.reversalOf} is not null)`),
    check('journal_entry_source_check', sql`(${t.sourceType} is null and ${t.sourceId} is null) or (length(${t.sourceType}) between 1 and 50 and length(${t.sourceId}) between 1 and 200)`),
    check('journal_entry_idempotency_check', sql`${t.idempotencyKey} is null or length(${t.idempotencyKey}) between 1 and 200`),
    check('journal_entry_description_check', sql`length(${t.description}) <= 500`),
    check('journal_entry_date_range_check', sql`${t.entryDate} between '1900-01-01' and '2200-12-31'`),
  ],
);

export const journalLine = pgTable(
  'journal_line',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id').notNull(),
    entryId: uuid('entry_id').notNull(),
    lineNo: integer('line_no').notNull(),
    accountId: uuid('account_id').notNull(),
    /** Borç pozitif, alacak negatif; en küçük para biriminde (A1, A6). */
    amountMinor: bigint('amount_minor', { mode: 'bigint' }).notNull(),
    currency: text('currency').notNull().references(() => currency.code, { onDelete: 'restrict' }),
    description: text('description'),
  },
  (t) => [
    uniqueIndex('journal_line_entry_no_uq').on(t.entryId, t.lineNo),
    index('journal_line_tenant_account_idx').on(t.tenantId, t.accountId),
    // Bileşik anahtarlar: satır yalnız aynı kiracının kaydına ve hesabına, kaydın para biriminde bağlanır.
    foreignKey({ name: 'journal_line_entry_fk', columns: [t.tenantId, t.entryId, t.currency], foreignColumns: [journalEntry.tenantId, journalEntry.id, journalEntry.currency] }).onDelete('cascade'),
    foreignKey({ name: 'journal_line_account_fk', columns: [t.tenantId, t.accountId], foreignColumns: [account.tenantId, account.id] }).onDelete('restrict'),
    check('journal_line_amount_check', sql`${t.amountMinor} <> 0`),
    check('journal_line_no_check', sql`${t.lineNo} between 1 and 1000`),
  ],
);

// ---------------- Günlük defter tutma (M3) ----------------

export const attachmentContentTypes = ['application/pdf', 'image/png', 'image/jpeg', 'image/webp'] as const;

/** Müşteri ve tedarikçi. Silinmez, arşivlenir (belgeler ona bağlı kalır). */
export const contact = pgTable(
  'contact',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id').notNull().references(() => organization.id, { onDelete: 'restrict' }),
    kind: text('kind').notNull(),
    name: text('name').notNull(),
    email: text('email'),
    taxId: text('tax_id'),
    notes: text('notes'),
    status: text('status').notNull().default('active'),
    createdBy: text('created_by').references(() => authUser.id, { onDelete: 'restrict' }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique('contact_tenant_id_uq').on(t.tenantId, t.id),
    index('contact_tenant_name_idx').on(t.tenantId, t.name),
    check('contact_kind_check', sql`${t.kind} in ('customer', 'vendor', 'both')`),
    check('contact_status_check', sql`${t.status} in ('active', 'archived')`),
    check('contact_name_check', sql`length(btrim(${t.name})) between 1 and 200`),
    check('contact_email_check', sql`${t.email} is null or (length(${t.email}) <= 320 and position('@' in ${t.email}) > 1)`),
    check('contact_tax_id_check', sql`${t.taxId} is null or length(${t.taxId}) <= 50`),
    check('contact_notes_check', sql`${t.notes} is null or length(${t.notes}) <= 1000`),
  ],
);

/**
 * Gelir veya gider belgesi. Muhasebe etkisi yalnız bağlı yevmiye kaydındadır (journal_entry_id);
 * belgenin durumu o kaydın durumudur. Kayıt taslaktan çıkınca belge değişmez.
 */
export const ledgerDocument = pgTable(
  'ledger_document',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id').notNull().references(() => organization.id, { onDelete: 'restrict' }),
    kind: text('kind').notNull(),
    docDate: date('doc_date', { mode: 'string' }).notNull(),
    contactId: uuid('contact_id'),
    description: text('description').notNull().default(''),
    reference: text('reference'),
    amountMinor: bigint('amount_minor', { mode: 'bigint' }).notNull(),
    currency: text('currency').notNull().references(() => currency.code, { onDelete: 'restrict' }),
    categoryAccountId: uuid('category_account_id').notNull(),
    paymentAccountId: uuid('payment_account_id').notNull(),
    journalEntryId: uuid('journal_entry_id').notNull(),
    idempotencyKey: text('idempotency_key'),
    requestHash: text('request_hash'),
    createdBy: text('created_by').references(() => authUser.id, { onDelete: 'restrict' }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique('ledger_document_tenant_id_uq').on(t.tenantId, t.id),
    uniqueIndex('ledger_document_entry_uq').on(t.journalEntryId),
    uniqueIndex('ledger_document_idempotency_uq').on(t.tenantId, t.idempotencyKey).where(sql`${t.idempotencyKey} is not null`),
    index('ledger_document_tenant_date_idx').on(t.tenantId, t.docDate),
    index('ledger_document_duplicate_idx').on(t.tenantId, t.kind, t.amountMinor),
    foreignKey({ name: 'ledger_document_entry_fk', columns: [t.tenantId, t.journalEntryId], foreignColumns: [journalEntry.tenantId, journalEntry.id] }).onDelete('restrict'),
    foreignKey({ name: 'ledger_document_category_fk', columns: [t.tenantId, t.categoryAccountId], foreignColumns: [account.tenantId, account.id] }).onDelete('restrict'),
    foreignKey({ name: 'ledger_document_payment_fk', columns: [t.tenantId, t.paymentAccountId], foreignColumns: [account.tenantId, account.id] }).onDelete('restrict'),
    foreignKey({ name: 'ledger_document_contact_fk', columns: [t.tenantId, t.contactId], foreignColumns: [contact.tenantId, contact.id] }).onDelete('restrict'),
    foreignKey({ name: 'ledger_document_org_currency_fk', columns: [t.tenantId, t.currency], foreignColumns: [organization.id, organization.baseCurrency] }),
    check('ledger_document_kind_check', sql`${t.kind} in ('expense', 'income')`),
    check('ledger_document_amount_check', sql`${t.amountMinor} > 0`),
    check('ledger_document_date_range_check', sql`${t.docDate} between '1900-01-01' and '2200-12-31'`),
    check('ledger_document_description_check', sql`length(${t.description}) <= 500`),
    check('ledger_document_reference_check', sql`${t.reference} is null or length(${t.reference}) between 1 and 100`),
    check('ledger_document_idempotency_check', sql`${t.idempotencyKey} is null or length(${t.idempotencyKey}) between 1 and 200`),
  ],
);

/** Fiş eki: dosya diskte (web kökü dışında, özel dizin), burada yalnız üst veri. Yalnız eklenir. */
export const attachment = pgTable(
  'attachment',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id').notNull().references(() => organization.id, { onDelete: 'restrict' }),
    documentId: uuid('document_id').notNull(),
    /** Sunucunun ürettiği ad: "<tenant_id>/<uuid>". Kullanıcı adından türetilmez. */
    storageKey: text('storage_key').notNull().unique(),
    displayName: text('display_name').notNull(),
    contentType: text('content_type').notNull(),
    sizeBytes: integer('size_bytes').notNull(),
    sha256: text('sha256').notNull(),
    createdBy: text('created_by').references(() => authUser.id, { onDelete: 'restrict' }),
    createdAt: createdAt(),
  },
  (t) => [
    index('attachment_document_idx').on(t.tenantId, t.documentId),
    foreignKey({ name: 'attachment_document_fk', columns: [t.tenantId, t.documentId], foreignColumns: [ledgerDocument.tenantId, ledgerDocument.id] }).onDelete('restrict'),
    check('attachment_storage_key_check', sql`${t.storageKey} ~ ('^' || ${t.tenantId}::text || '/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$')`),
    check('attachment_content_type_check', sql.raw(`content_type in (${attachmentContentTypes.map((c) => `'${c}'`).join(', ')})`)),
    check('attachment_size_check', sql`${t.sizeBytes} between 1 and 10485760`),
    check('attachment_sha256_check', sql`${t.sha256} ~ '^[0-9a-f]{64}$'`),
    check('attachment_name_check', sql`length(${t.displayName}) between 1 and 200 and ${t.displayName} !~ '[/\\\\[:cntrl:]]'`),
  ],
);
