import { InvoiceForm } from '../../../../../../../../components/ledger/invoicing.tsx';
import { localeFrom } from '../../../../../../../../lib/locale.ts';

export default async function Page({ params }: { params: Promise<{ locale: string; id: string; invoiceId: string }> }) {
  const locale = await localeFrom(params);
  const p = await params;
  return <InvoiceForm locale={locale} id={p.id} kind="sales" invoiceId={p.invoiceId} />;
}
