import { Suspense } from 'react';
import { t } from '@accrora/i18n';
import { SignUpForm } from '../../../components/sign-up-form.tsx';
import { authProviders } from '../../../lib/auth-providers.ts';
import { localeFrom } from '../../../lib/locale.ts';

export default async function SignUpPage({ params }: { params: Promise<{ locale: string }> }) {
  const locale = await localeFrom(params);
  // Google düğmesi yalnız API Google ile girişi açık bildirirse (K86).
  const { google } = await authProviders();
  return (
    <section>
      <h1>{t(locale, 'nav.signUp')}</h1>
      <Suspense fallback={<p>{t(locale, 'common.loading')}</p>}>
        <SignUpForm locale={locale} google={google} />
      </Suspense>
    </section>
  );
}
