import { ImportScreen } from '../../../../../../components/ledger/import-wizard.tsx';
import { localeFrom } from '../../../../../../lib/locale.ts';

export default async function Page({ params }: { params: Promise<{ locale: string; id: string }> }) {
  const locale = await localeFrom(params);
  const p = await params;
  return <ImportScreen locale={locale} id={p.id} />;
}
