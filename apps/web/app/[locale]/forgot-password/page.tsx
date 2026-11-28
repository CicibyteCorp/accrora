import { t } from '@accrora/i18n';
import { ForgotPasswordForm } from '../../../components/forgot-password-form.tsx';
import { localeFrom } from '../../../lib/locale.ts';

export default async function ForgotPasswordPage({ params }: { params: Promise<{ locale: string }> }) {
  const locale = await localeFrom(params);
  return (
    <section>
      <h1>{t(locale, 'auth.forgot.title')}</h1>
      <ForgotPasswordForm locale={locale} />
    </section>
  );
}
