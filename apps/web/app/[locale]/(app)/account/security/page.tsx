import { t } from '@accrora/i18n';
import { AccountSecurity } from '../../../../../components/account-security.tsx';
import { localeFrom } from '../../../../../lib/locale.ts';

export default async function SecurityPage({ params }: { params: Promise<{ locale: string }> }) {
  const locale = await localeFrom(params);
  return (
    <section>
      <h1>{t(locale, 'security.title')}</h1>
      <AccountSecurity locale={locale} />
    </section>
  );
}
