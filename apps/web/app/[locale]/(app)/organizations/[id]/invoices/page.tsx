import { InvoicesList } from '../../../../../../components/ledger/invoicing.tsx';
import { localeFrom } from '../../../../../../lib/locale.ts';

export default async function Page({ params }: { params: Promise<{ locale: string; id: string }> }) {
  const locale = await localeFrom(params);
  const p = await params;
  return <InvoicesList locale={locale} id={p.id} kind="sales" />;
}
