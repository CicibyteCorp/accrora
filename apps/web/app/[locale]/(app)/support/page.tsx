// Destek ve geri bildirim: kullanıcının talepleri (K120).
import { SupportTickets } from '../../../../components/support/tickets.tsx';
import { localeFrom } from '../../../../lib/locale.ts';

export default async function SupportPage({ params }: { params: Promise<{ locale: string }> }) {
  return <SupportTickets locale={await localeFrom(params)} />;
}
