// Tek destek talebi (K116–K118): yalnız sahibi görür (API 404); iç notlar API'den hiç gelmez.
import { notFound } from 'next/navigation';
import { SupportTicketView } from '../../../../../components/support/ticket.tsx';
import { localeFrom } from '../../../../../lib/locale.ts';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function SupportTicketPage({ params, searchParams }: {
  params: Promise<{ locale: string; ticketId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const locale = await localeFrom(params);
  const { ticketId } = await params;
  if (!UUID.test(ticketId)) notFound();
  const upload = (await searchParams).upload;
  return <SupportTicketView key={ticketId} locale={locale} id={ticketId} uploadFailed={upload === 'failed'} />;
}
