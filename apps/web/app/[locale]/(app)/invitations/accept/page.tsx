import { Suspense } from 'react';
import { t } from '@accrora/i18n';
import { AcceptInvitation } from '../../../../../components/accept-invitation.tsx';
import { localeFrom } from '../../../../../lib/locale.ts';

export default async function AcceptInvitationPage({ params }: { params: Promise<{ locale: string }> }) {
  const locale = await localeFrom(params);
  return (
    <Suspense fallback={<p>{t(locale, 'common.loading')}</p>}>
      <AcceptInvitation locale={locale} />
    </Suspense>
  );
}
