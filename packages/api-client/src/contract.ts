// /v1 API sözleşmesi: sunucu (apps/api) ve istemciler aynı şemaları kullanır.
import { z } from 'zod';
import { accountSubtypes, accountTypes, entityTypes, recurrences, isCountryCode, parseExchangeRate, isSupportedDate, isValidSubtype, isValidTimeZone, SUPPORT_STATUSES, SUPPORT_TYPES, supportedCurrencies, uiLanguages } from '@accrora/core';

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

/**
 * Elle girilen kur (G4, K180): belgenin 1 biriminin ana para birimindeki karşılığı; yalnız kesin ondalık metin (sayı, üs, virgül,
 * sıfır ve negatif yok; en çok 12 tam ve 10 kesir basamağı). Dış kur servisi yoktur.
 */
export const ExchangeRate = z.string().max(32).refine((v) => {
  try {
    parseExchangeRate(v);
    return true;
  } catch {
    return false;
  }
}, { message: 'exchange rate must be a positive decimal string' });

/** ISO 3166-1 alpha-2 (K126). */
export const CountryCode = z.string().refine((code) => isCountryCode(code), { message: 'unknown country' });
/** IANA saat dilimi (K128). */
export const TimeZone = z.string().max(64).refine((zone) => isValidTimeZone(zone), { message: 'invalid time zone' });
/** Arayüz/belge dili, BCP 47 (K129): şimdilik tr, en. */
export const UiLanguage = z.enum(uiLanguages);

// Şirket adresi (K147): ülke ayrı alan (`country`). Denetim, biçim/yön/sıfır genişlikli karakter yok; boş metin null.
const UNSAFE_TEXT = /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028\u2029\u202a-\u202e\u2066-\u2069\ufeff]/;
const addressPart = (max: number) => z.string().max(max * 2)
  .refine((v) => !UNSAFE_TEXT.test(v), { message: 'invalid characters' })
  .transform((v) => v.trim())
  .refine((v) => v.length <= max, { message: 'too long' })
  .transform((v) => (v === '' ? null : v))
  .nullable()
  .optional()
  .transform((v) => v ?? null);
export const AddressInput = z.strictObject({
  line1: addressPart(200),
  line2: addressPart(200),
  city: addressPart(100),
  region: addressPart(100),
  postalCode: addressPart(20),
});
export const Address = z.object({
  line1: z.string().nullable(),
  line2: z.string().nullable(),
  city: z.string().nullable(),
  region: z.string().nullable(),
  postalCode: z.string().nullable(),
});
export type Address = z.infer<typeof Address>;

export const Organization = z.object({
  id: z.uuid(),
  displayName: z.string(),
  legalName: z.string().nullable(),
  baseCurrency: z.string().regex(/^[A-Z]{3}$/),
  locale: z.string(),
  timezone: z.string(),
  country: z.string().nullable(),
  /** Ülke paketi kancası (K132): henüz paket yok, ikisi de null. */
  countryPackId: z.string().nullable(),
  countryPackVersion: z.string().nullable(),
  /** Yapılandırılmış adres; eski organizasyonlarda ve hiç girilmediyse null; adres alanı olmayan eski API yanıtı da null (K147). */
  address: Address.nullable().default(null),
  /** Görünür şirket logosunun kimliği (K150); logo yoksa veya eski API ise null. */
  logoId: z.uuid().nullable().default(null),
  role: Role,
});
export type Organization = z.infer<typeof Organization>;

export const CreateOrganizationBody = z.object({
  displayName: z.string().trim().min(1).max(200),
  legalName: z.string().trim().min(1).max(300).optional(),
  baseCurrency: CurrencyCode,
  locale: UiLanguage,
  timezone: TimeZone,
  /** Eski istemciler göndermeyebilir (K133); gönderilirse ISO 3166-1 alpha-2 veya null. */
  country: CountryCode.nullable().optional(),
  /** İsteğe bağlı (K147); eski istemciler göndermez. */
  address: AddressInput.nullable().optional(),
});
export type CreateOrganizationBody = z.infer<typeof CreateOrganizationBody>;

export const UpdateOrganizationBody = z
  .object({
    displayName: z.string().trim().min(1).max(200).optional(),
    legalName: z.string().trim().min(1).max(300).nullable().optional(),
  })
  .refine((v) => v.displayName !== undefined || v.legalName !== undefined, 'nothing to update');
export type UpdateOrganizationBody = z.infer<typeof UpdateOrganizationBody>;

/** Bölgesel ayarlar (K131): ülke, saat dilimi ve dil her zaman; ana para birimi yalnız kayıt/belge yokken. */
export const UpdateOrganizationSettingsBody = z
  .strictObject({
    country: CountryCode.nullable().optional(),
    baseCurrency: CurrencyCode.optional(),
    timezone: TimeZone.optional(),
    locale: UiLanguage.optional(),
    address: AddressInput.nullable().optional(),
  })
  .refine((v) => Object.values(v).some((x) => x !== undefined), 'nothing to update');
export type UpdateOrganizationSettingsBody = z.infer<typeof UpdateOrganizationSettingsBody>;

export const OrganizationSettings = z.object({
  country: z.string().nullable(),
  baseCurrency: z.string(),
  timezone: z.string(),
  locale: z.string(),
  countryPackId: z.string().nullable(),
  countryPackVersion: z.string().nullable(),
  /** Kayıt veya belge varsa ana para birimi değişmez (API 409 ve veritabanı tetikleyicisi). */
  baseCurrencyLocked: z.boolean(),
  address: Address.nullable().default(null),
});
export type OrganizationSettings = z.infer<typeof OrganizationSettings>;

/** Kullanıcı türü (K156): yalnız görünüm ve gezinti; HİÇBİR yetki vermez (yetki yalnız üyelik rolünden). */
export const userTypes = ['business', 'accountant', 'advisor'] as const;
export const UserType = z.enum(userTypes);
export type UserType = z.infer<typeof UserType>;
export const SetAccountTypeBody = z.strictObject({ accountType: UserType });

export const Me = z.object({
  user: z.object({ id: z.string(), email: z.email(), name: z.string(), emailVerified: z.boolean(), twoFactorEnabled: z.boolean(), accountType: UserType.nullable() }),
  organizations: z.array(Organization),
});
export type Me = z.infer<typeof Me>;

/** Oturum listesi (K75): belirteç içermez. */
export const SessionInfo = z.strictObject({
  id: z.string(),
  createdAt: z.iso.datetime(),
  lastActiveAt: z.iso.datetime(),
  expiresAt: z.iso.datetime(),
  ipAddress: z.string().nullable(),
  userAgent: z.string().nullable(),
  current: z.boolean(),
});
export type SessionInfo = z.infer<typeof SessionInfo>;
export const SessionList = z.object({ sessions: z.array(SessionInfo) });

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

/** Oluşturulan veya yeniden gönderilen davet: e-postanın gönderilip gönderilemediği de döner. */
export const CreatedInvitation = Invitation.extend({ emailSent: z.boolean() });
export type CreatedInvitation = z.infer<typeof CreatedInvitation>;

/** Genel bakış özeti (K149): tek uç, mevcut hesaplamalar; sayılar kayıt sayısı, tutarlar API'nin hesapladığı metin. */
const KindCounts = z.object({ entries: z.number().int(), documents: z.number().int(), invoices: z.number().int() });
const AgingSummary = z.object({ currency: z.string(), contacts: z.number().int(), open: z.number().int(), overdue: z.number().int(), total: z.string() });
export const OrganizationOverview = z.object({
  asOf: z.string(),
  currency: z.string(),
  members: z.number().int(),
  lockedThrough: z.string().nullable(),
  approvals: KindCounts,
  drafts: KindCounts,
  receivables: AgingSummary,
  payables: AgingSummary,
  cash: z.array(z.object({ accountId: z.uuid(), code: z.string(), name: z.string(), amount: z.string() })),
  incomeStatement: z.object({ from: z.string(), to: z.string(), currency: z.string(), empty: z.boolean(), totalIncome: z.string(), totalExpenses: z.string(), netIncome: z.string() }),
  activity: z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('audit'), items: z.array(z.object({ id: z.string(), action: z.string(), createdAt: z.iso.datetime() })) }),
    z.object({ kind: z.literal('entries'), items: z.array(z.object({ id: z.uuid(), number: z.string().nullable(), date: z.string(), description: z.string(), status: z.string() })) }),
  ]),
});
export type OrganizationOverview = z.infer<typeof OrganizationOverview>;

export const OrganizationLogo = z.object({ id: z.uuid(), contentType: z.enum(['image/png', 'image/jpeg', 'image/webp']), size: z.number().int(), createdAt: z.iso.datetime() });
export type OrganizationLogo = z.infer<typeof OrganizationLogo>;

/** Belirteç gövdede ya da bekleyen davet çerezinde (K151); ikisi de yoksa 400. */
export const AcceptInvitationBody = z.object({ token: z.string().min(20).max(200).optional() });
/** Davet önizlemesi (K151): belirteç yalnız gövdede; başka alan yok. */
export const PreviewInvitationBody = z.strictObject({ token: z.string().min(20).max(200) });
export const InvitationPreview = z.object({
  status: z.enum(['pending', 'accepted', 'revoked', 'expired']),
  organization: z.object({ name: z.string(), hasLogo: z.boolean() }).nullable(),
  inviterName: z.string().nullable(),
  role: InvitableRole.nullable(),
  expiresAt: z.iso.datetime().nullable(),
  account: z.object({ signedIn: z.boolean(), emailMatches: z.boolean(), member: z.boolean() }),
  organizationId: z.uuid().optional(),
});
export type InvitationPreview = z.infer<typeof InvitationPreview>;
export const AcceptInvitationResponse = z.object({ organizationId: z.uuid(), role: Role });

export const ChangeRoleBody = z.object({ role: Role });
/** Sahiplik devri (K171): açık onay (`confirm: true`) + parola; 2FA açıksa 6 haneli kod. Başka alan yok. */
export const TransferOwnershipBody = z.strictObject({
  targetUserId: z.string().min(1).max(128),
  password: z.string().min(1).max(256),
  code: z.string().regex(/^\d{6}$/).optional(),
  confirm: z.literal(true),
});
export type TransferOwnershipBody = z.infer<typeof TransferOwnershipBody>;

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
  /** G4: hesap para birimi (yalnız kasa/banka ve kredi kartı); null = ana para birimi (K184). */
  currency: z.string().nullable().optional(),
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
    currency: CurrencyCode.optional(),
  })
  .refine((v) => isValidSubtype(v.type, v.subtype), { message: 'subtype does not belong to type', path: ['subtype'] });
export type CreateAccountBody = z.infer<typeof CreateAccountBody>;

export const UpdateAccountBody = z
  .object({
    code: AccountCode.optional(),
    name: z.string().trim().min(1).max(200).optional(),
    subtype: AccountSubtype.optional(),
    description: z.string().max(500).nullable().optional(),
    currency: CurrencyCode.nullable().optional(),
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
  /** G4: yabancı para belgesinden gelen satırda işlem para birimi, tutarı ve kuru (amount ana para birimindedir). */
  txCurrency: z.string().nullable().optional(),
  txAmount: DecimalText.nullable().optional(),
  exchangeRate: z.string().nullable().optional(),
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
  fiscalYearStartMonth: z.number().int().min(1).max(12),
  /** G4: gerçekleşen kur farkı hesabı (diğer gelir/diğer gider), yoksa null (K183). */
  fxAccountId: z.uuid().nullable().optional(),
});
export type LedgerSettings = z.infer<typeof LedgerSettings>;

export const UpdateLedgerSettingsBody = z
  .object({
    requireApproval: z.boolean().optional(),
    fiscalYearStartMonth: z.number().int().min(1).max(12).optional(),
    fxAccountId: z.uuid().nullable().optional(),
  })
  .refine((v) => v.requireApproval !== undefined || v.fiscalYearStartMonth !== undefined || v.fxAccountId !== undefined, 'nothing to update');
export const LockDateBody = z.object({ lockedThrough: IsoDate.nullable(), reason: z.string().trim().min(1).max(500).optional() });

export const AccountLedger = z.object({
  account: Account,
  lines: z.array(z.object({
    entryId: z.uuid(), entryNumber: z.string(), date: IsoDate, description: z.string(),
    amount: DecimalText, balance: DecimalText,
  })),
  balance: DecimalText,
  /** G4: para birimli hesapta hesap para birimi ve o para birimindeki bakiye (K184). */
  currency: z.string().nullable().optional(),
  foreignBalance: DecimalText.nullable().optional(),
});
export type AccountLedger = z.infer<typeof AccountLedger>;

// ---------------- Günlük defter tutma (M3) ----------------

export const ContactKind = z.enum(['customer', 'vendor', 'both']);
export const Contact = z.object({
  id: z.uuid(),
  kind: ContactKind,
  name: z.string(),
  email: z.string().nullable(),
  taxId: z.string().nullable(),
  notes: z.string().nullable(),
  status: z.enum(['active', 'archived']),
});
export type Contact = z.infer<typeof Contact>;

export const CreateContactBody = z.object({
  kind: ContactKind,
  name: z.string().trim().min(1).max(200),
  email: z.email().max(320).optional(),
  taxId: z.string().trim().min(1).max(50).optional(),
  notes: z.string().max(1000).optional(),
});
export type CreateContactBody = z.infer<typeof CreateContactBody>;
export const UpdateContactBody = z
  .object({
    kind: ContactKind.optional(),
    name: z.string().trim().min(1).max(200).optional(),
    email: z.email().max(320).nullable().optional(),
    taxId: z.string().trim().min(1).max(50).nullable().optional(),
    notes: z.string().max(1000).nullable().optional(),
  })
  .refine((v) => Object.keys(v).length > 0, 'nothing to update');
export type UpdateContactBody = z.infer<typeof UpdateContactBody>;

export const DocumentKind = z.enum(['expense', 'income']);
/** Sıfır veya pozitif tutar (vergi tutarı; 0 = vergi satırı yok). */
export const NonNegativeAmount = Amount.refine((v) => !v.startsWith('-'), 'amount must not be negative');
export const TaxMode = z.enum(['exclusive', 'inclusive']);
/** Belge tutarı pozitiftir; yön (borç/alacak) belge türünden gelir. */
export const PositiveAmount = Amount.refine((v) => !v.startsWith('-') && /[1-9]/.test(v), 'amount must be positive');

export const CreateDocumentBody = z.object({
  kind: DocumentKind,
  date: IsoDate,
  amount: PositiveAmount,
  description: z.string().max(500).default(''),
  reference: z.string().trim().min(1).max(100).optional(),
  contactId: z.uuid().optional(),
  categoryAccountId: z.uuid(),
  paymentAccountId: z.uuid(),
  /** G3: oran seçilirse vergi hesaplanır ve görünür (K175); taxAmount kullanıcının değiştirdiği tutar (K176). */
  taxRateId: z.uuid().optional(),
  taxAmount: NonNegativeAmount.optional(),
  /** Hariç: amount nettir; dahil: amount brüttür (K174). */
  taxMode: TaxMode.default('exclusive'),
  /** G4: belge para birimi (yoksa ana para birimi) ve elle girilen kur (yabancı parada zorunlu) (K180). */
  currency: CurrencyCode.optional(),
  exchangeRate: ExchangeRate.optional(),
  idempotencyKey: z.string().min(1).max(200).optional(),
  post: z.boolean().default(false),
}).refine((b) => b.taxAmount === undefined || b.taxRateId !== undefined, { message: 'taxAmount needs taxRateId', path: ['taxAmount'] });
export type CreateDocumentBody = z.input<typeof CreateDocumentBody>;

export const UpdateDocumentBody = z
  .object({
    date: IsoDate.optional(),
    amount: PositiveAmount.optional(),
    description: z.string().max(500).optional(),
    reference: z.string().trim().min(1).max(100).nullable().optional(),
    contactId: z.uuid().nullable().optional(),
    categoryAccountId: z.uuid().optional(),
    paymentAccountId: z.uuid().optional(),
    /** null vergiyi kaldırır. Vergi alanlarından biri verilirse tutar ve vergi birlikte yeniden hesaplanır. */
    taxRateId: z.uuid().nullable().optional(),
    taxAmount: NonNegativeAmount.optional(),
    taxMode: TaxMode.optional(),
    /** G4: yalnız yabancı para belgesinde; para birimi değişmez. */
    exchangeRate: ExchangeRate.optional(),
  })
  .refine((v) => Object.keys(v).length > 0, 'nothing to update');
export type UpdateDocumentBody = z.infer<typeof UpdateDocumentBody>;

export const VoidDocumentBody = z.object({ date: IsoDate, idempotencyKey: z.string().min(1).max(200).optional() });

export const AttachmentInfo = z.object({
  id: z.uuid(),
  name: z.string(),
  contentType: z.enum(['application/pdf', 'image/png', 'image/jpeg', 'image/webp']),
  size: z.number().int(),
  createdAt: z.iso.datetime(),
});
export type AttachmentInfo = z.infer<typeof AttachmentInfo>;

export const DocumentStatus = z.enum(['draft', 'pending_approval', 'approved', 'posted', 'void_pending', 'voided']);

export const DocumentSummary = z.object({
  id: z.uuid(),
  kind: DocumentKind,
  date: IsoDate,
  amount: DecimalText,
  currency: z.string(),
  description: z.string(),
  reference: z.string().nullable(),
  contact: z.object({ id: z.uuid(), name: z.string() }).nullable(),
  status: DocumentStatus,
  /** G4: kur (ana para biriminde null) ve ana para birimindeki brüt tutar. */
  exchangeRate: z.string().nullable().optional(),
  baseAmount: DecimalText.optional(),
});
export type DocumentSummary = z.infer<typeof DocumentSummary>;

export const LedgerDocument = DocumentSummary.extend({
  categoryAccountId: z.uuid(),
  paymentAccountId: z.uuid(),
  journalEntryId: z.uuid(),
  voidEntryId: z.uuid().nullable(),
  /** G3: amount brüttür; vergi varsa net, uygulanan ve hesaplanan tutar ile oran görünür. */
  tax: z.object({
    rateId: z.uuid(), versionId: z.uuid(), name: z.string(), rate: z.string(), accountId: z.uuid(),
    net: DecimalText, amount: DecimalText, computed: DecimalText, overridden: z.boolean(),
  }).nullable().optional(),
  attachments: z.array(AttachmentInfo),
  possibleDuplicates: z.array(DocumentSummary),
});
export type LedgerDocument = z.infer<typeof LedgerDocument>;

// ---------------- Raporlar (yalnız defterden) ----------------

const ReportAccount = z.object({
  accountId: z.uuid(),
  code: z.string(),
  name: z.string(),
  type: AccountType,
  archived: z.boolean(),
});

export const TrialBalance = z.object({
  asOf: IsoDate,
  currency: z.string(),
  rows: z.array(ReportAccount.extend({ debit: DecimalText, credit: DecimalText })),
  totalDebit: DecimalText,
  totalCredit: DecimalText,
  balanced: z.boolean(),
});
export type TrialBalance = z.infer<typeof TrialBalance>;

const AmountRow = ReportAccount.extend({ amount: DecimalText });
export const IncomeStatement = z.object({
  from: IsoDate,
  to: IsoDate,
  currency: z.string(),
  income: z.array(AmountRow),
  expenses: z.array(AmountRow),
  totalIncome: DecimalText,
  totalExpenses: DecimalText,
  netIncome: DecimalText,
});
export type IncomeStatement = z.infer<typeof IncomeStatement>;

const EquityRow = z.union([
  AmountRow.extend({ computed: z.null() }),
  z.object({ accountId: z.null(), code: z.null(), name: z.string(), type: z.literal('equity'), archived: z.literal(false), amount: DecimalText,
    computed: z.enum(['retained_earnings', 'current_earnings']) }),
]);
export const BalanceSheet = z.object({
  asOf: IsoDate,
  currency: z.string(),
  fiscalYearStart: IsoDate,
  assets: z.array(AmountRow),
  liabilities: z.array(AmountRow),
  equity: z.array(EquityRow),
  totalAssets: DecimalText,
  totalLiabilities: DecimalText,
  totalEquity: DecimalText,
  balanced: z.boolean(),
  difference: DecimalText,
});
export type BalanceSheet = z.infer<typeof BalanceSheet>;

export const GeneralLedger = z.object({
  from: IsoDate,
  to: IsoDate,
  currency: z.string(),
  accounts: z.array(ReportAccount.extend({
    opening: DecimalText,
    lines: z.array(z.object({
      entryId: z.uuid(), entryNumber: z.string(), date: IsoDate, description: z.string(), amount: DecimalText, balance: DecimalText,
    })),
    closing: DecimalText,
  })),
});
export type GeneralLedger = z.infer<typeof GeneralLedger>;

// ---------------- Fatura ve borçlar (M4) ----------------

/** Serbest metin: NUL ve denetim karakterleri (satır sonu ve sekme dışında) reddedilir. */
export const SafeText = (max: number) =>
  z.string().max(max).refine((v) => !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(v), 'control characters are not allowed');
const OneLine = (max: number) =>
  z.string().trim().min(1).max(max).refine((v) => !/[\u0000-\u001f\u007f]/.test(v), 'control characters are not allowed');

export const MAX_INVOICE_LINES = 200;
export const InvoiceKind = z.enum(['sales', 'credit_note', 'bill']);
export type InvoiceKind = z.infer<typeof InvoiceKind>;

export const InvoiceLineInput = z.strictObject({
  description: SafeText(500).default(''),
  accountId: z.uuid(),
  quantity: z.number().int().min(1).max(1_000_000).default(1),
  unitPrice: PositiveAmount,
  /** Elle girilen vergi satırı (K57): oran yok, miktarı 1. */
  isTax: z.boolean().default(false),
  /** G3: net satırda oran seçimi; vergi satır başına hesaplanır ve ayrı vergi satırı olarak görünür (K173, K175). */
  taxRateId: z.uuid().optional(),
  /** Kullanıcının değiştirdiği vergi tutarı (K176); 0 = vergi satırı yok. */
  taxAmount: NonNegativeAmount.optional(),
}).refine((l) => !l.isTax || l.quantity === 1, { message: 'a tax line has quantity 1', path: ['quantity'] })
  .refine((l) => !(l.isTax && l.taxRateId), { message: 'a rate goes on a net line, not on a tax line', path: ['taxRateId'] })
  .refine((l) => l.taxAmount === undefined || l.taxRateId !== undefined, { message: 'taxAmount needs taxRateId', path: ['taxAmount'] });
export type InvoiceLineInput = z.input<typeof InvoiceLineInput>;

const invoiceFields = {
  contactId: z.uuid(),
  issueDate: IsoDate,
  dueDate: IsoDate,
  controlAccountId: z.uuid().optional(),
  terms: OneLine(200).optional(),
  notes: SafeText(2000).default(''),
  lines: z.array(InvoiceLineInput).min(1).max(MAX_INVOICE_LINES),
  /** G4: belge para birimi (yoksa ana para birimi) ve elle girilen kur; kur belgeye sabitlenir (K180, K185). */
  currency: CurrencyCode.optional(),
  exchangeRate: ExchangeRate.optional(),
  idempotencyKey: z.string().min(1).max(200).optional(),
};

export const CreateInvoiceBody = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('sales'), ...invoiceFields }),
  z.strictObject({ kind: z.literal('bill'), supplierReference: OneLine(100), ...invoiceFields }),
]).refine((b) => b.dueDate >= b.issueDate, { message: 'the due date cannot be before the issue date', path: ['dueDate'] });
export type CreateInvoiceBody = z.input<typeof CreateInvoiceBody>;

export const UpdateInvoiceBody = z.strictObject({
  contactId: z.uuid().optional(),
  issueDate: IsoDate.optional(),
  dueDate: IsoDate.optional(),
  controlAccountId: z.uuid().optional(),
  supplierReference: OneLine(100).optional(),
  terms: OneLine(200).nullable().optional(),
  notes: SafeText(2000).optional(),
  lines: z.array(InvoiceLineInput).min(1).max(MAX_INVOICE_LINES).optional(),
  /** G4: taslakta kur değişebilir (yeniden çevrilir, görünür); para birimi değişmez. */
  exchangeRate: ExchangeRate.optional(),
}).refine((v) => Object.keys(v).length > 0, 'nothing to update');
export type UpdateInvoiceBody = z.input<typeof UpdateInvoiceBody>;

export const CreateCreditNoteBody = z.strictObject({
  issueDate: IsoDate,
  notes: SafeText(2000).default(''),
  lines: z.array(InvoiceLineInput).min(1).max(MAX_INVOICE_LINES),
  /** G4: dekont faturanın para birimindedir; kur verilmezse faturanın kuru (K182). */
  exchangeRate: ExchangeRate.optional(),
  idempotencyKey: z.string().min(1).max(200).optional(),
});
export type CreateCreditNoteBody = z.input<typeof CreateCreditNoteBody>;

export const RecordPaymentBody = z.strictObject({
  date: IsoDate,
  amount: PositiveAmount,
  cashAccountId: z.uuid(),
  reference: OneLine(100).optional(),
  description: SafeText(500).default(''),
  /** G4: faturanın para birimindedir; yabancı parada ödeme günü kuru zorunlu (K182). */
  exchangeRate: ExchangeRate.optional(),
  idempotencyKey: z.string().min(1).max(200).optional(),
});
export type RecordPaymentBody = z.input<typeof RecordPaymentBody>;

export const VoidBody = z.strictObject({
  date: IsoDate,
  reason: SafeText(500).optional(),
  idempotencyKey: z.string().min(1).max(200).optional(),
});
export type VoidBody = z.input<typeof VoidBody>;

export const InvoiceStatus = z.enum(['draft', 'pending_approval', 'approved', 'issued', 'partially_paid', 'paid', 'credited', 'void_pending', 'voided']);
export type InvoiceStatus = z.infer<typeof InvoiceStatus>;
export const PaymentStatus = z.enum(['draft', 'pending_approval', 'approved', 'posted', 'void_pending', 'voided']);
export type PaymentStatus = z.infer<typeof PaymentStatus>;

export const InvoiceSummary = z.object({
  id: z.uuid(),
  kind: InvoiceKind,
  /** Yalnız kesinleşince verilir (INV-000001, CN-000001); taslakta null. Tedarikçi faturasında her zaman null. */
  number: z.string().nullable(),
  supplierReference: z.string().nullable(),
  contact: z.object({ id: z.uuid(), name: z.string() }),
  issueDate: IsoDate,
  dueDate: IsoDate.nullable(),
  currency: z.string(),
  total: DecimalText,
  paid: DecimalText,
  credited: DecimalText,
  open: DecimalText,
  status: InvoiceStatus,
  /** Hesaplanır, saklanmaz: açık bakiye var ve vade bugünden (organizasyon saat dilimi) önce. */
  overdue: z.boolean(),
  /** G4: kur (ana para biriminde null), ana para birimi ve ana toplam (K180). */
  exchangeRate: z.string().nullable().optional(),
  baseCurrency: z.string().optional(),
  baseTotal: DecimalText.optional(),
});
export type InvoiceSummary = z.infer<typeof InvoiceSummary>;

export const PaymentView = z.object({
  id: z.uuid(),
  kind: z.enum(['receipt', 'payment']),
  invoiceId: z.uuid(),
  date: IsoDate,
  amount: DecimalText,
  currency: z.string(),
  cashAccountId: z.uuid(),
  reference: z.string().nullable(),
  description: z.string(),
  status: PaymentStatus,
  journalEntryId: z.uuid(),
  voidEntryId: z.uuid().nullable(),
  /** G4: ödemenin kuru, kasadaki ana tutar, faturadan taşınan ana tutar, gerçekleşen kur farkı (kazanç +) (K182). */
  exchangeRate: z.string().nullable().optional(),
  baseAmount: DecimalText.optional(),
  settledBase: DecimalText.optional(),
  fxDifference: DecimalText.optional(),
});
export type PaymentView = z.infer<typeof PaymentView>;

export const InvoiceLineView = z.object({
  lineNo: z.number().int(),
  description: z.string(),
  accountId: z.uuid(),
  accountCode: z.string(),
  accountName: z.string(),
  quantity: z.number().int(),
  unitPrice: DecimalText,
  amount: DecimalText,
  isTax: z.boolean(),
  /** G3: oranlı vergi satırı (null: net satır veya elle girilen vergi satırı). */
  tax: z.object({
    rateId: z.uuid(), versionId: z.uuid(), name: z.string(), rate: z.string(),
    base: DecimalText, computed: DecimalText, overridden: z.boolean(),
  }).nullable().optional(),
  /** Oranlı vergi satırının matrah satırı numarası. */
  taxForLine: z.number().int().nullable().optional(),
});

export const Invoice = InvoiceSummary.extend({
  /** Satırların sabitlendiği oran sürümlerinden biri fatura tarihinde artık geçerli değilse true (sessizce değiştirilmez). */
  staleTaxRates: z.boolean().optional(),
  terms: z.string().nullable(),
  notes: z.string(),
  controlAccountId: z.uuid(),
  journalEntryId: z.uuid(),
  voidEntryId: z.uuid().nullable(),
  originalInvoice: z.object({ id: z.uuid(), number: z.string().nullable() }).nullable(),
  lines: z.array(InvoiceLineView),
  payments: z.array(PaymentView),
  creditNotes: z.array(InvoiceSummary),
  attachments: z.array(AttachmentInfo),
  /** Tedarikçi faturası: aynı tedarikçi ve aynı fatura numarası (engellenmez, gösterilir). */
  possibleDuplicates: z.array(InvoiceSummary),
  /** G4: yabancı para dekontunun faturadan taşıdığı ana tutar; diğerlerinde null. */
  settledBase: DecimalText.nullable().optional(),
});
export type Invoice = z.infer<typeof Invoice>;

export const InvoiceProfile = z.object({
  legalName: z.string(),
  address: z.string(),
  taxId: z.string(),
  email: z.string(),
  phone: z.string(),
  footer: z.string(),
});
export type InvoiceProfile = z.infer<typeof InvoiceProfile>;
export const UpdateInvoiceProfileBody = z.strictObject({
  legalName: SafeText(300).optional(),
  address: SafeText(500).optional(),
  taxId: SafeText(50).optional(),
  email: SafeText(320).optional(),
  phone: SafeText(50).optional(),
  footer: SafeText(500).optional(),
}).refine((v) => Object.keys(v).length > 0, 'nothing to update');
export type UpdateInvoiceProfileBody = z.input<typeof UpdateInvoiceProfileBody>;

export const agingBuckets = ['current', 'days_1_30', 'days_31_60', 'days_61_90', 'days_over_90'] as const;
export const AgingBucket = z.enum(agingBuckets);
const BucketAmounts = z.object({
  current: DecimalText, days_1_30: DecimalText, days_31_60: DecimalText, days_61_90: DecimalText, days_over_90: DecimalText, total: DecimalText,
});
export const AgingReport = z.object({
  kind: z.enum(['receivable', 'payable']),
  asOf: IsoDate,
  currency: z.string(),
  contacts: z.array(BucketAmounts.extend({ contact: z.object({ id: z.uuid(), name: z.string() }) })),
  invoices: z.array(z.object({
    invoiceId: z.uuid(), number: z.string().nullable(), supplierReference: z.string().nullable(),
    contact: z.object({ id: z.uuid(), name: z.string() }), issueDate: IsoDate, dueDate: IsoDate,
    daysOverdue: z.number().int(), bucket: AgingBucket, open: DecimalText,
  })),
  totals: BucketAmounts,
  /** Kontrol hesaplarının (alacak/borç alt türü) defter bakiyesi; yaşlandırma toplamıyla farkı her zaman gösterilir. */
  ledgerBalance: DecimalText,
  difference: DecimalText,
  consistent: z.boolean(),
});
export type AgingReport = z.infer<typeof AgingReport>;

// ---------------------------------------------------------------- destek ve geri bildirim (K116–K120)
export const SupportType = z.enum(SUPPORT_TYPES);
export type SupportType = z.infer<typeof SupportType>;
export const SupportStatus = z.enum(SUPPORT_STATUSES);
export type SupportStatus = z.infer<typeof SupportStatus>;

export const SupportTicketSummary = z.object({
  id: z.uuid(),
  number: z.number().int(),
  type: SupportType,
  title: z.string(),
  status: SupportStatus,
  ref: z.string().nullable(),
  organizationId: z.uuid().nullable(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
  unread: z.boolean(),
});
export type SupportTicketSummary = z.infer<typeof SupportTicketSummary>;

/** Otomatik bağlam: yalnız bu dört alan (defter verisi, tutar, belge içeriği yok). */
export const SupportContext = z.object({
  path: z.string().optional(),
  locale: z.string().optional(),
  appVersion: z.string().optional(),
  userAgent: z.string().optional(),
}).strict();

/** Kullanıcının gördüğü talep: iç notlar API'den hiç gelmez. */
export const SupportTicket = SupportTicketSummary.extend({
  context: SupportContext,
  messages: z.array(z.object({ id: z.uuid(), author: z.enum(['user', 'support']), body: z.string(), createdAt: z.iso.datetime() }).strict()),
  attachments: z.array(AttachmentInfo),
  events: z.array(z.object({ from: SupportStatus, to: SupportStatus, by: z.enum(['user', 'support']), createdAt: z.iso.datetime() })),
});
export type SupportTicket = z.infer<typeof SupportTicket>;

export const SupportReplyResult = z.object({ id: z.uuid(), status: SupportStatus });

// ---------------- Veri dışa aktarma (K121–K123) ----------------

export const ExportEstimate = z.object({
  records: z.number().int(),
  attachments: z.number().int(),
  attachmentBytes: z.number().int(),
  bytes: z.number().int(),
});
export type ExportEstimate = z.infer<typeof ExportEstimate>;

export const ExportAccountant = z.object({ userId: z.string(), name: z.string(), email: z.string(), allowed: z.boolean() });
export type ExportAccountant = z.infer<typeof ExportAccountant>;

export const ExportStatus = z.object({
  canExport: z.boolean(),
  owner: z.boolean(),
  estimate: ExportEstimate,
  maxBytes: z.number().int(),
  /** Yalnız sahibe: muhasebeciler ve dışa aktarma izinleri (varsayılan kapalı). */
  accountants: z.array(ExportAccountant).optional(),
});
export type ExportStatus = z.infer<typeof ExportStatus>;

export const ExportTicket = z.object({ downloadPath: z.string(), expiresAt: z.string(), estimate: ExportEstimate });
export type ExportTicket = z.infer<typeof ExportTicket>;
export const ExportGrant = z.object({ userId: z.string(), allowed: z.boolean() });

// ---------------------------------------------------------------- içe aktarma (K134–K138)
export const ImportKind = z.enum(['accounts', 'contacts', 'bank_statement']);
export type ImportKind = z.infer<typeof ImportKind>;
export const ImportStatus = z.enum(['staged', 'applied', 'undone', 'expired']);
export const ImportSummary = z.object({
  id: z.string(), kind: ImportKind, accountId: z.string().nullable().optional(), status: ImportStatus, fileName: z.string(), rowCount: z.number(),
  summary: z.record(z.string(), z.unknown()), createdAt: z.string(), expiresAt: z.string(),
  appliedAt: z.string().nullable(), undoneAt: z.string().nullable(),
});
export type ImportSummary = z.infer<typeof ImportSummary>;
export const ImportBatch = ImportSummary.extend({
  encoding: z.string(), delimiter: z.string(), headers: z.array(z.string()), sample: z.array(z.array(z.string())),
  mapping: z.record(z.string(), z.number().nullable()).nullable(), suggestedMapping: z.record(z.string(), z.number()),
});
export type ImportBatch = z.infer<typeof ImportBatch>;
export const ImportRowError = z.object({ row: z.number(), reason: z.string(), field: z.string().optional() });
export type ImportRowError = z.infer<typeof ImportRowError>;
export const ImportPreview = z.object({
  total: z.number(), valid: z.number(), skipped: z.number(), errors: z.array(ImportRowError),
  items: z.array(z.object({ row: z.number(), action: z.enum(['create', 'skip']), reason: z.string().optional(), values: z.record(z.string(), z.unknown()) })),
});
export type ImportPreview = z.infer<typeof ImportPreview>;
// ---------------------------------------------------------------- banka ekstresi ve mutabakat (M5, K201–K208)
export const DateFormat = z.enum(['dmy', 'mdy', 'ymd']);
export type DateFormat = z.infer<typeof DateFormat>;
export const NumberFormat = z.enum(['dot', 'comma']);
export type NumberFormat = z.infer<typeof NumberFormat>;
export interface BankImportOptions { dateFormat?: DateFormat; numberFormat?: NumberFormat; invertSign?: boolean }
const FormatDetection = <T extends z.ZodType>(f: T) => z.object({ selected: f.nullable(), candidates: z.array(f), required: z.boolean() });
export const BankDuplicate = z.object({
  row: z.number(), reason: z.enum(['possible_duplicate', 'duplicate_in_file']),
  matches: z.array(z.object({ source: z.enum(['statement', 'file']), lineId: z.string().optional(), row: z.number().optional(), date: z.string(), amount: z.string(), description: z.string() })),
});
export type BankDuplicate = z.infer<typeof BankDuplicate>;
export const BankPreviewInfo = z.object({
  accountId: z.string(), currency: z.string(), reconciledThrough: z.string().nullable(),
  dateFormat: FormatDetection(DateFormat), numberFormat: FormatDetection(NumberFormat), invertSign: z.boolean(),
  duplicates: z.array(BankDuplicate),
  totals: z.object({ moneyIn: z.string(), moneyOut: z.string(), net: z.string(), count: z.number() }),
});
export const BankImportPreview = ImportPreview.extend({ bank: BankPreviewInfo });
export type BankImportPreview = z.infer<typeof BankImportPreview>;

export const BankAccountSummary = z.object({
  id: z.uuid(), code: z.string(), name: z.string(), subtype: z.string(), status: z.string(), currency: z.string(),
  reconciledThrough: IsoDate.nullable(), lines: z.number(), unmatched: z.number(), lastLineDate: IsoDate.nullable(),
});
export type BankAccountSummary = z.infer<typeof BankAccountSummary>;
export const BankLine = z.object({
  id: z.uuid(), date: IsoDate, description: z.string(), amount: DecimalText, balance: DecimalText.nullable(), reference: z.string().nullable(),
  row: z.number(), importBatchId: z.uuid(), matchId: z.uuid().nullable(), documentId: z.uuid().nullable(), documentStatus: z.string().nullable(),
  duplicateReason: z.string().nullable(), locked: z.boolean(),
});
export type BankLine = z.infer<typeof BankLine>;
export const BankLedgerLine = z.object({
  id: z.uuid(), entryId: z.uuid(), entryNumber: z.string().nullable(), date: IsoDate, description: z.string(), amount: DecimalText,
  matchId: z.uuid().nullable(), documentId: z.uuid().nullable(),
});
export type BankLedgerLine = z.infer<typeof BankLedgerLine>;
export const BankSuggestion = z.object({
  statementLineId: z.uuid(),
  candidates: z.array(BankLedgerLine.omit({ id: true, matchId: true }).extend({ journalLineId: z.uuid(), dayDiff: z.number() })),
});
export type BankSuggestion = z.infer<typeof BankSuggestion>;
export const BankMatchBody = z.object({
  statementLineIds: z.array(z.uuid()).min(1).max(50),
  journalLineIds: z.array(z.uuid()).min(1).max(50),
  confirm: z.literal(true),
}).strict();
export const BankMatch = z.object({ id: z.uuid(), accountId: z.uuid(), status: z.enum(['active', 'removed']), statementLineIds: z.array(z.uuid()), journalLineIds: z.array(z.uuid()), amount: DecimalText });
export type BankMatch = z.infer<typeof BankMatch>;
export const BankLineDocumentBody = z.object({
  categoryAccountId: z.uuid(),
  contactId: z.uuid().optional(),
  description: z.string().max(500).optional(),
  exchangeRate: ExchangeRate.optional(),
  confirm: z.literal(true),
}).strict();
export type BankLineDocumentBody = z.input<typeof BankLineDocumentBody>;
export const BankLineDocument = z.object({ documentId: z.uuid(), entryId: z.uuid(), status: z.string(), matchId: z.uuid().nullable() });
export const BankReconciliationView = z.object({
  accountId: z.uuid(), currency: z.string(), date: IsoDate, reconciledThrough: IsoDate.nullable(), firstStatementDate: IsoDate.nullable(),
  statementBalance: DecimalText, suggestedStatementBalance: DecimalText.nullable(),
  openingBalance: DecimalText.nullable(), openingRequired: z.boolean(), suggestedOpeningBalance: DecimalText.nullable(),
  ledgerBalance: DecimalText, difference: DecimalText,
  unmatchedStatement: z.object({ count: z.number(), total: DecimalText, lines: z.array(z.object({ id: z.uuid(), date: IsoDate, description: z.string(), amount: DecimalText })) }),
  outstandingLedger: z.object({ count: z.number(), total: DecimalText, lines: z.array(z.object({ id: z.uuid(), entryId: z.uuid(), entryNumber: z.string().nullable(), date: IsoDate, description: z.string(), amount: DecimalText })) }),
  preStatementLedger: DecimalText, preStatementCount: z.number(),
  unexplained: DecimalText.nullable(), blockers: z.array(z.string()), canLock: z.boolean(),
});
export type BankReconciliationView = z.infer<typeof BankReconciliationView>;
export const BankReconcileBody = z.object({
  statementDate: IsoDate, statementBalance: DecimalText, openingBalance: DecimalText.optional(), confirm: z.literal(true),
}).strict();
export const BankUnlockBody = z.object({ reason: z.string().trim().min(1).max(500) }).strict();
export const BankReconciliation = z.object({
  id: z.uuid(), accountId: z.uuid(), statementDate: IsoDate, statementBalance: DecimalText, openingBalance: DecimalText, ledgerBalance: DecimalText,
  outstanding: DecimalText, currency: z.string(), status: z.enum(['locked', 'unlocked']), lockedBy: z.string(), lockedAt: z.string(),
  unlockedBy: z.string().nullable(), unlockedAt: z.string().nullable(), unlockReason: z.string().nullable(),
});
export type BankReconciliation = z.infer<typeof BankReconciliation>;

export const ImportApplied = z.object({ id: z.string(), status: z.literal('applied'), created: z.number(), skipped: z.number() });
export const ImportUndone = z.object({ id: z.string(), status: z.literal('undone'), removed: z.number(), archived: z.number() });
export type ImportMapping = Record<string, number | null>;

/** Müşteri paneli (K157): yalnız üye olunan organizasyonlar; onay sayısı yalnız onaylayabilen role (aksi null). */
export const ClientOrganization = z.object({
  id: z.uuid(),
  displayName: z.string(),
  country: z.string().nullable(),
  baseCurrency: z.string(),
  role: Role,
  /** Görünür logo (K150); yoksa null, web baş harfleri gösterir. */
  logoId: z.uuid().nullable(),
  pendingApprovals: z.number().int().nonnegative().nullable(),
  lastActivityAt: z.iso.datetime().nullable(),
});
export type ClientOrganization = z.infer<typeof ClientOrganization>;
export const ClientList = z.object({ items: z.array(ClientOrganization) });

/** Muhasebeci / mali müşavir rehberi (K158–K161). Bilgiler doğrulanmamıştır (`verified` her zaman false). */
export const directoryKinds = ['accountant', 'advisor'] as const;
export const DirectoryKind = z.enum(directoryKinds);
export type DirectoryKind = z.infer<typeof DirectoryKind>;
const noControl = (max: number) => z.string().trim().min(1).max(max).refine((v) => !/[\u0000-\u001f\u007f]/.test(v), { message: 'control characters' });
export const DirectoryLanguage = z.string().regex(/^[a-z]{2,3}$/);
export const SaveDirectoryProfileBody = z.strictObject({
  kind: DirectoryKind,
  displayName: noControl(120),
  country: CountryCode,
  city: noControl(120),
  languages: z.array(DirectoryLanguage).min(1).max(10),
  title: noControl(120).nullable().optional(),
  email: z.email().max(254).nullable().optional(),
  phone: z.string().regex(/^\+?[0-9 ()-]{5,30}$/).nullable().optional(),
  website: z.string().max(300).regex(/^https?:\/\/[^\s<>"]+$/).refine((v) => URL.canParse(v), { message: 'invalid url' }).nullable().optional(),
}).refine((b) => Boolean(b.email || b.phone || b.website), { message: 'contact_required' });
export type SaveDirectoryProfileBody = z.infer<typeof SaveDirectoryProfileBody>;
export const DirectoryEntry = z.object({
  id: z.uuid(),
  kind: DirectoryKind,
  displayName: z.string(),
  country: z.string(),
  city: z.string(),
  languages: z.array(z.string()),
  title: z.string().nullable(),
  email: z.string().nullable(),
  phone: z.string().nullable(),
  website: z.string().nullable(),
  verified: z.literal(false),
});
export type DirectoryEntry = z.infer<typeof DirectoryEntry>;
export const DirectoryList = z.object({ items: z.array(DirectoryEntry), page: z.number().int(), hasMore: z.boolean() });
export type DirectoryList = z.infer<typeof DirectoryList>;
/** `locked`: destek ekibi yayından kaldırıp kilitledi (K164–K166); gerekçe sahibe dönmez. Eski API yanıtında false. */
export const MyDirectoryProfile = DirectoryEntry.omit({ verified: true }).extend({
  published: z.boolean(), publishedAt: z.iso.datetime().nullable(), locked: z.boolean().default(false),
});
/** Platform paneli: rehber profili ve kilit durumu (K164). */
export const PlatformDirectoryLock = z.object({
  id: z.uuid(), published: z.boolean(),
  locked: z.object({ at: z.iso.datetime(), reason: z.string(), byName: z.string().nullable() }).nullable(),
});
export type MyDirectoryProfile = z.infer<typeof MyDirectoryProfile>;
export const DirectoryQuery = z.strictObject({
  kind: DirectoryKind.optional(),
  country: CountryCode.optional(),
  city: noControl(120).optional(),
  language: DirectoryLanguage.optional(),
  page: z.coerce.number().int().min(1).max(1000).optional(),
});

// ---------------- Vergi oranları (G3, K172–K178) ----------------
// Oranları şirket tanımlar; ülke kuralı ve hazır oran yoktur. Oran kesin ondalık yüzde metnidir (0–100, en çok 4 basamak).

export const TaxKind = z.enum(['vat', 'gst', 'sales_tax', 'other']);
export type TaxKind = z.infer<typeof TaxKind>;
export const TaxRateText = z.string().regex(/^\d{1,3}(\.\d{1,4})?$/, 'rate must be a decimal percent with at most 4 decimals')
  .refine((v) => Number(v.split('.')[0]) < 100 || /^100(\.0{1,4})?$/.test(v), 'rate must be between 0 and 100');

export const CreateTaxRateBody = z.strictObject({
  name: OneLine(100),
  kind: TaxKind,
  rate: TaxRateText,
  accountId: z.uuid(),
  effectiveFrom: IsoDate,
});
export type CreateTaxRateBody = z.input<typeof CreateTaxRateBody>;

export const AddTaxRateVersionBody = z.strictObject({ rate: TaxRateText, accountId: z.uuid(), effectiveFrom: IsoDate });
export type AddTaxRateVersionBody = z.input<typeof AddTaxRateVersionBody>;

export const TaxRateVersion = z.object({
  id: z.uuid(), rate: z.string(), accountId: z.uuid(), accountCode: z.string(), accountName: z.string(),
  effectiveFrom: IsoDate, createdAt: z.string(),
});
export const TaxRate = z.object({
  id: z.uuid(),
  name: z.string(),
  kind: TaxKind,
  status: z.enum(['active', 'archived']),
  /** Bugün geçerli sürüm (yoksa null: ilk sürüm ileri tarihli). */
  current: TaxRateVersion.nullable(),
  versions: z.array(TaxRateVersion),
});
export type TaxRate = z.infer<typeof TaxRate>;

export const TaxSummaryQuery = z.object({ from: IsoDate, to: IsoDate, format: z.enum(['json', 'csv']).default('json') })
  .refine((q) => q.from <= q.to, { message: 'from must not be after to', path: ['from'] });

const TaxSummaryAmounts = { collected: DecimalText, paid: DecimalText, other: DecimalText, net: DecimalText };
/** Vergi özeti (A32): yalnız defterden. Satır = oran sürümü × vergi hesabı; oransız hareketler (elle vergi satırı, yevmiye) ayrı satır. */
export const TaxSummary = z.object({
  from: IsoDate,
  to: IsoDate,
  currency: z.string(),
  rows: z.array(z.object({
    rateId: z.uuid().nullable(), versionId: z.uuid().nullable(), name: z.string().nullable(), rate: z.string().nullable(),
    accountId: z.uuid(), accountCode: z.string(), accountName: z.string(), ...TaxSummaryAmounts,
  })),
  totals: z.object(TaxSummaryAmounts),
  /** Vergi hesaplarının dönem içi defter hareketi (alacak pozitif). */
  ledgerTotal: DecimalText,
  difference: DecimalText,
  consistent: z.boolean(),
});
export type TaxSummary = z.infer<typeof TaxSummary>;

// ---------------------------------------------------------------- G4 gerçekleşmemiş kur farkı (K186, A37)
/** `rates=USD:35,EUR:36.1`: para birimi başına elle girilen değerleme kuru (dış servis yok). Ana para birimi verilemez. */
export const UnrealizedFxQuery = z.object({
  asOf: IsoDate,
  rates: z.string().max(2000).optional(),
});
const FxRevaluation = {
  currency: z.string(),
  /** Belge/hesap para birimindeki açık bakiye (borç pozitif, alacak negatif). */
  open: DecimalText,
  /** Defterde taşınan ana tutar. */
  carried: DecimalText,
  rate: z.string().nullable(),
  revalued: DecimalText.nullable(),
  /** Değerleme − taşınan: kazanç pozitif; kur girilmediyse null. */
  difference: DecimalText.nullable(),
};
/** Gerçekleşmemiş kur farkı: yalnız rapor, kayda alınmaz (booked: false). */
export const UnrealizedFx = z.object({
  asOf: IsoDate,
  baseCurrency: z.string(),
  booked: z.literal(false),
  rates: z.record(z.string(), z.string()),
  missingRates: z.array(z.string()),
  receivables: z.array(z.object({ invoiceId: z.uuid(), number: z.string().nullable(), contact: z.string(), ...FxRevaluation })),
  payables: z.array(z.object({ invoiceId: z.uuid(), number: z.string().nullable(), contact: z.string(), ...FxRevaluation })),
  accounts: z.array(z.object({ accountId: z.uuid(), code: z.string(), name: z.string(), ...FxRevaluation })),
  totals: z.object({ carried: DecimalText, revalued: DecimalText, difference: DecimalText }),
});
export type UnrealizedFx = z.infer<typeof UnrealizedFx>;

// ---------------------------------------------------------------- ülke paketi (K187–K193, A38–A41)
const PackText = z.object({ tr: z.string(), en: z.string() });
const PackId = z.string().regex(/^[a-z]{2}(-[a-z0-9]{1,20})?$/);
const PackVersionText = z.string().regex(/^[0-9A-Za-z.+-]{1,40}$/);
const PackItemId = z.string().regex(/^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$/);
export const PackItemStatus = z.enum(['available', 'adopted', 'exists', 'expired', 'info']);
const PackItemCommon = {
  id: z.string(), ref: z.string(), sourceId: z.string(), validFrom: IsoDate, validTo: IsoDate.nullable(), note: PackText.optional(),
  /** available: benimsenebilir; adopted: şirket benimsedi (targetId); exists: aynı kodlu hesap zaten var; expired: geçerlilik bitti; info: yalnız bilgi. */
  status: PackItemStatus,
  targetId: z.uuid().nullable(),
  /** Benimsendiği paket sürümü (yeni sürümde değişmiş olabilir). */
  adoptedVersion: z.string().nullable(),
};
export const CountryPackItem = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('account'), code: z.string(), name: PackText, type: z.string(), subtype: z.string(), isContra: z.boolean().optional(), ...PackItemCommon }),
  z.object({ kind: z.literal('tax_rate'), name: PackText, taxKind: z.string(), rate: z.string(), scope: PackText, ...PackItemCommon }),
  z.object({ kind: z.literal('setting'), setting: z.string(), value: z.string(), name: PackText, current: z.string().nullable(), ...PackItemCommon }),
  /** Yalnız bilgi, benimsenmez (K197; ör. genel satış vergisi olmayan eyalet). */
  z.object({ kind: z.literal('info'), name: PackText, text: PackText, ...PackItemCommon }),
]);
export type CountryPackItem = z.infer<typeof CountryPackItem>;
export const CountryPackSource = z.object({
  id: z.string(), title: z.string(), publishedIn: z.string(), url: z.url(), effectiveFrom: IsoDate, checkedAt: IsoDate,
});
/** Şirketin ülke paketi görünümü: kabul edilmiş sürüm (yoksa en yeni sürümün önizlemesi) ve varsa yeni sürüm. */
export const CountryPackState = z.object({
  country: z.string().nullable(),
  available: z.object({ packId: z.string(), country: z.string(), name: PackText, latestVersion: z.string() }).nullable(),
  current: z.object({ packId: z.string(), version: z.string() }).nullable(),
  /** Gösterilen sürüm: kabul edilmiş sürüm; kabul yoksa en yeni sürüm (önizleme). */
  version: z.string(),
  releasedAt: IsoDate.nullable(),
  preview: z.boolean(),
  update: z.object({
    version: z.string(), releasedAt: IsoDate, changes: z.array(PackText),
    diff: z.object({ added: z.array(z.string()), removed: z.array(z.string()), changed: z.array(z.string()) }),
  }).nullable(),
  /** Pakete özgü başlık ve uyarılar (yoksa genel metin; K199). */
  labels: z.object({
    notice: PackText.optional(), taxRates: PackText.optional(), taxRatesHelp: PackText.optional(), accounts: PackText.optional(),
    mapping: PackText.optional(), noTaxAccount: PackText.optional(), info: PackText.optional(),
  }),
  /** Kapsam notları (ör. ABD: yerel oranlar kapsam dışı); ekranın başında. */
  scopeNotes: z.array(PackText),
  sources: z.array(CountryPackSource),
  items: z.array(CountryPackItem),
  notFound: z.array(z.object({ item: PackText, reason: PackText })),
  /** Hesap önerilerinin form grupları (K212): kod önekiyle; entityTypes = bu formu veren şirket türleri. */
  accountGroups: z.array(z.object({
    id: z.string(), codePrefix: z.string(), title: PackText, help: PackText.optional(), entityTypes: z.array(z.string()),
  })),
  /** Şirket profilindeki tür (yoksa null): ekran uygun form grubunu öne alır. */
  entityType: z.string().nullable(),
});
export type CountryPackState = z.infer<typeof CountryPackState>;
/** Paketin bir sürümünü kabul et (yalnız en yeni sürüm); expectedVersion şirketin şu an gördüğü sürümdür (iyimser denetim). */
export const AcceptCountryPackBody = z.strictObject({
  packId: PackId, version: PackVersionText, expectedVersion: PackVersionText.nullable(), confirm: z.literal(true),
});
export type AcceptCountryPackBody = z.input<typeof AcceptCountryPackBody>;
/** Öğeleri benimse: sürüm şirketin kabul ettiği sürüm olmalı; vergi oranı öğesi için vergi hesabı zorunlu. */
export const AdoptCountryPackBody = z.strictObject({
  packId: PackId, version: PackVersionText,
  items: z.array(z.strictObject({ id: PackItemId, accountId: z.uuid().optional() })).min(1).max(200),
  confirm: z.literal(true),
});
export type AdoptCountryPackBody = z.input<typeof AdoptCountryPackBody>;
export const CountryPackAdoptResult = z.object({
  adopted: z.array(z.object({ id: z.string(), targetId: z.uuid() })),
  skipped: z.array(z.object({ id: z.string(), reason: z.enum(['account_code_exists', 'already_adopted', 'expired']) })),
});
export type CountryPackAdoptResult = z.infer<typeof CountryPackAdoptResult>;

// ---------------------------------------------------------------- şirket profili ve uyum takvimi (K211)
export const EntityType = z.enum(entityTypes);
const ProfileText = (max: number) => z.string().max(max * 2)
  .refine((v) => !UNSAFE_TEXT.test(v), { message: 'invalid characters' })
  .transform((v) => v.trim())
  .refine((v) => v.length <= max, { message: 'too long' })
  .transform((v) => (v === '' ? null : v))
  .nullable();
/** ISO 3166-2 biçimi: "US-DE" veya yalnız ülke "TR"; ülke ve eyalet varlığı API'de denetlenir. */
export const Jurisdiction = z.string().regex(/^[A-Z]{2}(-[A-Z0-9]{1,3})?$/);

export const CompanyProfile = z.object({
  entityType: EntityType.nullable(),
  formationJurisdiction: z.string().nullable(),
  formationDate: z.string().nullable(),
  registrationNumber: z.string().nullable(),
  taxId: z.string().nullable(),
  foreignOwned: z.boolean(),
  registeredAgentName: z.string().nullable(),
  registeredAgentAddress: z.string().nullable(),
  registeredAgentRenewalDate: z.string().nullable(),
});
export type CompanyProfile = z.infer<typeof CompanyProfile>;

export const UpdateCompanyProfileBody = z.strictObject({
  entityType: EntityType.nullable().optional(),
  formationJurisdiction: Jurisdiction.nullable().optional(),
  formationDate: IsoDate.nullable().optional(),
  registrationNumber: ProfileText(50).optional(),
  taxId: ProfileText(50).optional(),
  foreignOwned: z.boolean().optional(),
  registeredAgentName: ProfileText(200).optional(),
  registeredAgentAddress: ProfileText(500).optional(),
  registeredAgentRenewalDate: IsoDate.nullable().optional(),
}).refine((v) => Object.keys(v).length > 0, 'nothing to update');
export type UpdateCompanyProfileBody = z.input<typeof UpdateCompanyProfileBody>;

export const ComplianceStatus = z.enum(['open', 'done', 'not_applicable']);
export const Recurrence = z.enum(recurrences);
const Bilingual = z.object({ tr: z.string(), en: z.string() });

export const ComplianceItemView = z.object({
  key: z.string(),
  ruleId: z.string(),
  source: z.enum(['rule', 'custom']),
  customId: z.uuid().nullable(),
  period: z.string(),
  dueDate: z.string(),
  extendedDueDate: z.string().nullable(),
  kind: z.enum(['filing', 'renewal', 'custom']),
  title: Bilingual,
  note: Bilingual,
  sourceUrl: z.string().nullable(),
  status: ComplianceStatus,
  overdue: z.boolean(),
  completedOn: z.string().nullable(),
  statusNote: z.string().nullable(),
});
export type ComplianceItemView = z.infer<typeof ComplianceItemView>;

export const ComplianceCalendar = z.object({
  today: z.string(),
  from: z.string(),
  to: z.string(),
  support: z.object({ supported: z.boolean(), reason: z.enum(['profile_incomplete', 'country', 'entity_type']).nullable() }),
  items: z.array(ComplianceItemView),
});
export type ComplianceCalendar = z.infer<typeof ComplianceCalendar>;

export const ComplianceWindowQuery = z.strictObject({ from: IsoDate.optional(), to: IsoDate.optional() });

export const SetComplianceStatusBody = z.strictObject({
  key: z.string().max(100),
  status: ComplianceStatus,
  completedOn: IsoDate.nullable().optional(),
  note: ProfileText(500).optional(),
}).refine((v) => v.status !== 'done' || !!v.completedOn, { message: 'completedOn is required when done', path: ['completedOn'] });
export type SetComplianceStatusBody = z.input<typeof SetComplianceStatusBody>;

export const CustomComplianceItem = z.object({
  id: z.uuid(),
  title: z.string(),
  dueDate: z.string(),
  recurrence: Recurrence,
  note: z.string().nullable(),
});
export type CustomComplianceItem = z.infer<typeof CustomComplianceItem>;

const CustomTitle = z.string().max(400)
  .refine((v) => !UNSAFE_TEXT.test(v), { message: 'invalid characters' })
  .transform((v) => v.trim())
  .refine((v) => v.length >= 1 && v.length <= 200, { message: 'title must be 1-200 characters' });
export const CreateCustomComplianceBody = z.strictObject({
  title: CustomTitle,
  dueDate: IsoDate,
  recurrence: Recurrence,
  note: ProfileText(500).optional(),
});
export type CreateCustomComplianceBody = z.input<typeof CreateCustomComplianceBody>;
export const UpdateCustomComplianceBody = z.strictObject({
  title: CustomTitle.optional(),
  dueDate: IsoDate.optional(),
  recurrence: Recurrence.optional(),
  note: ProfileText(500).optional(),
}).refine((v) => Object.keys(v).length > 0, 'nothing to update');
export type UpdateCustomComplianceBody = z.input<typeof UpdateCustomComplianceBody>;
