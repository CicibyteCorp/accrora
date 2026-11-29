import { AccountLedgerScreen } from '../../../../../../../components/ledger/account-ledger.tsx';
import { localeFrom } from '../../../../../../../lib/locale.ts';

export default async function Page({ params }: { params: Promise<{ locale: string; id: string; accountId: string }> }) {
  const locale = await localeFrom(params);
  const p = await params;
  return <AccountLedgerScreen locale={locale} id={p.id} accountId={p.accountId} />;
}
