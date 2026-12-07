import { t } from '@accrora/i18n';
import { AccountProfile } from '../../../../../components/account-profile.tsx';
import { PageHead } from '../../../../../components/app/ui.tsx';
import { localeFrom } from '../../../../../lib/locale.ts';

export default async function ProfilePage({ params }: { params: Promise<{ locale: string }> }) {
  const locale = await localeFrom(params);
  return (
    <section className="stack wide">
      <PageHead title={t(locale, 'nav.profile')} />
      <AccountProfile locale={locale} />
    </section>
  );
}
