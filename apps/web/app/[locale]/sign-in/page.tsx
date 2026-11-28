import { Suspense } from 'react';
import { t } from '@accrora/i18n';
import { SignInForm } from '../../../components/sign-in-form.tsx';
import { localeFrom } from '../../../lib/locale.ts';

export default async function SignInPage({ params }: { params: Promise<{ locale: string }> }) {
  const locale = await localeFrom(params);
  return (
    <section>
      <h1>{t(locale, 'nav.signIn')}</h1>
      <Suspense fallback={<p>{t(locale, 'common.loading')}</p>}>
        <SignInForm locale={locale} />
      </Suspense>
    </section>
  );
}
