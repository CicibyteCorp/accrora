import { t } from '@accrora/i18n';
import { AccountSecurity } from '../../../../../components/account-security.tsx';
import { PageHead } from '../../../../../components/app/ui.tsx';
import { localeFrom } from '../../../../../lib/locale.ts';

export default async function SecurityPage({ params }: { params: Promise<{ locale: string }> }) {
  const locale = await localeFrom(params);
  return (
    <section className="stack wide">
      <PageHead title={t(locale, 'security.title')} />
      <AccountSecurity locale={locale} />
    </section>
  );
}
