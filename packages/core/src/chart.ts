// Hesap planı kuralları: hesap türleri, alt türler, normal bakiye ve öneri şablonları.
// Şablonlar yalnız öneridir (PROJECT.md §4); kullanıcı onaylamadan etkinleşmez.

export const accountTypes = ['asset', 'liability', 'equity', 'income', 'expense'] as const;
export type AccountType = (typeof accountTypes)[number];
export type NormalBalance = 'debit' | 'credit';

/** Bilanço hesapları: açılış bakiyeleri yalnız bunlara yazılır. */
export const balanceSheetTypes: readonly AccountType[] = Object.freeze(['asset', 'liability', 'equity']);

export const accountSubtypes: Readonly<Record<AccountType, readonly string[]>> = Object.freeze({
  asset: Object.freeze(['cash_bank', 'receivable', 'prepayment', 'fixed_asset', 'other_asset']),
  liability: Object.freeze(['payable', 'credit_card', 'accrued', 'tax_payable', 'loan', 'other_liability']),
  equity: Object.freeze(['share_capital', 'paid_in_capital', 'retained_earnings', 'current_earnings', 'owner_equity', 'opening_balance']),
  income: Object.freeze(['sales', 'subscription', 'other_income', 'contra_revenue']),
  expense: Object.freeze([
    'cost_of_sales', 'software', 'hosting', 'ai_services', 'infrastructure', 'marketing',
    'professional', 'bank_fees', 'admin', 'research', 'equipment', 'other_expense',
  ]),
});

export function isAccountType(value: string): value is AccountType {
  return (accountTypes as readonly string[]).includes(value);
}

export function isValidSubtype(type: string, subtype: string): boolean {
  return isAccountType(type) && accountSubtypes[type].includes(subtype);
}

/** Varlık ve gider borç, diğerleri alacak bakiyelidir; ters (contra) hesap bunun tersidir. */
export function normalBalance(type: AccountType, isContra = false): NormalBalance {
  const debit = type === 'asset' || type === 'expense';
  return debit !== isContra ? 'debit' : 'credit';
}

export interface TemplateAccount {
  readonly code: string;
  readonly type: AccountType;
  readonly subtype: string;
  readonly isContra?: boolean;
  readonly name: Readonly<{ tr: string; en: string }>;
}

export interface ChartTemplate {
  readonly name: Readonly<{ tr: string; en: string }>;
  readonly accounts: readonly TemplateAccount[];
}

const a = (code: string, type: AccountType, subtype: string, tr: string, en: string, isContra = false): TemplateAccount =>
  Object.freeze({ code, type, subtype, name: Object.freeze({ tr, en }), ...(isContra ? { isContra } : {}) });

const common: TemplateAccount[] = [
  a('1000', 'asset', 'cash_bank', 'Kasa', 'Cash'),
  a('1010', 'asset', 'cash_bank', 'Banka hesabı', 'Bank account'),
  a('1200', 'asset', 'receivable', 'Alıcılar', 'Accounts receivable'),
  a('1400', 'asset', 'prepayment', 'Peşin ödenen giderler', 'Prepayments'),
  a('1500', 'asset', 'fixed_asset', 'Demirbaşlar', 'Equipment and fixtures'),
  a('2000', 'liability', 'payable', 'Satıcılar', 'Accounts payable'),
  a('2100', 'liability', 'credit_card', 'Kredi kartı borçları', 'Credit cards payable'),
  a('2200', 'liability', 'accrued', 'Gider tahakkukları', 'Accrued expenses'),
  a('2300', 'liability', 'tax_payable', 'Ödenecek vergiler', 'Taxes payable'),
  a('3000', 'equity', 'owner_equity', 'Sermaye', 'Owner equity'),
  a('3100', 'equity', 'retained_earnings', 'Geçmiş yıllar kârları', 'Retained earnings'),
  a('3200', 'equity', 'current_earnings', 'Dönem kârı (hesaplanır)', 'Current period earnings (computed)'),
  a('3900', 'equity', 'opening_balance', 'Açılış bakiyesi karşılığı', 'Opening balance equity'),
  a('4000', 'income', 'sales', 'Satış gelirleri', 'Sales revenue'),
  a('4800', 'income', 'other_income', 'Diğer gelirler', 'Other income'),
  a('4900', 'income', 'contra_revenue', 'Satış iadeleri ve indirimleri', 'Returns and discounts', true),
  a('6000', 'expense', 'software', 'Yazılım ve SaaS', 'Software and SaaS'),
  a('6100', 'expense', 'marketing', 'Pazarlama', 'Marketing'),
  a('6200', 'expense', 'professional', 'Hukuk ve muhasebe hizmetleri', 'Professional fees'),
  a('6300', 'expense', 'bank_fees', 'Banka ve ödeme komisyonları', 'Bank and merchant fees'),
  a('6400', 'expense', 'admin', 'Ofis ve genel giderler', 'Office and admin'),
  a('6900', 'expense', 'other_expense', 'Diğer giderler', 'Other expenses'),
];

function template(tr: string, en: string, extra: TemplateAccount[]): ChartTemplate {
  const accounts = [...common, ...extra].sort((x, y) => x.code.localeCompare(y.code));
  return Object.freeze({ name: Object.freeze({ tr, en }), accounts: Object.freeze(accounts) });
}

export const chartTemplates: Readonly<Record<string, ChartTemplate>> = Object.freeze({
  simple: template('Basit işletme', 'Simple business', []),
  service: template('Hizmet işletmesi', 'Service business', [
    a('4100', 'income', 'subscription', 'Abonelik gelirleri', 'Subscription revenue'),
    a('5000', 'expense', 'cost_of_sales', 'Hizmet maliyeti', 'Cost of services'),
    a('6050', 'expense', 'hosting', 'Bulut ve barındırma', 'Cloud and hosting'),
    a('6060', 'expense', 'infrastructure', 'Alan adı ve altyapı', 'Domains and infrastructure'),
  ]),
  startup: template('Teknoloji girişimi', 'Technology startup', [
    a('3010', 'equity', 'paid_in_capital', 'Sermaye yedekleri', 'Additional paid-in capital'),
    a('2400', 'liability', 'loan', 'Kredi borçları', 'Loans payable'),
    a('4100', 'income', 'subscription', 'Abonelik gelirleri', 'Subscription revenue'),
    a('6050', 'expense', 'hosting', 'Bulut ve barındırma', 'Cloud and hosting'),
    a('6070', 'expense', 'ai_services', 'Yapay zekâ ve API hizmetleri', 'AI and API services'),
    a('6500', 'expense', 'research', 'Araştırma ve geliştirme', 'Research and development'),
  ]),
});
