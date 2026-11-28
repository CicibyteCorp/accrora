import { t } from '@accrora/i18n';
import { SignUpForm } from '../../../components/sign-up-form.tsx';
import { localeFrom } from '../../../lib/locale.ts';

export default async function SignUpPage({ params }: { params: Promise<{ locale: string }> }) {
  const locale = await localeFrom(params);
  return (
    <section>
      <h1>{t(locale, 'nav.signUp')}</h1>
      <SignUpForm locale={locale} />
    </section>
  );
}
