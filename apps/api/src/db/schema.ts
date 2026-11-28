// Veritabanı şeması (Drizzle). Migrasyonlar `drizzle/` altındaki SQL dosyalarıdır;
// RLS politikaları, roller ve güvenlik fonksiyonları elle yazılmış migrasyondadır (0001_rls.sql).
import { sql } from 'drizzle-orm';
import { supportedCurrencies } from '@accrora/core';
import {
  bigint,
  boolean,
  check,
  index,
  inet,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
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
