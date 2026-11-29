
import { DocumentDetail } from '../../../../../../../components/ledger/document-detail.tsx';
import { localeFrom } from '../../../../../../../lib/locale.ts';

export default async function Page({ params }: { params: Promise<{ locale: string; id: string; documentId: string }> }) {
  const locale = await localeFrom(params);
  const p = await params;
  return <DocumentDetail locale={locale} id={p.id} documentId={p.documentId} />;
}
