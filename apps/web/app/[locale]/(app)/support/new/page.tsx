// Yeni destek talebi (K116). Ön doldurma: ?type=…&ref=rule:<kimlik>&from=/<dil>/… — değerler sıkı doğrulanır
// (lib/support.ts newTicketPrefill); ülke paketlerinin "Bu kural yanlış mı?" bağlantısı buraya gelir.
import { NewTicket } from '../../../../../components/support/new-ticket.tsx';
import { localeFrom } from '../../../../../lib/locale.ts';
import { newTicketPrefill } from '../../../../../lib/support.ts';

export default async function NewSupportTicketPage({ params, searchParams }: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const locale = await localeFrom(params);
  return <NewTicket locale={locale} prefill={newTicketPrefill(await searchParams)} />;
}
