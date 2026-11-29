// Platform paneli girişi (K110): tam yetkili yönetici organizasyon listesine gider; listedeki ama koşulu eksik
// yönetici açıklamayı görür; başka herkes 404 (eksik sayfayla aynı).
import { notFound, redirect } from 'next/navigation';
import { localeFrom } from '../../../../lib/locale.ts';
import { NotEligible, platformGate } from '../../../../components/app/platform.tsx';

export default async function PlatformPage({ params }: { params: Promise<{ locale: string }> }) {
  const locale = await localeFrom(params);
  const gate = await platformGate();
  if (!gate) notFound();
  if (!gate.eligible) return <NotEligible locale={locale} reasons={gate.reasons} />;
  redirect(`/${locale}/platform/organizations`);
}
