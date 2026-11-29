
import { JournalForm } from '../../../../../../../../components/ledger/journal-form.tsx';
import { localeFrom } from '../../../../../../../../lib/locale.ts';

export default async function Page({ params }: { params: Promise<{ locale: string; id: string; entryId: string }> }) {
  const locale = await localeFrom(params);
  const p = await params;
  return <JournalForm locale={locale} id={p.id} entryId={p.entryId} />;
}
