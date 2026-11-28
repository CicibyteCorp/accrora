import { t } from '@accrora/i18n';
import { ResetPasswordForm } from '../../../components/reset-password-form.tsx';
import { localeFrom } from '../../../lib/locale.ts';

export default async function ResetPasswordPage({ params }: { params: Promise<{ locale: string }> }) {
  const locale = await localeFrom(params);
  return (
    <section>
      <h1>{t(locale, 'auth.reset.title')}</h1>
      <ResetPasswordForm locale={locale} />
    </section>
  );
}
