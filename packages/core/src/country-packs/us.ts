// ABD paketi (K195–K200, A43–A45). Federal satış vergisi veya KDV yoktur; satış vergisi eyalet ve yerel düzeydedir.
// Paket yalnız eyalet düzeyindeki genel satış vergisi oranlarını önerir ve yalnız oran ile yürürlük tarihinin ikisi de
// eyaletin resmî (.gov) sayfasında okunabildiyse; yerel (ilçe/şehir/özel bölge) oranlar kapsam dışıdır. Kaynaklar
// 2026-12-07'de açılıp içerikleri okundu (sayfa metni doğrudan indirildi; alıntılar yorumlarda). Kaynağı, yürürlük
// tarihi veya resmî sayfası bulunamayan eyaletler pakete girmez, `notFound` listesindedir.
// ABD'de resmî zorunlu hesap planı yoktur: hesap öğeleri yalnız "IRS form satırlarına göre kategori önerisi"dir
// (Schedule C, Form 1040, bireysel işletme); kod, hesap türü/alt türü ve Türkçe adlar Accrora'nındır.
// Paket öneridir: şirket kabul etmeden hiçbir kayıt oluşmaz; vergi danışmanıyla denetlenmelidir.
import type { CountryPack, CountryPackVersion, PackAccountItem, PackItem, PackTaxRateItem, PackText } from '../country-pack.ts';

const CHECKED = '2026-12-07';

const sources = [
  // ---------------------------------------------------------------- federal
  {
    id: 'irs-sch-c-2026',
    title: 'Schedule C (Form 1040) 2026, Profit or Loss From Business (Sole Proprietorship)',
    publishedIn: 'Department of the Treasury, Internal Revenue Service, Cat. No. 11334P (created 5/15/26)',
    url: 'https://www.irs.gov/pub/irs-pdf/f1040sc.pdf',
    // Vergi yılı 2026 formu: satırlar 2026 vergi yılı içindir.
    effectiveFrom: '2026-01-01',
    checkedAt: CHECKED,
  },
  {
    id: 'usc-31-5101',
    title: '31 U.S.C. §5101. Decimal system',
    publishedIn: 'United States Code, 2023 edition (GovInfo); Pub. L. 97–258, Sept. 13, 1982, 96 Stat. 980',
    url: 'https://www.govinfo.gov/content/pkg/USCODE-2023-title31/html/USCODE-2023-title31-subtitleIV-chap51-subchapI-sec5101.htm',
    // "United States money is expressed in dollars, dimes or tenths, cents or hundreths, and mills or thousandths."
    effectiveFrom: '1982-09-13',
    checkedAt: CHECKED,
  },
  // ---------------------------------------------------------------- eyaletler (oran + yürürlük tarihi aynı resmî kaynakta)
  {
    id: 'ar-dfa',
    title: 'State Sales & Use Tax Rates',
    publishedIn: 'Arkansas Department of Finance and Administration',
    url: 'https://www.dfa.arkansas.gov/office/taxes/excise-tax-administration/sales-use-tax/sales-use-tax-rates/state-sales-use-tax-rates/',
    // Tablo: "State Sales and Use Tax" 07/01/2013 6.500%
    effectiveFrom: '2013-07-01',
    checkedAt: CHECKED,
  },
  {
    id: 'ca-cdtfa',
    title: 'History of Statewide Sales and Use Tax Rates',
    publishedIn: 'California Department of Tax and Fee Administration (CDTFA)',
    url: 'https://www.cdtfa.ca.gov/taxes-and-fees/sales-use-tax-rates-history.htm',
    // Tablo (district vergileri hariç): Effective 1/01/17, End Current, State 6.00%, Local 1.25%, Combined 7.25%
    effectiveFrom: '2017-01-01',
    checkedAt: CHECKED,
  },
  {
    id: 'me-36-1811',
    title: 'Title 36, §1811: Sales tax',
    publishedIn: 'Maine Revised Statutes (Maine Legislature)',
    url: 'https://legislature.maine.gov/statutes/36/title36sec1811.html',
    // "For sales occurring on or after October 1, 2013 and before January 1, 2016, the rate of tax is 5.5% ..." ve sonraki
    // bütün dönemler (2016, 2018, "on or after October 1, 2019") aynı genel oran 5.5%.
    effectiveFrom: '2013-10-01',
    checkedAt: CHECKED,
  },
  {
    id: 'md-bul-07-2',
    title: 'Sales and Use Tax Bulletin 07-2 (rate increase to 6%)',
    publishedIn: 'Comptroller of Maryland',
    url: 'https://www.marylandcomptroller.gov/content/dam/mdcomp/tax/legal-publications/bulletins/sales-and-use-tax/su_bul07-2.pdf',
    // "Effective January 3, 2008, the sales and use tax rate will increase to 6% from 5%"
    effectiveFrom: '2008-01-03',
    checkedAt: CHECKED,
  },
  {
    id: 'md-tip-8',
    title: "Business tax tip #8 – Calculating Maryland's Sales and Use Tax",
    publishedIn: 'Comptroller of Maryland',
    url: 'https://www.marylandcomptroller.gov/content/dam/mdcomp/tax/legal-publications/tips/business/bustip8.pdf',
    // Güncel oran teyidi: "The Maryland sales and use tax rate is 6% on taxable sales."
    effectiveFrom: '2008-01-03',
    checkedAt: CHECKED,
  },
  {
    id: 'nj-st75',
    title: 'Sales Tax Collection Schedule (Form ST-75, 1-18)',
    publishedIn: 'State of New Jersey, Division of Taxation',
    url: 'https://www.nj.gov/treasury/taxation/pdf/other_forms/sales/2018/st75.pdf',
    // "RATE 6.625% EFFECTIVE JANUARY 1, 2018"
    effectiveFrom: '2018-01-01',
    checkedAt: CHECKED,
  },
  {
    id: 'ny-n-05-8',
    title: 'Important Notice N-05-8: New York State Sales and Use Tax Rate Decrease Effective June 1, 2005',
    publishedIn: 'New York State Department of Taxation and Finance',
    url: 'https://www.tax.ny.gov/pdf/notices/n05_8.pdf',
    // "As of June 1, 2005, the state sales and use tax rate is decreased to 4%."
    effectiveFrom: '2005-06-01',
    checkedAt: CHECKED,
  },
  {
    id: 'ny-tb-rates',
    title: 'Sales Tax Rates, Additional Sales Taxes, and Fees',
    publishedIn: 'New York State Department of Taxation and Finance (Tax Bulletin)',
    url: 'https://www.tax.ny.gov/pubs_and_bulls/tg_bulletins/st/sales_tax_rates_additional_sales_taxes_and_fees.htm',
    // Güncel oran teyidi: "The combined rate equals the state rate (currently 4%) plus any local tax rate ..."
    effectiveFrom: '2005-06-01',
    checkedAt: CHECKED,
  },
  {
    id: 'nc-dor',
    title: 'Historical Total General State, Local, and Transit Sales and Use Tax Rates',
    publishedIn: 'North Carolina Department of Revenue (NCDOR)',
    url: 'https://www.ncdor.gov/taxes-forms/sales-and-use-tax/sales-and-use-tax-rates/historical-total-general-state-local-and-transit-sales-and-use-tax-rates',
    // Tablo: Effective Dates "7/1/2011 – Current", State Rate "4.75%"
    effectiveFrom: '2011-07-01',
    checkedAt: CHECKED,
  },
  {
    id: 'oh-ar-2025',
    title: 'Fiscal Year 2025 Annual Report',
    publishedIn: 'Ohio Department of Taxation',
    url: 'https://dam.assets.ohio.gov/image/upload/v1768508046/tax.ohio.gov/communications/publications/annual_reports/2025annualreport.pdf',
    // "State rate. The state sales and use tax rate has been 5.75 percent since Sept. 1, 2013."
    effectiveFrom: '2013-09-01',
    checkedAt: CHECKED,
  },
  {
    id: 'sc-12-36',
    title: 'Code of Laws - Title 12 - Chapter 36 - Taxation (§§ 12-36-910, 12-36-1110)',
    publishedIn: 'South Carolina Code of Laws (South Carolina Legislature)',
    url: 'https://www.scstatehouse.gov/code/t12c036.php',
    // § 12-36-910(A): "A sales tax, equal to five percent of the gross proceeds of sales, ..."
    // § 12-36-1110: "Beginning June 1, 2007, an additional sales, use, and casual excise tax equal to one percent ..."
    effectiveFrom: '2007-06-01',
    checkedAt: CHECKED,
  },
  {
    id: 'sd-dor-2023',
    title: '2023 Legislative Updates',
    publishedIn: 'South Dakota Department of Revenue',
    url: 'https://dor.sd.gov/businesses/taxes/sales-use-tax/2023-legislative-updates/',
    // "HB1137 Reduces the state tax rate from 4.5% to 4.2% effective July 1, 2023."
    // "HB1137 includes a sunset clause which repeals the rate reduction effective June 30, 2027."
    effectiveFrom: '2023-07-01',
    checkedAt: CHECKED,
  },
  {
    id: 'sd-10-45-2',
    title: 'Codified Law 10-45-2 - Tax on sale of tangible property',
    publishedIn: 'South Dakota Codified Laws (South Dakota Legislature)',
    url: 'https://sdlegislature.gov/api/Statutes/10-45-2.html',
    // Yürürlükteki metin "four and two-tenths percent"; "Effective July 1, 2027" metni "four and one-half percent".
    effectiveFrom: '2023-07-01',
    checkedAt: CHECKED,
  },
  {
    id: 'tx-cpa-hist',
    title: 'State Sales and Use Tax Analysis Quarterly Report (historical state rates)',
    publishedIn: 'Texas Comptroller of Public Accounts',
    url: 'https://comptroller.texas.gov/transparency/local/quarterly-report/hist.php',
    // Tablo: "July 1, 1990 | Present | 6.25 percent"
    effectiveFrom: '1990-07-01',
    checkedAt: CHECKED,
  },
  {
    id: 'wy-sf0079',
    title: 'Enrolled Act No. 18 (Senate File SF0079), 2026 Budget Session — W.S. 39-15-104 Taxation rate',
    publishedIn: 'Wyoming Legislature, 2026',
    url: 'https://www.wyoleg.gov/2026/Enroll/SF0079.pdf',
    // (a) "an excise tax of three percent (3%)"; (b) "Effective July 1, 1993, ... an additional sales excise tax of one
    // percent (1%) which shall be administered as if the sales tax rate ... was increased from three percent (3%) to four
    // percent (4%)." Yasa 2026'da bölümü yeniden düzenler, oranı değiştirmez.
    effectiveFrom: '1993-07-01',
    checkedAt: CHECKED,
  },
  // ---------------------------------------------------------------- genel satış vergisi olmayan eyaletler (bilgi)
  {
    id: 'de-dor',
    title: 'Step 4: Learn About Gross Receipts Taxes',
    publishedIn: 'State of Delaware, Division of Revenue',
    url: 'https://revenue.delaware.gov/business-tax-forms/doing-business-in-delaware/step-4-gross-receipts-taxes/',
    // "Delaware does not impose a state or local sales tax, but does impose a gross receipts tax on the seller ..."
    // Sayfa bir durum bildirir, başlangıç tarihi vermez: tarih = kontrol günü (K197).
    effectiveFrom: CHECKED,
    checkedAt: CHECKED,
  },
  {
    id: 'mt-dor',
    title: 'Sales Tax Guidance for Montana Business and Residents',
    publishedIn: 'Montana Department of Revenue',
    url: 'https://revenue.mt.gov/taxes/general-sales-tax',
    // "Montana does not have a general-use sales tax."
    effectiveFrom: CHECKED,
    checkedAt: CHECKED,
  },
  {
    id: 'or-dor',
    title: 'Sales Tax in Oregon : Businesses',
    publishedIn: 'Oregon Department of Revenue',
    url: 'https://www.oregon.gov/dor/programs/businesses/pages/sales-tax.aspx',
    // "... Oregon doesn't have a general sales tax."
    effectiveFrom: CHECKED,
    checkedAt: CHECKED,
  },
] as const;

const LOCAL: PackText = {
  tr: 'Yalnız eyalet oranı; yerel (ilçe, şehir, özel bölge) oranlar dahil değil.',
  en: 'State rate only; local (county, city, special district) rates are not included.',
};

const rate = (st: string, trName: string, enName: string, r: string, sourceId: string, validFrom: string,
  extra?: PackText, validTo: string | null = null, note?: PackText): PackTaxRateItem => ({
  kind: 'tax_rate', id: `sales-tax-${st}`, taxKind: 'sales_tax', rate: r,
  name: { tr: `${trName} eyalet satış vergisi %${r.replace('.', ',')}`, en: `${enName} state sales tax ${r}%` },
  scope: extra ? { tr: `${LOCAL.tr} ${extra.tr}`, en: `${LOCAL.en} ${extra.en}` } : LOCAL,
  sourceId, validFrom, validTo, ...(note ? { note } : {}),
});

const salesTax: PackTaxRateItem[] = [
  rate('ar', 'Arkansas', 'Arkansas', '6.5', 'ar-dfa', '2013-07-01'),
  rate('ca', 'Kaliforniya', 'California', '7.25', 'ca-cdtfa', '2017-01-01', {
    tr: 'Eyalet genelindeki temel oran: %6,00 eyalet + %1,25 her yerde uygulanan yerel pay (CDTFA tablosu); ilçe ek vergileri (district taxes) dahil değil.',
    en: 'Statewide base rate: 6.00% state + 1.25% local share applied everywhere (CDTFA table); district taxes are not included.',
  }),
  rate('me', 'Maine', 'Maine', '5.5', 'me-36-1811', '2013-10-01', {
    tr: 'Genel oran; konaklama, hazır yemek gibi özel oranlar dahil değil (§1811).',
    en: 'General rate; special rates such as lodging and prepared food are not included (§1811).',
  }),
  rate('md', 'Maryland', 'Maryland', '6', 'md-bul-07-2', '2008-01-03', {
    tr: 'Güncel oran teyidi: Business tax tip #8.',
    en: 'Current rate confirmed by Business tax tip #8.',
  }),
  rate('nj', 'New Jersey', 'New Jersey', '6.625', 'nj-st75', '2018-01-01'),
  rate('ny', 'New York', 'New York', '4', 'ny-n-05-8', '2005-06-01', {
    tr: 'MCTD bölgesindeki %0,375 ek vergi dahil değil. Güncel oran teyidi: Tax Bulletin "Sales Tax Rates, Additional Sales Taxes, and Fees".',
    en: 'The 0.375% MCTD surcharge is not included. Current rate confirmed by the Tax Bulletin "Sales Tax Rates, Additional Sales Taxes, and Fees".',
  }),
  rate('nc', 'Kuzey Karolina', 'North Carolina', '4.75', 'nc-dor', '2011-07-01'),
  rate('oh', 'Ohio', 'Ohio', '5.75', 'oh-ar-2025', '2013-09-01'),
  rate('sc', 'Güney Karolina', 'South Carolina', '6', 'sc-12-36', '2007-06-01', {
    tr: '%5 (§ 12-36-910) + %1 ek (§ 12-36-1110, 1 Haziran 2007\'den).',
    en: '5% (§ 12-36-910) + 1% additional (§ 12-36-1110, from 1 June 2007).',
  }),
  rate('sd', 'Güney Dakota', 'South Dakota', '4.2', 'sd-dor-2023', '2023-07-01', {
    tr: 'Yasadaki süre sınırı nedeniyle 01.07.2027\'den itibaren %4,5 (SDCL 10-45-2\'nin 1 Temmuz 2027 metni); bu öneri 30.06.2027\'de biter.',
    en: 'Under the sunset clause the rate is 4.5% from 1 July 2027 (SDCL 10-45-2, text effective July 1, 2027); this suggestion ends on 30 June 2027.',
  }, '2027-06-30'),
  rate('tx', 'Teksas', 'Texas', '6.25', 'tx-cpa-hist', '1990-07-01', {
    tr: 'Yerel vergiler en çok %2 ekler (en çok %8,25 toplam).',
    en: 'Local taxes add up to 2% (8.25% combined at most).',
  }),
  rate('wy', 'Wyoming', 'Wyoming', '4', 'wy-sf0079', '1993-07-01', {
    tr: '%3 + 1 Temmuz 1993\'ten %1 ek (W.S. 39-15-104(a), (b)).',
    en: '3% + 1% additional from 1 July 1993 (W.S. 39-15-104(a), (b)).',
  }),
];

const info = (st: string, trName: string, enName: string, text: PackText, sourceId: string): PackItem => ({
  kind: 'info', id: `no-sales-tax-${st}`, name: { tr: trName, en: enName }, text, sourceId, validFrom: CHECKED, validTo: null,
});

const SCH_C_NOTE = (line: string): PackText => ({
  tr: `IRS form satırına göre kategori önerisi: Schedule C (Form 1040) 2026, satır ${line}. Kod, hesap türü ve Türkçe ad Accrora'nındır.`,
  en: `Category suggestion by IRS form line: Schedule C (Form 1040) 2026, line ${line}. Code, account type and Turkish name are Accrora's.`,
});

const cat = (line: string, en: string, tr: string, type: PackAccountItem['type'], subtype: string, isContra = false): PackAccountItem => {
  const code = `C-${line.padStart(2, '0')}`;
  return {
    kind: 'account', id: `account-${code.toLowerCase()}`, code, name: { tr, en }, type, subtype, ...(isContra ? { isContra } : {}),
    sourceId: 'irs-sch-c-2026', validFrom: '2026-01-01', validTo: null, note: SCH_C_NOTE(line),
  };
};

// Schedule C (Form 1040) 2026 Part I ve Part II satırları (İngilizce adlar formdaki yazımdır).
const categories: PackAccountItem[] = [
  cat('1', 'Gross receipts or sales', 'Brüt hasılat veya satışlar', 'income', 'sales'),
  cat('2', 'Returns and allowances', 'İadeler ve indirimler', 'income', 'contra_revenue', true),
  cat('4', 'Cost of goods sold', 'Satılan malın maliyeti', 'expense', 'cost_of_sales'),
  cat('6', 'Other income', 'Diğer gelirler', 'income', 'other_income'),
  cat('8', 'Advertising', 'Reklam', 'expense', 'marketing'),
  cat('9', 'Car and truck expenses', 'Otomobil ve kamyon giderleri', 'expense', 'other_expense'),
  cat('10', 'Commissions and fees', 'Komisyonlar ve ücretler', 'expense', 'professional'),
  cat('11', 'Contract labor', 'Sözleşmeli iş gücü', 'expense', 'professional'),
  cat('12', 'Depletion', 'Tükenme payı', 'expense', 'other_expense'),
  cat('13', 'Depreciation and section 179 expense deduction', 'Amortisman ve 179. madde gider indirimi', 'expense', 'other_expense'),
  cat('14', 'Employee benefit programs', 'Çalışan yan hak programları', 'expense', 'admin'),
  cat('15', 'Insurance (other than health)', 'Sigorta (sağlık dışı)', 'expense', 'admin'),
  cat('16a', 'Interest: Mortgage (paid to banks, etc.)', 'Faiz: ipotek (bankalara vb. ödenen)', 'expense', 'other_expense'),
  cat('16b', 'Interest: Vehicle loan', 'Faiz: taşıt kredisi', 'expense', 'other_expense'),
  cat('16c', 'Interest: Other', 'Faiz: diğer', 'expense', 'other_expense'),
  cat('17', 'Legal and professional services', 'Hukuki ve mesleki hizmetler', 'expense', 'professional'),
  cat('18', 'Office expense', 'Ofis giderleri', 'expense', 'admin'),
  cat('19', 'Pension and profit-sharing plans', 'Emeklilik ve kâr paylaşım planları', 'expense', 'admin'),
  cat('20a', 'Rent or lease: Vehicles, machinery, and equipment', 'Kira: taşıt, makine ve ekipman', 'expense', 'equipment'),
  cat('20b', 'Rent or lease: Other business property', 'Kira: diğer işletme mülkü', 'expense', 'admin'),
  cat('21', 'Repairs and maintenance', 'Onarım ve bakım', 'expense', 'admin'),
  cat('22', 'Supplies', 'Malzemeler', 'expense', 'admin'),
  cat('23', 'Taxes and licenses', 'Vergiler ve lisanslar', 'expense', 'admin'),
  cat('24a', 'Travel', 'Seyahat', 'expense', 'admin'),
  cat('24b', 'Deductible meals', 'İndirilebilir yemek giderleri', 'expense', 'admin'),
  cat('25', 'Utilities', 'Elektrik, su, ısınma ve iletişim', 'expense', 'admin'),
  cat('26', 'Wages (less employment credits)', 'Ücretler (istihdam kredileri düşülmüş)', 'expense', 'admin'),
  cat('27b', 'Other expenses', 'Diğer giderler', 'expense', 'other_expense'),
];

const states = (names: string) => ({ tr: names, en: names });

const v1: CountryPackVersion = {
  version: '2026.12.1',
  releasedAt: '2026-12-07',
  changes: [{ tr: 'İlk sürüm.', en: 'First version.' }],
  scopeNotes: [
    { tr: 'ABD\'de federal satış vergisi veya KDV yoktur; satış vergisi eyalet ve yerel düzeydedir.',
      en: 'There is no federal sales tax or VAT in the US; sales tax is levied at state and local level.' },
    { tr: 'Yerel (ilçe, şehir, özel bölge) satış vergisi oranları bu pakette yoktur ve kapsam dışıdır. Çoğu yerde eyalet oranına eklenir; satış yaptığınız yerin toplam oranını eyaletin gelir idaresinden doğrulayın.',
      en: 'Local (county, city, special district) sales tax rates are not in this pack and are out of scope. In most places they are added to the state rate; check the combined rate for where you sell with the state revenue agency.' },
    { tr: 'Yalnız resmî sayfasında hem oranı hem yürürlük tarihi okunabilen eyaletler önerilir; diğerleri "Pakete alınmayanlar" listesindedir.',
      en: 'Only states whose official page states both the rate and its effective date are suggested; the others are listed under "Not in the pack".' },
    { tr: 'Nexus (eyalette vergi yükümlülüğü doğuran bağlantı), muafiyetler, beyanname üretimi ve eyalet sistemlerine veri gönderimi kapsam dışıdır.',
      en: 'Nexus (the connection that creates a tax obligation in a state), exemptions, return preparation and sending data to state systems are out of scope.' },
  ],
  sources,
  items: [
    ...salesTax,
    info('de', 'Delaware', 'Delaware', {
      tr: 'Eyalet veya yerel satış vergisi yok; satıcıya brüt hasılat vergisi (gross receipts tax) uygulanır (pakette yok).',
      en: 'No state or local sales tax; a gross receipts tax is imposed on the seller (not in this pack).',
    }, 'de-dor'),
    info('mt', 'Montana', 'Montana', { tr: 'Genel satış vergisi yok.', en: 'No general sales tax.' }, 'mt-dor'),
    info('or', 'Oregon', 'Oregon', { tr: 'Genel satış vergisi yok.', en: 'No general sales tax.' }, 'or-dor'),
    ...categories,
    {
      kind: 'setting', id: 'currency-usd', setting: 'base_currency', value: 'USD',
      name: { tr: 'Para birimi: ABD doları (1 dolar = 100 sent)', en: 'Currency: US dollar (1 dollar = 100 cents)' },
      note: { tr: 'Kanun ABD parasını dolar ve sent (doların yüzde biri) olarak tanımlar; "USD" kodu ISO 4217 kodudur.',
        en: 'The law expresses US money in dollars and cents (a hundredth of a dollar); "USD" is the ISO 4217 code.' },
      sourceId: 'usc-31-5101', validFrom: '1982-09-13', validTo: null,
    },
  ],
  notFound: [
    { item: { tr: 'Resmî hesap planı (chart of accounts)', en: 'Official chart of accounts' },
      reason: { tr: 'ABD\'de resmî zorunlu bir hesap planı bulunamadı; paket yalnız IRS form satırlarına göre kategori önerir.',
        en: 'No official mandatory chart of accounts was found for the US; the pack only suggests categories by IRS form line.' } },
    { item: { tr: 'Bilanço hesapları (kasa, banka, alacak, satış vergisi borcu vb.)', en: 'Balance sheet accounts (cash, bank, receivables, sales tax payable, etc.)' },
      reason: { tr: 'Schedule C bunları içermez; resmî kaynaklı öneri bulunamadı. Bu hesapları kendiniz oluşturursunuz.',
        en: 'Schedule C does not contain them; no officially sourced suggestion was found. You create these accounts yourself.' } },
    { item: { tr: 'Şirket türlerine göre diğer IRS formları (1120, 1120-S, 1065)', en: 'Other IRS forms by entity type (1120, 1120-S, 1065)' },
      reason: { tr: 'Bu sürümde yok; yalnız bireysel işletme formu (Schedule C) alındı. Schedule C satır 27a ve 30 hesaplanan indirimdir, hesap önerilmedi.',
        en: 'Not in this version; only the sole proprietorship form (Schedule C) is included. Schedule C lines 27a and 30 are computed deductions and are not suggested as accounts.' } },
    { item: states('Alabama, Colorado, District of Columbia, Florida, Illinois, Iowa, Kansas, Kentucky, Minnesota, Mississippi, Nevada, North Dakota, Oklahoma, Pennsylvania, Tennessee, Utah, Washington, West Virginia'),
      reason: { tr: 'Eyalet oranı resmî sayfada okundu ancak oranın yürürlük tarihi resmî bir kaynakta bulunamadı (veya oran tek sayı olarak yazılmıyor); öneri olarak eklenmedi.',
        en: 'The state rate was read on an official page, but its effective date was not found in an official source (or the rate is not stated as a single figure); not added as a suggestion.' } },
    { item: states('Connecticut, Georgia, Idaho, Indiana, Louisiana, Massachusetts, Michigan, Missouri, Nebraska, Rhode Island, Vermont, Virginia, Wisconsin'),
      reason: { tr: 'Resmî gelir idaresi veya yasa sayfası açılamadı (erişim engeli veya ağ hatası); oran doğrulanamadı.',
        en: 'The official revenue agency or statute pages could not be opened (blocked or network error); the rate could not be verified.' } },
    { item: { tr: 'Arizona (TPT), Hawaii (GET), New Mexico (GRT)', en: 'Arizona (TPT), Hawaii (GET), New Mexico (GRT)' },
      reason: { tr: 'Bu eyaletlerde genel satış vergisi yerine satıcıdan alınan farklı bir vergi vardır; bu sürümde öneri olarak eklenmedi.',
        en: 'These states levy a different tax on the seller instead of a general sales tax; not added as a suggestion in this version.' } },
    { item: { tr: 'Alaska ve New Hampshire (satış vergisi olmadığı bilgisi)', en: 'Alaska and New Hampshire (no sales tax information)' },
      reason: { tr: 'Resmî sayfa açılamadı. Alaska\'da eyalet satış vergisi olmasa da yerel satış vergileri olabilir.',
        en: 'The official page could not be opened. Alaska has no state sales tax, but local sales taxes may apply.' } },
    { item: { tr: 'Yerel (ilçe, şehir, özel bölge) satış vergisi oranları', en: 'Local (county, city, special district) sales tax rates' },
      reason: { tr: 'Kapsam dışı: binlerce yerel oran vardır ve sık değişir.', en: 'Out of scope: there are thousands of local rates and they change often.' } },
    { item: { tr: 'Saat dilimi önerisi', en: 'Time zone suggestion' },
      reason: { tr: 'ABD\'de birden çok saat dilimi vardır; öneri organizasyon ayarlarındaki saat dilimi veritabanından gelir.',
        en: 'The US has several time zones; the suggestion comes from the time zone database in organization settings.' } },
    { item: { tr: 'Nexus, muafiyetler, beyannameler, eyalet sistemlerine veri gönderimi', en: 'Nexus, exemptions, returns, sending data to state systems' },
      reason: { tr: 'Kapsam dışı: Accrora eyalet sistemlerine veri göndermez ve beyanname üretmez.',
        en: 'Out of scope: Accrora does not send data to state systems and does not produce returns.' } },
  ],
};

// ---------------------------------------------------------------- 2026.12.2 (K212, A56): şirket türüne göre form
// Kaynaklar 2026-12-15 (UTC) indirilip metni okundu: Form 1120 (2025) PDF'i (sayfa 1, Schedule K soru 7, Schedule L),
// 26 U.S.C. §11 (GovInfo, 2024 baskısı ve Pub. L. 115-97 §13001(c) yürürlük notu), IRS uluslararası bildirim cezaları
// sayfası, Delaware Division of Corporations franchise vergisi ve yıllık rapor sayfaları.
const CHECKED2 = '2026-12-15'; // UTC (kaynaklar 15.12 UTC akşamı, TR saatiyle 16.12 gecesi okundu)

const sources2 = [
  ...sources.map((s) => (s.id === 'de-dor' ? { ...s, checkedAt: CHECKED2 } : s)),
  {
    id: 'irs-f1120-2025',
    title: 'Form 1120 (2025), U.S. Corporation Income Tax Return',
    publishedIn: 'Department of the Treasury, Internal Revenue Service, Cat. No. 11450Q (created 9/26/25)',
    url: 'https://www.irs.gov/pub/irs-pdf/f1120.pdf',
    // "For calendar year 2025 or tax year beginning , 2025"; sayfa 1 satır 1a–37, Schedule K soru 7, Schedule L satır 1–28.
    effectiveFrom: '2025-01-01',
    checkedAt: CHECKED2,
  },
  {
    id: 'usc-26-11',
    title: '26 U.S.C. §11. Tax imposed',
    publishedIn: 'United States Code, 2024 edition (GovInfo); Pub. L. 115–97, title I, §13001(a), Dec. 22, 2017, 131 Stat. 2096',
    url: 'https://www.govinfo.gov/content/pkg/USCODE-2024-title26/html/USCODE-2024-title26-subtitleA-chap1-subchapA-partII-sec11.htm',
    // (b) "The amount of the tax imposed by subsection (a) shall be 21 percent of taxable income."
    // §13001(c)(1): "shall apply to taxable years beginning after December 31, 2017."
    effectiveFrom: '2018-01-01',
    checkedAt: CHECKED2,
  },
  {
    id: 'irs-intl-penalties',
    title: 'International information reporting penalties',
    publishedIn: 'Internal Revenue Service',
    url: 'https://www.irs.gov/payments/international-information-reporting-penalties',
    // Form 5472: "You may be subject to a penalty of $25,000 for each failure to file a complete and correct Form 5472 by
    // the due date." + 90 gün sonra her 30 gün için $25,000 devam cezası. Sayfa başlangıç tarihi vermez (K197).
    effectiveFrom: CHECKED2,
    checkedAt: CHECKED2,
  },
  {
    id: 'de-frtaxcalc',
    title: 'How to Calculate Franchise Taxes',
    publishedIn: 'State of Delaware, Division of Corporations',
    url: 'https://corp.delaware.gov/frtaxcalc/',
    // "Effective January 1, 2018 ... The minimum tax is $175.00, for corporations using the Authorized Shares method and a
    // minimum tax of $400.00 for corporations using the Assumed Par Value Capital Method ... maximum tax of $200,000.00."
    // "Use the method that results in the lesser tax."
    effectiveFrom: '2018-01-01',
    checkedAt: CHECKED2,
  },
  {
    id: 'de-paytaxes',
    title: 'Annual Report and Tax Instructions',
    publishedIn: 'State of Delaware, Division of Corporations',
    url: 'https://corp.delaware.gov/paytaxes/',
    // "All active Domestic Corporation Annual Reports and Franchise Taxes for the prior year are due annually on or before
    // March 1st ... penalty of $200.00 plus 1.5% interest per month on tax and penalty." "Effective September 1, 2019 ...
    // Non-Exempt Domestic Corporations – $50.00."
    effectiveFrom: '2019-09-01',
    checkedAt: CHECKED2,
  },
] as const;

const F1120_NOTE = (line: string): PackText => ({
  tr: `IRS form satırına göre kategori önerisi: Form 1120 (2025), sayfa 1, satır ${line}. Kod, hesap türü ve Türkçe ad Accrora'nındır.`,
  en: `Category suggestion by IRS form line: Form 1120 (2025), page 1, line ${line}. Code, account type and Turkish name are Accrora's.`,
});
const SCH_L_NOTE = (line: string): PackText => ({
  tr: `IRS form satırına göre kategori önerisi: Form 1120 (2025), Schedule L (bilanço), satır ${line}. Kod, hesap türü ve Türkçe ad Accrora'nındır.`,
  en: `Category suggestion by IRS form line: Form 1120 (2025), Schedule L (balance sheet), line ${line}. Code, account type and Turkish name are Accrora's.`,
});

const f1120 = (line: string, en: string, tr: string, type: PackAccountItem['type'], subtype: string, isContra = false): PackAccountItem => ({
  kind: 'account', id: `account-1120-${line}`, code: `1120-${line}`, name: { tr, en }, type, subtype, ...(isContra ? { isContra } : {}),
  sourceId: 'irs-f1120-2025', validFrom: '2025-01-01', validTo: null, note: F1120_NOTE(line),
});
const schL = (line: string, en: string, tr: string, type: PackAccountItem['type'], subtype: string, isContra = false): PackAccountItem => {
  const code = `L-${line.replace(/^\d+/, (d) => d.padStart(2, '0'))}`;
  return {
    kind: 'account', id: `account-${code.toLowerCase()}`, code, name: { tr, en }, type, subtype, ...(isContra ? { isContra } : {}),
    sourceId: 'irs-f1120-2025', validFrom: '2025-01-01', validTo: null, note: SCH_L_NOTE(line),
  };
};

// Form 1120 (2025) sayfa 1 (İngilizce adlar formdaki yazımdır). Hesaplanan satırlar (1c, 3, 11, 27–30), vergi/ödeme
// satırları (31–37), 25 (Form 7205 enerji verimliliği indirimi: vergi indirimi, defter hesabı değil) ve 29a–b önerilmez.
const form1120: PackAccountItem[] = [
  f1120('1a', 'Gross receipts or sales', 'Brüt hasılat veya satışlar', 'income', 'sales'),
  f1120('1b', 'Returns and allowances', 'İadeler ve indirimler', 'income', 'contra_revenue', true),
  f1120('2', 'Cost of goods sold', 'Satılan malın maliyeti', 'expense', 'cost_of_sales'),
  f1120('4', 'Dividends and inclusions', 'Temettüler ve dahil edilen gelirler', 'income', 'other_income'),
  f1120('5', 'Interest', 'Faiz gelirleri', 'income', 'other_income'),
  f1120('6', 'Gross rents', 'Brüt kira gelirleri', 'income', 'other_income'),
  f1120('7', 'Gross royalties', 'Brüt telif gelirleri', 'income', 'other_income'),
  f1120('8', 'Capital gain net income', 'Net sermaye kazancı', 'income', 'other_income'),
  f1120('9', 'Net gain or (loss) from Form 4797', 'Form 4797 net kazanç veya (zarar)', 'income', 'other_income'),
  f1120('10', 'Other income', 'Diğer gelirler', 'income', 'other_income'),
  f1120('12', 'Compensation of officers', 'Yöneticilere ödenen ücretler', 'expense', 'admin'),
  f1120('13', 'Salaries and wages (less employment credits)', 'Maaş ve ücretler (istihdam kredileri düşülmüş)', 'expense', 'admin'),
  f1120('14', 'Repairs and maintenance', 'Onarım ve bakım', 'expense', 'admin'),
  f1120('15', 'Bad debts', 'Şüpheli alacak zararları', 'expense', 'other_expense'),
  f1120('16', 'Rents', 'Kira giderleri', 'expense', 'admin'),
  f1120('17', 'Taxes and licenses', 'Vergiler ve lisanslar', 'expense', 'admin'),
  f1120('18', 'Interest', 'Faiz giderleri', 'expense', 'other_expense'),
  f1120('19', 'Charitable contributions', 'Bağışlar', 'expense', 'other_expense'),
  f1120('20', 'Depreciation from Form 4562 not claimed on Form 1125-A or elsewhere on return', 'Amortisman (Form 4562)', 'expense', 'other_expense'),
  f1120('21', 'Depletion', 'Tükenme payı', 'expense', 'other_expense'),
  f1120('22', 'Advertising', 'Reklam', 'expense', 'marketing'),
  f1120('23', 'Pension, profit-sharing, etc., plans', 'Emeklilik ve kâr paylaşım planları', 'expense', 'admin'),
  f1120('24', 'Employee benefit programs', 'Çalışan yan hak programları', 'expense', 'admin'),
  f1120('26', 'Other deductions', 'Diğer giderler', 'expense', 'other_expense'),
];

// Form 1120 (2025) Schedule L "Balance Sheets per Books" (toplam satırları 15 ve 28 önerilmez).
const scheduleL: PackAccountItem[] = [
  schL('1', 'Cash', 'Kasa ve bankalar', 'asset', 'cash_bank'),
  schL('2a', 'Trade notes and accounts receivable', 'Ticari alacaklar ve alacak senetleri', 'asset', 'receivable'),
  schL('2b', 'Less allowance for bad debts', 'Şüpheli alacak karşılığı (-)', 'asset', 'receivable', true),
  schL('3', 'Inventories', 'Stoklar', 'asset', 'other_asset'),
  schL('4', 'U.S. government obligations', 'ABD devlet tahvilleri', 'asset', 'other_asset'),
  schL('5', 'Tax-exempt securities', 'Vergiden muaf menkul kıymetler', 'asset', 'other_asset'),
  schL('6', 'Other current assets', 'Diğer dönen varlıklar', 'asset', 'other_asset'),
  schL('7', 'Loans to shareholders', 'Ortaklara verilen borçlar', 'asset', 'receivable'),
  schL('8', 'Mortgage and real estate loans', 'İpotek ve gayrimenkul kredileri (verilen)', 'asset', 'other_asset'),
  schL('9', 'Other investments', 'Diğer yatırımlar', 'asset', 'other_asset'),
  schL('10a', 'Buildings and other depreciable assets', 'Binalar ve diğer amortismana tabi varlıklar', 'asset', 'fixed_asset'),
  schL('10b', 'Less accumulated depreciation', 'Birikmiş amortisman (-)', 'asset', 'fixed_asset', true),
  schL('11a', 'Depletable assets', 'Tükenmeye tabi varlıklar', 'asset', 'fixed_asset'),
  schL('11b', 'Less accumulated depletion', 'Birikmiş tükenme payı (-)', 'asset', 'fixed_asset', true),
  schL('12', 'Land (net of any amortization)', 'Arazi', 'asset', 'fixed_asset'),
  schL('13a', 'Intangible assets (amortizable only)', 'Maddi olmayan varlıklar (itfa edilebilir)', 'asset', 'other_asset'),
  schL('13b', 'Less accumulated amortization', 'Birikmiş itfa payı (-)', 'asset', 'other_asset', true),
  schL('14', 'Other assets', 'Diğer varlıklar', 'asset', 'other_asset'),
  schL('16', 'Accounts payable', 'Ticari borçlar', 'liability', 'payable'),
  schL('17', 'Mortgages, notes, bonds payable in less than 1 year', 'Kısa vadeli ipotek, senet ve tahvil borçları', 'liability', 'loan'),
  schL('18', 'Other current liabilities', 'Diğer kısa vadeli borçlar', 'liability', 'other_liability'),
  schL('19', 'Loans from shareholders', 'Ortaklardan alınan borçlar', 'liability', 'loan'),
  schL('20', 'Mortgages, notes, bonds payable in 1 year or more', 'Uzun vadeli ipotek, senet ve tahvil borçları', 'liability', 'loan'),
  schL('21', 'Other liabilities', 'Diğer borçlar', 'liability', 'other_liability'),
  schL('22a', 'Capital stock: Preferred stock', 'Sermaye: imtiyazlı hisseler', 'equity', 'share_capital'),
  schL('22b', 'Capital stock: Common stock', 'Sermaye: adi hisseler', 'equity', 'share_capital'),
  schL('23', 'Additional paid-in capital', 'Hisse senedi ihraç primleri (ek ödenmiş sermaye)', 'equity', 'paid_in_capital'),
  schL('24', 'Retained earnings—Appropriated', 'Geçmiş yıl kârları — ayrılmış', 'equity', 'retained_earnings'),
  schL('25', 'Retained earnings—Unappropriated', 'Geçmiş yıl kârları — serbest', 'equity', 'retained_earnings'),
  schL('26', 'Adjustments to shareholders’ equity', 'Özkaynak düzeltmeleri', 'equity', 'retained_earnings'),
  schL('27', 'Less cost of treasury stock', 'Geri alınan hisseler (-)', 'equity', 'share_capital', true),
];

const corpInfo: PackItem[] = [
  {
    kind: 'info', id: 'us-corporate-income-tax-rate',
    name: { tr: 'Federal kurumlar vergisi oranı (C Corporation)', en: 'Federal corporate income tax rate (C corporation)' },
    text: {
      tr: 'Vergilendirilebilir kazancın %21\'i (26 U.S.C. §11(b)); 31.12.2017\'den sonra başlayan vergi yılları için (Pub. L. 115-97 §13001(c)). Eyalet kurumlar vergisi ayrıdır. Accrora vergi tutarı hesaplamaz.',
      en: '21% of taxable income (26 U.S.C. §11(b)); for taxable years beginning after 31 December 2017 (Pub. L. 115-97 §13001(c)). State corporate income tax is separate. Accrora does not compute tax amounts.',
    },
    sourceId: 'usc-26-11', validFrom: '2018-01-01', validTo: null,
  },
  {
    kind: 'info', id: 'us-form-1120-schedule-k-q7',
    name: { tr: 'Form 1120 Schedule K, soru 7: yabancı sahiplik', en: 'Form 1120 Schedule K, question 7: foreign ownership' },
    text: {
      tr: 'Vergi yılı içinde tek bir yabancı kişi oy hakkının veya hisse değerinin en az %25\'ine doğrudan ya da dolaylı sahipse "Evet" işaretlenir; sahibin yüzdesi ve ülkesi yazılır ve şirket Form 5472 vermek zorunda olabilir (ekli 5472 sayısı 7c\'ye yazılır). Şirket profilinde "en az %25 yabancı" işaretliyse uyum takvimi 5472 son tarihini gösterir.',
      en: 'Answer "Yes" if at any time during the tax year one foreign person owned, directly or indirectly, at least 25% of the voting power or value of the corporation\'s stock; give the owner\'s percentage and country; the corporation may have to file Form 5472 (enter the number attached on 7c). If the company profile is marked "at least 25% foreign-owned", the compliance calendar shows the 5472 due date.',
    },
    sourceId: 'irs-f1120-2025', validFrom: '2025-01-01', validTo: null,
  },
  {
    kind: 'info', id: 'us-form-5472-penalty',
    name: { tr: 'Form 5472 cezası', en: 'Form 5472 penalty' },
    text: {
      tr: 'Form 5472 son tarihine kadar eksiksiz ve doğru verilmezse her eksiklik için 25.000 USD ceza; IRS bildiriminden sonra 90 gün içinde verilmezse her 30 günlük dönem için 25.000 USD ek ceza (IRC 6038A, 6038C).',
      en: 'A $25,000 penalty for each failure to file a complete and correct Form 5472 by the due date; if not filed within 90 days of an IRS notice, an additional $25,000 continuation penalty for each 30-day period (IRC 6038A, 6038C).',
    },
    sourceId: 'irs-intl-penalties', validFrom: CHECKED2, validTo: null,
  },
  {
    kind: 'info', id: 'de-franchise-tax',
    name: { tr: 'Delaware yıllık franchise vergisi (Delaware\'de kurulmuş şirket)', en: 'Delaware annual franchise tax (corporations incorporated in Delaware)' },
    text: {
      tr: 'İki yöntem vardır ve düşük sonucu veren kullanılır: Authorized Shares (en az 175 USD) ve Assumed Par Value Capital (en az 400 USD; çıkarılmış hisse ve Form 1120 Schedule L toplam varlık gerekir). En çok 200.000 USD. İki yöntemi Şirket ve uyum sayfasındaki hesaplayıcıyla karşılaştırabilirsiniz.',
      en: 'There are two methods and the one giving the lesser tax is used: Authorized Shares (minimum $175) and Assumed Par Value Capital (minimum $400; needs issued shares and Form 1120 Schedule L total assets). Maximum $200,000. You can compare both methods with the calculator on the Company and compliance page.',
    },
    sourceId: 'de-frtaxcalc', validFrom: '2018-01-01', validTo: null,
  },
  {
    kind: 'info', id: 'de-annual-report',
    name: { tr: 'Delaware yıllık raporu', en: 'Delaware annual report' },
    text: {
      tr: 'Delaware\'de kurulmuş şirketin önceki yıla ait yıllık raporu ve franchise vergisi her yıl en geç 1 Mart\'ta çevrim içi verilir; harç 50 USD (muaf olmayan şirket). Geç kalınırsa 200 USD ceza ve vergi ile cezaya aylık %1,5 faiz.',
      en: 'A Delaware corporation files the annual report and pays franchise tax for the prior year online on or before March 1 each year; filing fee $50 (non-exempt corporation). If late: $200 penalty plus 1.5% interest per month on tax and penalty.',
    },
    sourceId: 'de-paytaxes', validFrom: '2019-09-01', validTo: null,
  },
];

const v2: CountryPackVersion = {
  version: '2026.12.2',
  releasedAt: CHECKED2,
  changes: [
    { tr: 'Hesap önerileri şirket türüne göre form gruplarına ayrıldı: C Corporation için Form 1120 (2025) sayfa 1 gelir/gider satırları ve Schedule L bilanço satırları; bireysel işletme için Schedule C (değişmedi).',
      en: 'Account suggestions are grouped by form and entity type: Form 1120 (2025) page 1 income/deduction lines and Schedule L balance sheet lines for C corporations; Schedule C for sole proprietorships (unchanged).' },
    { tr: 'Bilgi notları eklendi: %21 federal kurumlar vergisi, Schedule K soru 7 (yabancı sahiplik), Form 5472 cezası, Delaware franchise vergisi ve yıllık rapor.',
      en: 'Information notes added: 21% federal corporate income tax, Schedule K question 7 (foreign ownership), Form 5472 penalty, Delaware franchise tax and annual report.' },
    { tr: 'Delaware brüt hasılat vergisi notu düzeltildi: yalnız Delaware\'de satılan mal ve verilen hizmet için.',
      en: 'The Delaware gross receipts tax note is corrected: it applies only to goods sold and services rendered in Delaware.' },
  ],
  scopeNotes: [
    ...v1.scopeNotes ?? [],
    { tr: 'Form satırı önerileri yalnız hesap kategorisidir: Accrora beyanname hazırlamaz, vergi tutarı hesaplamaz ve IRS\'e veri göndermez.',
      en: 'Form line suggestions are account categories only: Accrora does not prepare returns, compute tax amounts or send data to the IRS.' },
  ],
  accountGroups: [
    { id: 'f1120', codePrefix: '1120-', entityTypes: ['c_corp'],
      title: { tr: 'Form 1120 — gelir ve giderler (C Corporation)', en: 'Form 1120 — income and deductions (C corporation)' },
      help: { tr: 'Kod satır numarasıdır (1120-12 = satır 12). Hesaplanan satırlar (toplamlar, vergilendirilebilir kazanç, vergi ve ödemeler) önerilmez.',
        en: 'The code is the line number (1120-12 = line 12). Computed lines (totals, taxable income, tax and payments) are not suggested.' } },
    { id: 'f1120-sch-l', codePrefix: 'L-', entityTypes: ['c_corp'],
      title: { tr: 'Form 1120 Schedule L — bilanço (C Corporation)', en: 'Form 1120 Schedule L — balance sheet (C corporation)' },
      help: { tr: 'Kod satır numarasıdır (L-19 = satır 19, ortaklardan alınan borçlar). Toplam satırları (15, 28) önerilmez; "(-)" olanlar ters (contra) hesaptır.',
        en: 'The code is the line number (L-19 = line 19, loans from shareholders). Total lines (15, 28) are not suggested; lines starting "Less" are contra accounts.' } },
    { id: 'sch-c', codePrefix: 'C-', entityTypes: ['sole_prop'],
      title: { tr: 'Schedule C (Form 1040) — bireysel işletme', en: 'Schedule C (Form 1040) — sole proprietorship' },
      help: { tr: 'Kod satır numarasıdır (C-08 = satır 8).', en: 'The code is the line number (C-08 = line 8).' } },
  ],
  sources: sources2,
  items: [
    ...salesTax,
    ...corpInfo,
    info('de', 'Delaware', 'Delaware', {
      tr: 'Eyalet veya yerel satış vergisi yok. Brüt hasılat vergisi (gross receipts tax) Delaware\'de satılan mal ve verilen hizmetten elde edilen hasılat için satıcıya uygulanır; yalnız Delaware\'de kurulmuş (incorporated) olmak bu vergiyi doğurmaz. Oranlar faaliyete göre %0,0945–%1,9914 (pakette yok).',
      en: 'No state or local sales tax. The gross receipts tax is imposed on the seller for receipts from goods sold and services rendered in Delaware; being incorporated in Delaware alone does not create it. Rates range from 0.0945% to 1.9914% by activity (not in this pack).',
    }, 'de-dor'),
    ...v1.items.filter((i) => i.kind === 'info' && i.id !== 'no-sales-tax-de'),
    ...form1120,
    ...scheduleL,
    ...categories,
    ...v1.items.filter((i) => i.kind === 'setting'),
  ],
  notFound: [
    ...v1.notFound.filter((n) => !/^(Balance sheet accounts|Other IRS forms)/.test(n.item.en)),
    { item: { tr: 'Bireysel işletme için bilanço hesapları', en: 'Balance sheet accounts for sole proprietorships' },
      reason: { tr: 'Schedule C bilanço içermez. C Corporation için Schedule L satırları önerilir; bireysel işletme bu hesapları kendisi oluşturur.',
        en: 'Schedule C has no balance sheet. Schedule L lines are suggested for C corporations; a sole proprietorship creates these accounts itself.' } },
    { item: { tr: 'Form 1120-S (S Corporation) ve Form 1065 (ortaklık, çok ortaklı LLC)', en: 'Form 1120-S (S corporation) and Form 1065 (partnership, multi-member LLC)' },
      reason: { tr: 'Bu sürümde yok; yalnız C Corporation (Form 1120) ve bireysel işletme (Schedule C) formları alındı.',
        en: 'Not in this version; only the C corporation (Form 1120) and sole proprietorship (Schedule C) forms are included.' } },
  ],
};

export const usPack: CountryPack = {
  id: 'us',
  country: 'US',
  name: { tr: 'Amerika Birleşik Devletleri', en: 'United States' },
  officialHostSuffixes: ['.gov'],
  // TASLAK metinler (kurucu onayı bekliyor; K199).
  labels: {
    notice: {
      tr: 'Bu paket ABD federal ve eyalet kurumlarının resmî sayfalarından derlenmiş önerilerdir. Siz kabul etmeden hiçbir şey uygulanmaz; benimsediğiniz öğeler şirketinizin kendi kaydı olur ve sonra paketten bağımsızdır. Oranları ve kategorileri vergi danışmanınızla (ör. CPA) denetleyin.',
      en: 'This pack contains suggestions compiled from official US federal and state government pages. Nothing is applied until you accept it; items you adopt become your company\'s own records and are independent of the pack afterwards. Check the rates and categories with your tax adviser (e.g. a CPA).',
    },
    taxRates: { tr: 'Eyalet satış vergisi oranı önerileri (yalnız eyalet oranı)', en: 'State sales tax rate suggestions (state rate only)' },
    taxRatesHelp: {
      tr: 'Benimsediğinizde yürürlük tarihli yeni bir satış vergisi oranı oluşur; mevcut oranlarınız değişmez. Yerel oranları siz eklersiniz. Oranın vergi hesabını siz seçersiniz.',
      en: 'Adopting creates a new sales tax rate dated from its effective date; your existing rates do not change. You add local rates yourself. You choose the tax account for the rate.',
    },
    accounts: { tr: 'IRS form satırlarına göre kategori önerisi', en: 'Category suggestions by IRS form line' },
    mapping: {
      tr: 'ABD\'de resmî zorunlu bir hesap planı yoktur. Bu kategoriler IRS formlarının satırlarıdır ve şirket türüne göre değişir: C Corporation Form 1120 (ve bilanço için Schedule L), bireysel işletme Schedule C verir. Kod, hesap türü ve Türkçe adlar Accrora\'nındır.',
      en: 'There is no official mandatory chart of accounts in the US. These categories are IRS form lines and depend on the entity type: a C corporation files Form 1120 (with Schedule L for the balance sheet), a sole proprietorship Schedule C. The code, account type and Turkish names are Accrora\'s.',
    },
    noTaxAccount: {
      tr: 'Önce bir satış vergisi borç hesabı oluşturun (ör. "Sales tax payable", tür borç, alt tür vergi borcu). Paket bu hesabı önermez: resmî kaynağı yok.',
      en: 'First create a sales tax liability account (e.g. "Sales tax payable", type liability, subtype tax payable). The pack does not suggest this account: there is no official source for it.',
    },
    info: { tr: 'Bilgi notları (benimsenmez)', en: 'Information notes (not adoptable)' },
  },
  versions: [v1, v2],
};
