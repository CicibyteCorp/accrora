// /v1 API sözleşmesi: sunucu (apps/api) ve istemciler aynı şemaları kullanır.
import { z } from 'zod';
import { accountSubtypes, accountTypes, isSupportedDate, isValidSubtype, supportedCurrencies } from '@accrora/core';

export const roles = ['owner', 'admin', 'accountant', 'member', 'viewer'] as const;
export const Role = z.enum(roles);
export type Role = z.infer<typeof Role>;

/** Davetle verilebilen roller: sahiplik davetle devredilmez. */
export const InvitableRole = z.enum(['admin', 'accountant', 'member', 'viewer']);
export type InvitableRole = z.infer<typeof InvitableRole>;

export const ErrorBody = z.object({
  error: z.object({ code: z.string(), message: z.string() }),
});
export type ErrorBody = z.infer<typeof ErrorBody>;

export const HealthResponse = z.object({ status: z.literal('ok') });

/** Yalnız muhasebe çekirdeğinin tanıdığı para birimleri (packages/core). */
export const CurrencyCode = z
  .string()
  .refine((code) => supportedCurrencies.includes(code), { message: 'unsupported currency' });

export const Organization = z.object({
  id: z.uuid(),
  displayName: z.string(),
  legalName: z.string().nullable(),
  baseCurrency: z.string().regex(/^[A-Z]{3}$/),
  locale: z.string(),
  timezone: z.string(),
  role: Role,
});
export type Organization = z.infer<typeof Organization>;

export const CreateOrganizationBody = z.object({
  displayName: z.string().trim().min(1).max(200),
  legalName: z.string().trim().min(1).max(300).optional(),
  baseCurrency: CurrencyCode,
  locale: z.enum(['tr', 'en']),
  timezone: z.string().min(1).max(64),
});
export type CreateOrganizationBody = z.infer<typeof CreateOrganizationBody>;

export const UpdateOrganizationBody = z
  .object({
    displayName: z.string().trim().min(1).max(200).optional(),
    legalName: z.string().trim().min(1).max(300).nullable().optional(),
  })
  .refine((v) => v.displayName !== undefined || v.legalName !== undefined, 'nothing to update');
export type UpdateOrganizationBody = z.infer<typeof UpdateOrganizationBody>;

export const Me = z.object({
  user: z.object({ id: z.string(), email: z.email(), name: z.string(), emailVerified: z.boolean() }),
  organizations: z.array(Organization),
});
export type Me = z.infer<typeof Me>;

export const Member = z.object({
  userId: z.string(),
  email: z.email(),
  name: z.string(),
  role: Role,
  joinedAt: z.iso.datetime(),
});
export type Member = z.infer<typeof Member>;

export const CreateInvitationBody = z.object({
  email: z.email().max(320),
  role: InvitableRole,
});
export type CreateInvitationBody = z.infer<typeof CreateInvitationBody>;

export const Invitation = z.object({
  id: z.uuid(),
  email: z.email(),
  role: InvitableRole,
  expiresAt: z.iso.datetime(),
  status: z.enum(['pending', 'accepted', 'revoked', 'expired']),
});
export type Invitation = z.infer<typeof Invitation>;

export const AcceptInvitationBody = z.object({ token: z.string().min(20).max(200) });
export const AcceptInvitationResponse = z.object({ organizationId: z.uuid(), role: Role });

export const ChangeRoleBody = z.object({ role: Role });

export const AuditEntry = z.object({
  id: z.string(),
  action: z.string(),
  actorUserId: z.string().nullable(),
  targetType: z.string().nullable(),
  targetId: z.string().nullable(),
  metadata: z.record(z.string(), z.unknown()),
  createdAt: z.iso.datetime(),
});
export type AuditEntry = z.infer<typeof AuditEntry>;

// ---------------- Defter (M2) ----------------

/** Tutarlar her zaman metindir ("-1234.50"); JSON sayısı kabul edilmez (A1). Basamak denetimi sunucuda para birimine göre (A2). */
// Tam kısım en çok 15 hane: en büyük basamaklı para birimiyle (KWD, 3) bile 64 bit en küçük birime sığar.
// Kesin sınır para birimine göre sunucuda (parseMoney, OUT_OF_RANGE) denetlenir.
export const Amount = z.string().regex(/^-?\d{1,15}(\.\d{1,4})?$/, 'amount must be a decimal string with at most 15 integer digits');
/** Yanıtlardaki tutar ve toplamlar: sınırsız ondalık metin (toplamlar 64 biti aşabilir). */
export const DecimalText = z.string().regex(/^-?\d+(\.\d+)?$/);
export const IsoDate = z.iso.date().refine(isSupportedDate, { message: 'date must be between 1900-01-01 and 2200-12-31' });

export const AccountType = z.enum(accountTypes);
export const AccountSubtype = z.enum(Object.values(accountSubtypes).flat() as [string, ...string[]]);

export const Account = z.object({
  id: z.uuid(),
  code: z.string(),
  name: z.string(),
  type: AccountType,
  subtype: z.string(),
  isContra: z.boolean(),
  normalBalance: z.enum(['debit', 'credit']),
  status: z.enum(['active', 'archived']),
  description: z.string().nullable(),
});
export type Account = z.infer<typeof Account>;

const AccountCode = z.string().regex(/^[0-9A-Za-z.-]{1,20}$/);

export const CreateAccountBody = z
  .object({
    code: AccountCode,
    name: z.string().trim().min(1).max(200),
    type: AccountType,
    subtype: AccountSubtype,
    isContra: z.boolean().optional(),
    description: z.string().max(500).optional(),
  })
  .refine((v) => isValidSubtype(v.type, v.subtype), { message: 'subtype does not belong to type', path: ['subtype'] });
export type CreateAccountBody = z.infer<typeof CreateAccountBody>;

export const UpdateAccountBody = z
  .object({
    code: AccountCode.optional(),
    name: z.string().trim().min(1).max(200).optional(),
    subtype: AccountSubtype.optional(),
    description: z.string().max(500).nullable().optional(),
  })
  .refine((v) => Object.keys(v).length > 0, 'nothing to update');
export type UpdateAccountBody = z.infer<typeof UpdateAccountBody>;

export const ChartTemplate = z.object({
  key: z.string(),
  name: z.object({ tr: z.string(), en: z.string() }),
  accounts: z.array(z.object({
    code: z.string(), type: AccountType, subtype: z.string(), isContra: z.boolean(),
    name: z.object({ tr: z.string(), en: z.string() }),
  })),
});
export type ChartTemplate = z.infer<typeof ChartTemplate>;

/** Şablon yalnız açık onayla uygulanır. */
export const ApplyTemplateBody = z.object({ templateKey: z.string().min(1).max(50), confirm: z.literal(true) });

export const JournalLineInput = z.object({
  accountId: z.uuid(),
  amount: Amount,
  description: z.string().max(300).optional(),
});

export const SourceRef = z.object({ type: z.string().min(1).max(50), id: z.string().min(1).max(200) });

export const CreateJournalEntryBody = z.object({
  date: IsoDate,
  description: z.string().max(500).default(''),
  entryType: z.enum(['standard', 'opening']).default('standard'),
  lines: z.array(JournalLineInput).min(1).max(1000),
  source: SourceRef.optional(),
  idempotencyKey: z.string().min(1).max(200).optional(),
  post: z.boolean().default(false),
});
export type CreateJournalEntryBody = z.input<typeof CreateJournalEntryBody>;

export const UpdateJournalEntryBody = z
  .object({
    date: IsoDate.optional(),
    description: z.string().max(500).optional(),
    lines: z.array(JournalLineInput).min(1).max(1000).optional(),
  })
  .refine((v) => Object.keys(v).length > 0, 'nothing to update');
export type UpdateJournalEntryBody = z.infer<typeof UpdateJournalEntryBody>;

export const ReverseEntryBody = z.object({ date: IsoDate, idempotencyKey: z.string().min(1).max(200).optional() });

export const JournalLine = z.object({
  id: z.uuid(),
  lineNo: z.number().int(),
  accountId: z.uuid(),
  accountCode: z.string(),
  accountName: z.string(),
  amount: DecimalText,
  description: z.string().nullable(),
});

export const EntryStatus = z.enum(['draft', 'pending_approval', 'approved', 'posted']);

export const JournalEntry = z.object({
  id: z.uuid(),
  number: z.string().nullable(),
  entryType: z.enum(['standard', 'opening', 'reversal']),
  date: IsoDate,
  currency: z.string(),
  description: z.string(),
  status: EntryStatus,
  source: SourceRef.nullable(),
  reversalOf: z.uuid().nullable(),
  reversedBy: z.uuid().nullable(),
  lines: z.array(JournalLine),
  createdBy: z.string().nullable(),
  approvedBy: z.string().nullable(),
  postedBy: z.string().nullable(),
  postedAt: z.iso.datetime().nullable(),
  createdAt: z.iso.datetime(),
});
export type JournalEntry = z.infer<typeof JournalEntry>;

export const JournalEntrySummary = JournalEntry.omit({ lines: true }).extend({ total: DecimalText });
export type JournalEntrySummary = z.infer<typeof JournalEntrySummary>;

export const LedgerSettings = z.object({
  baseCurrency: z.string(),
  requireApproval: z.boolean(),
  lockedThrough: IsoDate.nullable(),
});
export type LedgerSettings = z.infer<typeof LedgerSettings>;

export const UpdateLedgerSettingsBody = z.object({ requireApproval: z.boolean() });
export const LockDateBody = z.object({ lockedThrough: IsoDate.nullable(), reason: z.string().trim().min(1).max(500).optional() });

export const AccountLedger = z.object({
  account: Account,
  lines: z.array(z.object({
    entryId: z.uuid(), entryNumber: z.string(), date: IsoDate, description: z.string(),
    amount: DecimalText, balance: DecimalText,
  })),
  balance: DecimalText,
});
export type AccountLedger = z.infer<typeof AccountLedger>;
