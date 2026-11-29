
import { DocumentForm } from '../../../../../../../components/ledger/document-form.tsx';
import { localeFrom } from '../../../../../../../lib/locale.ts';

export default async function Page({ params, searchParams }: { params: Promise<{ locale: string; id: string }>; searchParams: Promise<{ kind?: string }> }) {
  const locale = await localeFrom(params);
  const p = await params;
  return <DocumentForm locale={locale} id={p.id} kind={(await searchParams).kind === 'income' ? 'income' : 'expense'} />;
}
