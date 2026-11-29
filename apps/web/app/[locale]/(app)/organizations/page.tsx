import { Organizations } from '../../../../components/organizations.tsx';
import { localeFrom } from '../../../../lib/locale.ts';

export default async function OrganizationsPage({ params }: { params: Promise<{ locale: string }> }) {
  return <Organizations locale={await localeFrom(params)} />;
}
