import { OrganizationTeam } from '../../../../../../components/organization-team.tsx';
import { localeFrom } from '../../../../../../lib/locale.ts';

export default async function OrganizationTeamPage({ params }: { params: Promise<{ locale: string; id: string }> }) {
  const locale = await localeFrom(params);
  const { id } = await params;
  return <OrganizationTeam locale={locale} id={id} />;
}
