// Tanıtım sitesi ve yasal metinlerde kullanılan şirket bilgileri (tek kaynak).
import { t, type Locale } from '@accrora/i18n';
export const company = {
  name: 'CiciByte Technology, Inc.',
  address: '2810 N Church St STE 91955, Wilmington, DE 19802, US',
  addressLines: ['2810 N Church St STE 91955', 'Wilmington, DE 19802', 'United States'],
  email: 'info@cicibyte.com',
  phone: '+90 535 489 50 50',
  phoneHref: 'tel:+905354895050',
} as const;

/**
 * Alt bilgideki telif satırı. Şirket adı "Inc." ile bittiği için şablonun noktası ikinci kez eklenmez
 * ("Inc.. Tüm hakları saklıdır" olmaz); ad olduğu gibi kalır.
 */
export function copyrightLine(locale: Locale, year: number): string {
  const line = t(locale, 'footer.copyright', { year, company: company.name });
  return line.replace(`${company.name}.`, company.name);
}
