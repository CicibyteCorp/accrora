import { Suspense } from 'react';
import type { Metadata } from 'next';
import { t } from '@accrora/i18n';
import { AcceptInvitation } from '../../../../../components/accept-invitation.tsx';
import { localeFrom } from '../../../../../lib/locale.ts';

// Davet belirteci adres satırında gelir: sayfa hiçbir isteğe Referer koymaz (K151; başlık proxy.ts ve next.config.ts'te de).
export const metadata: Metadata = { referrer: 'no-referrer' };

export default async function AcceptInvitationPage({ params }: { params: Promise<{ locale: string }> }) {
  const locale = await localeFrom(params);
  return (
    <Suspense fallback={<p>{t(locale, 'common.loading')}</p>}>
      <AcceptInvitation locale={locale} />
    </Suspense>
  );
}
