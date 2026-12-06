import { Suspense } from 'react';
import { t } from '@accrora/i18n';
import { OrganizationDetail } from '../../../../../components/organization-detail.tsx';
import { localeFrom } from '../../../../../lib/locale.ts';

export default async function OrganizationPage({ params }: { params: Promise<{ locale: string; id: string }> }) {
  const locale = await localeFrom(params);
  const { id } = await params;
  return (
    <Suspense fallback={<p>{t(locale, 'common.loading')}</p>}>
      <OrganizationDetail locale={locale} id={id} />
    </Suspense>
  );
}
