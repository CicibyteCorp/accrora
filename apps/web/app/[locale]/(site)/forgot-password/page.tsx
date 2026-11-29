import { t } from '@accrora/i18n';
import { ForgotPasswordForm } from '../../../../components/forgot-password-form.tsx';
import { AuthShell } from '../../../../components/site/auth-shell.tsx';
import { localeFrom } from '../../../../lib/locale.ts';
import { siteContent } from '../../../../lib/site/content.ts';

export default async function ForgotPasswordPage({ params }: { params: Promise<{ locale: string }> }) {
  const locale = await localeFrom(params);
  const pitch = siteContent[locale].auth.password;
  return (
    <AuthShell title={t(locale, 'auth.forgot.title')} pitchTitle={pitch.title} ticks={pitch.ticks}>
      <ForgotPasswordForm locale={locale} />
    </AuthShell>
  );
}
