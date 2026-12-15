// Veritabanı şeması (Drizzle). Migrasyonlar `drizzle/` altındaki SQL dosyalarıdır;
// RLS politikaları, roller ve güvenlik fonksiyonları elle yazılmış migrasyondadır (0001_rls.sql).
import { sql } from 'drizzle-orm';
import { accountSubtypes, accountTypes, countryCodes, supportedCurrencies } from '@accrora/core';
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
  numeric,
  pgTable,
  primaryKey,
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
  /** Kullanıcı türü (K156, 0029): business | accountant | advisor | null. Yetki vermez. */
  accountType: text('account_type'),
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
  (t) => [
    index('auth_account_user_id_idx').on(t.userId),
    // 0019: bir sağlayıcı hesabı tek kullanıcıya; sosyal hesapta sağlayıcı belirteci saklanmaz (K87).
    uniqueIndex('auth_account_provider_account_uq').on(t.providerId, t.accountId),
    check('auth_account_no_provider_tokens', sql`${t.providerId} = 'credential' OR (${t.accessToken} IS NULL AND ${t.refreshToken} IS NULL AND ${t.idToken} IS NULL AND ${t.accessTokenExpiresAt} IS NULL AND ${t.refreshTokenExpiresAt} IS NULL)`),
  ],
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
    /** ISO 3166-1 alpha-2 (K126); 0023'ten önceki organizasyonlarda null. */
    country: text('country'),
    /** Gelecekteki ülke paketi kancası (K132): paket yok, null. Uygulama rolü yazamaz. */
    countryPackId: text('country_pack_id'),
    countryPackVersion: text('country_pack_version'),
    /** Yapılandırılmış adres (K147); hepsi isteğe bağlı, eski organizasyonlarda null. Ülke `country` sütunudur. */
    addressLine1: text('address_line1'),
    addressLine2: text('address_line2'),
    addressCity: text('address_city'),
    addressRegion: text('address_region'),
    addressPostalCode: text('address_postal_code'),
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
    // Liste packages/core'dan (region.ts); ülke eklemek/çıkarmak yeni migrasyon ister (kayma testi).
    check(
      'organization_country_supported_check',
      sql.raw(`country is null or country in (${countryCodes.map((c) => `'${c}'`).join(', ')})`),
    ),
    check(
      'organization_country_pack_check',
      sql`(${t.countryPackId} is null) = (${t.countryPackVersion} is null) and (${t.countryPackId} is null or ${t.countryPackId} ~ '^[a-z]{2}(-[a-z0-9]{1,20})?$') and (${t.countryPackVersion} is null or ${t.countryPackVersion} ~ '^[0-9A-Za-z.+-]{1,40}$')`,
    ),
    check('organization_display_name_check', sql`length(btrim(${t.displayName})) between 1 and 200`),
    // Adres parçaları: boş metin yok (null), uzunluk sınırı, denetim/yön/sıfır genişlikli karakter yok (K147).
    check(
      'organization_address_check',
      sql.raw([['address_line1', 200], ['address_line2', 200], ['address_city', 100], ['address_region', 100], ['address_postal_code', 20]]
        .map(([c, n]) => `(${c} is null or (char_length(${c}) between 1 and ${n} and ${c} = btrim(${c}) and ${c} !~ '[[:cntrl:]\\u200b-\\u200f\\u2028\\u2029\\u202a-\\u202e\\u2066-\\u2069\\ufeff]'))`)
        .join(' and ')),
    ),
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

export const mailKindValues = ['verification', 'password_reset', 'invitation', 'support'] as const;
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
  /** Satış faturası ve alacak dekontu numara sayaçları (M4): yalnız kesinleştirmede, boşluksuz ilerler. */
  nextInvoiceNumber: bigint('next_invoice_number', { mode: 'bigint' }).notNull().default(sql`1`),
  nextCreditNoteNumber: bigint('next_credit_note_number', { mode: 'bigint' }).notNull().default(sql`1`),
  /** G4 (0034): gerçekleşen kur farkı hesabı (diğer gelir veya diğer gider, K183). */
  fxAccountId: uuid('fx_account_id'),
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
    /** İçe aktarma partisi (0024; yabancı anahtar app.import_batch, Drizzle şemasının dışında). */
    importBatchId: uuid('import_batch_id'),
    createdBy: text('created_by').references(() => authUser.id, { onDelete: 'restrict' }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    archivedAt: timestamp('archived_at', { withTimezone: true }),
    /** G4 (0034): hesap para birimi; yalnız kasa/banka ve kredi kartında, ana para biriminden farklı; null = ana para birimi (K184). */
    currency: text('currency'),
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
    /** G4 (0034): yabancı para belgesinden gelen satırda işlem para birimi, tutarı ve kuru; amountMinor ana para birimindedir. */
    txCurrency: text('tx_currency'),
    txAmountMinor: bigint('tx_amount_minor', { mode: 'bigint' }),
    exchangeRate: numeric('exchange_rate', { precision: 22, scale: 10 }),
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
    /** İçe aktarma partisi (0024). */
    importBatchId: uuid('import_batch_id'),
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
    // G3 (0033): amountMinor brüttür; vergi ayrı, net = brüt − vergi. Sürüme sabitli (K175).
    taxRateVersionId: uuid('tax_rate_version_id'),
    taxAccountId: uuid('tax_account_id'),
    taxMinor: bigint('tax_minor', { mode: 'bigint' }).notNull().default(sql`0`),
    taxComputedMinor: bigint('tax_computed_minor', { mode: 'bigint' }),
    // G4 (0034): yabancı para belgesinde kur ve ana para birimindeki brüt ve vergi; ana para biriminde null (K180).
    exchangeRate: numeric('exchange_rate', { precision: 22, scale: 10 }),
    baseAmountMinor: bigint('base_amount_minor', { mode: 'bigint' }),
    baseTaxMinor: bigint('base_tax_minor', { mode: 'bigint' }),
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
    documentId: uuid('document_id'),
    /** M4: tedarikçi faturası eki. Ek ya bir belgeye ya bir faturaya bağlıdır (ikisi birden değil). */
    invoiceId: uuid('invoice_id'),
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
    index('attachment_invoice_idx').on(t.tenantId, t.invoiceId),
    foreignKey({ name: 'attachment_document_fk', columns: [t.tenantId, t.documentId], foreignColumns: [ledgerDocument.tenantId, ledgerDocument.id] }).onDelete('restrict'),
    foreignKey({ name: 'attachment_invoice_fk', columns: [t.tenantId, t.invoiceId], foreignColumns: [invoice.tenantId, invoice.id] }).onDelete('restrict'),
    check('attachment_owner_check', sql`num_nonnulls(${t.documentId}, ${t.invoiceId}) = 1`),
    check('attachment_storage_key_check', sql`${t.storageKey} ~ ('^' || ${t.tenantId}::text || '/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$')`),
    check('attachment_content_type_check', sql.raw(`content_type in (${attachmentContentTypes.map((c) => `'${c}'`).join(', ')})`)),
    check('attachment_size_check', sql`${t.sizeBytes} between 1 and 10485760`),
    check('attachment_sha256_check', sql`${t.sha256} ~ '^[0-9a-f]{64}$'`),
    check('attachment_name_check', sql`length(${t.displayName}) between 1 and 200 and ${t.displayName} !~ '[/\\\\[:cntrl:]]'`),
  ],
);

// ---------------- Şirket logosu (K150) ----------------

export const logoContentTypes = ['image/png', 'image/jpeg', 'image/webp'] as const;
export const MAX_LOGO_BYTES = 1024 * 1024;

/**
 * Şirket logosu: dosya ek deposunda ("<kiracı>/<uuid>"). Kaldırma yumuşaktır: `removed_at` dolar, kayıt ve dosya kalır.
 * Kiracı başına en çok bir görünür logo. Uygulama rolü satır silemez; yalnız kaldırma sütunlarını yazar.
 */
export const organizationLogo = pgTable(
  'organization_logo',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id').notNull().references(() => organization.id, { onDelete: 'restrict' }),
    storageKey: text('storage_key').notNull().unique(),
    contentType: text('content_type').notNull(),
    sizeBytes: integer('size_bytes').notNull(),
    sha256: text('sha256').notNull(),
    createdBy: text('created_by').references(() => authUser.id, { onDelete: 'restrict' }),
    createdAt: createdAt(),
    removedAt: timestamp('removed_at', { withTimezone: true }),
    removedBy: text('removed_by').references(() => authUser.id, { onDelete: 'restrict' }),
  },
  (t) => [
    uniqueIndex('organization_logo_one_active').on(t.tenantId).where(sql`${t.removedAt} is null`),
    check('organization_logo_storage_key_check', sql`${t.storageKey} ~ ('^' || ${t.tenantId}::text || '/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$')`),
    check('organization_logo_content_type_check', sql.raw(`content_type in (${logoContentTypes.map((c) => `'${c}'`).join(', ')})`)),
    check('organization_logo_size_check', sql`${t.sizeBytes} between 1 and 1048576`),
    check('organization_logo_sha256_check', sql`${t.sha256} ~ '^[0-9a-f]{64}$'`),
  ],
);

// ---------------- Fatura ve borçlar (M4) ----------------

export const invoiceKindValues = ['sales', 'credit_note', 'bill'] as const;
export const paymentKindValues = ['receipt', 'payment'] as const;
export const MAX_INVOICE_LINES = 200;

/** Fatura üzerinde görünen organizasyon bilgileri (yasal ad, adres, vergi no). Kiracı başına bir satır. */
export const invoiceProfile = pgTable(
  'invoice_profile',
  {
    tenantId: uuid('tenant_id').primaryKey().references(() => organization.id, { onDelete: 'restrict' }),
    legalName: text('legal_name').notNull().default(''),
    address: text('address').notNull().default(''),
    taxId: text('tax_id').notNull().default(''),
    email: text('email').notNull().default(''),
    phone: text('phone').notNull().default(''),
    footer: text('footer').notNull().default(''),
    updatedAt: updatedAt(),
  },
  (t) => [
    check('invoice_profile_legal_name_check', sql`length(${t.legalName}) <= 300`),
    check('invoice_profile_address_check', sql`length(${t.address}) <= 500`),
    check('invoice_profile_tax_id_check', sql`length(${t.taxId}) <= 50`),
    check('invoice_profile_email_check', sql`length(${t.email}) <= 320`),
    check('invoice_profile_phone_check', sql`length(${t.phone}) <= 50`),
    check('invoice_profile_footer_check', sql`length(${t.footer}) <= 500`),
  ],
);

/**
 * Satış faturası, alacak dekontu ve tedarikçi faturası. Muhasebe etkisi yalnız bağlı yevmiye kaydındadır
 * (journal_entry_id); durum o kayıttan ve bağlı tahsilat/ödeme/dekont kayıtlarından hesaplanır (saklanmaz).
 * Numara yalnız kesinleştirmede verilir; kayıt taslaktan çıkınca fatura ve satırları değişmez.
 */
export const invoice = pgTable(
  'invoice',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id').notNull().references(() => organization.id, { onDelete: 'restrict' }),
    kind: text('kind').notNull(),
    contactId: uuid('contact_id').notNull(),
    issueDate: date('issue_date', { mode: 'string' }).notNull(),
    dueDate: date('due_date', { mode: 'string' }),
    number: bigint('number', { mode: 'bigint' }),
    supplierReference: text('supplier_reference'),
    terms: text('terms'),
    notes: text('notes').notNull().default(''),
    originalInvoiceId: uuid('original_invoice_id'),
    controlAccountId: uuid('control_account_id').notNull(),
    currency: text('currency').notNull().references(() => currency.code, { onDelete: 'restrict' }),
    totalMinor: bigint('total_minor', { mode: 'bigint' }).notNull(),
    journalEntryId: uuid('journal_entry_id').notNull(),
    idempotencyKey: text('idempotency_key'),
    requestHash: text('request_hash'),
    /** Kesim anının satıcı ve alıcı bilgileri (A24): taslakta boş, kesimde tetikleyicice yazılır, sonra değişmez. */
    sellerName: text('seller_name'),
    sellerAddress: text('seller_address'),
    sellerTaxId: text('seller_tax_id'),
    sellerEmail: text('seller_email'),
    sellerPhone: text('seller_phone'),
    sellerFooter: text('seller_footer'),
    buyerName: text('buyer_name'),
    buyerTaxId: text('buyer_tax_id'),
    buyerEmail: text('buyer_email'),
    // G4 (0034): kur ve ana toplam (yabancı parada); dekontta faturadan taşınan ana tutar ve kur farkı hesabı (K180, K182).
    exchangeRate: numeric('exchange_rate', { precision: 22, scale: 10 }),
    baseTotalMinor: bigint('base_total_minor', { mode: 'bigint' }),
    settledBaseMinor: bigint('settled_base_minor', { mode: 'bigint' }),
    fxAccountId: uuid('fx_account_id'),
    createdBy: text('created_by').references(() => authUser.id, { onDelete: 'restrict' }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique('invoice_tenant_id_uq').on(t.tenantId, t.id),
    uniqueIndex('invoice_entry_uq').on(t.journalEntryId),
    uniqueIndex('invoice_number_uq').on(t.tenantId, t.kind, t.number).where(sql`${t.number} is not null`),
    uniqueIndex('invoice_idempotency_uq').on(t.tenantId, t.idempotencyKey).where(sql`${t.idempotencyKey} is not null`),
    index('invoice_tenant_date_idx').on(t.tenantId, t.issueDate),
    index('invoice_contact_idx').on(t.tenantId, t.contactId),
    index('invoice_original_idx').on(t.tenantId, t.originalInvoiceId),
    foreignKey({ name: 'invoice_entry_fk', columns: [t.tenantId, t.journalEntryId], foreignColumns: [journalEntry.tenantId, journalEntry.id] }).onDelete('restrict'),
    foreignKey({ name: 'invoice_contact_fk', columns: [t.tenantId, t.contactId], foreignColumns: [contact.tenantId, contact.id] }).onDelete('restrict'),
    foreignKey({ name: 'invoice_control_fk', columns: [t.tenantId, t.controlAccountId], foreignColumns: [account.tenantId, account.id] }).onDelete('restrict'),
    foreignKey({ name: 'invoice_original_fk', columns: [t.tenantId, t.originalInvoiceId], foreignColumns: [t.tenantId, t.id] }).onDelete('restrict'),
    check('invoice_kind_check', sql`${t.kind} in ('sales', 'credit_note', 'bill')`),
    check('invoice_total_check', sql`${t.totalMinor} > 0`),
    check('invoice_date_range_check', sql`${t.issueDate} between '1900-01-01' and '2200-12-31' and (${t.dueDate} is null or ${t.dueDate} between '1900-01-01' and '2200-12-31')`),
    check('invoice_due_check', sql`(${t.kind} = 'credit_note' and ${t.dueDate} is null) or (${t.kind} <> 'credit_note' and ${t.dueDate} is not null and ${t.dueDate} >= ${t.issueDate})`),
    check('invoice_number_check', sql`${t.number} is null or (${t.kind} <> 'bill' and ${t.number} > 0)`),
    check('invoice_original_check', sql`(${t.kind} = 'credit_note') = (${t.originalInvoiceId} is not null)`),
    check('invoice_supplier_reference_check', sql`(${t.kind} = 'bill' and ${t.supplierReference} is not null and length(${t.supplierReference}) between 1 and 100) or (${t.kind} <> 'bill' and ${t.supplierReference} is null)`),
    check('invoice_terms_check', sql`${t.terms} is null or length(${t.terms}) between 1 and 200`),
    check('invoice_notes_check', sql`length(${t.notes}) <= 2000`),
    check('invoice_idempotency_check', sql`${t.idempotencyKey} is null or length(${t.idempotencyKey}) between 1 and 200`),
  ],
);

/** Fatura satırı: tutar = miktar × birim fiyat (tam sayı, yuvarlama yok). Vergi satırı elle girilir (otomatik hesap yok). */
export const invoiceLine = pgTable(
  'invoice_line',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id').notNull().references(() => organization.id, { onDelete: 'restrict' }),
    invoiceId: uuid('invoice_id').notNull(),
    lineNo: integer('line_no').notNull(),
    description: text('description').notNull().default(''),
    accountId: uuid('account_id').notNull(),
    quantity: integer('quantity').notNull(),
    unitPriceMinor: bigint('unit_price_minor', { mode: 'bigint' }).notNull(),
    amountMinor: bigint('amount_minor', { mode: 'bigint' }).notNull(),
    isTax: boolean('is_tax').notNull().default(false),
    // G3 (0033): oranlı vergi satırı; sürüm, matrah, hesaplanan tutar ve matrah satırı (K175, K176).
    taxRateVersionId: uuid('tax_rate_version_id'),
    taxBaseMinor: bigint('tax_base_minor', { mode: 'bigint' }),
    taxComputedMinor: bigint('tax_computed_minor', { mode: 'bigint' }),
    taxBaseLineNo: integer('tax_base_line_no'),
    /** G4 (0034): satırın ana para birimindeki tutarı (yabancı parada). */
    baseAmountMinor: bigint('base_amount_minor', { mode: 'bigint' }),
  },
  (t) => [
    uniqueIndex('invoice_line_no_uq').on(t.tenantId, t.invoiceId, t.lineNo),
    foreignKey({ name: 'invoice_line_invoice_fk', columns: [t.tenantId, t.invoiceId], foreignColumns: [invoice.tenantId, invoice.id] }).onDelete('restrict'),
    foreignKey({ name: 'invoice_line_account_fk', columns: [t.tenantId, t.accountId], foreignColumns: [account.tenantId, account.id] }).onDelete('restrict'),
    check('invoice_line_no_check', sql.raw(`line_no between 1 and ${MAX_INVOICE_LINES}`)),
    check('invoice_line_quantity_check', sql`${t.quantity} between 1 and 1000000`),
    check('invoice_line_price_check', sql`${t.unitPriceMinor} > 0`),
    check('invoice_line_amount_check', sql`${t.amountMinor} = ${t.quantity}::bigint * ${t.unitPriceMinor}`),
    check('invoice_line_tax_quantity_check', sql`not ${t.isTax} or ${t.quantity} = 1`),
    check('invoice_line_description_check', sql`length(${t.description}) <= 500`),
  ],
);

/** Müşteri tahsilatı veya tedarikçi ödemesi: yalnız kayıt, para hareketi yok. Tek faturaya, kısmi olabilir. */
export const payment = pgTable(
  'payment',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id').notNull().references(() => organization.id, { onDelete: 'restrict' }),
    kind: text('kind').notNull(),
    invoiceId: uuid('invoice_id').notNull(),
    payDate: date('pay_date', { mode: 'string' }).notNull(),
    amountMinor: bigint('amount_minor', { mode: 'bigint' }).notNull(),
    currency: text('currency').notNull().references(() => currency.code, { onDelete: 'restrict' }),
    cashAccountId: uuid('cash_account_id').notNull(),
    reference: text('reference'),
    description: text('description').notNull().default(''),
    journalEntryId: uuid('journal_entry_id').notNull(),
    idempotencyKey: text('idempotency_key'),
    requestHash: text('request_hash'),
    // G4 (0034): ödemenin kuru, kasadaki ana tutar, faturadan taşınan ana tutar, kur farkı hesabı (K182).
    exchangeRate: numeric('exchange_rate', { precision: 22, scale: 10 }),
    baseAmountMinor: bigint('base_amount_minor', { mode: 'bigint' }),
    settledBaseMinor: bigint('settled_base_minor', { mode: 'bigint' }),
    fxAccountId: uuid('fx_account_id'),
    createdBy: text('created_by').references(() => authUser.id, { onDelete: 'restrict' }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique('payment_tenant_id_uq').on(t.tenantId, t.id),
    uniqueIndex('payment_entry_uq').on(t.journalEntryId),
    uniqueIndex('payment_idempotency_uq').on(t.tenantId, t.idempotencyKey).where(sql`${t.idempotencyKey} is not null`),
    index('payment_invoice_idx').on(t.tenantId, t.invoiceId),
    foreignKey({ name: 'payment_invoice_fk', columns: [t.tenantId, t.invoiceId], foreignColumns: [invoice.tenantId, invoice.id] }).onDelete('restrict'),
    foreignKey({ name: 'payment_entry_fk', columns: [t.tenantId, t.journalEntryId], foreignColumns: [journalEntry.tenantId, journalEntry.id] }).onDelete('restrict'),
    foreignKey({ name: 'payment_cash_fk', columns: [t.tenantId, t.cashAccountId], foreignColumns: [account.tenantId, account.id] }).onDelete('restrict'),
    check('payment_kind_check', sql`${t.kind} in ('receipt', 'payment')`),
    check('payment_amount_check', sql`${t.amountMinor} > 0`),
    check('payment_date_range_check', sql`${t.payDate} between '1900-01-01' and '2200-12-31'`),
    check('payment_reference_check', sql`${t.reference} is null or length(${t.reference}) between 1 and 100`),
    check('payment_description_check', sql`length(${t.description}) <= 500`),
    check('payment_idempotency_check', sql`${t.idempotencyKey} is null or length(${t.idempotencyKey}) between 1 and 200`),
  ],
);

/**
 * Fatura, dekont veya ödemenin iptali: iptal ters kayıttır ve bu satır o ters kaydı belge yoluna bağlar.
 * Faturaya/ödemeye bağlı bir kaydın ters kaydı yalnız bu satırla kesinleşir (genel yevmiyeden ters çevrilemez).
 */
export const documentVoid = pgTable(
  'document_void',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id').notNull().references(() => organization.id, { onDelete: 'restrict' }),
    invoiceId: uuid('invoice_id'),
    paymentId: uuid('payment_id'),
    reversalEntryId: uuid('reversal_entry_id').notNull(),
    reason: text('reason').notNull().default(''),
    createdBy: text('created_by').references(() => authUser.id, { onDelete: 'restrict' }),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('document_void_entry_uq').on(t.reversalEntryId),
    uniqueIndex('document_void_invoice_uq').on(t.tenantId, t.invoiceId).where(sql`${t.invoiceId} is not null`),
    uniqueIndex('document_void_payment_uq').on(t.tenantId, t.paymentId).where(sql`${t.paymentId} is not null`),
    foreignKey({ name: 'document_void_invoice_fk', columns: [t.tenantId, t.invoiceId], foreignColumns: [invoice.tenantId, invoice.id] }).onDelete('restrict'),
    foreignKey({ name: 'document_void_payment_fk', columns: [t.tenantId, t.paymentId], foreignColumns: [payment.tenantId, payment.id] }).onDelete('restrict'),
    foreignKey({ name: 'document_void_entry_fk', columns: [t.tenantId, t.reversalEntryId], foreignColumns: [journalEntry.tenantId, journalEntry.id] }).onDelete('restrict'),
    check('document_void_target_check', sql`num_nonnulls(${t.invoiceId}, ${t.paymentId}) = 1`),
    check('document_void_reason_check', sql`length(${t.reason}) <= 500`),
  ],
);

// ---------------- Vergi oranları (G3, 0033; kısıtlar ve tetikleyiciler SQL migrasyonunda) ----------------

/** Şirketin tanımladığı vergi oranı; silinmez, arşivlenir. */
export const taxRate = pgTable('tax_rate', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => organization.id, { onDelete: 'restrict' }),
  name: text('name').notNull(),
  kind: text('kind').notNull(),
  status: text('status').notNull().default('active'),
  createdBy: text('created_by').references(() => authUser.id, { onDelete: 'restrict' }),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

/** Oranın tarihli sürümü; yalnız eklenir. Oran kesin ondalıktır (numeric, metin olarak okunur). */
export const taxRateVersion = pgTable('tax_rate_version', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => organization.id, { onDelete: 'restrict' }),
  taxRateId: uuid('tax_rate_id').notNull(),
  rate: numeric('rate', { precision: 7, scale: 4 }).notNull(),
  accountId: uuid('account_id').notNull(),
  effectiveFrom: date('effective_from', { mode: 'string' }).notNull(),
  createdBy: text('created_by').references(() => authUser.id, { onDelete: 'restrict' }),
  createdAt: createdAt(),
});

// ---------------- Ülke paketi (K187–K193, 0035; kısıtlar ve tetikleyiciler SQL migrasyonunda) ----------------

/** Şirketin benimsediği paket öğesi; yalnız eklenir. Hedef (hesap/oran) şirketin kendi kaydıdır. */
export const countryPackAdoption = pgTable('country_pack_adoption', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => organization.id, { onDelete: 'restrict' }),
  packId: text('pack_id').notNull(),
  packVersion: text('pack_version').notNull(),
  itemId: text('item_id').notNull(),
  itemKind: text('item_kind').notNull(),
  targetId: uuid('target_id').notNull(),
  sourceUrl: text('source_url').notNull(),
  adoptedBy: text('adopted_by').references(() => authUser.id, { onDelete: 'restrict' }),
  adoptedAt: timestamp('adopted_at', { withTimezone: true }).notNull().defaultNow(),
});

// ---------------- M5 banka ekstresi ve mutabakat (0036, K201–K208) ----------------
// Kısıtlar, tetikleyiciler ve RLS elle yazılmış migrasyonda (drizzle/0036_bank_reconciliation.sql).

/** Ekstre satırı: defter kaydı değildir; yalnız eklenir, değişmez, silinmez (geri alma `undone`). */
export const bankStatementLine = pgTable('bank_statement_line', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => organization.id, { onDelete: 'restrict' }),
  accountId: uuid('account_id').notNull(),
  importBatchId: uuid('import_batch_id').notNull(),
  rowNo: integer('row_no').notNull(),
  txnDate: date('txn_date', { mode: 'string' }).notNull(),
  description: text('description').notNull().default(''),
  amountMinor: bigint('amount_minor', { mode: 'bigint' }).notNull(),
  currency: text('currency').notNull().references(() => currency.code, { onDelete: 'restrict' }),
  balanceMinor: bigint('balance_minor', { mode: 'bigint' }),
  externalId: text('external_id'),
  fingerprint: text('fingerprint').notNull(),
  duplicateReason: text('duplicate_reason'),
  status: text('status').notNull().default('active'),
  documentId: uuid('document_id'),
  createdBy: text('created_by').notNull().references(() => authUser.id, { onDelete: 'restrict' }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
});

/** Eşleşme: kaldırılınca `removed` olur, silinmez. */
export const bankMatch = pgTable('bank_match', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => organization.id, { onDelete: 'restrict' }),
  accountId: uuid('account_id').notNull(),
  status: text('status').notNull().default('active'),
  createdTxid: bigint('created_txid', { mode: 'bigint' }).notNull().default(sql`txid_current()`),
  createdBy: text('created_by').notNull().references(() => authUser.id, { onDelete: 'restrict' }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
  removedBy: text('removed_by').references(() => authUser.id, { onDelete: 'restrict' }),
  removedAt: timestamp('removed_at', { withTimezone: true }),
});

export const bankMatchItem = pgTable('bank_match_item', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => organization.id, { onDelete: 'restrict' }),
  matchId: uuid('match_id').notNull(),
  accountId: uuid('account_id').notNull(),
  statementLineId: uuid('statement_line_id'),
  journalLineId: uuid('journal_line_id'),
  active: boolean('active').notNull().default(true),
});

/** Mutabakat kilidi: yalnız son kilit açılır, silinmez. */
export const bankReconciliation = pgTable('bank_reconciliation', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => organization.id, { onDelete: 'restrict' }),
  accountId: uuid('account_id').notNull(),
  statementDate: date('statement_date', { mode: 'string' }).notNull(),
  statementBalanceMinor: bigint('statement_balance_minor', { mode: 'bigint' }).notNull(),
  openingBalanceMinor: bigint('opening_balance_minor', { mode: 'bigint' }).notNull(),
  ledgerBalanceMinor: bigint('ledger_balance_minor', { mode: 'bigint' }).notNull(),
  outstandingMinor: bigint('outstanding_minor', { mode: 'bigint' }).notNull().default(sql`0`),
  currency: text('currency').notNull().references(() => currency.code, { onDelete: 'restrict' }),
  status: text('status').notNull().default('locked'),
  lockedBy: text('locked_by').notNull().references(() => authUser.id, { onDelete: 'restrict' }),
  lockedAt: timestamp('locked_at', { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
  unlockedBy: text('unlocked_by').references(() => authUser.id, { onDelete: 'restrict' }),
  unlockedAt: timestamp('unlocked_at', { withTimezone: true }),
  unlockReason: text('unlock_reason'),
});

// ---------------- S1 şirket profili ve uyum takvimi (0037, K211) ----------------
// Kısıtlar ve RLS elle yazılmış migrasyonda (drizzle/0037_company_compliance.sql). Takvim öğeleri saklanmaz, hesaplanır.

/** Şirketin kurumsal bilgileri; kiracı başına bir satır. */
export const companyProfile = pgTable('company_profile', {
  tenantId: uuid('tenant_id').primaryKey().references(() => organization.id, { onDelete: 'restrict' }),
  entityType: text('entity_type'),
  formationJurisdiction: text('formation_jurisdiction'),
  formationDate: date('formation_date', { mode: 'string' }),
  registrationNumber: text('registration_number'),
  taxId: text('tax_id'),
  foreignOwned: boolean('foreign_owned').notNull().default(false),
  registeredAgentName: text('registered_agent_name'),
  registeredAgentAddress: text('registered_agent_address'),
  registeredAgentRenewalDate: date('registered_agent_renewal_date', { mode: 'string' }),
  updatedAt: updatedAt(),
});

/** Kullanıcının eklediği takvim öğesi (tek sefer veya yıllık); silinmez, arşivlenir. */
export const complianceCustomItem = pgTable('compliance_custom_item', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => organization.id, { onDelete: 'restrict' }),
  title: text('title').notNull(),
  dueDate: date('due_date', { mode: 'string' }).notNull(),
  recurrence: text('recurrence').notNull(),
  note: text('note'),
  archivedAt: timestamp('archived_at', { withTimezone: true }),
  createdBy: text('created_by').references(() => authUser.id, { onDelete: 'restrict' }),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

/** Takvim öğesinin durumu; öğe anahtarı `<kural>:<dönem>` veya `custom.<kimlik>:<tarih>`. */
export const complianceStatus = pgTable('compliance_status', {
  tenantId: uuid('tenant_id').notNull().references(() => organization.id, { onDelete: 'restrict' }),
  itemKey: text('item_key').notNull(),
  status: text('status').notNull(),
  completedOn: date('completed_on', { mode: 'string' }),
  note: text('note'),
  updatedBy: text('updated_by').references(() => authUser.id, { onDelete: 'restrict' }),
  updatedAt: updatedAt(),
}, (t) => [primaryKey({ name: 'compliance_status_pk', columns: [t.tenantId, t.itemKey] })]);
