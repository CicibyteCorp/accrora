import { t } from '@accrora/i18n';
import { ResetPasswordForm } from '../../../../components/reset-password-form.tsx';
import { AuthShell } from '../../../../components/site/auth-shell.tsx';
import { localeFrom } from '../../../../lib/locale.ts';
import { siteContent } from '../../../../lib/site/content.ts';

export default async function ResetPasswordPage({ params }: { params: Promise<{ locale: string }> }) {
  const locale = await localeFrom(params);
  const pitch = siteContent[locale].auth.password;
  return (
    <AuthShell title={t(locale, 'auth.reset.title')} pitchTitle={pitch.title} ticks={pitch.ticks}>
      <ResetPasswordForm locale={locale} />
    </AuthShell>
  );
}
