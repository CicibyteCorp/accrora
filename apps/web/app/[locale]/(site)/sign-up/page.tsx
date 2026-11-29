import { Suspense } from 'react';
import { t } from '@accrora/i18n';
import { SignUpForm } from '../../../../components/sign-up-form.tsx';
import { AuthShell } from '../../../../components/site/auth-shell.tsx';
import { authProviders } from '../../../../lib/auth-providers.ts';
import { localeFrom } from '../../../../lib/locale.ts';
import { siteContent } from '../../../../lib/site/content.ts';

export default async function SignUpPage({ params }: { params: Promise<{ locale: string }> }) {
  const locale = await localeFrom(params);
  // Google düğmesi yalnız API Google ile girişi açık bildirirse (K86); düğme formun en üstünde (K96).
  const { google } = await authProviders();
  const pitch = siteContent[locale].auth.signUp;
  return (
    <AuthShell title={t(locale, 'nav.signUp')} pitchTitle={pitch.title} ticks={pitch.ticks}>
      <Suspense fallback={<p>{t(locale, 'common.loading')}</p>}>
        <SignUpForm locale={locale} google={google} />
      </Suspense>
    </AuthShell>
  );
}
