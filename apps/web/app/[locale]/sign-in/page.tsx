import { Suspense } from 'react';
import { t } from '@accrora/i18n';
import { SignInForm } from '../../../components/sign-in-form.tsx';
import { authProviders } from '../../../lib/auth-providers.ts';
import { localeFrom } from '../../../lib/locale.ts';

export default async function SignInPage({ params }: { params: Promise<{ locale: string }> }) {
  const locale = await localeFrom(params);
  // Google düğmesi yalnız API Google ile girişi açık bildirirse (K86).
  const { google } = await authProviders();
  return (
    <section>
      <h1>{t(locale, 'nav.signIn')}</h1>
      <Suspense fallback={<p>{t(locale, 'common.loading')}</p>}>
        <SignInForm locale={locale} google={google} />
      </Suspense>
    </section>
  );
}
