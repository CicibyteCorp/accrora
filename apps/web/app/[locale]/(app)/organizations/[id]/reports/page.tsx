import { ReportsScreen } from '../../../../../../components/ledger/reports.tsx';
import { localeFrom } from '../../../../../../lib/locale.ts';

const DATE = /^\d{4}-\d{2}-\d{2}$/;

export default async function Page({ params, searchParams }: {
  params: Promise<{ locale: string; id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const locale = await localeFrom(params);
  const p = await params;
  const q = await searchParams;
  const one = (v: string | string[] | undefined) => (typeof v === 'string' ? v : undefined);
  const from = one(q.from);
  const to = one(q.to);
  const asOf = one(q.asOf);
  const tab = one(q.tab);
  return <ReportsScreen locale={locale} id={p.id} initialTab={tab === 'tax' || tab === 'fx' ? tab : undefined}
    initialFrom={from && DATE.test(from) ? from : undefined} initialTo={to && DATE.test(to) ? to : undefined}
    initialAsOf={asOf && DATE.test(asOf) ? asOf : undefined} />;
}
