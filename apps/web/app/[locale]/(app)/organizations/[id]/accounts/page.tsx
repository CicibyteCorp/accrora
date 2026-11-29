import { AccountsScreen } from '../../../../../../components/ledger/accounts.tsx';
import { localeFrom } from '../../../../../../lib/locale.ts';

export default async function Page({ params }: { params: Promise<{ locale: string; id: string }> }) {
  const locale = await localeFrom(params);
  const p = await params;
  return <AccountsScreen locale={locale} id={p.id} />;
}
