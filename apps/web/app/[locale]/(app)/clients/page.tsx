import { Clients } from '../../../../components/clients.tsx';
import { localeFrom } from '../../../../lib/locale.ts';

export default async function ClientsPage({ params }: { params: Promise<{ locale: string }> }) {
  return <Clients locale={await localeFrom(params)} />;
}
