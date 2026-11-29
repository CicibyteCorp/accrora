import { t } from '@accrora/i18n';
import { VerifyEmailForm } from '../../../../components/verify-email-form.tsx';
import { AuthShell } from '../../../../components/site/auth-shell.tsx';
import { localeFrom } from '../../../../lib/locale.ts';
import { siteContent } from '../../../../lib/site/content.ts';

/** Doğrulama bağlantısının açtığı sayfa: e-posta yalnız kayıtta seçilen parolayla doğrulanır (K114). */
export default async function VerifyEmailPage({ params }: { params: Promise<{ locale: string }> }) {
  const locale = await localeFrom(params);
  const pitch = siteContent[locale].auth.password;
  return (
    <AuthShell title={t(locale, 'auth.verify.title')} pitchTitle={pitch.title} ticks={pitch.ticks}>
      <VerifyEmailForm locale={locale} />
    </AuthShell>
  );
}
