import { OrganizationDetail } from '../../../../../components/organization-detail.tsx';
import { localeFrom } from '../../../../../lib/locale.ts';

export default async function OrganizationPage({ params }: { params: Promise<{ locale: string; id: string }> }) {
  const locale = await localeFrom(params);
  const { id } = await params;
  return <OrganizationDetail locale={locale} id={id} />;
}
